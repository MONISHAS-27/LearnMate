import type { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

  const emptyServer = await guest.post('/api/auth/signin').send(credentials).expect(401);
  expect(emptyServer.body.message).toBe('No account was found for this email on this StudieBerry server. Check your email or select Create an account.');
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
  const wrongPassword = await request(server).post('/api/auth/signin').send({ ...credentials, password: 'incorrect' }).expect(401);
  const missingAccount = await request(server).post('/api/auth/signin').send({ ...credentials, email: 'missing@example.test' }).expect(401);
  expect(missingAccount.body).toEqual(emptyServer.body);
  expect(wrongPassword.body.message).toBe('The email or password is incorrect.');
  await request(server).post('/api/auth/forgot-password').send({ email: credentials.email }).expect(503);

  const secondBrowser = request.agent(server);
  await secondBrowser.post('/api/auth/signin').send(credentials).expect(200);
  expect((await secondBrowser.get('/api/diary/2026-12-08').expect(200)).body[0].note).toBe('My Java notes');
  await secondBrowser.get('/api/classrooms/' + room.body.id).expect(200);
  await app.close();
  const legacyDatabase = new DatabaseSync(databasePath);
  legacyDatabase.exec('ALTER TABLE accounts DROP COLUMN display_name');
  legacyDatabase.exec('ALTER TABLE classrooms DROP COLUMN draft');
  legacyDatabase.close();
  app = await createApp({ quiet: true, databasePath });
  const restarted = request(app.getHttpServer());
  expect((await restarted.get('/api/auth/me').set('Cookie', accountCookie).expect(200)).body).toEqual(signedUp.body);
  expect((await restarted.get('/api/classrooms').set('Cookie', accountCookie).expect(200)).body)
    .toMatchObject([{ id: room.body.id, draft: false }]);
  await restarted.put('/api/auth/profile').send({ displayName: 'Java Student' }).expect(401);
  await restarted.put('/api/auth/profile').set('Cookie', accountCookie).send({ displayName: '   ' }).expect(400);
  const profile = await restarted.put('/api/auth/profile').set('Cookie', accountCookie)
    .send({ displayName: '  Java Student  ' }).expect(200);
  expect(profile.body.account).toMatchObject({ id: signedUp.body.account.id, displayName: 'Java Student' });
  expect((await restarted.post('/api/auth/signin').send(credentials).expect(200)).body).toEqual(profile.body);
  await restarted.post('/api/auth/signout').set('Cookie', accountCookie).send({}).expect(200);
  expect((await restarted.get('/api/auth/me').set('Cookie', accountCookie).expect(200)).body.account).toBeNull();
  await restarted.get('/api/classrooms/' + room.body.id).set('Cookie', accountCookie).expect(404);
  await restarted.get('/api/dashboard').set('Cookie', accountCookie).expect(401);
});

