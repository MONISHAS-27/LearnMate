import 'reflect-metadata';
import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Module,
  Param, Post, Put, Query, Req, Res,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { Accounts, AUTH_COOKIE, SESSION_DURATION, tokenPattern } from './accounts';
import type { StudyAI } from './ai';
import { subjects, subjectSummary } from './curriculum';
import { openPostgres, openSqlite } from './persistence';
import { Learning } from './learning';
import type { Mailer } from './mail';
import { createPlanner, type Planner } from './planner';
import { Reminders } from './reminders';

const SESSION_COOKIE = 'learnmate_session';
const settingsInput = z.object({
  goal: z.string().trim().min(3).max(240),
  dailyMinutes: z.union([z.literal(15), z.literal(30), z.literal(45)]),
});
const classroomInput = settingsInput.extend({ subjectId: z.string().min(1).max(40) });
const customClassroomInput = settingsInput.extend({
  title: z.string().trim().min(1).max(80).refine((title) => /[\p{L}\p{N}]/u.test(title))
    .transform((title) => title.replace(/\s+/g, ' ')),
});
const lessonBatchInput = z.object({ lessonId: z.string().min(1).max(80) });
const highlightInput = z.object({
  block: z.string().max(80).regex(/^(?:explanation|example|practice|guide\.(?:check|(?:exampleSteps|practiceSteps)\.\d+|sections\.\d+\.(?:heading|explanation|points\.\d+\.(?:label|detail))))$/),
  start: z.number().int().min(0).max(100_000),
  end: z.number().int().min(1).max(100_000),
  text: z.string().min(1).max(12_000),
}).refine(({ start, end, text }) => end - start === text.length && text.trim().length > 0);
const highlightsInput = z.object({ highlights: z.array(highlightInput).min(1).max(350) });
const archiveInput = z.object({ archived: z.boolean() });
const choice = z.number().int().min(0).max(2);
const quizInput = z.object({ answers: z.tuple([choice, choice, choice]) });
const diaryMonthInput = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const diaryDayInput = z.iso.date();
const diaryIdInput = z.uuid();
const diaryFormatInput = z.array(z.object({
  insert: z.string().min(1).max(4001),
  attributes: z.object({
    bold: z.literal(true).optional(), italic: z.literal(true).optional(),
    list: z.enum(['bullet', 'ordered']).optional(),
  }).strict().optional(),
}).strict()).min(1).max(4001);
const diaryNoteInput = z.object({
  note: z.string().max(4000).refine((note) => note.trim().length > 0),
  title: z.string().trim().max(80).optional(),
  format: diaryFormatInput.optional(),
}).refine(({ note, format }) => !format || format.map(({ insert }) => insert).join('') === `${note}\n`);
const emailInput = z.string().trim().toLowerCase().pipe(z.email().max(254));
const credentialsInput = z.object({ email: emailInput, password: z.string().min(1).max(128) });
const newPasswordInput = z.string().min(8).max(128);
const displayNameInput = z.string().trim().min(1).max(80).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
const profileInput = z.object({ displayName: displayNameInput });
const signupInput = credentialsInput.extend({ password: newPasswordInput, displayName: displayNameInput.optional() });
const verificationInput = z.object({ token: z.string().regex(tokenPattern) });
const resetRequestInput = z.object({ email: emailInput });
const resetPasswordInput = verificationInput.extend({ password: newPasswordInput });
const reminderInput = z.object({ time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable() });

function requestCookie(req: Request, name: string) {
  const prefix = `${name}=`;
  return req.headers.cookie?.split(';').map((entry) => entry.trim())
    .find((entry) => entry.startsWith(prefix))?.slice(prefix.length);
}

function cookieOptions(req: Request) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: req.secure, path: '/' };
}

function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException('Check the submitted fields and try again.');
  return result.data;
}

@Controller('api')
class LearningController {
  constructor(@Inject(Learning) private learning: Learning, @Inject(Accounts) private accounts: Accounts) {}

