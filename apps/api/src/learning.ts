import { BadRequestException, ConflictException, HttpException, HttpStatus, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Database, DatabaseSession } from './persistence';
import type { StudyAI } from './ai';
import { activityDays, indiaDay } from './database';
import { subjects, subjectSummary, type CourseLesson, type CourseTopic, type CustomSubject, type Subject } from './curriculum';
import {
  CourseGenerationError, generateFinalQuiz, generateRoadmap, writeLesson, type CustomCourseInput,
} from './custom-course';
import { makePlan, type PlanInput, type Planner, type StudyPlan } from './planner';
import { LessonReferenceLookup } from './lesson-references';

export interface ClassroomRow {
  id: string;
  session_id: string;
  subject_id: string;
  goal: string;
  daily_minutes: number;
  archived: number | boolean;
  draft: number;
}
type ClassroomSettings = { goal: string; dailyMinutes: number };
type CourseUpdate = { subject: CustomSubject; plan?: StudyPlan };
type PreparedLesson = Awaited<ReturnType<typeof writeLesson>>;
type LessonHighlight = { block: string; start: number; end: number; text: string };

function highlightBlockText(lesson: unknown, block: string) {
  let value = lesson;
  for (const part of block.split('.')) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, part)) return;
    value = (value as Record<string, unknown>)[part];
  }
  return typeof value === 'string' ? value : undefined;
}

const classroomSelect = `
  SELECT c.*, a.classroom_id IS NOT NULL AS archived FROM classrooms c
  LEFT JOIN archived_classrooms a ON a.classroom_id = c.id
`;
export const PASS_SCORE = 2;

function lessonUnlocked(id: string, progress: { nextLessonId: string | null; completedIds: string[] }) {
  return id === progress.nextLessonId || progress.completedIds.includes(id);
}

function quizQuestions(subject: Subject) {
  if (subject.source === null && subject.roadmap) return subject.quiz ?? [];
  return (subject.source === null ? subject.quiz : undefined) ??
    subject.lessons.flatMap(({ id, question }) => question ? [{ lessonId: id, question }] : []);
}

export class Learning {
  private courseUpdates = new Map<string, { operation: string; result: ReturnType<Learning['detail']> }>();
  private preparingLessons = new Map<string, Promise<PreparedLesson>>();
  private references: LessonReferenceLookup;

  constructor(private db: Database, private planner?: Planner, private clock = () => new Date(), private ai?: StudyAI) {
    this.references = new LessonReferenceLookup(ai);
  }

  get aiAvailable() {
    return Boolean(this.ai);
  }

  async health() {
    await this.db.get('SELECT 1');
    return { status: 'ok' };
  }

  async session(candidate?: string, db: DatabaseSession = this.db) {
    if (candidate && /^[\da-f-]{36}$/.test(candidate)) {
      // Sign-up claims a guest session inside a transaction. Lock it before checking ownership.
      if (db !== this.db && db.dialect === 'postgres') await db.get('SELECT id FROM sessions WHERE id = ? FOR UPDATE', candidate);
      if (await db.get(`
        SELECT 1 FROM sessions WHERE id = ? AND NOT EXISTS (SELECT 1 FROM accounts WHERE session_id = sessions.id)
      `, candidate)) return candidate;
    }
    const id = randomUUID();
    await db.run('INSERT INTO sessions (id) VALUES (?)', id);
    return id;
  }

  private async subject(row: ClassroomRow, db: DatabaseSession = this.db): Promise<Subject> {
    const catalog = subjects.find(({ id }) => id === row.subject_id);
    if (catalog) return catalog;
    const stored = await db.get('SELECT payload FROM custom_subjects WHERE classroom_id = ? AND session_id = ?', row.id, row.session_id);
    if (typeof stored?.payload !== 'string') throw new NotFoundException('Subject not found.');
    return JSON.parse(stored.payload) as CustomSubject;
  }

  private async insertClassroom(sessionId: string, id: string, subjectId: string, input: ClassroomSettings, draft = false,
    db: DatabaseSession = this.db) {
    await db.run(`
      INSERT INTO classrooms (id, session_id, subject_id, goal, daily_minutes, created_at, draft)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(session_id, subject_id) DO NOTHING
    `, id, sessionId, subjectId, input.goal, input.dailyMinutes, this.clock().toISOString(), Number(draft));
  }

