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

  it('persists private highlights for readable lessons and validates the selected text', async () => {
    temp = mkdtempSync(join(tmpdir(), 'learnmate-highlights-'));
    const path = join(temp, 'test.sqlite');
    const server = await start(undefined, path);
    const { id, cookie } = await createPython(server);
    const account = await signUp(server, cookie);
    const classroom = `/api/classrooms/${id}`;
    const highlights = classroom + '/lessons/python-1/highlights';
    const selection = { block: 'explanation', start: 2, end: 10, text: 'variable' };
    await server.get(highlights).expect(404);
    await server.post(highlights).send({ highlights: [selection] }).expect(404);
    await server.get(classroom + '/lessons/python-2/highlights').set('Cookie', account).expect(409);
    await server.post(highlights).set('Cookie', account).send({ highlights: [{ ...selection, block: 'question.answer' }] }).expect(400);
    await server.post(highlights).set('Cookie', account).send({ highlights: [{ ...selection, text: 'constant' }] }).expect(409);
    const saved = await server.post(highlights).set('Cookie', account).send({ highlights: [selection] }).expect(200);
    expect(saved.body).toEqual([selection]);
    const repeated = await server.post(highlights).set('Cookie', account).send({ highlights: [selection] }).expect(200);
    expect(repeated.body).toEqual([selection]);
    await app!.close();
    app = undefined;
    const restarted = await start(undefined, path);
    const reopened = await restarted.get(highlights).set('Cookie', account).expect(200);
    expect(reopened.body).toEqual([selection]);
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
      DROP TABLE diary_reminders;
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
      { date: '2026-12-06', completed: 1, completedOnDay: 1 }, { date: '2026-12-07', completed: 1, completedOnDay: 0 },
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
    expect(edit.body[0]).toEqual({ id, note: 'Finished chapter one in Java.', reminderTime: null, reminderSent: false });
    await app!.close();
    app = undefined;

    const previousSchema = new DatabaseSync(path);
    previousSchema.exec('ALTER TABLE diary_entries DROP COLUMN title; ALTER TABLE diary_entries DROP COLUMN format;');
    previousSchema.close();
    const restarted = await start(undefined, path, clock);
    expect((await restarted.get(day).set('Cookie', cookie).expect(200)).body).toEqual(edit.body);
    expect((await restarted.get('/api/diary?month=2026-11').set('Cookie', cookie).expect(200)).body)
      .toEqual([{ day: '2026-11-30', count: 1 }]);
    expect((await restarted.get('/api/diary?month=2026-12').set('Cookie', cookie).expect(200)).body).toEqual(month.body);
  });

  it('stores journal formatting with plain text and lists only the current session’s entries', async () => {
    const server = await start();
    const day = '/api/diary/2026-12-08';
    const base = { title: 'Arrays', note: 'Core idea\nRepeat one example' };
    const format = [
      { insert: 'Core idea', attributes: { bold: true } },
      { insert: '\n' },
      { insert: 'Repeat one example', attributes: { italic: true } },
      { insert: '\n', attributes: { list: 'bullet' } },
    ];
    const created = await server.post(day).send({ ...base, format }).expect(201);
    const cookie = String(created.headers['set-cookie'][0]).split(';')[0];
    const id = created.body[0].id;
    expect(created.body[0]).toMatchObject({ ...base, format });
    expect((await server.get('/api/diary/entries?month=2026-12').set('Cookie', cookie).expect(200)).body)
      .toEqual([{ id, day: '2026-12-08', title: 'Arrays' }]);
    expect((await server.get('/api/diary/entries?month=2026-12').expect(200)).body).toEqual([]);
    await server.put(`${day}/${id}`).set('Cookie', cookie).send({ ...base, note: 'Different text', format }).expect(400);
    await server.put(`${day}/${id}`).set('Cookie', cookie)
      .send({ note: 'Link', format: [{ insert: 'Link\n', attributes: { link: 'https://example.test' } }] }).expect(400);
    const plain = await server.put(`${day}/${id}`).set('Cookie', cookie).send({ note: 'Plain revision' }).expect(200);
    expect(plain.body[0]).toEqual({ id, title: 'Arrays', note: 'Plain revision', reminderTime: null, reminderSent: false });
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

it('reports daily and cumulative lesson progress and recent marks by subject and browser session', async () => {
  let now = new Date('2026-11-29T10:00:00Z');
  const server = await start(undefined, ':memory:', () => now);
  const python = await createPython(server);
  const cookie = await signUp(server, python.cookie);
  const otherBrowser = await createPython(server);
  const java = await server.post('/api/classrooms').set('Cookie', cookie)
    .send({ subjectId: 'java', goal: 'Learn Java classes', dailyMinutes: 15 }).expect(201);
  const classroom = `/api/classrooms/${python.id}`;
  await server.put(`${classroom}/lessons/python-1/completion`).set('Cookie', cookie).send({}).expect(200);
  now = new Date('2026-12-01T18:30:00Z');
  await server.put(`/api/classrooms/${java.body.id}/lessons/java-1/completion`).set('Cookie', cookie).send({}).expect(200);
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
  expect(pythonData.lessonProgress[0]).toEqual({ date: '2026-12-02', completed: 1, completedOnDay: 0 });
  expect(pythonData.lessonProgress.at(-1)).toEqual({ date: '2026-12-08', completed: 2, completedOnDay: 1 });
  expect(pythonData.quizMarks).toEqual(Array.from({ length: 10 }, (_, index) => ({
    date: '2026-12-08', attempt: index + 3, score: (index + 3) % 4,
  })));
  const javaData = dashboard.classrooms.find(({ id }: { id: string }) => id === java.body.id);
  expect(javaData.quizMarks).toEqual([]);
  expect(javaData.lessonProgress[0]).toEqual({ date: '2026-12-02', completed: 1, completedOnDay: 1 });
  expect(javaData.lessonProgress.at(-1)).toEqual({ date: '2026-12-08', completed: 1, completedOnDay: 0 });
  expect(dashboard.days[0]).toMatchObject({ lessons: 1, quizzes: 0 });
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
const additionalTopics = [
  { title: 'Tracking focus', parent: 0 },
  { title: 'Continuous autofocus', parent: 1 },
  { title: 'Subject detection', parent: 1 },
  { title: 'Panning', parent: 0 },
  { title: 'Handheld stability', parent: 4 },
  { title: 'Timing a burst', parent: 4 },
  { title: 'Field practice', parent: 0 },
  { title: 'Reading light', parent: 7 },
  { title: 'Composing motion', parent: 7 },
  { title: 'Choosing a viewpoint', parent: 7 },
  { title: 'Independent photo series', parent: 0 },
  { title: 'Planning a shoot', parent: 11 },
  { title: 'Editing the series', parent: 11 },
  { title: 'Presenting the portfolio', parent: 11 },
  { title: 'Difficult lighting', parent: 0 },
  { title: 'Indoor sports', parent: 15 },
  { title: 'Night photography', parent: 15 },
  { title: 'Focus and exposure review', parent: 0 },
  { title: 'Reviewing missed shots', parent: 18 },
];
const sectionTitles = ['Core ideas and uses', 'Choosing an approach'];
const roadmapDraft = {
  description: legacyOutline.description,
  topics: [
    ...legacyOutline.lessons.map(({ title }, index) => ({ title, parent: index === 1 ? 1 : 0 })),
    ...additionalTopics.map(({ title, parent }) => ({ title, parent: parent ? parent + legacyOutline.lessons.length : 0 })),
  ].map((topic) => ({ ...topic, sections: sectionTitles })),
};
function courseDraft({ name, input }: Pick<Parameters<StudyAI['generate']>[0], 'name' | 'input'>) {
  const { existingLessons, topic } = input as { existingLessons?: string[]; topic?: { id: string; title: string; sections?: string[] } };
  if (name === 'course_roadmap') {
    return existingLessons?.length ? { ...roadmapDraft, topics: additionalTopics.filter(({ title }) => !existingLessons.includes(title)).map((item, index) => ({ ...item, parent: index === 1 ? 1 : 0, sections: sectionTitles })) } : roadmapDraft;
  }
  if (name === 'course_quiz') {
    return { questions: legacyOutline.lessons.map(({ question }, index) => ({ ...question, topicId: 'lesson-' + [1, 10, 22][index] })) };
  }
  if (name !== 'course_lesson' || !topic) throw new Error('Unexpected AI request: ' + name);
  return {
    topicId: topic.id,
    explanation: `Learn how ${topic.title.toLowerCase()} changes the result through a controlled comparison of two photographs.`,
    sections: (topic.sections ?? sectionTitles).map((heading) => ({
      heading, explanation: 'Change a single setting, photograph the same subject, and compare how the resulting images differ.',
      points: [{ label: 'Control the comparison', detail: 'Keep the lighting and subject steady so you can attribute the difference to the setting you changed.' }],
    })),
    exampleSteps: ['Capture a reference frame.', 'Change one setting and compare the second frame with the reference.'],
    practiceSteps: ['Choose a subject with consistent lighting.', 'Capture and compare your two photographs.'],
    check: 'Explain which feature changed, what caused it, and how you would reproduce it.',
    firstSession: legacyOutline.firstSession,
  };
}

describe('catalog classrooms', () => {
  it('generates a linked AI draft and keeps an earlier example classroom and its progress', async () => {
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => courseDraft(request));
    const server = await start(undefined, ':memory:', undefined, { provider: 'nvidia', generate });
    const example = await createPython(server);
    const cookie = await signUp(server, example.cookie);
    const input = { subjectId: 'python', goal: 'Learn Python scripting', dailyMinutes: 15 };
    const exampleUrl = '/api/classrooms/' + example.id;
    await server.put(exampleUrl + '/lessons/python-1/completion').set('Cookie', cookie).send({}).expect(200);
    const subjectsResponse = await server.get('/api/subjects').expect(200);
    expect(subjectsResponse.body[0]).toMatchObject({ id: 'python', aiAvailable: true });
    await server.post('/api/classrooms/catalog').send(input).expect(401);
    const started = await server.post('/api/classrooms/catalog').set('Cookie', cookie).send(input).expect(201);
    expect(started.body).toMatchObject({
      draft: true, catalogSubjectId: 'python', source: null, subject: { title: 'Python', category: 'Programming' },
      lessons: [{ id: 'lesson-1', guide: expect.any(Object) }],
    });
    expect(started.body.id).not.toBe(example.id);
    expect(generate).toHaveBeenNthCalledWith(1, expect.objectContaining({
      name: 'course_roadmap', input: expect.objectContaining({ title: 'Python', catalog: expect.objectContaining({ id: 'python' }) }),
    }));
    expect((await server.get('/api/classrooms').set('Cookie', cookie).expect(200)).body).toMatchObject([
      { id: example.id, completedIds: ['python-1'] },
    ]);
    await server.post(`/api/classrooms/${started.body.id}/add`).set('Cookie', cookie).send({}).expect(200);
    const reopened = await server.post('/api/classrooms/catalog').set('Cookie', cookie).send(input).expect(201);
    expect(reopened.body).toMatchObject({ id: started.body.id, draft: false });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])('uses example lessons when AI is unavailable or fails (configured: %s)', async (configured) => {
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => {
      if (request.name === 'course_lesson') throw new DOMException('The provider timed out.', 'TimeoutError');
      return courseDraft(request);
    });
    const server = await start(undefined, ':memory:', undefined, configured ? { provider: 'nvidia', generate } : undefined);
    const cookie = await signUp(server);
    const input = { subjectId: 'java', goal: 'Learn to write a Java program', dailyMinutes: 30 };
    const started = await server.post('/api/classrooms/catalog').set('Cookie', cookie).send(input).expect(201);
    expect(started.body).toMatchObject({ catalogSubjectId: null, draft: false, subject: { title: 'Java' } });
    const classroom = await server.get(`/api/classrooms/${started.body.id}`).set('Cookie', cookie).expect(200);
    expect(classroom.body.lessons).toHaveLength(3);
    expect(classroom.body.source).not.toBeNull();
    expect(generate.mock.calls.map(([request]) => request.name)).toEqual(configured
      ? ['course_roadmap', 'course_lesson', 'course_lesson']
      : []);
  });
});

describe('OpenRouter Muse Ember', () => {
  it.each([
    { name: 'a valid response', reply: 'valid', status: 200, planSource: 'ai', classroomStatus: 201 },
    { name: 'a rate-limited request', reply: 'limited', status: 429, planSource: 'built-in', classroomStatus: 503 },
    { name: 'a missing model response', reply: 'empty', status: 200, planSource: 'built-in', classroomStatus: 503 },
    { name: 'a rate limit after the roadmap', reply: 'late-limit', status: 200, planSource: 'ai', classroomStatus: 503 },
  ])('uses the free route and handles $name', async ({ reply, status, planSource, classroomStatus }) => {
    const openRouter = vi.fn(async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body));
      const input = JSON.parse(payload.messages[1].content) as PlanInput;
      const name = payload.response_format.json_schema.name;
      const output = name === 'study_plan' ? plannerSteps(input) : courseDraft({ name, input });
      if (reply === 'late-limit' && name === 'course_lesson') {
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
        expect(outline.body.message).toContain(reply === 'late-limit' ? 'lesson' : 'topic roadmap');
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
      const followUp = reply === 'limited' ? [] : [reply === 'empty' ? 'course_roadmap' : 'course_lesson'];
      expect(names).toEqual(['study_plan', 'course_roadmap', ...followUp]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it.each([
  { setting: undefined, model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
  { setting: ' nvidia/nemotron-3.5-lightning-30b-a3b ', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
])('uses NVIDIA model $model for the roadmap and first lesson without an app timeout', async ({ setting, model }) => {
  const fetchNvidia = vi.fn(async (_url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    const input = JSON.parse(payload.messages[1].content);
    const draft = courseDraft({ name: input.topic ? 'course_lesson' : 'course_roadmap', input });
    const content = '```json\n' + JSON.stringify(draft) + '\n```';
    return Response.json({ choices: [{ message: { content } }] });
  });
  vi.stubGlobal('fetch', fetchNvidia);
  try {
    const ai = serverAI({ NVIDIA_API_KEY: ' test-nvidia-key ', NVIDIA_MODEL: setting, OPENROUTER_API_KEY: 'unused-openrouter-key' });
    const server = await start(undefined, ':memory:', undefined, ai);
    const cookie = await signUp(server);
    const result = await server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(201);
    expect(result.body).toMatchObject({ totalLessons: 22, plan: { source: 'ai' } });
    expect(result.body.lessons).toHaveLength(1);
    expect(fetchNvidia).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchNvidia.mock.calls) {
      expect(url).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
      expect(init.headers).toEqual({ Authorization: 'Bearer test-nvidia-key', 'Content-Type': 'application/json' });
      expect(init.signal).toBeUndefined();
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
  it('orders classrooms by when the learner added them', async () => {
    let now = Date.now();
    const server = await start(undefined, ':memory:', () => new Date(now), {
      provider: 'ollama', generate: async (request) => courseDraft(request),
    });
    const cookie = await signUp(server);
    const create = (title: string) => server.post('/api/classrooms/custom').set('Cookie', cookie)
      .send({ ...customInput, title }).expect(201);
    const firstDraft = await create(customInput.title);
    now += 31_000;
    const secondDraft = await create('Street photography');
    const add = (id: string) => server.post(`/api/classrooms/${id}/add`).set('Cookie', cookie).send({}).expect(200);

    await add(secondDraft.body.id);
    now += 1000;
    await add(firstDraft.body.id);
    now += 1000;
    await add(secondDraft.body.id);
    const list = await server.get('/api/classrooms').set('Cookie', cookie).expect(200);
    expect(list.body.map(({ id }: { id: string }) => id)).toEqual([firstDraft.body.id, secondDraft.body.id]);
  });

  it('returns only available GeeksforGeeks pages suggested for an unlocked lesson', async () => {
    const valid = 'https://www.geeksforgeeks.org/digital-camera-exposure/';
    const missing = 'https://www.geeksforgeeks.org/missing-article/';
    const redirect = 'https://www.geeksforgeeks.org/redirecting-article/';
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => {
      if (request.name === 'lesson_references') return { references: [valid, 'https://example.test/unrelated'] };
      return { ...courseDraft(request), ...(request.name === 'course_lesson' && { references: [valid, missing, redirect] }) };
    });
    const fetchArticle = vi.fn(async (url: URL) => {
      if (url.href === valid) return new Response('<html><title>Camera Exposure | GeeksforGeeks</title></html>', {
        headers: { 'Content-Type': 'text/html' },
      });
      if (url.href === redirect) return new Response(null, { status: 302, headers: { Location: 'https://example.test/unrelated' } });
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchArticle);
    try {
      const server = await start(undefined, ':memory:', undefined, { provider: 'nvidia', generate });
      const cookie = await signUp(server);
      const { body } = await server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(201);
      const classroom = '/api/classrooms/' + body.id;
      const references = classroom + '/lessons/lesson-1/references';
      expect(body.lessons[0]).toMatchObject({ hasReferences: true });
      expect(body.lessons[0].referenceUrls).toBeUndefined();
      expect(fetchArticle).not.toHaveBeenCalled();
      await server.get(references).expect(404);
      const result = await server.get(references).set('Cookie', cookie).expect(200);
      expect(result.body).toEqual([{ title: 'Camera Exposure', url: valid }]);
      expect(fetchArticle.mock.calls.map(([url]) => url.href)).toEqual([valid, missing, redirect]);
      expect((await server.get(references).set('Cookie', cookie).expect(200)).body).toEqual(result.body);
      expect(fetchArticle).toHaveBeenCalledTimes(3);
      expect(generate).toHaveBeenCalledTimes(2);
      const example = await createPython(server);
      const older = await server.get(`/api/classrooms/${example.id}/lessons/python-1/references`).set('Cookie', example.cookie).expect(200);
      expect(older.body).toEqual(result.body);
      expect(generate).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'lesson_references' }));
      expect(fetchArticle).toHaveBeenCalledTimes(4);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('expands a legacy course in place and preserves its original lessons and history', async () => {
    temp = mkdtempSync(join(tmpdir(), 'learnmate-expand-'));
    const path = join(temp, 'learnmate.sqlite');
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => courseDraft(request));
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
      id, completedIds: ['lesson-1'], nextLessonId: 'lesson-2', totalLessons: 22, bestScore: 3, quizLocked: true,
    });
    expect(expanded.body.lessons[0]).toMatchObject({ title: legacyOutline.lessons[0].title, explanation: legacyOutline.lessons[0].explanation });
    expect(expanded.body.lessons).toHaveLength(3);
    expect(expanded.body.roadmap[3]).toMatchObject({ id: 'lesson-4', title: 'Tracking focus', parentId: null });
    expect((await server.get(url).set('Cookie', cookie).expect(200)).body).toMatchObject({ bestScore: 3, isComplete: false });
    await quiz().expect(409);
    const improve = url + '/lessons/lesson-1/improve';
    await server.post(improve).set('Cookie', other).send({}).expect(404);
    await server.post(url + '/lessons/lesson-3/improve').set('Cookie', cookie).send({}).expect(409);
    const richer = await server.post(improve).set('Cookie', cookie).send({}).expect(200);
    expect(richer.body).toMatchObject({ completedIds: ['lesson-1'], bestScore: 3 });
    expect(richer.body.lessons[0]).toMatchObject({ id: 'lesson-1', guide: { sections: expect.any(Array) } });
    expect((await server.post(improve).set('Cookie', cookie).send({}).expect(200)).body).toEqual(richer.body);
    await complete(2).expect(200);
    await complete(3).expect(200);
    const batch = await server.post(url + '/lesson-batches').set('Cookie', cookie).send({ lessonId: 'lesson-4' }).expect(200);
    expect(batch.body.lessons).toHaveLength(4);
    expect(batch.body.roadmap[4].parentId).toBe('lesson-4');
    await server.post(url + '/expand').set('Cookie', cookie).send({}).expect(200);
    expect(generate).toHaveBeenCalledTimes(3);

    const oldDb = new DatabaseSync(path);
    try {
      oldDb.prepare("UPDATE custom_subjects SET payload = json_remove(payload, '$.detailedRoadmap') WHERE classroom_id = ?").run(id);
      oldDb.exec('UPDATE sessions SET last_plan_at = 0');
    } finally {
      oldDb.close();
    }
    const old = await server.get(url).set('Cookie', cookie).expect(200);
    expect(old.body.canReplan).toBe(true);
    const revised = await server.post(url + '/expand').set('Cookie', cookie).send({}).expect(200);
    expect(revised.body).toMatchObject({ canReplan: false, completedIds: ['lesson-1', 'lesson-2', 'lesson-3'], bestScore: 3 });
    expect(revised.body.lessons).toEqual(old.body.lessons);
    expect(revised.body.roadmap.slice(0, 4)).toEqual(old.body.roadmap.slice(0, 4));
    expect(revised.body.roadmap[4].id).not.toBe(old.body.roadmap[4].id);
  });

  it('keeps a private draft across a restart and adds it to classrooms only on request', async () => {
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
      subject: { title: customInput.title, category: 'Custom subjects' }, source: null, draft: true,
      totalLessons: 22, nextLessonId: 'lesson-1', plan: { source: 'ai' }, quizLocked: true, quiz: [],
    });
    expect(course.roadmap).toHaveLength(22);
    expect(course.roadmap[4]).toMatchObject({ id: 'lesson-5', title: 'Continuous autofocus', parentId: 'lesson-4' });
    expect(course.lessons).toHaveLength(1);
    expect(course.lessons[0]).toMatchObject({ id: 'lesson-1', locked: false, guide: {
      sections: expect.arrayContaining([expect.objectContaining({ heading: sectionTitles[0], points: expect.any(Array) })]),
      exampleSteps: expect.any(Array), practiceSteps: expect.any(Array), check: expect.any(String),
    } });
    await server.put(url + '/lessons/lesson-22/completion').set('Cookie', cookie).send({}).expect(409);
    await server.post(url + '/lesson-batches').set('Cookie', cookie).send({ lessonId: 'lesson-6' }).expect(409);
    await server.post(url + '/lesson-batches').set('Cookie', other).send({ lessonId: 'lesson-6' }).expect(404);
    await server.post(url + '/add').set('Cookie', other).send({}).expect(404);
    await server.delete(url).set('Cookie', other).expect(404);
    await server.put(url + '/lessons/lesson-1/completion').set('Cookie', cookie).send({}).expect(409);
    await server.post(url + '/final-quiz').set('Cookie', cookie).send({}).expect(409);
    expect(course.plan.steps).toEqual(legacyOutline.firstSession.map((task) => ({ task, lessonId: 'lesson-1', minutes: 5 })));
    expect(generate).toHaveBeenNthCalledWith(1, expect.objectContaining({
      name: 'course_roadmap', input: { ...customInput, existingLessons: [] }, timeoutMs: null,
    }));
    expect(generate).toHaveBeenNthCalledWith(2, expect.objectContaining({
      name: 'course_lesson', input: expect.objectContaining({ topic: course.roadmap[0] }), timeoutMs: null,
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
    const restarted = await start(async () => null, path, () => new Date(Date.now() + 30_000), { provider: 'ollama', generate });
    expect((await restarted.get(url).set('Cookie', cookie).expect(200)).body).toEqual(course);
    expect((await restarted.get('/api/classrooms').set('Cookie', cookie).expect(200)).body).toEqual([]);
    expect((await restarted.get('/api/dashboard').set('Cookie', cookie).expect(200)).body.classrooms).toEqual([]);
    const [added, addedAgain] = await Promise.all([
      restarted.post(url + '/add').set('Cookie', cookie).send({}).expect(200),
      restarted.post(url + '/add').set('Cookie', cookie).send({}).expect(200),
    ]);
    expect(added.body).toEqual({ ...course, draft: false });
    expect(addedAgain.body).toEqual(added.body);
    expect((await restarted.get('/api/classrooms').set('Cookie', cookie).expect(200)).body).toMatchObject([{ id: course.id, draft: false }]);
    const selected = { block: 'guide.sections.0.points.0.label', start: 0, end: 7, text: 'Control' };
    const highlighted = await restarted.post(url + '/lessons/lesson-1/highlights').set('Cookie', cookie)
      .send({ highlights: [selected] }).expect(200);
    expect(highlighted.body).toEqual([selected]);
    const complete = (number: number) => restarted.put(url + `/lessons/lesson-${number}/completion`).set('Cookie', cookie).send({});
    await complete(1).expect(200);
    const quiz = () => restarted.post(url + '/quiz-attempts').set('Cookie', cookie).send({ answers: [1, 2, 0] });
    const unlock = (number: number) => restarted.post(url + '/lesson-batches').set('Cookie', cookie).send({ lessonId: `lesson-${number}` });
    await quiz().expect(409);
    expect((await restarted.get(url).set('Cookie', cookie)).body).toMatchObject({ nextBatchReady: true, nextLessonId: 'lesson-2' });
    await restarted.post(url + '/study-plan').set('Cookie', cookie).send({}).expect(409);
    await complete(2).expect(409);
    await unlock(3).expect(409);

    generate.mockRejectedValueOnce(new DOMException('Provider timed out', 'TimeoutError'))
      .mockRejectedValueOnce(new DOMException('Provider timed out', 'TimeoutError'));
    expect((await unlock(2).expect(503)).body.message).toContain('Ollama took too long to respond');
    expect((await restarted.get(url).set('Cookie', cookie)).body).toMatchObject({
      completedIds: ['lesson-1'], nextBatchReady: true,
    });
    const [batch, duplicateBatch] = await Promise.all([unlock(2).expect(200), unlock(2).expect(200)]);
    expect(batch.body).toEqual(duplicateBatch.body);
    expect(generate).toHaveBeenCalledTimes(5);
    expect(batch.body.lessons).toHaveLength(2);
    expect(batch.body).toMatchObject({ nextBatchReady: false, batchStart: 1, nextLessonId: 'lesson-2' });
    expect((await restarted.post(url + '/study-plan').set('Cookie', cookie).send({}).expect(200)).body)
      .toMatchObject({ source: 'built-in', steps: [{ lessonId: 'lesson-2' }, { lessonId: 'lesson-2' }, { lessonId: 'lesson-2' }] });
    for (let lesson = 2; lesson <= 22; lesson++) {
      if (lesson > 2) {
        const unlocked = await unlock(lesson).expect(200);
        expect(unlocked.body.lessons).toHaveLength(lesson);
      }
      await complete(lesson).expect(200);
    }

    const finished = await restarted.get(url).set('Cookie', cookie).expect(200);
    expect(finished.body).toMatchObject({ quizLocked: false, quiz: [], nextBatchSize: 0 });
    await quiz().expect(409);
    const prepared = await restarted.post(url + '/final-quiz').set('Cookie', cookie).send({}).expect(200);
    expect(prepared.body.quiz[0].question).toEqual({ text: legacyOutline.lessons[0].question.text, choices: legacyOutline.lessons[0].question.choices });
    expect((await quiz().expect(200)).body.score).toBe(3);
    const dashboard = await restarted.get('/api/dashboard').set('Cookie', cookie).expect(200);
    expect(dashboard.body.classrooms).toMatchObject([{ id: course.id, bestScore: 3, isComplete: true }]);
    const db = new DatabaseSync(path);
    try {
      db.prepare('INSERT INTO study_reminders (classroom_id, reminder_time) VALUES (?, ?)').run(course.id, '09:00');
      db.prepare('INSERT INTO reminder_deliveries VALUES (?, ?, 1, 0, 0, NULL)').run(course.id, '2026-12-12');
    } finally {
      db.close();
    }
    await restarted.put(url + '/archive').set('Cookie', cookie).send({ archived: true }).expect(200);
    await restarted.delete(url).set('Cookie', cookie).expect(204);
    await restarted.get(url).set('Cookie', cookie).expect(404);
    const afterDelete = await restarted.get('/api/dashboard').set('Cookie', cookie).expect(200);
    expect(afterDelete.body.classrooms).toEqual([]);
    expect(afterDelete.body.days).toEqual(Array.from({ length: 7 }, () => expect.objectContaining({ lessons: 0, quizzes: 0 })));
  });

  it('lets the owner discard a draft and regenerate the same subject', async () => {
    let now = Date.now();
    const server = await start(undefined, ':memory:', () => new Date(now), {
      provider: 'ollama', generate: async (request) => courseDraft(request),
    });
    const cookie = await signUp(server);
    const create = () => server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(201);
    const { body: draft } = await create();
    const url = '/api/classrooms/' + draft.id;
    await server.delete(url).set('Cookie', cookie).expect(204);
    await server.get(url).set('Cookie', cookie).expect(404);
    await server.post(url + '/add').set('Cookie', cookie).send({}).expect(404);
    now += 30_000;
    const { body: replacement } = await create();
    expect(replacement.id).not.toBe(draft.id);
    expect(replacement.draft).toBe(true);
  });

  it('prepares one locked lesson in the background and keeps it ready across a restart', async () => {
    temp = mkdtempSync(join(tmpdir(), 'learnmate-prepare-next-'));
    const path = join(temp, 'learnmate.sqlite');
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => {
      const { topic } = request.input as { topic?: { id: string } };
      if (topic?.id === 'lesson-2') {
        started.resolve();
        await release.promise;
      }
      return courseDraft(request);
    });
    const server = await start(undefined, path, undefined, { provider: 'ollama', generate });
    const cookie = await signUp(server);
    const other = await signUp(server, undefined, 'other@example.test');
    const { body: course } = await server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(201);
    const url = '/api/classrooms/' + course.id;
    const prepare = (lessonId: string, owner = cookie) => server.post(`${url}/lessons/${lessonId}/prepare-next`).set('Cookie', owner).send({});
    const complete = (lessonId: string) => server.put(`${url}/lessons/${lessonId}/completion`).set('Cookie', cookie).send({});
    const unlock = (lessonId: string) => server.post(url + '/lesson-batches').set('Cookie', cookie).send({ lessonId });
    await prepare('lesson-1').expect(409);
    await server.post(url + '/add').set('Cookie', cookie).send({}).expect(200);
    await prepare('lesson-1', other).expect(404);
    await prepare('lesson-2').expect(204);
    expect(generate).toHaveBeenCalledTimes(2);

    try {
      await prepare('lesson-1').expect(204);
      await started.promise;
      await prepare('lesson-1').expect(204);
      expect(generate).toHaveBeenCalledTimes(3);
      const preview = await server.get(url).set('Cookie', cookie).expect(200);
      expect(preview.body.lessons.map(({ id }: { id: string }) => id)).toEqual(['lesson-1']);
      await unlock('lesson-2').expect(409);
      await complete('lesson-1').expect(200);
    } finally {
      release.resolve();
    }
    const second = await unlock('lesson-2').expect(200);
    expect(second.body.lessons[1]).toMatchObject({ id: 'lesson-2', locked: false });
    expect(generate).toHaveBeenCalledTimes(3);

    const db = new DatabaseSync(path);
    try {
      await prepare('lesson-2').expect(204);
      await vi.waitFor(() => {
        const cached = db.prepare('SELECT lesson_id, daily_minutes FROM prepared_lessons WHERE classroom_id = ?').get(course.id);
        expect(cached).toMatchObject({ lesson_id: 'lesson-3', daily_minutes: 15 });
      });
      await server.put(url + '/settings').set('Cookie', cookie).send({ goal: customInput.goal, dailyMinutes: 30 }).expect(200);
      await prepare('lesson-2').expect(204);
      await vi.waitFor(() => {
        const cached = db.prepare('SELECT daily_minutes FROM prepared_lessons WHERE classroom_id = ?').get(course.id);
        expect(cached).toMatchObject({ daily_minutes: 30 });
      });
    } finally {
      db.close();
    }
    expect(generate).toHaveBeenCalledTimes(5);
    await complete('lesson-2').expect(200);
    await app!.close();
    app = undefined;
    const restarted = await start(undefined, path);
    const locked = await restarted.get(url).set('Cookie', cookie).expect(200);
    expect(locked.body.lessons).toHaveLength(2);
    const third = await restarted.post(url + '/lesson-batches').set('Cookie', cookie).send({ lessonId: 'lesson-3' }).expect(200);
    expect(third.body.lessons[2]).toMatchObject({ id: 'lesson-3', locked: false });
    expect(third.body.plan.steps).toMatchObject(Array.from({ length: 3 }, () => ({ lessonId: 'lesson-3', minutes: 10 })));
  });

  it('leaves no partial classroom after invalid generation and accepts a retry', async () => {
    let now = Date.parse('2026-12-12T10:00:00Z');
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => courseDraft(request))
      .mockResolvedValueOnce({ ...roadmapDraft, topics: [{ title: 'Invalid topic', parent: 1, sections: sectionTitles }, ...roadmapDraft.topics.slice(1)] })
      .mockResolvedValueOnce({ ...roadmapDraft, topics: [{ title: 'Invalid topic', parent: 1, sections: sectionTitles }, ...roadmapDraft.topics.slice(1)] });
    const server = await start(undefined, ':memory:', () => new Date(now), { provider: 'ollama', generate });
    const cookie = await signUp(server);
    const create = () => server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput);
    await create().expect(503);
    expect((await server.get('/api/classrooms').set('Cookie', cookie).expect(200)).body).toEqual([]);
    await create().expect(429);
    now += 30_000;
    await create().expect(201);
  });

  it('retries a provider timeout without regenerating the roadmap', async () => {
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => courseDraft(request))
      .mockResolvedValueOnce(roadmapDraft)
      .mockRejectedValueOnce(new DOMException('Provider timed out', 'TimeoutError'));
    const server = await start(undefined, ':memory:', undefined, { provider: 'ollama', generate });
    const cookie = await signUp(server);
    const created = await server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(201);
    expect(created.body.totalLessons).toBe(22);
    expect(created.body.lessons).toHaveLength(1);
    expect(generate.mock.calls.map(([request]) => request.name))
      .toEqual(['course_roadmap', 'course_lesson', 'course_lesson']);
  });

  it('lets a focused subject use one lesson with three review questions', async () => {
    const generate = vi.fn(async (request: Parameters<StudyAI['generate']>[0]) => {
      if (request.name === 'course_roadmap') return { ...roadmapDraft, topics: roadmapDraft.topics.slice(0, 1) };
      if (request.name === 'course_quiz') return {
        questions: legacyOutline.lessons.map(({ question }) => ({ ...question, topicId: 'lesson-1' })),
      };
      return courseDraft(request);
    });
    const server = await start(undefined, ':memory:', undefined, { provider: 'ollama', generate });
    const cookie = await signUp(server);
    const { body: classroom } = await server.post('/api/classrooms/custom').set('Cookie', cookie).send(customInput).expect(201);
    expect(classroom.totalLessons).toBe(1);
    const url = '/api/classrooms/' + classroom.id;
    await server.post(url + '/add').set('Cookie', cookie).send({}).expect(200);
    await server.put(url + '/lessons/lesson-1/completion').set('Cookie', cookie).send({}).expect(200);
    const quiz = await server.post(url + '/final-quiz').set('Cookie', cookie).send({}).expect(200);
    expect(quiz.body.quiz.map(({ lessonId }: { lessonId: string }) => lessonId)).toEqual(['lesson-1', 'lesson-1', 'lesson-1']);
    const grade = await server.post(url + '/quiz-attempts').set('Cookie', cookie).send({ answers: [1, 2, 0] }).expect(200);
    expect(grade.body.score).toBe(3);
  });

  it('reuses the draft when two requests for the same topic finish out of order', async () => {
    let now = Date.parse('2026-12-12T10:00:00Z');
    const started = Promise.withResolvers<void>();
    const firstOutline = Promise.withResolvers<typeof roadmapDraft>();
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
    const second = await Promise.resolve(create()).finally(() => firstOutline.resolve(roadmapDraft));
    expect((await first).body.id).toBe(second.body.id);
    expect((await server.get('/api/classrooms').set('Cookie', cookie).expect(200)).body).toHaveLength(0);
    await server.post(`/api/classrooms/${second.body.id}/add`).set('Cookie', cookie).send({}).expect(200);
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