  private async session(req: Request, res: Response) {
    const account = await this.accounts.current(requestCookie(req, AUTH_COOKIE));
    if (account) return account.session_id;
    const candidate = requestCookie(req, SESSION_COOKIE);
    const session = await this.learning.session(candidate);
    if (session !== candidate) {
      res.cookie(SESSION_COOKIE, session, { ...cookieOptions(req), maxAge: SESSION_DURATION });
    }
    return session;
  }

  @Get('health')
  health() {
    return this.learning.health();
  }

  @Get('subjects')
  subjects() {
    return subjects.map((subject) => ({ ...subjectSummary(subject), aiAvailable: this.learning.aiAvailable }));
  }

  @Get('classrooms')
  async list(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.learning.list(await this.session(req, res));
  }

  @Post('classrooms')
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    return this.learning.create(await this.session(req, res), validate(classroomInput, body));
  }

  @Post('classrooms/catalog')
  async startCatalogClassroom(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const input = validate(classroomInput, body);
    const sessionId = this.learning.aiAvailable
      ? (await this.accounts.require(requestCookie(req, AUTH_COOKIE))).session_id
      : await this.session(req, res);
    return this.learning.startCatalogClassroom(sessionId, input);
  }

  @Post('classrooms/custom')
  async createCustom(@Req() req: Request, @Body() body: unknown) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    return this.learning.createCustom(account.session_id, validate(customClassroomInput, body));
  }

  @Post('classrooms/:id/add')
  @HttpCode(200)
  async addCustom(@Req() req: Request, @Param('id') id: string) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    return this.learning.addCustom(account.session_id, id);
  }

  @Delete('classrooms/:id')
  @HttpCode(204)
  async deleteCustom(@Req() req: Request, @Param('id') id: string) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    await this.learning.deleteCustom(account.session_id, id);
  }

  @Post('classrooms/:id/expand')
  @HttpCode(200)
  async expandCustom(@Req() req: Request, @Param('id') id: string) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    return this.learning.expandCustom(account.session_id, id);
  }

  @Post('classrooms/:id/lesson-batches')
  @HttpCode(200)
  async unlockBatch(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    return this.learning.unlockBatch(account.session_id, id, validate(lessonBatchInput, body).lessonId);
  }

  @Post('classrooms/:id/lessons/:lessonId/prepare-next')
  @HttpCode(204)
  async prepareNextLesson(@Req() req: Request, @Param('id') id: string, @Param('lessonId') lessonId: string) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    await this.learning.prepareNextLesson(account.session_id, id, lessonId);
  }

  @Post('classrooms/:id/lessons/:lessonId/improve')
  @HttpCode(200)
  async improveLesson(@Req() req: Request, @Param('id') id: string, @Param('lessonId') lessonId: string) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    return this.learning.improveLesson(account.session_id, id, lessonId);
  }

  @Post('classrooms/:id/final-quiz')
  @HttpCode(200)
  async prepareFinalQuiz(@Req() req: Request, @Param('id') id: string) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    return this.learning.prepareFinalQuiz(account.session_id, id);
  }

  @Get('classrooms/:id')
  async detail(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('id') id: string) {
    return this.learning.detail(await this.session(req, res), id);
  }

  @Put('classrooms/:id/settings')
  async settings(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('id') id: string, @Body() body: unknown) {
    return this.learning.updateSettings(await this.session(req, res), id, validate(settingsInput, body));
  }

  @Put('classrooms/:id/archive')
  async archive(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('id') id: string, @Body() body: unknown) {
    return this.learning.setArchived(await this.session(req, res), id, validate(archiveInput, body).archived);
  }

  @Put('classrooms/:id/lessons/:lessonId/completion')
  async complete(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('id') id: string, @Param('lessonId') lessonId: string) {
    return this.learning.complete(await this.session(req, res), id, lessonId);
  }

  @Get('classrooms/:id/lessons/:lessonId/highlights')
  async highlights(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('id') id: string, @Param('lessonId') lessonId: string) {
    return this.learning.lessonHighlights(await this.session(req, res), id, lessonId);
  }

  @Get('classrooms/:id/lessons/:lessonId/references')
  async references(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('id') id: string, @Param('lessonId') lessonId: string) {
    return this.learning.lessonReferences(await this.session(req, res), id, lessonId);
  }

  @Post('classrooms/:id/lessons/:lessonId/highlights')
  @HttpCode(200)
  async saveHighlights(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('id') id: string, @Param('lessonId') lessonId: string, @Body() body: unknown) {
    return this.learning.lessonHighlights(await this.session(req, res), id, lessonId, validate(highlightsInput, body).highlights);
  }

  @Post('classrooms/:id/quiz-attempts')
  @HttpCode(200)
  async quiz(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('id') id: string, @Body() body: unknown) {
    return this.learning.submitQuiz(await this.session(req, res), id, validate(quizInput, body).answers);
  }

  @Post('classrooms/:id/study-plan')
  @HttpCode(200)
  async plan(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('id') id: string) {
    return this.learning.plan(await this.session(req, res), id);
  }

  @Get('dashboard')
  async dashboard(@Req() req: Request) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    return this.learning.dashboard(account.session_id);
  }

  @Get('diary')
  async diaryMonth(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Query('month') month: unknown) {
    return this.learning.diaryMonth(await this.session(req, res), validate(diaryMonthInput, month));
  }

  @Get('diary/entries')
  async diaryEntries(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Query('month') month: unknown) {
    return this.learning.diaryEntries(await this.session(req, res), validate(diaryMonthInput, month));
  }

  @Get('diary/:day')
  async diaryDay(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('day') day: string) {
    return this.learning.diaryDay(await this.session(req, res), validate(diaryDayInput, day));
  }

  @Post('diary/:day')
  async addDiaryNote(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('day') day: string, @Body() body: unknown) {
    return this.learning.addDiaryNote(await this.session(req, res), validate(diaryDayInput, day), validate(diaryNoteInput, body));
  }

  @Put('diary/:day/:id')
  async updateDiaryNote(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('day') day: string, @Param('id') id: string, @Body() body: unknown) {
    return this.learning.updateDiaryNote(await this.session(req, res), validate(diaryDayInput, day), validate(diaryIdInput, id), validate(diaryNoteInput, body));
  }
}

