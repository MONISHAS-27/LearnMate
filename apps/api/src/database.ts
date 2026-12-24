import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { tableSchema } from './schema';

export function openSqliteFile(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;

    ${tableSchema('sqlite')}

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
