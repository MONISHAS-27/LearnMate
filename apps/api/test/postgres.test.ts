import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from '../src/app';
import { importSqlite } from '../src/import-sqlite';
import { openPostgres } from '../src/persistence';
import type { Delivery, Mailer } from '../src/mail';
import { Reminders } from '../src/reminders';

const postgresUrl = process.env.TEST_DATABASE_URL;

it.skipIf(!postgresUrl)('imports existing SQLite data and serves it through PostgreSQL', async () => {
  const schema = 'studieberry_test_' + randomUUID().replaceAll('-', '');
  const admin = new Client({ connectionString: postgresUrl });
  const databaseUrl = new URL(postgresUrl!);
  databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
  const directory = mkdtempSync(join(tmpdir(), 'studieberry-import-'));
  const databasePath = join(directory, 'backup.sqlite');
  let app: INestApplication | undefined;
  let schemaCreated = false;
  const messages: Delivery[] = [];
  const mailer: Mailer = {
    baseUrl: new URL('https://studieberry.example.test'),
    async send(message) { messages.push(message); },
  };
  let now = new Date('2026-12-24T08:00:00Z'); // 13:30 in India.
  const clock = () => now;
  const credentials = { email: 'learner@example.test', password: 'studieberry-test-password', displayName: 'Study learner' };
  const notePath = '/api/diary/2026-12-24';

  try {
    app = await createApp({ databasePath, clock, mailer, quiet: true });
    const learner = request.agent(app.getHttpServer());
    await learner.post('/api/auth/signup').send(credentials).expect(201);
    await learner.post('/api/auth/send-verification').send({}).expect(200);
    const token = messages.shift()?.text.match(/#([\w-]{43})/)?.[1];
    expect(token).toBeTruthy();
    await learner.post('/api/auth/verify-email').send({ token }).expect(200);

    const classroom = await learner.post('/api/classrooms')
      .send({ subjectId: 'python', dailyMinutes: 15, goal: 'Review Python' }).expect(201);
    const classroomPath = '/api/classrooms/' + classroom.body.id;
    const first = await learner.post(notePath).send({ title: 'Plan', note: 'Review Python today.' }).expect(201);
    const second = await learner.post(notePath).send({ note: 'Review again tomorrow.' }).expect(201);
    const noteIds = second.body.map(({ id }: { id: string }) => id);
    await learner.put(`${notePath}/${first.body[0].id}/reminder`).send({ time: '14:00' }).expect(200);
    await learner.put(classroomPath + '/reminder').send({ time: '14:00' }).expect(200);
    await learner.put(classroomPath + '/lessons/python-1/completion').send({}).expect(200);
    await learner.post(classroomPath + '/quiz-attempts').send({ answers: [1, 2, 0] }).expect(200);
    await app.close();
    app = undefined;

    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    schemaCreated = true;
    const destination = await openPostgres(databaseUrl.href);
    try {
      expect(await importSqlite(databasePath, destination)).toMatchObject({
        accounts: 1, classrooms: 1, diary_entries: 2, diary_reminders: 1, completions: 1, quiz_attempts: 1, study_reminders: 1,
      });
      await expect(importSqlite(databasePath, destination)).rejects.toThrow('The destination already contains rows');
    } finally {
      await destination.close();
    }

    app = await createApp({ databaseUrl: databaseUrl.href, clock, mailer, quiet: true });
    const migrated = request.agent(app.getHttpServer());
    const login = await migrated.post('/api/auth/signin')
      .send({ email: credentials.email, password: credentials.password }).expect(200);
    expect(login.body.account).toMatchObject({ displayName: credentials.displayName, emailVerified: true });
    const notes = await migrated.get(notePath).expect(200);
    expect(notes.body.map(({ id }: { id: string }) => id)).toEqual(noteIds);
    expect(notes.body[0]).toMatchObject({ title: 'Plan', reminderTime: '14:00' });
    await migrated.put(`${notePath}/${noteIds[0]}`).send({ note: 'Review Python variables today.' }).expect(200);
    await migrated.post(classroomPath + '/quiz-attempts').send({ answers: [1, 2, 0] }).expect(200);
    const dashboard = await migrated.get('/api/dashboard').expect(200);
    expect(dashboard.body.classrooms[0]).toMatchObject({
      completedIds: ['python-1'], bestScore: 3, quizMarks: [{ attempt: 1 }, { attempt: 2 }],
    });

    now = new Date('2026-12-24T08:30:00Z');
    const reminders = app.get(Reminders);
    await Promise.all([reminders.sendDue(), reminders.sendDue()]);
    expect(messages).toHaveLength(2);
    expect(messages.some(({ text }) => text.includes('Review Python variables today.'))).toBe(true);
    expect((await migrated.get(notePath).expect(200)).body[0].reminderSent).toBe(true);
    await reminders.sendDue();
    expect(messages).toHaveLength(2);
  } finally {
    await app?.close();
    if (schemaCreated) await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
    rmSync(directory, { recursive: true, force: true });
  }
});