@Controller('api')
class AccountController {
  constructor(@Inject(Accounts) private accounts: Accounts, @Inject(Reminders) private reminders: Reminders) {}

  @Get('auth/me')
  async me(@Req() req: Request) {
    return this.accounts.status(await this.accounts.current(requestCookie(req, AUTH_COOKIE)));
  }

  @Put('auth/profile')
  async updateProfile(@Req() req: Request, @Body() body: unknown) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    return this.accounts.updateDisplayName(account, validate(profileInput, body).displayName);
  }

  @Post('auth/signup')
  async signUp(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    if (await this.accounts.current(requestCookie(req, AUTH_COOKIE))) throw new BadRequestException('Sign out before creating a new account.');
    const { rawToken, status } = await this.accounts.signUp(validate(signupInput, body), req.ip ?? '', requestCookie(req, SESSION_COOKIE));
    res.cookie(AUTH_COOKIE, rawToken, { ...cookieOptions(req), maxAge: SESSION_DURATION });
    res.clearCookie(SESSION_COOKIE, cookieOptions(req));
    return status;
  }

  @Post('auth/signin')
  @HttpCode(200)
  async signIn(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const { rawToken, status } = await this.accounts.signIn(validate(credentialsInput, body), req.ip ?? '', requestCookie(req, AUTH_COOKIE));
    res.cookie(AUTH_COOKIE, rawToken, { ...cookieOptions(req), maxAge: SESSION_DURATION });
    return status;
  }

  @Post('auth/signout')
  @HttpCode(200)
  signOut(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(AUTH_COOKIE, cookieOptions(req));
    return this.accounts.signOut(requestCookie(req, AUTH_COOKIE));
  }

  @Post('auth/forgot-password')
  @HttpCode(202)
  requestPasswordReset(@Req() req: Request, @Body() body: unknown) {
    return this.accounts.requestPasswordReset(validate(resetRequestInput, body).email, req.ip ?? '');
  }

  @Post('auth/reset-password')
  @HttpCode(200)
  async resetPassword(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const { token, password } = validate(resetPasswordInput, body);
    await this.accounts.resetPassword(token, password, req.ip ?? '');
    res.clearCookie(AUTH_COOKIE, cookieOptions(req));
    return this.accounts.signOut(requestCookie(req, AUTH_COOKIE));
  }

  @Post('auth/send-verification')
  @HttpCode(200)
  async sendVerification(@Req() req: Request) {
    return this.accounts.sendVerification(await this.accounts.require(requestCookie(req, AUTH_COOKIE)), req.ip ?? '');
  }

  @Post('auth/verify-email')
  @HttpCode(200)
  verifyEmail(@Body() body: unknown) {
    return this.accounts.verify(validate(verificationInput, body).token);
  }

  @Get('classrooms/:id/reminder')
  async reminder(@Req() req: Request, @Param('id') id: string) {
    return this.reminders.get((await this.accounts.require(requestCookie(req, AUTH_COOKIE))).session_id, id);
  }

  @Put('classrooms/:id/reminder')
  async setReminder(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    return this.reminders.set(account.session_id, id, validate(reminderInput, body).time, account.verified_at !== null);
  }

  @Put('diary/:day/:id/reminder')
  async setDiaryReminder(@Req() req: Request, @Param('day') day: string, @Param('id') id: string, @Body() body: unknown) {
    const account = await this.accounts.require(requestCookie(req, AUTH_COOKIE));
    return this.reminders.setDiary(account.session_id, validate(diaryDayInput, day), validate(diaryIdInput, id),
      validate(reminderInput, body).time, account.verified_at !== null);
  }
}

