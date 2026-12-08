import { BadRequestException, ConflictException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { activityDays, indiaDay } from './database';
import { subjects, subjectSummary } from './curriculum';
import { makePlan, type PlanInput, type Planner, type StudyPlan } from './planner';

export interface ClassroomRow {
  id: string;
  subject_id: string;
  goal: string;
  daily_minutes: number;
  archived: number;
}
type ClassroomSettings = { goal: string; dailyMinutes: number };

const classroomSelect = `
  SELECT c.*, a.classroom_id IS NOT NULL AS archived FROM classrooms c
  LEFT JOIN archived_classrooms a ON a.classroom_id = c.id
`;
export const PASS_SCORE = 2;

export class Learning {
  constructor(private db: DatabaseSync, private planner?: Planner, private clock = () => new Date()) {}

  health() {
    this.db.prepare('SELECT 1').get();
    return { status: 'ok' };
  }

  session(candidate?: string) {
    if (candidate && /^[\da-f-]{36}$/.test(candidate) && this.db.prepare(`
      SELECT 1 FROM sessions WHERE id = ? AND NOT EXISTS (SELECT 1 FROM accounts WHERE session_id = sessions.id)
    `).get(candidate)) {
      return candidate;
    }
    const id = randomUUID();
    this.db.prepare('INSERT INTO sessions (id) VALUES (?)').run(id);
    return id;
  }

  subject(id: string) {
    const subject = subjects.find((entry) => entry.id === id);
    if (!subject) throw new NotFoundException('Subject not found.');
    return subject;
  }

  create(sessionId: string, input: ClassroomSettings & { subjectId: string }) {
    this.subject(input.subjectId);
    this.db.prepare(`
      INSERT INTO classrooms (id, session_id, subject_id, goal, daily_minutes, created_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(session_id, subject_id) DO NOTHING
    `).run(randomUUID(), sessionId, input.subjectId, input.goal, input.dailyMinutes, this.clock().toISOString());
    const row = this.db.prepare(`${classroomSelect} WHERE c.session_id = ? AND c.subject_id = ?`)
      .get(sessionId, input.subjectId) as unknown as ClassroomRow;
    return this.summary(row);
  }

  list(sessionId: string) {
    return (this.db.prepare(`${classroomSelect} WHERE c.session_id = ? ORDER BY c.created_at DESC, c.rowid DESC`)
      .all(sessionId) as unknown as ClassroomRow[]).map((row) => this.summary(row));
  }

  classroom(sessionId: string, id: string) {
    const row = this.db.prepare(`${classroomSelect} WHERE c.id = ? AND c.session_id = ?`).get(id, sessionId);
    if (!row) throw new NotFoundException('Classroom not found.');
    return row as unknown as ClassroomRow;
  }

  private activeClassroom(sessionId: string, id: string) {
    const row = this.classroom(sessionId, id);
    if (row.archived) throw new ConflictException('Restore this classroom to continue studying.');
    return row;
  }

  summary(row: ClassroomRow) {
    const subject = this.subject(row.subject_id);
    const completed = this.db.prepare('SELECT lesson_id FROM completions WHERE classroom_id = ?').all(row.id);
    const completedIds = completed.map(({ lesson_id }) => String(lesson_id));
    const score = this.db.prepare('SELECT MAX(score) AS best FROM quiz_attempts WHERE classroom_id = ?').get(row.id);
    const bestScore = typeof score?.best === 'number' ? score.best : null;
    const nextLessonId = subject.lessons.find(({ id }) => !completedIds.includes(id))?.id ?? null;
    return {
      id: row.id, subject: subjectSummary(subject), goal: row.goal, dailyMinutes: row.daily_minutes,
      archived: Boolean(row.archived),
      completedIds, totalLessons: subject.lessons.length, bestScore, nextLessonId,
      isComplete: nextLessonId === null && bestScore !== null && bestScore >= PASS_SCORE,
    };
  }

  updateSettings(sessionId: string, id: string, settings: ClassroomSettings) {
    this.activeClassroom(sessionId, id);
    this.db.prepare('UPDATE classrooms SET goal = ?, daily_minutes = ? WHERE id = ?')
      .run(settings.goal, settings.dailyMinutes, id);
    return this.detail(sessionId, id);
  }

  setArchived(sessionId: string, id: string, archived: boolean) {
    this.classroom(sessionId, id);
    if (archived) {
      this.db.prepare('INSERT INTO archived_classrooms (classroom_id) VALUES (?) ON CONFLICT DO NOTHING').run(id);
    } else {
      this.db.prepare('DELETE FROM archived_classrooms WHERE classroom_id = ?').run(id);
    }
    return this.detail(sessionId, id);
  }

  detail(sessionId: string, id: string) {
    const row = this.classroom(sessionId, id);
    const summary = this.summary(row);
    const subject = this.subject(row.subject_id);
    const saved = this.db.prepare('SELECT payload FROM study_plans WHERE classroom_id = ?').get(id);
    const plan = typeof saved?.payload === 'string' ? JSON.parse(saved.payload) as StudyPlan : null;
    const focusId = summary.nextLessonId ?? subject.lessons[0].id;
    return {
      ...summary,
      source: subject.source,
      lessons: subject.lessons.map(({ question, ...lesson }) => ({
        ...lesson, question: { text: question.text, choices: question.choices },
      })),
      plan: plan?.steps[0]?.lessonId === focusId ? plan : null,
    };
  }

  complete(sessionId: string, id: string, lessonId: string) {
    const row = this.activeClassroom(sessionId, id);
    if (!this.subject(row.subject_id).lessons.some((lesson) => lesson.id === lessonId)) {
      throw new NotFoundException('Lesson not found.');
    }
    this.db.prepare(`
      INSERT INTO completions (classroom_id, lesson_id, completed_at) VALUES (?, ?, ?)
      ON CONFLICT(classroom_id, lesson_id) DO NOTHING
    `).run(id, lessonId, this.clock().toISOString());
    return this.summary(row);
  }

  submitQuiz(sessionId: string, id: string, answers: number[]) {
    const row = this.activeClassroom(sessionId, id);
    const feedback = this.subject(row.subject_id).lessons.map(({ question }, index) => ({
      correct: answers[index] === question.answer,
      correctChoice: question.choices[question.answer],
      explanation: question.explanation,
    }));
    const score = feedback.filter(({ correct }) => correct).length;
    this.db.prepare('INSERT INTO quiz_attempts (classroom_id, score, attempted_at) VALUES (?, ?, ?)')
      .run(id, score, this.clock().toISOString());
    return { score, passed: score >= PASS_SCORE, feedback };
  }

  private planInput(subject: ReturnType<Learning['subject']>, summary: ReturnType<Learning['summary']>): PlanInput {
    return {
      subject: subject.title, goal: summary.goal, dailyMinutes: summary.dailyMinutes,
      lessons: subject.lessons.map(({ id, title, practice }) => ({ id, title, practice, completed: summary.completedIds.includes(id) })),
      focusId: summary.nextLessonId ?? subject.lessons[0].id, quizReview: summary.nextLessonId === null,
    };
  }

  async reminderPlan(sessionId: string, id: string) {
    const classroom = this.detail(sessionId, id);
    if (classroom.archived || classroom.isComplete) return;
    const plan = classroom.plan ?? await makePlan(this.planInput(this.subject(classroom.subject.id), classroom));
    return { subject: classroom.subject.title, goal: classroom.goal, steps: plan.steps };
  }

  async plan(sessionId: string, id: string) {
    const row = this.activeClassroom(sessionId, id);
    const summary = this.summary(row);
    if (summary.isComplete) throw new BadRequestException('You have completed this course.');
    const subject = this.subject(row.subject_id);
    const now = this.clock().getTime();
    const reserve = this.planner && this.db.prepare(`
      UPDATE sessions SET last_plan_at = ? WHERE id = ? AND last_plan_at <= ?
    `).run(now, sessionId, now - 30_000).changes > 0;
    if (this.planner && !reserve) {
      throw new HttpException('Wait 30 seconds before generating another study plan.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const plan = await makePlan(this.planInput(subject, summary), this.planner);
    const current = this.activeClassroom(sessionId, id);
    const progress = this.summary(current);
    if (current.goal !== row.goal || current.daily_minutes !== row.daily_minutes ||
      progress.completedIds.length !== summary.completedIds.length || progress.isComplete) {
      throw new ConflictException('This classroom changed. Generate a new study plan.');
    }
    this.db.prepare(`
      INSERT INTO study_plans (classroom_id, payload) VALUES (?, ?)
      ON CONFLICT(classroom_id) DO UPDATE SET payload = excluded.payload
    `).run(id, JSON.stringify(plan));
    return plan;
  }

  dashboard(sessionId: string) {
    const completions = this.db.prepare(`
      SELECT classroom_id, completed_at FROM completions JOIN classrooms ON classrooms.id = completions.classroom_id
      WHERE classrooms.session_id = ?
    `).all(sessionId);
    const passes = this.db.prepare(`
      SELECT MIN(attempted_at) AS first_pass FROM quiz_attempts
      JOIN classrooms ON classrooms.id = quiz_attempts.classroom_id
      WHERE classrooms.session_id = ? AND score >= ?
      GROUP BY classroom_id
    `).all(sessionId, PASS_SCORE);
    const attempts = this.db.prepare(`
      WITH ranked_attempts AS (
        SELECT classroom_id, attempted_at, score,
          COUNT(*) OVER (PARTITION BY classroom_id) AS total,
          ROW_NUMBER() OVER (PARTITION BY classroom_id ORDER BY attempted_at DESC, quiz_attempts.id DESC) AS recency
        FROM quiz_attempts JOIN classrooms ON classrooms.id = quiz_attempts.classroom_id
        WHERE classrooms.session_id = ?
      )
      SELECT classroom_id, attempted_at, score, total - recency + 1 AS attempt
      FROM ranked_attempts WHERE recency <= 10 ORDER BY classroom_id, attempt
    `).all(sessionId);
    const days = activityDays(this.clock(), completions.map(({ completed_at }) => String(completed_at)),
      passes.map(({ first_pass }) => String(first_pass)));
    return {
      classrooms: this.list(sessionId).map((classroom) => {
        const completionDates = completions.filter(({ classroom_id }) => classroom_id === classroom.id)
          .map(({ completed_at }) => indiaDay(new Date(String(completed_at))));
        return {
          ...classroom,
          lessonProgress: days.map(({ date }) => ({
            date, completed: completionDates.filter((completed) => completed <= date).length,
          })),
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

  diaryMonth(sessionId: string, month: string) {
    return this.db.prepare(`
      SELECT day, COUNT(*) AS count FROM diary_entries
      WHERE session_id = ? AND day BETWEEN ? AND ? GROUP BY day ORDER BY day
    `).all(sessionId, `${month}-01`, `${month}-31`).map(({ day, count }) => ({ day: String(day), count: Number(count) }));
  }

  diaryDay(sessionId: string, day: string) {
    return this.db.prepare(`
      SELECT id, note FROM diary_entries WHERE session_id = ? AND day = ? ORDER BY created_at, rowid
    `).all(sessionId, day).map(({ id, note }) => ({ id: String(id), note: String(note) }));
  }

  addDiaryNote(sessionId: string, day: string, note: string) {
    this.db.prepare('INSERT INTO diary_entries (id, session_id, day, note, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(randomUUID(), sessionId, day, note, this.clock().toISOString());
    return this.diaryDay(sessionId, day);
  }

  updateDiaryNote(sessionId: string, day: string, id: string, note: string) {
    const { changes } = this.db.prepare('UPDATE diary_entries SET note = ? WHERE id = ? AND session_id = ? AND day = ?')
      .run(note, id, sessionId, day);
    if (!changes) throw new NotFoundException('Diary note not found.');
    return this.diaryDay(sessionId, day);
  }
}
