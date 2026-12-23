import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDatabase(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      last_plan_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT,
      password_hash TEXT NOT NULL,
      session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id),
      verified_at INTEGER,
      verification_hash TEXT UNIQUE,
      verification_expires_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS password_resets (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id),
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_limits (
      key TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS diary_entries (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      day TEXT NOT NULL,
      title TEXT,
      note TEXT NOT NULL CHECK (note <> ''),
      format TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS diary_by_session_and_day ON diary_entries(session_id, day);
    CREATE TABLE IF NOT EXISTS diary_reminders (
      note_id TEXT PRIMARY KEY REFERENCES diary_entries(id) ON DELETE CASCADE,
      reminder_time TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      lease_until INTEGER NOT NULL DEFAULT 0,
      retry_at INTEGER NOT NULL DEFAULT 0,
      sent_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS classrooms (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      subject_id TEXT NOT NULL,
      goal TEXT NOT NULL,
      daily_minutes INTEGER NOT NULL CHECK (daily_minutes IN (15, 30, 45)),
      created_at TEXT NOT NULL,
      draft INTEGER NOT NULL DEFAULT 0 CHECK (draft IN (0, 1)),
      UNIQUE (session_id, subject_id)
    );
    CREATE TABLE IF NOT EXISTS custom_subjects (
      classroom_id TEXT PRIMARY KEY REFERENCES classrooms(id),
      session_id TEXT NOT NULL REFERENCES sessions(id),
      topic_key TEXT NOT NULL,
      payload TEXT NOT NULL,
      UNIQUE (session_id, topic_key)
    );
    CREATE TABLE IF NOT EXISTS archived_classrooms (
      classroom_id TEXT PRIMARY KEY REFERENCES classrooms(id)
    );
    CREATE TABLE IF NOT EXISTS completions (
      classroom_id TEXT NOT NULL REFERENCES classrooms(id),
      lesson_id TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      PRIMARY KEY (classroom_id, lesson_id)
    );
    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id INTEGER PRIMARY KEY,
      classroom_id TEXT NOT NULL REFERENCES classrooms(id),
      score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 3),
      attempted_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS quiz_by_classroom ON quiz_attempts(classroom_id);
    CREATE TABLE IF NOT EXISTS study_plans (
      classroom_id TEXT PRIMARY KEY REFERENCES classrooms(id),
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS prepared_lessons (
      classroom_id TEXT PRIMARY KEY REFERENCES classrooms(id) ON DELETE CASCADE,
      lesson_id TEXT NOT NULL,
      goal TEXT NOT NULL,
      daily_minutes INTEGER NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lesson_highlights (
      classroom_id TEXT NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
      lesson_id TEXT NOT NULL,
      block TEXT NOT NULL,
      start_offset INTEGER NOT NULL CHECK (start_offset >= 0),
      end_offset INTEGER NOT NULL CHECK (end_offset > start_offset),
      selected_text TEXT NOT NULL,
      PRIMARY KEY (classroom_id, lesson_id, block, start_offset, end_offset)
    );
    CREATE TABLE IF NOT EXISTS study_reminders (
      classroom_id TEXT PRIMARY KEY REFERENCES classrooms(id),
      reminder_time TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminder_deliveries (
      classroom_id TEXT NOT NULL REFERENCES classrooms(id),
      day TEXT NOT NULL,
      attempts INTEGER NOT NULL,
      lease_until INTEGER NOT NULL,
      retry_at INTEGER NOT NULL,
      sent_at INTEGER,
      PRIMARY KEY (classroom_id, day)
    );

    CREATE TRIGGER IF NOT EXISTS clear_plan_on_settings_change
    AFTER UPDATE OF goal, daily_minutes ON classrooms
    WHEN OLD.goal <> NEW.goal OR OLD.daily_minutes <> NEW.daily_minutes
    BEGIN
      DELETE FROM study_plans WHERE classroom_id = NEW.id;
    END;

    CREATE TRIGGER IF NOT EXISTS clear_plan_on_completion
    AFTER INSERT ON completions
    BEGIN
      DELETE FROM study_plans WHERE classroom_id = NEW.classroom_id;
    END;
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(accounts)').all();
    if (!columns.some(({ name }) => name === 'display_name')) {
      db.exec('ALTER TABLE accounts ADD COLUMN display_name TEXT');
    }
    const classroomColumns = db.prepare('PRAGMA table_info(classrooms)').all();
    if (!classroomColumns.some(({ name }) => name === 'draft')) {
      db.exec('ALTER TABLE classrooms ADD COLUMN draft INTEGER NOT NULL DEFAULT 0 CHECK (draft IN (0, 1))');
    }
    const diaryColumns = db.prepare('PRAGMA table_info(diary_entries)').all();
    if (!diaryColumns.some(({ name }) => name === 'title')) {
      db.exec('ALTER TABLE diary_entries ADD COLUMN title TEXT');
    }
    if (!diaryColumns.some(({ name }) => name === 'format')) {
      db.exec('ALTER TABLE diary_entries ADD COLUMN format TEXT');
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  return db;
}

const indiaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function indiaDay(date: Date) {
  return indiaDate.format(date);
}

export function activityDays(now: Date, completions: string[], passes: string[]) {
  const today = new Date(`${indiaDay(now)}T00:00:00Z`);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() - (6 - index));
    return { date: date.toISOString().slice(0, 10), lessons: 0, quizzes: 0 };
  });

  for (const [events, field] of [[completions, 'lessons'], [passes, 'quizzes']] as const) {
    for (const timestamp of events) {
      const eventDate = indiaDay(new Date(timestamp));
      const day = days.find(({ date }) => date === eventDate);
      if (day) day[field] += 1;
    }
  }
  return days;
}