export async function createApp(options: {
  databasePath?: string; databaseUrl?: string; planner?: Planner; clock?: () => Date; webRoot?: string; quiet?: boolean;
  mailer?: Mailer; scheduleReminders?: boolean; studyAI?: StudyAI;
} = {}) {
  const databaseUrl = options.databaseUrl ?? (options.databasePath === undefined ? process.env.DATABASE_URL : undefined);
  const db = databaseUrl ? await openPostgres(databaseUrl) : openSqlite(options.databasePath ?? process.env.DATABASE_PATH ?? 'data/learnmate.sqlite');
  const learning = new Learning(db, options.planner ?? createPlanner(options.studyAI), options.clock, options.studyAI);
  const accounts = new Accounts(db, learning, options.mailer, options.clock);
  const reminders = new Reminders(db, learning, options.mailer, options.clock);
  @Module({
    controllers: [LearningController, AccountController],
    providers: [
      { provide: Learning, useValue: learning },
      { provide: Accounts, useValue: accounts },
      { provide: Reminders, useValue: reminders },
      { provide: 'DB_LIFECYCLE', useValue: { async onApplicationShutdown() { await reminders.close(); await db.close(); } } },
    ],
  })
  class AppModule {}

  const app = await NestFactory.create<NestExpressApplication>(AppModule, options.quiet ? { logger: false } : {});
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
  app.use('/api', (req: Request, res: Response, next: () => void) => {
    res.set('Cache-Control', 'private, no-store');
    if (['POST', 'PUT'].includes(req.method)) {
      if (req.headers['sec-fetch-site'] === 'cross-site') {
        res.status(403).json({ message: 'Cross-site writes are unavailable.' });
        return;
      }
      if (!req.is('application/json')) {
        res.status(415).json({ message: 'Send a JSON request.' });
        return;
      }
    }
    next();
  });

  const webRoot = options.webRoot;
  if (webRoot && existsSync(join(webRoot, 'index.html'))) {
    app.use(express.static(webRoot, { index: false, redirect: false }));
    app.use((req: Request, res: Response, next: () => void) => {
      if (req.method === 'GET' && /^\/(?:$|(?:courses|journal|signin|signup|account|verify-email|forgot-password|reset-password)\/?$|classrooms\/[^/.]+(?:\/(?:quiz|lessons\/[^/.]+))?\/?$)/.test(req.path)) {
        res.sendFile(join(webRoot, 'index.html'));
        return;
      }
      next();
    });
  }
  await app.init();
  if (options.scheduleReminders) reminders.start();
  return app;
}
