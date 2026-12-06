import type { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { subjects } from '../src/curriculum';
import { activityDays } from '../src/database';
import { type PlanInput, type Planner } from '../src/planner';

let app: INestApplication | undefined;
let temp: string | undefined;

async function start(planner?: Planner, databasePath = ':memory:', clock?: () => Date) {
  app = await createApp({ quiet: true, databasePath, planner, clock });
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
    for (const lesson of detail.body.lessons) {
      expect(lesson.question).toHaveProperty('choices');
      expect(lesson.question).not.toHaveProperty('answer');
      expect(lesson.question).not.toHaveProperty('explanation');
    }
  });

  it('can open, complete lessons, and pass a quiz in every starter subject', async () => {
    const server = await start(undefined, ':memory:', () => new Date('2026-12-06T12:00:00Z'));
    const dashboard = await server.get('/api/dashboard').expect(200);
    const cookie = String(dashboard.headers['set-cookie'][0]).split(';')[0];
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
    const { id, cookie } = await createPython(server);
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

    const restarted = await start(undefined, path, clock);
    const dashboard = (await restarted.get('/api/dashboard').set('Cookie', cookie).expect(200)).body;
    expect(dashboard.days).toHaveLength(7);
    expect(dashboard.days.slice(-2)).toEqual([
      { date: '2026-12-06', lessons: 1, quizzes: 1 },
      { date: '2026-12-07', lessons: 0, quizzes: 0 },
    ]);
    expect(dashboard.classrooms[0]).toMatchObject({ completedIds: ['python-1'], bestScore: 3, nextLessonId: 'python-2' });
    const detail = await restarted.get(classroom).set('Cookie', cookie).expect(200);
    expect(detail.body.plan).toMatchObject({ source: 'built-in', steps: [{ lessonId: 'python-2' }, { lessonId: 'python-2' }, { lessonId: 'python-2' }] });
  });

  it('returns seven calendar dates across an India-time year boundary', () => {
    const days = activityDays(new Date('2026-12-31T18:31:00Z'), [], []);
    expect(days[0].date).toBe('2026-12-26');
    expect(days.at(-1)?.date).toBe('2027-01-01');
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

describe('study planner', () => {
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
