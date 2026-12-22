import { ConflictException, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { DatabaseSync } from 'node:sqlite';
import { indiaDay } from './database';
import type { Learning } from './learning';
import type { Mailer } from './mail';

const indiaTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const claimDuration = 120_000;
const retryDelay = 5 * 60_000;
const maxAttempts = 3;

type DueReminder = { classroom_id: string; session_id: string; email: string };

export class Reminders {
  private readonly logger = new Logger(Reminders.name);
  private timer?: NodeJS.Timeout;
  private sending?: Promise<void>;
  private closed = false;

  constructor(private db: DatabaseSync, private learning: Learning, private mailer?: Mailer,
    private clock = () => new Date()) {}

  get(sessionId: string, classroomId: string) {
    this.learning.savedClassroom(sessionId, classroomId);
    const saved = this.db.prepare('SELECT reminder_time FROM study_reminders WHERE classroom_id = ?').get(classroomId);
    return { time: typeof saved?.reminder_time === 'string' ? saved.reminder_time : null };
  }

  set(sessionId: string, classroomId: string, time: string | null, emailVerified: boolean) {
    const classroom = this.learning.savedClassroom(sessionId, classroomId);
    if (time === null) {
      this.db.prepare('DELETE FROM study_reminders WHERE classroom_id = ?').run(classroomId);
    } else {
      if (!this.mailer) throw new ServiceUnavailableException('Email delivery is not configured.');
      if (!emailVerified) throw new ConflictException('Verify your email before scheduling reminders.');
      if (classroom.archived || this.learning.summary(classroom).isComplete) {
        throw new ConflictException('Reminders are available for classrooms you are still studying.');
      }
      this.db.prepare(`
        INSERT INTO study_reminders (classroom_id, reminder_time) VALUES (?, ?)
        ON CONFLICT(classroom_id) DO UPDATE SET reminder_time = excluded.reminder_time
      `).run(classroomId, time);
    }
    return { time };
  }

  start() {
    if (!this.mailer || this.timer) return;
    const check = () => { void this.sendDue().catch(() => this.logger.error('The study reminder check failed.')); };
    this.timer = setInterval(check, 30_000);
    this.timer.unref();
    check();
  }

  async close() {
    this.closed = true;
    clearInterval(this.timer);
    await this.sending?.catch(() => undefined);
  }

  sendDue() {
    if (!this.mailer || this.closed) return Promise.resolve();
    return this.sending ??= this.deliver(this.mailer).finally(() => { this.sending = undefined; });
  }

  private async deliver(mailer: Mailer) {
    const now = this.clock();
    const day = indiaDay(now);
    const due = this.db.prepare(`
      SELECT reminders.classroom_id, classrooms.session_id, accounts.email FROM study_reminders AS reminders
      JOIN classrooms ON classrooms.id = reminders.classroom_id
      JOIN accounts ON accounts.session_id = classrooms.session_id
      LEFT JOIN archived_classrooms ON archived_classrooms.classroom_id = classrooms.id
      LEFT JOIN reminder_deliveries AS delivery ON delivery.classroom_id = reminders.classroom_id AND delivery.day = ?
      WHERE reminders.reminder_time <= ? AND accounts.verified_at IS NOT NULL AND archived_classrooms.classroom_id IS NULL
        AND (delivery.classroom_id IS NULL OR (delivery.sent_at IS NULL AND delivery.attempts < ?
          AND delivery.lease_until <= ? AND delivery.retry_at <= ?))
    `).all(day, indiaTime.format(now), maxAttempts, now.getTime(), now.getTime()) as unknown as DueReminder[];

    for (const { classroom_id: id, session_id: session, email } of due) {
      if (this.closed || indiaDay(this.clock()) !== day) break;
      const plan = await this.learning.reminderPlan(session, id).catch((error: unknown) => {
        if (!(error instanceof NotFoundException)) throw error;
      });
      if (!plan || this.closed) continue;
      const attemptTime = this.clock();
      if (indiaDay(attemptTime) !== day) break;
      const stamp = attemptTime.getTime();
      const lease = stamp + claimDuration;
      const claim = this.db.prepare(`
        INSERT INTO reminder_deliveries (classroom_id, day, attempts, lease_until, retry_at)
        SELECT classroom_id, ?, 1, ?, 0 FROM study_reminders WHERE classroom_id = ? AND reminder_time <= ?
          AND NOT EXISTS (SELECT 1 FROM archived_classrooms WHERE archived_classrooms.classroom_id = study_reminders.classroom_id)
        ON CONFLICT(classroom_id, day) DO UPDATE SET attempts = attempts + 1, lease_until = excluded.lease_until
        WHERE sent_at IS NULL AND attempts < ? AND lease_until <= ? AND retry_at <= ?
        RETURNING attempts
      `).get(day, lease, id, indiaTime.format(attemptTime), maxAttempts, stamp, stamp);
      if (!claim) continue;

      try {
        const url = new URL(`/classrooms/${id}`, mailer.baseUrl);
        const steps = plan.steps.map(({ minutes, task }, index) => `${index + 1}. ${minutes} min — ${task}`).join('\n');
        await mailer.send({ to: email, subject: `LearnMate reminder for ${plan.subject}`,
          text: `Your ${plan.subject} study plan for ${day}\n\nGoal: ${plan.goal}\n\n${steps}\n\nOpen your classroom to study or turn off reminders.\n${url.href}`,
          messageId: `<learnmate-${id}-${day}@${mailer.baseUrl.hostname}>`,
        });
        this.db.prepare('UPDATE reminder_deliveries SET sent_at = ?, lease_until = 0 WHERE classroom_id = ? AND day = ? AND lease_until = ?')
          .run(this.clock().getTime(), id, day, lease);
      } catch {
        this.db.prepare('UPDATE reminder_deliveries SET retry_at = ?, lease_until = 0 WHERE classroom_id = ? AND day = ? AND lease_until = ?')
          .run(this.clock().getTime() + retryDelay, id, day, lease);
        this.logger.warn('The SMTP server could not deliver a study reminder.');
      }
    }
  }
}