  async create(sessionId: string, input: ClassroomSettings & { subjectId: string }) {
    if (!subjects.some(({ id }) => id === input.subjectId)) throw new NotFoundException('Subject not found.');
    await this.insertClassroom(sessionId, randomUUID(), input.subjectId, input);
    const row = await this.db.get<ClassroomRow>(`${classroomSelect} WHERE c.session_id = ? AND c.subject_id = ?`, sessionId, input.subjectId);
    if (!row) throw new NotFoundException('Classroom not found.');
    return this.summary(row);
  }

  async startCatalogClassroom(sessionId: string, input: ClassroomSettings & { subjectId: string }) {
    const subject = subjects.find(({ id }) => id === input.subjectId);
    if (!subject) throw new NotFoundException('Subject not found.');
    const { id, title, category, source } = subject;
    try {
      // Catalog keys are separate from custom titles, which are always normalized to lowercase.
      return await this.createGenerated(sessionId, `Catalog:${id}`, {
        title, goal: input.goal, dailyMinutes: input.dailyMinutes, catalog: { id, category, source },
      });
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error;
      return this.create(sessionId, input);
    }
  }

  createCustom(sessionId: string, input: CustomCourseInput) {
    const key = input.title.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
    return this.createGenerated(sessionId, key, input);
  }

  private async createGenerated(sessionId: string, key: string, input: CustomCourseInput) {
    const lookup = 'SELECT classroom_id FROM custom_subjects WHERE session_id = ? AND topic_key = ?';
    const existing = await this.db.get<{ classroom_id: string }>(lookup, sessionId, key);
    if (existing) return this.detail(sessionId, existing.classroom_id);
    const id = randomUUID();
    const generated = await this.courseGeneration(async (ai) => {
      await this.reserveGeneration(sessionId);
      const subject = await generateRoadmap(ai, id, input);
      const { lesson, plan } = await writeLesson(ai, input, subject, subject.roadmap[0]);
      return { subject: { ...subject, lessons: [lesson] }, plan };
    });

    const classroomId = await this.db.transaction(async (tx) => {
      if (tx.dialect === 'postgres') await tx.get('SELECT id FROM sessions WHERE id = ? FOR UPDATE', sessionId);
      const concurrent = await tx.get<{ classroom_id: string }>(lookup, sessionId, key);
      if (concurrent) return concurrent.classroom_id;
      await this.insertClassroom(sessionId, id, id, input, true, tx);
      await tx.run('INSERT INTO custom_subjects (classroom_id, session_id, topic_key, payload) VALUES (?, ?, ?, ?)',
        id, sessionId, key, JSON.stringify(generated.subject));
      await this.savePlan(id, generated.plan, tx);
      return id;
    });
    return this.detail(sessionId, classroomId);
  }

  async addCustom(sessionId: string, id: string) {
    await this.db.transaction(async (tx) => {
      const row = await this.classroom(sessionId, id, tx);
      if ((await this.subject(row, tx)).source !== null) throw new BadRequestException('Only custom courses can be added from a draft.');
      await tx.run('UPDATE classrooms SET draft = 0, created_at = ? WHERE id = ? AND session_id = ? AND draft = 1',
        this.clock().toISOString(), id, sessionId);
    });
    return this.detail(sessionId, id);
  }

  async deleteCustom(sessionId: string, id: string) {
    await this.db.transaction(async (tx) => {
      const row = await this.classroom(sessionId, id, tx);
      if ((await this.subject(row, tx)).source !== null) throw new BadRequestException('Only custom courses can be deleted.');
      for (const table of ['reminder_deliveries', 'study_reminders', 'study_plans', 'quiz_attempts',
        'completions', 'archived_classrooms', 'custom_subjects']) {
        await tx.run(`DELETE FROM ${table} WHERE classroom_id = ?`, id);
      }
      await tx.run('DELETE FROM classrooms WHERE id = ? AND session_id = ?', id, sessionId);
    });
  }