it('resets a password with a single-use emailed link and signs out every existing session', async () => {
  temp = mkdtempSync(join(tmpdir(), 'learnmate-reset-'));
  const databasePath = join(temp, 'learnmate.sqlite');
  const messages: Delivery[] = [];
  const mailer: Mailer = {
    baseUrl: new URL('https://learnmate.example.test'),
    async send(message) { messages.push(message); },
  };
  app = await createApp({ quiet: true, databasePath, mailer });
  const server = app.getHttpServer();
  const firstBrowser = request.agent(server);
  const secondBrowser = request.agent(server);
  const signup = await firstBrowser.post('/api/auth/signup').send(credentials).expect(201);
  const signin = await secondBrowser.post('/api/auth/signin').send(credentials).expect(200);
  const cookies = [signup, signin].map((response) => String(response.headers['set-cookie'][0]).split(';')[0]);
  const room = await firstBrowser.post('/api/classrooms').send(classroom).expect(201);

  const unknown = await request(server).post('/api/auth/forgot-password').send({ email: 'unknown@example.test' }).expect(404);
  expect(unknown.body.message).toBe('No account was found for this email on this StudieBerry server. Check your email address and try again.');
  expect(messages).toHaveLength(0);
  const known = await request(server).post('/api/auth/forgot-password').send({ email: credentials.email }).expect(202);
  const repeated = await request(server).post('/api/auth/forgot-password').send({ email: credentials.email }).expect(202);
  expect(known.body).toEqual({ accepted: true });
  expect(repeated.body).toEqual(known.body);
  await expect.poll(() => messages.length).toBe(1);
  expect(messages[0].to).toBe('student@example.test');
  const token = messages[0].text.match(/https:\/\/learnmate\.example\.test\/reset-password#([\w-]{43})/)?.[1];
  expect(token).toBeTruthy();

  await app.close();
  app = await createApp({ quiet: true, databasePath, mailer });
  const restarted = request(app.getHttpServer());
  await restarted.post('/api/auth/reset-password').send({ token, password: 'short' }).expect(400);
  const newCredentials = { ...credentials, password: 'my-new-password-2026' };
  const reset = () => restarted.post('/api/auth/reset-password').send({ token, password: newCredentials.password });
  const responses = await Promise.all([reset(), reset()]);
  expect(responses.map(({ status }) => status).sort()).toEqual([200, 400]);
  for (const cookie of cookies) await restarted.get('/api/dashboard').set('Cookie', cookie).expect(401);
  await restarted.post('/api/auth/signin').send(credentials).expect(401);
  const newSession = request.agent(app.getHttpServer());
  await newSession.post('/api/auth/signin').send(newCredentials).expect(200);
  const dashboard = await newSession.get('/api/dashboard').expect(200);
  expect(dashboard.body.classrooms[0].id).toBe(room.body.id);
});

it('rejects superseded and expired reset links', async () => {
  let now = Date.parse('2026-12-12T09:00:00Z');
  const messages: Delivery[] = [];
  const mailer: Mailer = {
    baseUrl: new URL('https://learnmate.example.test'),
    async send(message) { messages.push(message); },
  };
  app = await createApp({ quiet: true, clock: () => new Date(now), databasePath: ':memory:', mailer });
  const client = request(app.getHttpServer());
  await client.post('/api/auth/signup').send(credentials).expect(201);
  const ask = () => client.post('/api/auth/forgot-password').send({ email: credentials.email }).expect(202);
  const reset = (index: number) => client.post('/api/auth/reset-password').send({
    token: messages[index].text.match(/#([\w-]{43})/)?.[1], password: 'new-password-2026',
  });
  await ask();
  await expect.poll(() => messages.length).toBe(1);
  now += 60_000;
  await ask();
  await expect.poll(() => messages.length).toBe(2);
  await reset(0).expect(400);
  now += 30 * 60_000;
  await reset(1).expect(400);
  await client.post('/api/auth/signin').send(credentials).expect(200);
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
  expect(messages[1]).toMatchObject({ to: 'student@example.test', subject: 'StudieBerry reminder for Java' });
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

it('emails only the scheduled diary note at a later India time and persists delivery across restarts', async () => {
  temp = mkdtempSync(join(tmpdir(), 'learnmate-diary-reminders-'));
  const databasePath = join(temp, 'learnmate.sqlite');
  let now = new Date('2026-12-08T19:00:00Z'); // December 9 in India.
  const messages: Delivery[] = [];
  let fail = false;
  let failedSubject: string | undefined;
  const mailer: Mailer = {
    baseUrl: new URL('https://learnmate.example.test'),
    async send(message) {
      if (fail) {
        failedSubject = message.subject;
        throw new Error('Test mail failure');
      }
      messages.push(message);
    },
  };
  const options = { quiet: true, clock: () => now, databasePath, mailer };
  app = await createApp(options);
  const server = app.getHttpServer();
  const owner = request.agent(server);
  const signup = await owner.post('/api/auth/signup').send(credentials).expect(201);
  const cookie = String(signup.headers['set-cookie'][0]).split(';')[0];
  const path = '/api/diary/2026-12-10';
  const first = (await owner.post(path).send({ note: 'Old draft.' }).expect(201)).body[0];
  const second = (await owner.post(path).send({ note: 'Another note.' }).expect(201)).body[1];
  const reminder = `${path}/${first.id}/reminder`;
  const secondReminder = `${path}/${second.id}/reminder`;
  const time = { time: '09:00' };
  await request(server).put(reminder).send(time).expect(401);
  await owner.put(reminder).send(time).expect(409);
  await owner.post('/api/auth/send-verification').send({}).expect(200);
  const token = messages[0].text.match(/#([\w-]{43})/)?.[1];
  await owner.post('/api/auth/verify-email').send({ token }).expect(200);
  messages.length = 0;

  const oldPath = '/api/diary/2026-12-08';
  const { id: oldId } = (await owner.post(oldPath).send({ note: 'Earlier note.' }).expect(201)).body[0];
  await owner.put(`${oldPath}/${oldId}/reminder`).send(time).expect(409);
  const other = request.agent(server);
  await other.post('/api/auth/signup').send({ ...credentials, email: 'other@example.test' }).expect(201);
  await other.put(reminder).send(time).expect(404);
  await owner.put(`/api/diary/2026-12-11/${first.id}/reminder`).send(time).expect(404);
  await owner.put(reminder).send({ time: '24:00' }).expect(400);
  await owner.put(reminder).send(time).expect(200);
  await owner.put(secondReminder).send(time).expect(200);
  await owner.put(secondReminder).send({ time: null }).expect(200);
  const note = 'Review Java loops.\nTry a nested loop.';
  const edited = await owner.put(`${path}/${first.id}`).send({ note }).expect(200);
  expect(edited.body).toEqual([{ id: first.id, note, reminderTime: '09:00', reminderSent: false }, second]);
  await app.get(Reminders).sendDue();
  expect(messages).toHaveLength(0);

  await app.close();
  app = await createApp(options);
  const restarted = request(app.getHttpServer());
  expect((await restarted.get(path).set('Cookie', cookie).expect(200)).body).toEqual(edited.body);
  const scheduler = app.get(Reminders);
  now = new Date('2026-12-10T03:29:30Z'); // 08:59:30 in India.
  const updateReminder = (next: string | null) => restarted.put(reminder).set('Cookie', cookie).send({ time: next });
  await updateReminder('08:58').expect(409);
  await updateReminder('08:59').expect(409);
  await updateReminder('09:05').expect(200);
  expect((await updateReminder('09:00').expect(200)).body[0].reminderTime).toBe('09:00');
  await restarted.put(secondReminder).set('Cookie', cookie).send(time).expect(200);
  await restarted.put(secondReminder).set('Cookie', cookie).send({ time: null }).expect(200);
  await scheduler.sendDue();
  expect(messages).toHaveLength(0);
  now = new Date('2026-12-10T03:30:00Z');
  fail = true;
  await scheduler.sendDue();
  expect(messages).toHaveLength(0);
  fail = false;
  now = new Date('2026-12-10T03:34:00Z');
  await scheduler.sendDue();
  expect(messages).toHaveLength(0);
  now = new Date('2026-12-10T03:35:00Z');
  await Promise.all([scheduler.sendDue(), scheduler.sendDue()]);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({
    to: 'student@example.test',
    text: `Hey, future me!\n\nHere's what I wanted you to remember.\n\n${note}\n\n— Your past self\n\nSent by StudieBerry for your 2026-12-10 diary entry.`,
  });
  expect([
    'Hey, your past self has something to tell you!',
    "You've got a little message from yourself.",
    'Special delivery from your past self!',
    'You wrote it for a reason. Make it happen!',
    'Some thoughts deserve a second visit.',
  ]).toContain(messages[0].subject);
  expect(messages[0].subject).toBe(failedSubject);
  expect((await restarted.get(path).set('Cookie', cookie).expect(200)).body[0].reminderSent).toBe(true);
  await updateReminder('09:06').expect(409);
  await updateReminder(null).expect(409);
  await app.close();
  app = await createApp(options);
  await app.get(Reminders).sendDue();
  now = new Date('2026-12-11T03:35:00Z');
  await app.get(Reminders).sendDue();
  expect(messages).toHaveLength(1);
});
