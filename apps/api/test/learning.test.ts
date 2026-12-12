import type { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { serverAI, type StudyAI } from '../src/ai';
import { subjects } from '../src/curriculum';
import { activityDays } from '../src/database';
import { createPlanner, type PlanInput, type Planner } from '../src/planner';

let app: INestApplication | undefined;
let temp: string | undefined;

async function start(planner?: Planner, databasePath = ':memory:', clock?: () => Date, studyAI?: StudyAI) {
  app = await createApp({ quiet: true, databasePath, planner, clock, studyAI });
  return request(app.getHttpServer());
}

afterEach(async () => {
  await app?.close();
  app = undefined;
  if (temp) rmSync(temp, { recursive: true, force: true });
  temp = undefined;
});

async function createPython(server: Awaited<ReturnType<typeof start>>) {
  const response = await server.post('/api/classrooms')
    .send({ subjectId: 'python', goal: 'Learn simple automation', dailyMinutes: 30 }).expect(201);
  return { id: response.body.id as string, cookie: String(response.headers['set-cookie'][0]).split(';')[0] };
}

async function signUp(server: Awaited<ReturnType<typeof start>>, guestCookie?: string, email = 'learner@example.test') {
  const signup = server.post('/api/auth/signup');
  if (guestCookie) signup.set('Cookie', guestCookie);
  const response = await signup.send({ email, password: 'learnmate-test-password' }).expect(201);
  return String(response.headers['set-cookie'][0]).split(';')[0];
}

describe('curriculum and learning API', () => {
  it('serves ten courses with three lessons and one valid quiz question per lesson', async () => {
    const server = await start();
    const catalog = await server.get('/api/subjects').expect(200);
    expect(catalog.body.map(({ title }: { title: string }) => title)).toEqual([
      'Python', 'Java', 'HTML', 'CSS', 'JavaScript', 'DSA', 'Aptitude',
      'TNPSC Group IV', 'TNPSC Group II', 'TNPSC Group IIA',
    ]);
    expect(subjects.flatMap(({ lessons }) => lessons)).toHaveLength(30);
    const { id, cookie } = await createPython(server);
    const detail = await server.get(`/api/classrooms/${id}`).set('Cookie', cookie).expect(200);
    expect(detail.body.lessons[0]).toMatchObject({ id: 'python-1', locked: false, explanation: expect.any(String) });
    expect(detail.body.lessons[1]).toEqual({ id: 'python-2', title: 'Conditions and loops', locked: true });
    expect(detail.body.quiz.map(({ question }: { question: object }) => Object.keys(question).sort()))
      .toEqual(Array.from({ length: 3 }, () => ['choices', 'text']));
    const classroom = `/api/classrooms/${id}`;
    const complete = (number: number) => server.put(`${classroom}/lessons/python-${number}/completion`)
      .set('Cookie', cookie).send({});
    await complete(2).expect(409);
    await complete(1).expect(200);
    const updated = await server.get(classroom).set('Cookie', cookie).expect(200);
    expect(updated.body.lessons[1]).toMatchObject({ locked: false, explanation: expect.any(String) });
    expect(updated.body.lessons[2]).toMatchObject({ locked: true });
  });

  it('can open, complete lessons, and pass a quiz in every starter subject', async () => {
    const server = await start(undefined, ':memory:', () => new Date('2026-12-06T12:00:00Z'));
    const cookie = await signUp(server);
    for (const subject of subjects) {
      const response = await server.post('/api/classrooms').set('Cookie', cookie)
        .send({ subjectId: subject.id, goal: 'Study the basics', dailyMinutes: 15 }).expect(201);
      const classroom = `/api/classrooms/${response.body.id}`;
      for (const lesson of subject.lessons) {
        await server.put(`${classroom}/lessons/${lesson.id}/completion`).set('Cookie', cookie).send({}).expect(200);
      }
      const quiz = await server.post(`${classroom}/quiz-attempts`).set('Cookie', cookie)
        .send({ answers: subject.lessons.map(({ question }) => question.answer) }).expect(200);
      expect(quiz.body).toMatchObject({ score: 3, passed: true });
    }
    const final = (await server.get('/api/dashboard').set('Cookie', cookie).expect(200)).body;
    expect(final.classrooms).toHaveLength(10);
    expect(final.classrooms.every((classroom: { isComplete: boolean }) => classroom.isComplete)).toBe(true);
    expect(final.days.at(-1)).toMatchObject({ lessons: 30, quizzes: 10 });
  });

  it('scopes data to a browser session and rejects malformed and cross-site writes', async () => {
    const server = await start();
    const { id, cookie } = await createPython(server);
    const classroom = `/api/classrooms/${id}`;
    await server.get(classroom).expect(404);
    await server.put(`${classroom}/lessons/python-1/completion`).send({}).expect(404);
    await server.put(`${classroom}/lessons/java-1/completion`).set('Cookie', cookie).send({}).expect(404);
    await server.put(`${classroom}/lessons/python-1/completion`).set('Cookie', cookie)
      .set('Sec-Fetch-Site', 'cross-site').send({}).expect(403);
    await server.post(`${classroom}/quiz-attempts`).set('Cookie', cookie).send({ answers: [0, 1, 3] }).expect(400);
    await server.post('/api/classrooms').send({ subjectId: 'python', goal: 'A goal', dailyMinutes: 17 }).expect(400);
    const repeat = await server.post('/api/classrooms').set('Cookie', cookie)
      .send({ subjectId: 'python', goal: 'Another goal', dailyMinutes: 15 }).expect(201);
    expect(repeat.body.id).toBe(id);
  });

  it('persists progress and counts only the first completion and pass across India-time midnight', async () => {
    temp = mkdtempSync(join(tmpdir(), 'learnmate-test-'));
    const path = join(temp, 'test.sqlite');
    let now = new Date('2026-12-06T18:29:00Z');
    const clock = () => now;
    const server = await start(undefined, path, clock);
    const { id, cookie: guestCookie } = await createPython(server);
    const cookie = await signUp(server, guestCookie);
    const classroom = `/api/classrooms/${id}`;
    const complete = () => server.put(`${classroom}/lessons/python-1/completion`).set('Cookie', cookie).send({});
    const quiz = (answers: number[]) => server.post(`${classroom}/quiz-attempts`).set('Cookie', cookie).send({ answers });

    await complete().expect(200);
    expect((await quiz([0, 0, 1]).expect(200)).body.passed).toBe(false);
    expect((await quiz([1, 2, 1]).expect(200)).body).toMatchObject({ score: 2, passed: true });
    now = new Date('2026-12-06T18:31:00Z');
    await complete().expect(200);
    await quiz([1, 2, 0]).expect(200);
    await server.post(`${classroom}/study-plan`).set('Cookie', cookie).send({}).expect(200);
    await app!.close();
    app = undefined;

    const previousSchema = new DatabaseSync(path);
    previousSchema.exec(`
      DROP TRIGGER clear_plan_on_settings_change;
      DROP TRIGGER clear_plan_on_completion;
      DROP TABLE archived_classrooms;
      DROP TABLE diary_entries;
    `);
    previousSchema.close();

    const restarted = await start(undefined, path, clock);
    const dashboard = (await restarted.get('/api/dashboard').set('Cookie', cookie).expect(200)).body;
    expect(dashboard.days).toHaveLength(7);
    expect(dashboard.days.slice(-2)).toEqual([
      { date: '2026-12-06', lessons: 1, quizzes: 1 },
      { date: '2026-12-07', lessons: 0, quizzes: 0 },
    ]);
    expect(dashboard.classrooms[0]).toMatchObject({ archived: false, completedIds: ['python-1'], bestScore: 3, nextLessonId: 'python-2' });
    expect(dashboard.classrooms[0].lessonProgress.slice(-2)).toEqual([
      { date: '2026-12-06', completed: 1 }, { date: '2026-12-07', completed: 1 },
    ]);
    expect(dashboard.classrooms[0].quizMarks).toEqual([
      { date: '2026-12-06', attempt: 1, score: 0 },
      { date: '2026-12-06', attempt: 2, score: 2 },
      { date: '2026-12-07', attempt: 3, score: 3 },
    ]);
    const detail = await restarted.get(classroom).set('Cookie', cookie).expect(200);
    expect(detail.body.plan).toMatchObject({ source: 'built-in', steps: [{ lessonId: 'python-2' }, { lessonId: 'python-2' }, { lessonId: 'python-2' }] });
    await restarted.post('/api/diary/2026-12-07').set('Cookie', cookie).send({ note: 'First note after the upgrade.' }).expect(201);
  });

  it('returns seven calendar dates across an India-time year boundary', () => {
    const days = activityDays(new Date('2026-12-31T18:31:00Z'), [], []);
    expect(days[0].date).toBe('2026-12-26');
    expect(days.at(-1)?.date).toBe('2027-01-01');
  });
});

describe('study diary', () => {
  it('keeps multiple notes by date and browser session, including after a restart', async () => {
    temp = mkdtempSync(join(tmpdir(), 'learnmate-diary-'));
    const path = join(temp, 'test.sqlite');
    const clock = () => new Date('2026-12-08T12:00:00Z');
    const server = await start(undefined, path, clock);
    const empty = await server.get('/api/diary?month=2026-12').expect(200);
    expect(empty.headers['cache-control']).toBe('private, no-store');
    expect(empty.body).toEqual([]);
    const cookie = String(empty.headers['set-cookie'][0]).split(';')[0];
    const day = '/api/diary/2026-12-08';
    const first = await server.post(day).set('Cookie', cookie)
      .send({ note: 'Finished the first Java lesson.\nதமிழில் குறிப்புகள்.' }).expect(201);
    const id = first.body[0].id;
    const second = await server.post(day).set('Cookie', cookie).send({ note: 'Practised printing numbers.' }).expect(201);
    expect(second.body.map(({ note }: { note: string }) => note)).toEqual([
      'Finished the first Java lesson.\nதமிழில் குறிப்புகள்.', 'Practised printing numbers.',
    ]);
    await server.post('/api/diary/2026-11-30').set('Cookie', cookie).send({ note: 'Wrote a November entry.' }).expect(201);
    const month = await server.get('/api/diary?month=2026-12').set('Cookie', cookie).expect(200);
    expect(month.body).toEqual([{ day: '2026-12-08', count: 2 }]);
    expect((await server.get('/api/diary?month=2026-12').expect(200)).body).toEqual([]);
    expect((await server.get(day).expect(200)).body).toEqual([]);
    await server.put(`${day}/${id}`).send({ note: 'Another browser cannot change this.' }).expect(404);
    await server.put(`/api/diary/2026-12-09/${id}`).set('Cookie', cookie).send({ note: 'Wrong date.' }).expect(404);
    const edit = await server.put(`${day}/${id}`).set('Cookie', cookie).send({ note: 'Finished chapter one in Java.' }).expect(200);
    expect(edit.body[0]).toEqual({ id, note: 'Finished chapter one in Java.' });
    await app!.close();
    app = undefined;

    const restarted = await start(undefined, path, clock);
    expect((await restarted.get(day).set('Cookie', cookie).expect(200)).body).toEqual(edit.body);
    expect((await restarted.get('/api/diary?month=2026-11').set('Cookie', cookie).expect(200)).body)
      .toEqual([{ day: '2026-11-30', count: 1 }]);
    expect((await restarted.get('/api/diary?month=2026-12').set('Cookie', cookie).expect(200)).body).toEqual(month.body);
  });

  it('validates calendar dates and rejects empty and oversized notes', async () => {
    const server = await start();
    await server.get('/api/diary?month=2026-13').expect(400);
    await server.get('/api/diary/2026-02-29').expect(400);
    await server.get('/api/diary/2028-02-29').expect(200);
    await server.post('/api/diary/2026-12-08').send({ note: '   \n ' }).expect(400);
    await server.post('/api/diary/2026-12-08').send({ note: 'a'.repeat(4001) }).expect(400);
    await server.post('/api/diary/2026-12-08').set('Sec-Fetch-Site', 'cross-site').send({ note: 'Blocked.' }).expect(403);
  });
});

it('reports cumulative lesson progress and recent marks by subject and browser session', async () => {
  let now = new Date('2026-11-29T10:00:00Z');
  const server = await start(undefined, ':memory:', () => now);
  const python = await createPython(server);
  const cookie = await signUp(server, python.cookie);
  const otherBrowser = await createPython(server);
  const java = await server.post('/api/classrooms').set('Cookie', cookie)
    .send({ subjectId: 'java', goal: 'Learn Java classes', dailyMinutes: 15 }).expect(201);
  const classroom = `/api/classrooms/${python.id}`;
  await server.put(`${classroom}/lessons/python-1/completion`).set('Cookie', cookie).send({}).expect(200);
  now = new Date('2026-12-08T10:00:00Z');
  await server.put(`${classroom}/lessons/python-2/completion`).set('Cookie', cookie).send({}).expect(200);

  const answersByScore = [[0, 0, 1], [1, 0, 1], [1, 2, 1], [1, 2, 0]];
  for (let attempt = 1; attempt <= 12; attempt++) {
    await server.post(`${classroom}/quiz-attempts`).set('Cookie', cookie)
      .send({ answers: answersByScore[attempt % 4] }).expect(200);
  }
  await server.post(`/api/classrooms/${otherBrowser.id}/quiz-attempts`).set('Cookie', otherBrowser.cookie)
    .send({ answers: answersByScore[3] }).expect(200);

  const dashboard = (await server.get('/api/dashboard').set('Cookie', cookie).expect(200)).body;
  expect(dashboard.quizPassMark).toBe(2);
  expect(dashboard.classrooms).toHaveLength(2);
  const pythonData = dashboard.classrooms.find(({ id }: { id: string }) => id === python.id);
  expect(pythonData.lessonProgress).toHaveLength(7);
  expect(pythonData.lessonProgress[0]).toEqual({ date: '2026-12-02', completed: 1 });
  expect(pythonData.lessonProgress.at(-1)).toEqual({ date: '2026-12-08', completed: 2 });
  expect(pythonData.quizMarks).toEqual(Array.from({ length: 10 }, (_, index) => ({
    date: '2026-12-08', attempt: index + 3, score: (index + 3) % 4,
  })));
  const javaData = dashboard.classrooms.find(({ id }: { id: string }) => id === java.body.id);
  expect(javaData.quizMarks).toEqual([]);
  expect(javaData.lessonProgress.at(-1)).toEqual({ date: '2026-12-08', completed: 0 });
  expect(dashboard.days.at(-1)).toMatchObject({ lessons: 1, quizzes: 1 });
});

describe('classroom settings and archive', () => {
  it('invalidates the old plan only when settings or progress change', async () => {
    const server = await start();
    const { id, cookie } = await createPython(server);
    const classroom = `/api/classrooms/${id}`;
    const current = (await server.post(`${classroom}/study-plan`).set('Cookie', cookie).send({}).expect(200)).body;
    const change = { goal: 'Practice Python loops', dailyMinutes: 15 };
    await server.put(`${classroom}/settings`).send(change).expect(404);
    await server.put(`${classroom}/settings`).set('Cookie', cookie).send({ ...change, dailyMinutes: 20 }).expect(400);
    const same = await server.put(`${classroom}/settings`).set('Cookie', cookie)
      .send({ goal: 'Learn simple automation', dailyMinutes: 30 }).expect(200);
    expect(same.body.plan).toEqual(current);
    const updated = await server.put(`${classroom}/settings`).set('Cookie', cookie).send(change).expect(200);
    expect(updated.body).toMatchObject({ ...change, plan: null });
    await server.post(`${classroom}/study-plan`).set('Cookie', cookie).send({}).expect(200);
    const complete = () => server.put(`${classroom}/lessons/python-1/completion`).set('Cookie', cookie).send({}).expect(200);
    await complete();
    const afterCompletion = await server.get(classroom).set('Cookie', cookie).expect(200);
    expect(afterCompletion.body).toMatchObject({ completedIds: ['python-1'], nextLessonId: 'python-2', plan: null });
    const next = (await server.post(`${classroom}/study-plan`).set('Cookie', cookie).send({}).expect(200)).body;
    expect(next.steps.map(({ lessonId }: { lessonId: string }) => lessonId)).toEqual(['python-2', 'python-2', 'python-2']);
    expect(next.steps.map(({ minutes }: { minutes: number }) => minutes)).toEqual([5, 5, 5]);
    await complete();
    expect((await server.get(classroom).set('Cookie', cookie).expect(200)).body.plan).toEqual(next);
  });

  it('archives and restores a classroom across restarts without losing study history', async () => {
    temp = mkdtempSync(join(tmpdir(), 'learnmate-archive-'));
    const path = join(temp, 'test.sqlite');
    const clock = () => new Date('2026-12-08T12:00:00Z');
    const server = await start(undefined, path, clock);
    const { id, cookie: guestCookie } = await createPython(server);
    const cookie = await signUp(server, guestCookie);
    const classroom = `/api/classrooms/${id}`;
    await server.put(`${classroom}/lessons/python-1/completion`).set('Cookie', cookie).send({}).expect(200);
    await server.post(`${classroom}/quiz-attempts`).set('Cookie', cookie).send({ answers: [1, 2, 0] }).expect(200);
    const plan = (await server.post(`${classroom}/study-plan`).set('Cookie', cookie).send({}).expect(200)).body;
    await server.put(`${classroom}/archive`).send({ archived: true }).expect(404);
    await server.put(`${classroom}/archive`).set('Cookie', cookie).send({ archived: 'true' }).expect(400);
    const archive = () => server.put(`${classroom}/archive`).set('Cookie', cookie).send({ archived: true }).expect(200);
    await archive();
    const repeated = await archive();
    expect(repeated.body).toMatchObject({ archived: true, completedIds: ['python-1'], bestScore: 3, plan });
    await server.put(`${classroom}/settings`).set('Cookie', cookie).send({ goal: 'Practice more', dailyMinutes: 15 }).expect(409);
    await server.put(`${classroom}/lessons/python-2/completion`).set('Cookie', cookie).send({}).expect(409);
    await server.post(`${classroom}/quiz-attempts`).set('Cookie', cookie).send({ answers: [1, 2, 0] }).expect(409);
    await server.post(`${classroom}/study-plan`).set('Cookie', cookie).send({}).expect(409);
    await app!.close();
    app = undefined;

    const restarted = await start(undefined, path, clock);
    const dashboard = await restarted.get('/api/dashboard').set('Cookie', cookie).expect(200);
    expect(dashboard.body.classrooms).toMatchObject([{ id, archived: true, completedIds: ['python-1'], bestScore: 3 }]);
    expect(dashboard.body.days.at(-1)).toMatchObject({ lessons: 1, quizzes: 1 });
    const restored = await restarted.put(`${classroom}/archive`).set('Cookie', cookie).send({ archived: false }).expect(200);
    expect(restored.body).toMatchObject({ archived: false, completedIds: ['python-1'], bestScore: 3, plan });
    await restarted.put(`${classroom}/lessons/python-2/completion`).set('Cookie', cookie).send({}).expect(200);
  });
});

function plannerSteps(input: PlanInput, lessonId = input.focusId, minutes = 10) {
  return {
    steps: [
      { lessonId, task: 'Review the example.', minutes },
      { lessonId, task: 'Try the practice activity.', minutes },
    ],
  };
}

const customInput = { title: 'Digital photography', goal: 'Learn to photograph moving subjects', dailyMinutes: 15 };
const legacyOutline = {
  description: 'Learn how exposure, motion, and practice influence your photographs.',
  lessons: [
    {
      title: 'Aperture and exposure',
      explanation: 'A wider aperture lets in more light when other settings stay fixed.',
      example: 'Compare a photo at f/2.8 with one at f/8 using the same shutter speed and ISO.',
      practice: 'Take two photos with different apertures and compare their brightness.',
      question: { text: 'Which aperture is wider?', choices: ['f/8', 'f/2.8', 'f/16'], answer: 1, explanation: 'Lower f-numbers mean wider apertures.' },
    },
    {
      title: 'Shutter speed and movement',
      explanation: 'A short exposure can reduce motion blur.',
      example: 'Compare moving feet at 1/500 second and 1/30 second.',
      practice: 'Test two shutter speeds on a moving object.',
      question: { text: 'Which exposure is shortest?', choices: ['1/30 s', '1/60 s', '1/500 s'], answer: 2, explanation: 'One five-hundredth of a second is shortest.' },
    },
    {
      title: 'Review a series of photos',
      explanation: 'Comparing a series helps you see how settings changed the result.',
      example: 'Sort three photos by how clearly the subject is shown.',
      practice: 'Pick one photo and explain which settings helped.',
      question: { text: 'What helps you compare the effect of one setting?', choices: ['Change only that setting', 'Change every setting', 'Discard the photos'], answer: 0, explanation: 'Holding other settings steady isolates the effect.' },
    },
  ],
  firstSession: ['Read the aperture explanation.', 'Compare photos at two apertures.', 'Recall which aperture lets in more light.'],
};
const modules = [
  { title: 'Camera foundations', outcome: 'Control basic exposure.', lessons: legacyOutline.lessons.map(({ question, ...lesson }) => lesson) },
  ...[
    { title: 'Core techniques', lessonTitles: ['Tracking focus', 'Panning', 'Timing a burst'] },
    { title: 'Field practice', lessonTitles: ['Reading light', 'Composing motion', 'Choosing a viewpoint'] },
    { title: 'Independent photo series', lessonTitles: ['Planning a shoot', 'Editing the series', 'Presenting the portfolio'] },
  ].map(({ title, lessonTitles }) => ({
    title, outcome: `Apply ${title.toLowerCase()} to a moving subject.`,
    lessons: lessonTitles.map((lessonTitle) => ({
      title: lessonTitle, explanation: `Learn how ${lessonTitle.toLowerCase()} changes the result.`,
      example: 'Compare two frames of the same moving subject.', practice: 'Capture and compare two photos.',
    })),
  })),
];
const customOutline = {
  description: legacyOutline.description, modules, firstSession: legacyOutline.firstSession,
  quiz: legacyOutline.lessons.map(({ question }, index) => ({ ...question, lessonNumber: [1, 2, 3][index] })),
};
const foundationDraft = {
  description: customOutline.description, firstSession: customOutline.firstSession, modules: modules.slice(0, 2),
};
const applicationDraft = { modules: modules.slice(2), quiz: customOutline.quiz };
const courseDraft = ({ name }: Parameters<StudyAI['generate']>[0]) =>
  name === 'course_foundations' ? foundationDraft : applicationDraft;

describe('OpenRouter Muse Ember', () => {
  it.each([
    { name: 'a valid response', reply: 'valid', status: 200, planSource: 'ai', classroomStatus: 201 },
    { name: 'a rate-limited request', reply: 'limited', status: 429, planSource: 'built-in', classroomStatus: 503 },
    { name: 'a missing model response', reply: 'empty', status: 200, planSource: 'built-in', classroomStatus: 503 },
    { name: 'a rate limit after the first draft', reply: 'late-limit', status: 200, planSource: 'ai', classroomStatus: 503 },
  ])('uses the free route and handles $name', async ({ reply, status, planSource, classroomStatus }) => {
    const openRouter = vi.fn(async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body));
      const input = JSON.parse(payload.messages[1].content) as PlanInput;
      const name = payload.response_format.json_schema.name;
      const output = name === 'study_plan' ? plannerSteps(input) : name === 'course_foundations' ? foundationDraft : applicationDraft;
      if (reply === 'late-limit' && name === 'course_application') {
        return Response.json({ error: { code: 429, message: 'Provider details that should stay private.' } });
      }
      return Response.json(
        { choices: reply === 'valid' || reply === 'late-limit' ? [{ message: { content: JSON.stringify(output) } }] : [] },
        { status },
      );
    });
    vi.stubGlobal('fetch', openRouter);
    try {
      const ai = serverAI({
        OPENROUTER_API_KEY: ' test-openrouter-key ',
        OLLAMA_MODEL: 'test-unused-model',
        OPENAI_API_KEY: 'test-unused-key',
        OPENAI_MODEL: 'test-unused-model',
      });
      const server = await start(undefined, ':memory:', undefined, ai);
      const { id, cookie } = await createPython(server);
      const plan = await server.post(`/api/classrooms/${id}/study-plan`).set('Cookie', cookie).send({}).expect(200);
      expect(plan.body.source).toBe(planSource);

      const account = await signUp(server);
      const outline = await server.post('/api/classrooms/custom').set('Cookie', account)
        .send(customInput).expect(classroomStatus);
      if (classroomStatus === 201) {
        expect(outline.body).toMatchObject({ subject: { title: customInput.title }, plan: { source: 'ai' } });
      } else {
        expect((await server.get('/api/classrooms').set('Cookie', account).expect(200)).body).toEqual([]);
        expect(outline.body.message).toContain(reply === 'late-limit' ? 'applied lessons and final quiz' : 'foundations and core techniques');
        expect(outline.body.message).toContain(reply === 'empty' ? 'incomplete or invalid' : 'credit or rate limit');
        expect(outline.body.message).not.toContain('Provider details');
      }

      const names: string[] = [];
      for (const [url, init] of openRouter.mock.calls) {
        expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
        expect(init.headers).toEqual({ Authorization: 'Bearer test-openrouter-key', 'Content-Type': 'application/json' });
        expect(init.redirect).toBe('error');
        const payload = JSON.parse(String(init.body));
        expect(payload).toMatchObject({
          model: 'meta/muse-ember-1.1:free',
          provider: { require_parameters: true, max_price: { prompt: '0', completion: '0', request: '0' } },
          response_format: { type: 'json_schema', json_schema: { strict: true } },
        });
        expect(payload.models).toBeUndefined();
        names.push(payload.response_format.json_schema.name);
      }
      const followUp = reply === 'limited' ? [] : [reply === 'empty' ? 'course_foundations' : 'course_application'];
      expect(names).toEqual(['study_plan', 'course_foundations', ...followUp]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it.each([
  { setting: undefined, model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
  { setting: ' nvidia/nemotron-3.5-lightning-30b-a3b ', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
])('uses NVIDIA model $model for both drafts and validates fenced JSON', async ({ setting, model }) => {
  const fetchNvidia = vi.fn(async (_url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    const input = JSON.parse(payload.messages[1].content);
    const draft = input.previousLessons.length ? applicationDraft : foundationDraft;
    const content = '```json\n' + JSON.stringify(draft) + '\n```';
    return Response.json({ choices: [{ message: { content } }] });
  });
  vi.stubGlobal('fetch', fetchNvidia);
  try {
    const ai = serverAI({ NVIDIA_API_KEY: ' test-nvidia-key ', NVIDIA_MODEL: setting, OPENROUTER_API_KEY: 'unused-openrouter-key' });
    const server = await start(undefined, ':memory:', undefined, ai);
    const cookie = await signUp(server);
    const result = await server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(201);
    expect(result.body).toMatchObject({ totalLessons: 12, plan: { source: 'ai' } });
    expect(fetchNvidia).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchNvidia.mock.calls) {
      expect(url).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
      expect(init.headers).toEqual({ Authorization: 'Bearer test-nvidia-key', 'Content-Type': 'application/json' });
      const payload = JSON.parse(String(init.body));
      expect(payload.model).toBe(model);
      expect(payload.messages[0].content).toContain('Return only JSON following this schema');
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it('explains a retired NVIDIA endpoint and saves no partial classroom', async () => {
  const fetchNvidia = vi.fn(async () => new Response(null, { status: 410 }));
  vi.stubGlobal('fetch', fetchNvidia);
  try {
    const ai = serverAI({ NVIDIA_API_KEY: 'test-nvidia-key', NVIDIA_MODEL: 'nvidia/nemotron-3-super-120b-a12b' });
    const server = await start(undefined, ':memory:', undefined, ai);
    const cookie = await signUp(server);
    const response = await server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(503);
    expect(response.body.message).toContain('NVIDIA retired this model endpoint. Set NVIDIA_MODEL');
    expect((await server.get('/api/classrooms').set('Cookie', cookie).expect(200)).body).toEqual([]);
    expect(fetchNvidia).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('custom subjects', () => {
  it('expands a legacy course in place and preserves its original lessons and history', async () => {
    temp = mkdtempSync(join(tmpdir(), 'learnmate-expand-'));
    const path = join(temp, 'learnmate.sqlite');
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) =>
      request.name === 'course_foundations' ? { ...foundationDraft, modules: [modules[1]] } : applicationDraft);
    const server = await start(undefined, path, undefined, { provider: 'openrouter', generate });
    const cookie = await signUp(server);
    const other = await signUp(server, undefined, 'other@example.test');
    const id = 'legacy-classroom';
    const db = new DatabaseSync(path);
    try {
      const owner = db.prepare('SELECT session_id FROM accounts WHERE email = ?').get('learner@example.test')!.session_id;
      db.prepare('INSERT INTO classrooms (id, session_id, subject_id, goal, daily_minutes, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, owner, id, customInput.goal, 15, '2026-12-11T10:00:00Z');
      db.prepare('INSERT INTO custom_subjects (classroom_id, session_id, topic_key, payload) VALUES (?, ?, ?, ?)')
        .run(id, owner, 'digital photography', JSON.stringify({
          id, title: customInput.title, category: 'Custom subjects', description: legacyOutline.description, source: null,
          lessons: legacyOutline.lessons.map((lesson, index) => ({ id: `lesson-${index + 1}`, ...lesson })),
        }));
    } finally {
      db.close();
    }
    const url = '/api/classrooms/' + id;
    const complete = (number: number) => server.put(url + `/lessons/lesson-${number}/completion`).set('Cookie', cookie).send({});
    const quiz = () => server.post(url + '/quiz-attempts').set('Cookie', cookie).send({ answers: [1, 2, 0] });
    await complete(1).expect(200);
    await quiz().expect(200);
    await server.post(url + '/expand').set('Cookie', other).send({}).expect(404);
    const expanded = await server.post(url + '/expand').set('Cookie', cookie).send({}).expect(200);
    expect(expanded.body).toMatchObject({
      id, completedIds: ['lesson-1'], nextLessonId: 'lesson-2', totalLessons: 12, bestScore: 3, quizLocked: true,
    });
    expect(expanded.body.lessons[0]).toMatchObject({ title: legacyOutline.lessons[0].title, explanation: legacyOutline.lessons[0].explanation });
    expect(expanded.body.lessons[3]).toEqual({ id: 'lesson-4', title: 'Tracking focus', locked: true });
    for (let lesson = 2; lesson <= 12; lesson++) await complete(lesson).expect(200);
    expect((await server.get(url).set('Cookie', cookie).expect(200)).body).toMatchObject({ bestScore: 3, isComplete: false });
    await quiz().expect(200);
    expect((await server.get(url).set('Cookie', cookie).expect(200)).body.isComplete).toBe(true);
    await server.post(url + '/expand').set('Cookie', cookie).send({}).expect(200);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('creates a private classroom with a saved plan, avoids duplicates, and keeps progress across a restart', async () => {
    temp = mkdtempSync(join(tmpdir(), 'learnmate-custom-'));
    const path = join(temp, 'learnmate.sqlite');
    const generate = vi.fn(async (input: Parameters<StudyAI['generate']>[0]) => courseDraft(input));
    const server = await start(undefined, path, undefined, { provider: 'ollama', generate });
    const cookie = await signUp(server);
    const other = await signUp(server, undefined, 'other@example.test');
    await server.post('/api/classrooms/custom').send(customInput).expect(401);

    const { body: course } = await server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(201);
    const url = '/api/classrooms/' + course.id;
    expect(course).toMatchObject({
      subject: { title: customInput.title, category: 'Custom subjects' }, source: null,
      totalLessons: 12, nextLessonId: 'lesson-1', plan: { source: 'ai' }, quizLocked: true, quiz: [],
    });
    expect(course.modules).toHaveLength(4);
    expect(course.lessons.at(-1)).toEqual({ id: 'lesson-12', title: 'Presenting the portfolio', locked: true });
    await server.put(url + '/lessons/lesson-12/completion').set('Cookie', cookie).send({}).expect(409);
    expect(course.plan.steps).toEqual(customOutline.firstSession.map((task) => ({ task, lessonId: 'lesson-1', minutes: 5 })));
    expect(generate).toHaveBeenNthCalledWith(1, expect.objectContaining({
      name: 'course_foundations', input: { ...customInput, previousLessons: [] }, maxTokens: 2400,
    }));
    expect(generate).toHaveBeenNthCalledWith(2, expect.objectContaining({
      name: 'course_application', input: expect.objectContaining({ previousLessons: expect.arrayContaining([
        expect.objectContaining({ title: 'Aperture and exposure' }),
      ]) }), maxTokens: 2900,
    }));
    const { body: duplicate } = await server.post('/api/classrooms/custom').set('Cookie', cookie)
      .send({ ...customInput, title: 'DIGITAL   Photography', goal: 'Change this goal' }).expect(201);
    expect(duplicate).toEqual(course);
    expect(generate).toHaveBeenCalledTimes(2);
    await server.get(url).set('Cookie', other).expect(404);
    await server.post('/api/classrooms').set('Cookie', other).send({ ...customInput, subjectId: course.subject.id }).expect(404);
    expect((await server.get('/api/subjects').expect(200)).body).toHaveLength(10);
    expect((await server.get('/api/classrooms').set('Cookie', other).expect(200)).body).toEqual([]);

    await app!.close();
    app = undefined;
    const restarted = await start(undefined, path);
    expect((await restarted.get(url).set('Cookie', cookie).expect(200)).body).toEqual(course);
    await restarted.put(url + '/lessons/lesson-1/completion').set('Cookie', cookie).send({}).expect(200);
    expect((await restarted.post(url + '/study-plan').set('Cookie', cookie).send({}).expect(200)).body)
      .toMatchObject({ source: 'built-in', steps: [{ lessonId: 'lesson-2' }, { lessonId: 'lesson-2' }, { lessonId: 'lesson-2' }] });
    const quiz = () => restarted.post(url + '/quiz-attempts').set('Cookie', cookie).send({ answers: [1, 2, 0] });
    await quiz().expect(409);
    for (let lesson = 2; lesson <= 12; lesson++) {
      await restarted.put(url + `/lessons/lesson-${lesson}/completion`).set('Cookie', cookie).send({}).expect(200);
    }
    const finished = await restarted.get(url).set('Cookie', cookie).expect(200);
    expect(finished.body.quizLocked).toBe(false);
    expect(finished.body.quiz[0].question).toEqual({ text: legacyOutline.lessons[0].question.text, choices: legacyOutline.lessons[0].question.choices });
    expect((await quiz().expect(200)).body.score).toBe(3);
    const dashboard = await restarted.get('/api/dashboard').set('Cookie', cookie).expect(200);
    expect(dashboard.body.classrooms).toMatchObject([{ id: course.id, bestScore: 3, isComplete: true }]);
  });

  it('leaves no partial classroom after invalid generation and accepts a retry', async () => {
    let now = Date.parse('2026-12-12T10:00:00Z');
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => courseDraft(request))
      .mockResolvedValueOnce({ ...foundationDraft, firstSession: [] })
      .mockResolvedValueOnce({ ...foundationDraft, firstSession: [] });
    const server = await start(undefined, ':memory:', () => new Date(now), { provider: 'ollama', generate });
    const cookie = await signUp(server);
    const create = () => server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput);
    await create().expect(503);
    expect((await server.get('/api/classrooms').set('Cookie', cookie).expect(200)).body).toEqual([]);
    await create().expect(429);
    now += 30_000;
    await create().expect(201);
  });

  it('retries an incomplete second draft without generating the first draft again', async () => {
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => courseDraft(request))
      .mockResolvedValueOnce(foundationDraft)
      .mockResolvedValueOnce({ ...applicationDraft, modules: [] });
    const server = await start(undefined, ':memory:', undefined, { provider: 'ollama', generate });
    const cookie = await signUp(server);
    const created = await server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(201);
    expect(created.body.totalLessons).toBe(12);
    expect(generate.mock.calls.map(([request]) => request.name))
      .toEqual(['course_foundations', 'course_application', 'course_application']);
  });

  it('reuses the saved classroom when two requests for the same topic finish out of order', async () => {
    let now = Date.parse('2026-12-12T10:00:00Z');
    const started = Promise.withResolvers<void>();
    const firstOutline = Promise.withResolvers<typeof foundationDraft>();
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => courseDraft(request)).mockImplementationOnce(() => {
      started.resolve();
      return firstOutline.promise;
    });
    const server = await start(undefined, ':memory:', () => new Date(now), { provider: 'ollama', generate });
    const cookie = await signUp(server);
    const create = () => server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(201);
    const first = create().then((response) => response);
    await started.promise;
    now += 30_000;
    const second = await Promise.resolve(create()).finally(() => firstOutline.resolve(foundationDraft));
    expect((await first).body.id).toBe(second.body.id);
    expect((await server.get('/api/classrooms').set('Cookie', cookie).expect(200)).body).toHaveLength(1);
  });
});

describe('study planner', () => {
  it.each([
    { outcome: 'a valid response', status: 200, reply: 'valid', source: 'ai' },
    { outcome: 'a model that has not been downloaded', status: 404, reply: 'missing', source: 'built-in' },
    { outcome: 'invalid JSON', status: 200, reply: 'malformed', source: 'built-in' },
  ])('connects to Ollama and handles $outcome', async ({ status, reply, source }) => {
    const fetchOllama = vi.fn(async (_url: URL, init: RequestInit) => {
      const sent = JSON.parse(String(init.body));
      const input = JSON.parse(sent.messages[1].content) as PlanInput & { minutesPerStep: number };
      const content = reply === 'valid' ? JSON.stringify({
        steps: ['Read the example.', 'Try the practice task.', 'Recall one idea.'].map((task) =>
          ({ lessonId: input.focusId, task, minutes: input.minutesPerStep })),
      }) : 'not a JSON study plan';
      return Response.json({ message: { content } }, { status });
    });
    vi.stubGlobal('fetch', fetchOllama);
    try {
      const server = await start(createPlanner(serverAI({ OLLAMA_MODEL: 'qwen2.5:1.5b',
        OPENAI_API_KEY: 'test-unused-key', OPENAI_MODEL: 'test-unused-model' })));
      const { id, cookie } = await createPython(server);
      const base = `/api/classrooms/${id}`;
      const plan = (await server.post(`${base}/study-plan`).set('Cookie', cookie).send({}).expect(200)).body;
      expect(plan.source).toBe(source);
      expect(plan.steps).toHaveLength(3);
      expect((await server.get(base).set('Cookie', cookie).expect(200)).body.plan).toEqual(plan);
      expect(fetchOllama).toHaveBeenCalledOnce();
      const [url, init] = fetchOllama.mock.calls[0];
      expect(url.href).toBe('http://127.0.0.1:11434/api/chat');
      expect(init.method).toBe('POST');
      expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
      expect(JSON.parse(String(init.body))).toMatchObject({
        model: 'qwen2.5:1.5b', stream: false,
        format: { properties: { steps: { minItems: 3, maxItems: 3, items: {
          properties: { lessonId: { enum: ['python-1'] }, minutes: { enum: [10] } },
        } } } },
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects an in-flight plan generated for outdated classroom settings', async () => {
    const started = Promise.withResolvers<PlanInput>();
    const output = Promise.withResolvers<unknown>();
    const server = await start((input) => {
      started.resolve(input);
      return output.promise;
    });
    const { id, cookie } = await createPython(server);
    const classroom = `/api/classrooms/${id}`;
    const generating = server.post(`${classroom}/study-plan`).set('Cookie', cookie).send({}).then((response) => response);
    const input = await started.promise;
    try {
      await server.put(`${classroom}/settings`).set('Cookie', cookie)
        .send({ goal: 'Study Python in a short session', dailyMinutes: 15 }).expect(200);
    } finally {
      output.resolve(plannerSteps(input));
    }
    expect((await generating).status).toBe(409);
    expect((await server.get(classroom).set('Cookie', cookie).expect(200)).body.plan).toBeNull();
  });

  it('saves validated AI output and limits repeated calls', async () => {
    const planner = vi.fn((input: PlanInput) => Promise.resolve(plannerSteps(input)));
    const server = await start(planner);
    const { id, cookie } = await createPython(server);
    const base = `/api/classrooms/${id}`;
    const plan = (await server.post(`${base}/study-plan`).set('Cookie', cookie).send({}).expect(200)).body;
    expect(plan.source).toBe('ai');
    expect(plan.steps[0].lessonId).toBe('python-1');
    const detail = await server.get(base).set('Cookie', cookie).expect(200);
    expect(detail.body.plan).toEqual(plan);
    await server.post(`${base}/study-plan`).set('Cookie', cookie).send({}).expect(429);
    expect(planner).toHaveBeenCalledOnce();
  });

  const invalidPlanners: [string, Planner | undefined][] = [
    ['unknown lesson', async (input) => plannerSteps(input, 'unrelated')],
    ['over budget', async (input) => plannerSteps(input, input.focusId, 30)],
    ['timeout', async () => { throw new Error('Provider timeout'); }],
    ['missing credentials', undefined],
  ];
  it.each(invalidPlanners)('uses the built-in plan for %s', async (_name, planner) => {
    const server = await start(planner);
    const { id, cookie } = await createPython(server);
    const plan = (await server.post(`/api/classrooms/${id}/study-plan`).set('Cookie', cookie).send({}).expect(200)).body;
    expect(plan.source).toBe('built-in');
    expect(plan.steps).toHaveLength(3);
    expect(plan.steps.reduce((total: number, step: { minutes: number }) => total + step.minutes, 0)).toBe(30);
  });
});