  private async courseGeneration<T>(generate: (ai: StudyAI) => Promise<T>) {
    if (!this.ai) throw new ServiceUnavailableException('An AI provider must be configured on the StudieBerry server to create a custom subject.');
    try {
      return await generate(this.ai);
    } catch (error) {
      if (error instanceof CourseGenerationError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  async expandCustom(sessionId: string, id: string) {
    const row = await this.activeClassroom(sessionId, id);
    const subject = await this.subject(row);
    if (subject.source !== null) throw new BadRequestException('Only custom subjects can be expanded.');
    if (subject.detailedRoadmap || (subject.roadmap && subject.lessons.length === subject.roadmap.length)) {
      return this.detail(sessionId, id);
    }
    return this.updateCustomCourse(row, subject, 'roadmap', async (input) => {
      await this.reserveGeneration(sessionId);
      return { subject: await this.courseGeneration((ai) => generateRoadmap(ai, subject.id, input, subject)) };
    }, true);
  }

  async prepareNextLesson(sessionId: string, id: string, lessonId: string) {
    const row = await this.activeClassroom(sessionId, id);
    const subject = await this.subject(row);
    if (subject.source !== null || !subject.roadmap || subject.lessons.at(-1)?.id !== lessonId) return;
    const topic = subject.roadmap[subject.lessons.length];
    if (!topic || (await this.summary(row, subject)).nextLessonId !== lessonId) return;
    // Unlocking can retry if background generation fails.
    void this.getPreparedLesson(row, subject, topic).catch(() => undefined);
  }

  private async getPreparedLesson(row: ClassroomRow, subject: CustomSubject, topic: CourseTopic): Promise<PreparedLesson> {
    const { id, goal, daily_minutes: dailyMinutes } = row;
    const saved = await this.db.get(`
      SELECT payload FROM prepared_lessons WHERE classroom_id = ? AND lesson_id = ? AND goal = ? AND daily_minutes = ?
    `, id, topic.id, goal, dailyMinutes);
    if (typeof saved?.payload === 'string') return JSON.parse(saved.payload) as PreparedLesson;

    const key = JSON.stringify([id, topic.id, goal, dailyMinutes]);
    const pending = this.preparingLessons.get(key);
    if (pending) return pending;
    const work = this.courseGeneration((ai) => writeLesson(ai, this.courseInput(subject, goal, dailyMinutes), subject, topic))
      .then(async (generated) => {
        // Persist only if the course still needs this lesson with the same settings.
        const nextTopic = this.db.dialect === 'postgres'
          ? "s.payload::jsonb -> 'roadmap' -> jsonb_array_length(s.payload::jsonb -> 'lessons') ->> 'id'"
          : "json_extract(s.payload, '$.roadmap[' || json_array_length(s.payload, '$.lessons') || '].id')";
        await this.db.run(`
          INSERT INTO prepared_lessons (classroom_id, lesson_id, goal, daily_minutes, payload)
          SELECT c.id, ?, c.goal, c.daily_minutes, ? FROM classrooms c
          JOIN custom_subjects s ON s.classroom_id = c.id
          WHERE c.id = ? AND c.draft = 0 AND c.goal = ? AND c.daily_minutes = ?
            AND NOT EXISTS (SELECT 1 FROM archived_classrooms a WHERE a.classroom_id = c.id)
            AND (${nextTopic}) = ?
          ON CONFLICT(classroom_id) DO UPDATE SET lesson_id = excluded.lesson_id, goal = excluded.goal,
            daily_minutes = excluded.daily_minutes, payload = excluded.payload
        `, topic.id, JSON.stringify(generated), id, goal, dailyMinutes, topic.id);
        return generated;
      });
    this.preparingLessons.set(key, work);
    try {
      return await work;
    } finally {
      this.preparingLessons.delete(key);
    }
  }

  async unlockBatch(sessionId: string, id: string, lessonId: string) {
    const row = await this.activeClassroom(sessionId, id);
    const subject = await this.subject(row);
    if (subject.source !== null || !subject.roadmap) throw new NotFoundException('Lesson not found.');
    if (subject.lessons.some(({ id }) => id === lessonId)) return this.detail(sessionId, id);
    const topic = subject.roadmap[subject.lessons.length];
    if (topic?.id !== lessonId || !(await this.summary(row, subject)).nextBatchReady) {
      throw new ConflictException('Complete the current lesson to unlock the next one.');
    }
    return this.updateCustomCourse(row, subject, `unlock:${lessonId}`, async () => {
      const { lesson, plan } = await this.getPreparedLesson(row, subject, topic);
      return { subject: { ...subject, lessons: [...subject.lessons, lesson], batchStart: subject.lessons.length }, plan };
    });
  }

  async improveLesson(sessionId: string, id: string, lessonId: string) {
    const row = await this.activeClassroom(sessionId, id);
    const subject = await this.subject(row);
    if (subject.source !== null) throw new NotFoundException('Custom lesson not found.');
    const saved = subject.lessons.find(({ id }) => id === lessonId);
    if (!saved) throw new NotFoundException('Custom lesson not found.');
    if (!lessonUnlocked(lessonId, await this.summary(row, subject))) throw new ConflictException('Unlock this lesson first.');
    if (saved.guide) return this.detail(sessionId, id);
    const topic = subject.roadmap?.find(({ id }) => id === lessonId) ?? { id: saved.id, title: saved.title, parentId: null };
    return this.updateCustomCourse(row, subject, `improve:${lessonId}`, async (input) => {
      const { lesson, plan } = await this.courseGeneration((ai) => writeLesson(ai, input, subject, topic, saved));
      return {
        subject: { ...subject, lessons: subject.lessons.map((original) => original.id === lessonId ? { ...original, ...lesson } : original) },
        plan: (await this.summary(row)).nextLessonId === lessonId ? plan : undefined,
      };
    });
  }

  async prepareFinalQuiz(sessionId: string, id: string) {
    const row = await this.activeClassroom(sessionId, id);
    const subject = await this.subject(row);
    if (subject.source !== null || !subject.roadmap) throw new NotFoundException('Final quiz generation is unavailable for this classroom.');
    if ((await this.summary(row, subject)).nextLessonId) throw new ConflictException('Complete all lessons to unlock the final quiz.');
    if (subject.quiz) return this.detail(sessionId, id);
    return this.updateCustomCourse(row, subject, 'quiz', async (input) => ({
      subject: { ...subject, quiz: await this.courseGeneration((ai) => generateFinalQuiz(ai, input, subject.lessons)) },
    }));
  }

  private async updateCustomCourse(row: ClassroomRow, original: CustomSubject, operation: string,
    generate: (input: CustomCourseInput) => Promise<CourseUpdate>, resetQuiz = false) {
    const pending = this.courseUpdates.get(row.id);
    if (pending) {
      if (pending.operation === operation) return pending.result;
      throw new ConflictException('This course is updating. Try again when it finishes.');
    }
    const work = this.saveCourseUpdate(row, original, generate, resetQuiz);
    this.courseUpdates.set(row.id, { operation, result: work });
    try {
      return await work;
    } finally {
      this.courseUpdates.delete(row.id);
    }
  }

  private async saveCourseUpdate({ id, session_id: sessionId, goal, daily_minutes: dailyMinutes }: ClassroomRow, original: CustomSubject,
    generate: (input: CustomCourseInput) => Promise<CourseUpdate>, resetQuiz: boolean) {
    const generated = await generate(this.courseInput(original, goal, dailyMinutes));
    await this.db.transaction(async (tx) => {
      const current = await this.activeClassroom(sessionId, id, tx);
      if (current.goal !== goal || current.daily_minutes !== dailyMinutes) {
        throw new ConflictException('Your study settings changed. Try again to use the new settings.');
      }
      if (JSON.stringify(await this.subject(current, tx)) === JSON.stringify(original)) {
        const updated = generated.subject;
        if (resetQuiz) {
          const attempts = await tx.get<{ last: string }>(
            "SELECT COALESCE(CAST(MAX(id) AS TEXT), '0') AS last FROM quiz_attempts WHERE classroom_id = ?", id,
          );
          updated.quizAfterAttemptId = attempts?.last ?? '0';
        }
        await tx.run('UPDATE custom_subjects SET payload = ? WHERE classroom_id = ? AND session_id = ?', JSON.stringify(updated), id, sessionId);
        if (resetQuiz || updated.lessons.length !== original.lessons.length) {
          await tx.run('DELETE FROM prepared_lessons WHERE classroom_id = ?', id);
        }
        if (generated.plan) await this.savePlan(id, generated.plan, tx);
      }
    });
    return this.detail(sessionId, id);
  }

  async list(sessionId: string) {
    const rows = await this.db.all<ClassroomRow>(`${classroomSelect} WHERE c.session_id = ? AND c.draft = 0
      ORDER BY c.created_at DESC, c.${this.db.insertionOrder} DESC`, sessionId);
    return Promise.all(rows.map((row) => this.summary(row)));
  }

  private courseInput(subject: CustomSubject, goal: string, dailyMinutes: number): CustomCourseInput {
    const catalog = subjects.find(({ id }) => id === subject.catalogSubjectId);
    return {
      title: subject.title, goal, dailyMinutes,
      ...(catalog ? { catalog: { id: catalog.id, category: catalog.category, source: catalog.source } } : {}),
    };
  }

  async classroom(sessionId: string, id: string, db: DatabaseSession = this.db) {
    if (db !== this.db && db.dialect === 'postgres') {
      // Read archive status after taking the same lock used by archive and progress writes.
      await db.get('SELECT id FROM classrooms WHERE id = ? AND session_id = ? FOR UPDATE', id, sessionId);
    }
    const row = await db.get<ClassroomRow>(`${classroomSelect} WHERE c.id = ? AND c.session_id = ?`, id, sessionId);
    if (!row) throw new NotFoundException('Classroom not found.');
    return row;
  }

  async savedClassroom(sessionId: string, id: string, db: DatabaseSession = this.db) {
    const row = await this.classroom(sessionId, id, db);
    if (row.draft) throw new ConflictException('Add this course to your classroom first.');
    return row;
  }

  private async activeClassroom(sessionId: string, id: string, db: DatabaseSession = this.db) {
    const row = await this.savedClassroom(sessionId, id, db);
    if (row.archived) throw new ConflictException('Restore this classroom to continue studying.');
    return row;
  }

  async summary(row: ClassroomRow, subject?: Subject, db: DatabaseSession = this.db) {
    subject ??= await this.subject(row, db);
    const completed = await db.all('SELECT lesson_id FROM completions WHERE classroom_id = ?', row.id);
    const completedIds = completed.map(({ lesson_id }) => String(lesson_id));
    const cutoff = subject.source === null ? subject.quizAfterAttemptId ?? 0 : 0;
    const score = await db.get(`
      SELECT MAX(score) AS best, MAX(CASE WHEN id > ? THEN score END) AS "currentBest"
      FROM quiz_attempts WHERE classroom_id = ?
    `, cutoff, row.id);
    const bestScore = typeof score?.best === 'number' ? score.best : null;
    const topics = (subject.source === null && subject.roadmap) || subject.lessons;
    const nextLessonId = topics.find(({ id }) => !completedIds.includes(id))?.id ?? null;
    const nextBatchReady = nextLessonId !== null && !subject.lessons.some(({ id }) => id === nextLessonId);
    return {
      id: row.id, subject: subjectSummary(subject), goal: row.goal, dailyMinutes: row.daily_minutes,
      archived: Boolean(row.archived), draft: Boolean(row.draft),
      catalogSubjectId: subject.source === null ? subject.catalogSubjectId ?? null : null,
      completedIds, totalLessons: topics.length, bestScore, nextLessonId, nextBatchReady,
      isComplete: nextLessonId === null && typeof score?.currentBest === 'number' && score.currentBest >= PASS_SCORE,
    };
  }

  async updateSettings(sessionId: string, id: string, settings: ClassroomSettings) {
    await this.db.transaction(async (tx) => {
      await this.activeClassroom(sessionId, id, tx);
      await tx.run('UPDATE classrooms SET goal = ?, daily_minutes = ? WHERE id = ?', settings.goal, settings.dailyMinutes, id);
    });
    return this.detail(sessionId, id);
  }

  async setArchived(sessionId: string, id: string, archived: boolean) {
    await this.db.transaction(async (tx) => {
      await this.savedClassroom(sessionId, id, tx);
      if (archived) await tx.run('INSERT INTO archived_classrooms (classroom_id) VALUES (?) ON CONFLICT DO NOTHING', id);
      else await tx.run('DELETE FROM archived_classrooms WHERE classroom_id = ?', id);
    });
    return this.detail(sessionId, id);
  }

  async detail(sessionId: string, id: string) {
    const row = await this.classroom(sessionId, id);
    const subject = await this.subject(row);
    const summary = await this.summary(row, subject);
    const saved = await this.db.get('SELECT payload FROM study_plans WHERE classroom_id = ?', id);
    const plan = typeof saved?.payload === 'string' ? JSON.parse(saved.payload) as StudyPlan : null;
    const focusId = summary.nextLessonId ?? subject.lessons[0].id;
    const modules = subject.source === null ? subject.modules ?? null : null;
    const roadmap = subject.source === null ? subject.roadmap ?? null : null;
    const lessons: CourseLesson[] = subject.lessons;
    const quizLocked = Boolean((modules || roadmap) && summary.nextLessonId);
    return {
      ...summary,
      source: subject.source,
      reference: subjects.find(({ id }) => id === summary.catalogSubjectId)?.source ?? null,
      aiAvailable: this.aiAvailable,
      modules,
      roadmap,
      batchStart: subject.source === null ? subject.batchStart ?? 0 : 0,
      nextBatchSize: roadmap && roadmap.length > subject.lessons.length ? 1 : 0,
      canReplan: Boolean(roadmap && subject.source === null && !subject.detailedRoadmap && roadmap.length > subject.lessons.length),
      lessons: lessons.map(({ question, referenceUrls, ...lesson }) => lessonUnlocked(lesson.id, summary)
        ? {
          ...lesson, locked: false as const, question: question && { text: question.text, choices: question.choices },
          hasReferences: Boolean(referenceUrls?.length ?? this.aiAvailable),
        }
        : { id: lesson.id, title: lesson.title, locked: true as const }),
      quizLocked,
      quiz: quizLocked ? [] : quizQuestions(subject).map(({ lessonId, question }) => ({
        lessonId, title: subject.lessons.find(({ id: lesson }) => lesson === lessonId)!.title,
        question: { text: question.text, choices: question.choices },
      })),
      plan: plan?.steps[0]?.lessonId === focusId && plan.steps.every(({ lessonId }) => lessonUnlocked(lessonId, summary)) ? plan : null,
    };
  }

  async complete(sessionId: string, id: string, lessonId: string) {
    return this.db.transaction(async (tx) => {
      const row = await this.activeClassroom(sessionId, id, tx);
      const subject = await this.subject(row, tx);
      const topics = (subject.source === null && subject.roadmap) || subject.lessons;
      if (!topics.some((lesson) => lesson.id === lessonId)) throw new NotFoundException('Lesson not found.');
      if (!subject.lessons.some((lesson) => lesson.id === lessonId) || !lessonUnlocked(lessonId, await this.summary(row, subject, tx))) {
        throw new ConflictException('Finish the previous lessons to unlock this lesson.');
      }
      await tx.run(`
        INSERT INTO completions (classroom_id, lesson_id, completed_at) VALUES (?, ?, ?)
        ON CONFLICT(classroom_id, lesson_id) DO NOTHING
      `, id, lessonId, this.clock().toISOString());
      return this.summary(row, subject, tx);
    });
  }

  lessonHighlights(sessionId: string, id: string, lessonId: string, highlights?: LessonHighlight[]) {
    const work = (db: DatabaseSession) => this.readWriteHighlights(db, sessionId, id, lessonId, highlights);
    return highlights ? this.db.transaction(work) : work(this.db);
  }

  private async readWriteHighlights(db: DatabaseSession, sessionId: string, id: string, lessonId: string, highlights?: LessonHighlight[]) {
    const row = await this.savedClassroom(sessionId, id, db);
    const subject = await this.subject(row, db);
    const lesson = subject.lessons.find((item) => item.id === lessonId);
    if (!lesson) throw new NotFoundException('Lesson not found.');
    if (!lessonUnlocked(lessonId, await this.summary(row, subject, db))) throw new ConflictException('Unlock this lesson first.');
    if (highlights) {
      if (highlights.some(({ block, start, end, text }) => highlightBlockText(lesson, block)?.slice(start, end) !== text)) {
        throw new ConflictException('The lesson text changed. Reload the lesson and select the text again.');
      }
      const save = `
        INSERT INTO lesson_highlights (classroom_id, lesson_id, block, start_offset, end_offset, selected_text)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (classroom_id, lesson_id, block, start_offset, end_offset)
        DO UPDATE SET selected_text = excluded.selected_text
      `;
      for (const { block, start, end, text } of highlights) await db.run(save, id, lessonId, block, start, end, text);
    }
    return db.all<LessonHighlight>(`
      SELECT block, start_offset AS start, end_offset AS "end", selected_text AS text
      FROM lesson_highlights WHERE classroom_id = ? AND lesson_id = ?
      ORDER BY block, start_offset, end_offset
    `, id, lessonId);
  }

  async lessonReferences(sessionId: string, id: string, lessonId: string) {
    const row = await this.classroom(sessionId, id);
    const subject = await this.subject(row);
    const lesson = subject.lessons.find((item) => item.id === lessonId);
    if (!lesson) throw new NotFoundException('Lesson not found.');
    if (!lessonUnlocked(lessonId, await this.summary(row, subject))) throw new ConflictException('Unlock this lesson first.');
    return this.references.get(id, subject.title, lesson);
  }

  async submitQuiz(sessionId: string, id: string, answers: number[]) {
    return this.db.transaction(async (tx) => {
      const row = await this.activeClassroom(sessionId, id, tx);
      const subject = await this.subject(row, tx);
      if (subject.source === null && (subject.modules || subject.roadmap) && (await this.summary(row, subject, tx)).nextLessonId) {
        throw new ConflictException('Complete all lessons to unlock the final quiz.');
      }
      const questions = quizQuestions(subject);
      if (!questions.length) throw new ConflictException('Generate the final quiz before submitting answers.');
      const feedback = questions.map(({ question }, index) => ({
        correct: answers[index] === question.answer,
        correctChoice: question.choices[question.answer],
        explanation: question.explanation,
      }));
      const score = feedback.filter(({ correct }) => correct).length;
      await tx.run('INSERT INTO quiz_attempts (classroom_id, score, attempted_at) VALUES (?, ?, ?)', id, score, this.clock().toISOString());
      return { score, passed: score >= PASS_SCORE, feedback };
    });
  }

  private planInput(lessons: Pick<Subject['lessons'][number], 'id' | 'title' | 'practice'>[],
    summary: Awaited<ReturnType<Learning['summary']>>): PlanInput {
    return {
      subject: summary.subject.title, goal: summary.goal, dailyMinutes: summary.dailyMinutes,
      lessons: lessons.filter(({ id }) => lessonUnlocked(id, summary))
        .map(({ id, title, practice }) => ({ id, title, practice, completed: summary.completedIds.includes(id) })),
      focusId: summary.nextLessonId ?? lessons[0].id, quizReview: summary.nextLessonId === null,
    };
  }

  async reminderPlan(sessionId: string, id: string) {
    const classroom = await this.detail(sessionId, id);
    if (classroom.archived || classroom.isComplete || classroom.nextBatchReady) return;
    const plan = classroom.plan ?? await makePlan(this.planInput(classroom.lessons.filter((lesson) => lesson.locked === false), classroom));
    return { subject: classroom.subject.title, goal: classroom.goal, steps: plan.steps };
  }

  private async reserveGeneration(sessionId: string) {
    const now = this.clock().getTime();
    const reserve = (await this.db.run(`
      UPDATE sessions SET last_plan_at = ? WHERE id = ? AND last_plan_at <= ?
    `, now, sessionId, now - 30_000)).changes > 0;
    if (!reserve) {
      throw new HttpException('Wait 30 seconds before asking AI to generate again.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private async savePlan(id: string, plan: StudyPlan, db: DatabaseSession = this.db) {
    await db.run(`
      INSERT INTO study_plans (classroom_id, payload) VALUES (?, ?)
      ON CONFLICT(classroom_id) DO UPDATE SET payload = excluded.payload
    `, id, JSON.stringify(plan));
  }

  async plan(sessionId: string, id: string) {
    const row = await this.activeClassroom(sessionId, id);
    const subject = await this.subject(row);
    const summary = await this.summary(row, subject);
    if (summary.isComplete) throw new BadRequestException('You have completed this course.');
    if (summary.nextBatchReady) throw new ConflictException('Unlock the next lesson to generate a study plan.');
    if (this.planner) await this.reserveGeneration(sessionId);
    const plan = await makePlan(this.planInput(subject.lessons, summary), this.planner);
    await this.db.transaction(async (tx) => {
      const current = await this.activeClassroom(sessionId, id, tx);
      const progress = await this.summary(current, undefined, tx);
      if (current.goal !== row.goal || current.daily_minutes !== row.daily_minutes ||
        progress.completedIds.length !== summary.completedIds.length || progress.totalLessons !== summary.totalLessons || progress.isComplete) {
        throw new ConflictException('This classroom changed. Generate a new study plan.');
      }
      await this.savePlan(id, plan, tx);
    });
    return plan;
  }

  async dashboard(sessionId: string) {
    const completions = await this.db.all(`
      SELECT classroom_id, completed_at FROM completions JOIN classrooms ON classrooms.id = completions.classroom_id
      WHERE classrooms.session_id = ?
    `, sessionId);
    const passes = await this.db.all(`
      SELECT MIN(attempted_at) AS first_pass FROM quiz_attempts
      JOIN classrooms ON classrooms.id = quiz_attempts.classroom_id
      WHERE classrooms.session_id = ? AND score >= ?
      GROUP BY classroom_id
    `, sessionId, PASS_SCORE);
    const attempts = await this.db.all(`
      WITH ranked_attempts AS (
        SELECT classroom_id, attempted_at, score,
          COUNT(*) OVER (PARTITION BY classroom_id) AS total,
          ROW_NUMBER() OVER (PARTITION BY classroom_id ORDER BY attempted_at DESC, quiz_attempts.id DESC) AS recency
        FROM quiz_attempts JOIN classrooms ON classrooms.id = quiz_attempts.classroom_id
        WHERE classrooms.session_id = ?
      )
      SELECT classroom_id, attempted_at, score, total - recency + 1 AS attempt
      FROM ranked_attempts WHERE recency <= 10 ORDER BY classroom_id, attempt
    `, sessionId);
    const days = activityDays(this.clock(), completions.map(({ completed_at }) => String(completed_at)),
      passes.map(({ first_pass }) => String(first_pass)));
    return {
      classrooms: (await this.list(sessionId)).map((classroom) => {
        const completionDates = completions.filter(({ classroom_id }) => classroom_id === classroom.id)
          .map(({ completed_at }) => indiaDay(new Date(String(completed_at))));
        let completed = 0;
        const dailyCounts = new Map<string, number>();
        for (const date of completionDates) {
          if (date < days[0].date) completed += 1;
          else dailyCounts.set(date, (dailyCounts.get(date) ?? 0) + 1);
        }
        return {
          ...classroom,
          lessonProgress: days.map(({ date }) => {
            const completedOnDay = dailyCounts.get(date) ?? 0;
            completed += completedOnDay;
            return { date, completed, completedOnDay };
          }),
          quizMarks: attempts.filter(({ classroom_id }) => classroom_id === classroom.id)
            .map(({ attempt, score, attempted_at }) => ({
              attempt: Number(attempt), score: Number(score), date: indiaDay(new Date(String(attempted_at))),
            })),
        };
      }),
      days,
      quizPassMark: PASS_SCORE,
    };
  }

  async diaryMonth(sessionId: string, month: string) {
    return (await this.db.all(`
      SELECT day, COUNT(*) AS count FROM diary_entries
      WHERE session_id = ? AND day BETWEEN ? AND ? GROUP BY day ORDER BY day
    `, sessionId, `${month}-01`, `${month}-31`)).map(({ day, count }) => ({ day: String(day), count: Number(count) }));
  }

  async diaryEntries(sessionId: string, month: string) {
    return (await this.db.all(`
      SELECT id, day, title, substr(note, 1, 120) AS preview FROM diary_entries
      WHERE session_id = ? AND day BETWEEN ? AND ? ORDER BY day DESC, created_at DESC, ${this.db.insertionOrder} DESC
    `, sessionId, `${month}-01`, `${month}-31`)).map(({ id, day, title, preview }) => ({
      id: String(id), day: String(day),
      title: typeof title === 'string' ? title : String(preview).trim().replace(/\s+/g, ' ').slice(0, 80),
    }));
  }

  async diaryDay(sessionId: string, day: string) {
    return (await this.db.all(`
      SELECT entry.id, entry.title, entry.note, entry.format, reminder.reminder_time, reminder.sent_at FROM diary_entries AS entry
      LEFT JOIN diary_reminders AS reminder ON reminder.note_id = entry.id
      WHERE entry.session_id = ? AND entry.day = ? ORDER BY entry.created_at, entry.${this.db.insertionOrder}
    `, sessionId, day)).map(({ id, title, note, format, reminder_time, sent_at }) => ({
      id: String(id), ...(typeof title === 'string' ? { title } : {}),
      ...(typeof format === 'string' ? { format: JSON.parse(format) } : {}),
      note: String(note), reminderTime: typeof reminder_time === 'string' ? reminder_time : null,
      reminderSent: sent_at !== null,
    }));
  }

  async addDiaryNote(sessionId: string, day: string, { note, title, format }: { note: string; title?: string; format?: object[] }) {
    await this.db.run('INSERT INTO diary_entries (id, session_id, day, title, note, format, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', randomUUID(), sessionId, day, title || null, note, format ? JSON.stringify(format) : null, this.clock().toISOString());
    return this.diaryDay(sessionId, day);
  }

  async updateDiaryNote(sessionId: string, day: string, id: string, { note, title, format }: { note: string; title?: string; format?: object[] }) {
    const { changes } = await this.db.run(`
      UPDATE diary_entries SET note = ?, format = ?, title = CASE WHEN CAST(? AS TEXT) IS NULL THEN title ELSE NULLIF(?, '') END
      WHERE id = ? AND session_id = ? AND day = ?
    `, note, format ? JSON.stringify(format) : null, title ?? null, title ?? null, id, sessionId, day);
    if (!changes) throw new NotFoundException('Diary note not found.');
    return this.diaryDay(sessionId, day);
  }
}
