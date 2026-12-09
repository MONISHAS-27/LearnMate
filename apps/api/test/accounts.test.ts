import type { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { Delivery, Mailer } from '../src/mail';
import { Reminders } from '../src/reminders';

let app: INestApplication | undefined;
let temp: string | undefined;
const credentials = { email: 'Student@example.test', password: 'learn-java-2026' };
const classroom = { subjectId: 'java', goal: 'Learn Java objects', dailyMinutes: 15 };

afterEach(async () => {
  await app?.close();
  app = undefined;
  if (temp) rmSync(temp, { recursive: true, force: true });
  temp = undefined;
});

it('creates a persistent account, claims existing guest data, and revokes the cookie at sign-out', async () => {
  temp = mkdtempSync(join(tmpdir(), 'learnmate-account-'));
  const databasePath = join(temp, 'learnmate.sqlite');
  app = await createApp({ quiet: true, databasePath });
  const server = app.getHttpServer();
  const guest = request.agent(server);
  const room = await guest.post('/api/classrooms').send(classroom).expect(201);
  const guestCookie = String(room.headers['set-cookie'][0]).split(';')[0];
  await guest.post('/api/diary/2026-12-08').send({ note: 'My Java notes' }).expect(201);
  await guest.get('/api/dashboard').expect(401);

  await guest.post('/api/auth/signup').send({ ...credentials, password: 'short' }).expect(400);
  const signedUp = await guest.post('/api/auth/signup').send(credentials).expect(201);
  expect(signedUp.body).toMatchObject({ account: { email: 'student@example.test', emailVerified: false }, mailConfigured: false });
  const authorization = String(signedUp.headers['set-cookie'][0]);
  expect(authorization).toMatch(/^learnmate_auth=.*HttpOnly.*SameSite=Lax/);
  const accountCookie = authorization.split(';')[0];
  await guest.get('/api/classrooms/' + room.body.id).expect(200);
  expect((await guest.get('/api/dashboard').expect(200)).body.classrooms[0].id).toBe(room.body.id);
  await request(server).get('/api/classrooms/' + room.body.id).set('Cookie', guestCookie).expect(404);
  await request(server).post('/api/auth/signup').send({ ...credentials, email: 'STUDENT@EXAMPLE.TEST' }).expect(409);
  await request(server).post('/api/auth/signin').send({ ...credentials, password: 'incorrect' }).expect(401);

  const secondBrowser = request.agent(server);
  await secondBrowser.post('/api/auth/signin').send(credentials).expect(200);
  expect((await secondBrowser.get('/api/diary/2026-12-08').expect(200)).body[0].note).toBe('My Java notes');
  await secondBrowser.get('/api/classrooms/' + room.body.id).expect(200);
  await app.close();
  app = await createApp({ quiet: true, databasePath });
  const restarted = request(app.getHttpServer());
  expect((await restarted.get('/api/auth/me').set('Cookie', accountCookie).expect(200)).body).toEqual(signedUp.body);
  await restarted.post('/api/auth/signout').set('Cookie', accountCookie).send({}).expect(200);
  expect((await restarted.get('/api/auth/me').set('Cookie', accountCookie).expect(200)).body.account).toBeNull();
  await restarted.get('/api/classrooms/' + room.body.id).set('Cookie', accountCookie).expect(404);
  await restarted.get('/api/dashboard').set('Cookie', accountCookie).expect(401);
});

it('verifies the account and delivers a scheduled current plan once, including after an SMTP retry', async () => {
  temp = mkdtempSync(join(tmpdir(), 'learnmate-reminders-'));
  const databasePath = join(temp, 'learnmate.sqlite');
  let now = new Date('2026-12-08T12:00:00Z'); // 17:30 in India.
  let fail = false;
  const messages: Delivery[] = [];
  const mailer: Mailer = {
    baseUrl: new URL('https://learnmate.example.test'),
    async send(message) {
      if (fail) throw new Error('Test mail failure');
      messages.push(message);
    },
  };
  app = await createApp({ quiet: true, clock: () => now, databasePath, mailer });
  const server = app.getHttpServer();
  const browser = request.agent(server);
  const reminders = app.get(Reminders);
  const signup = await browser.post('/api/auth/signup').send(credentials).expect(201);
  const cookie = String(signup.headers['set-cookie'][0]).split(';')[0];
  const room = await browser.post('/api/classrooms').send(classroom).expect(201);
  const id = room.body.id;
  const path = '/api/classrooms/' + id;
  await request(server).get(path + '/reminder').expect(401);
  await browser.put(path + '/reminder').send({ time: '18:00' }).expect(409);

  await browser.post('/api/auth/send-verification').send({}).expect(200);
  await browser.post('/api/auth/send-verification').send({}).expect(429);
  const verification = messages[0].text.match(/#([\w-]{43})/)?.[1];
  expect(verification).toBeTruthy();
  expect(messages[0].to).toBe('student@example.test');
  await request(server).post('/api/auth/verify-email').send({ token: verification }).expect(200);
  await request(server).post('/api/auth/verify-email').send({ token: verification }).expect(400);
  expect((await browser.get('/api/auth/me').expect(200)).body.account.emailVerified).toBe(true);

  const other = request.agent(server);
  await other.post('/api/auth/signup').send({ ...credentials, email: 'other@example.test' }).expect(201);
  await other.put(path + '/reminder').send({ time: '18:00' }).expect(404);
  await browser.put(path + '/reminder').send({ time: '25:00' }).expect(400);
  await browser.put(path + '/reminder').send({ time: '18:00' }).expect(200);
  await browser.post(path + '/study-plan').send({}).expect(200);
  await browser.put(path + '/lessons/java-1/completion').send({}).expect(200);
  await reminders.sendDue();
  expect(messages).toHaveLength(1);

  now = new Date('2026-12-08T12:30:00Z');
  fail = true;
  await reminders.sendDue();
  expect(messages).toHaveLength(1);
  fail = false;
  now = new Date('2026-12-08T12:34:00Z');
  await reminders.sendDue();
  expect(messages).toHaveLength(1);
  now = new Date('2026-12-08T12:35:00Z');
  await Promise.all([reminders.sendDue(), reminders.sendDue()]);
  expect(messages).toHaveLength(2);
  expect(messages[1]).toMatchObject({ to: 'student@example.test', subject: 'LearnMate reminder for Java' });
  expect(messages[1].text).toContain('Control flow and methods');
  expect(messages[1].text).toContain('https://learnmate.example.test' + path.replace('/api', ''));
  await reminders.sendDue();
  expect(messages).toHaveLength(2);

  await app.close();
  app = await createApp({ quiet: true, clock: () => now, databasePath, mailer });
  const restarted = request(app.getHttpServer());
  const resumed = app.get(Reminders);
  await resumed.sendDue();
  expect(messages).toHaveLength(2);
  expect((await restarted.get(path + '/reminder').set('Cookie', cookie).expect(200)).body).toEqual({ time: '18:00' });
  await restarted.put(path + '/reminder').set('Cookie', cookie).send({ time: null }).expect(200);
  now = new Date('2026-12-09T13:00:00Z');
  await resumed.sendDue();
  expect(messages).toHaveLength(2);
});
