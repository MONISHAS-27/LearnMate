import 'reflect-metadata';
import {
  BadRequestException, Body, Controller, Get, HttpCode, Inject, Module,
  Param, Post, Put, Query, Req, Res,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { subjects, subjectSummary } from './curriculum';
import { openDatabase } from './database';
import { Learning } from './learning';
import { createOpenAIPlanner, type Planner } from './planner';

const SESSION_COOKIE = 'learnmate_session';
const settingsInput = z.object({
  goal: z.string().trim().min(3).max(240),
  dailyMinutes: z.union([z.literal(15), z.literal(30), z.literal(45)]),
});
const classroomInput = settingsInput.extend({ subjectId: z.string().min(1).max(40) });
const archiveInput = z.object({ archived: z.boolean() });
const choice = z.number().int().min(0).max(2);
const quizInput = z.object({ answers: z.tuple([choice, choice, choice]) });
const diaryMonthInput = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const diaryDayInput = z.iso.date();
const diaryIdInput = z.uuid();
const diaryNoteInput = z.object({ note: z.string().max(4000).refine((note) => note.trim().length > 0) });

function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException('Check the submitted fields and try again.');
  return result.data;
}

@Controller('api')
class LearningController {
  constructor(@Inject(Learning) private learning: Learning) {}

  private session(req: Request, res: Response) {
    const prefix = `${SESSION_COOKIE}=`;
    const candidate = req.headers.cookie?.split(';').map((entry) => entry.trim())
      .find((entry) => entry.startsWith(prefix))?.slice(prefix.length);
    const session = this.learning.session(candidate);
    if (session !== candidate) {
      res.cookie(SESSION_COOKIE, session, {
        httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', maxAge: 30 * 24 * 60 * 60 * 1000,
      });
    }
    res.set('Cache-Control', 'private, no-store');
    return session;
  }

  @Get('health')
  health() {
    return this.learning.health();
  }

  @Get('subjects')
  subjects() {
    return subjects.map(subjectSummary);
  }

  @Get('classrooms')
  list(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.learning.list(this.session(req, res));
  }

  @Post('classrooms')
  create(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    return this.learning.create(this.session(req, res), validate(classroomInput, body));
  }

  @Get('classrooms/:id')
  detail(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('id') id: string) {
    return this.learning.detail(this.session(req, res), id);
  }

  @Put('classrooms/:id/settings')
  settings(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('id') id: string, @Body() body: unknown) {
    return this.learning.updateSettings(this.session(req, res), id, validate(settingsInput, body));
  }

  @Put('classrooms/:id/archive')
  archive(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('id') id: string, @Body() body: unknown) {
    return this.learning.setArchived(this.session(req, res), id, validate(archiveInput, body).archived);
  }

  @Put('classrooms/:id/lessons/:lessonId/completion')
  complete(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('id') id: string, @Param('lessonId') lessonId: string) {
    return this.learning.complete(this.session(req, res), id, lessonId);
  }

  @Post('classrooms/:id/quiz-attempts')
  @HttpCode(200)
  quiz(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('id') id: string, @Body() body: unknown) {
    return this.learning.submitQuiz(this.session(req, res), id, validate(quizInput, body).answers);
  }

  @Post('classrooms/:id/study-plan')
  @HttpCode(200)
  plan(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('id') id: string) {
    return this.learning.plan(this.session(req, res), id);
  }

  @Get('dashboard')
  dashboard(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.learning.dashboard(this.session(req, res));
  }

  @Get('diary')
  diaryMonth(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Query('month') month: unknown) {
    return this.learning.diaryMonth(this.session(req, res), validate(diaryMonthInput, month));
  }

  @Get('diary/:day')
  diaryDay(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('day') day: string) {
    return this.learning.diaryDay(this.session(req, res), validate(diaryDayInput, day));
  }

  @Post('diary/:day')
  addDiaryNote(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('day') day: string, @Body() body: unknown) {
    return this.learning.addDiaryNote(this.session(req, res), validate(diaryDayInput, day), validate(diaryNoteInput, body).note);
  }

  @Put('diary/:day/:id')
  updateDiaryNote(@Req() req: Request, @Res({ passthrough: true }) res: Response,
    @Param('day') day: string, @Param('id') id: string, @Body() body: unknown) {
    return this.learning.updateDiaryNote(this.session(req, res), validate(diaryDayInput, day), validate(diaryIdInput, id), validate(diaryNoteInput, body).note);
  }
}

export async function createApp(options: {
  databasePath?: string; planner?: Planner; clock?: () => Date; webRoot?: string; quiet?: boolean;
} = {}) {
  const db = openDatabase(options.databasePath ?? process.env.DATABASE_PATH ?? 'data/learnmate.sqlite');
  const learning = new Learning(db, options.planner, options.clock);
  @Module({
    controllers: [LearningController],
    providers: [
      { provide: Learning, useValue: learning },
      { provide: 'DB_LIFECYCLE', useValue: { onApplicationShutdown: () => db.close() } },
    ],
  })
  class AppModule {}

  const app = await NestFactory.create<NestExpressApplication>(AppModule, options.quiet ? { logger: false } : {});
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
  app.use('/api', (req: Request, res: Response, next: () => void) => {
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
      if (req.method === 'GET' && /^\/(?:$|courses\/?$|classrooms\/[^/.]+(?:\/(?:quiz|lessons\/[^/.]+))?\/?$)/.test(req.path)) {
        res.sendFile(join(webRoot, 'index.html'));
        return;
      }
      next();
    });
  }
  await app.init();
  return app;
}

export function serverPlanner() {
  return createOpenAIPlanner(process.env.OPENAI_API_KEY, process.env.OPENAI_MODEL);
}
