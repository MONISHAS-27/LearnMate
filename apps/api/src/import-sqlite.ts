import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';
import { openPostgres, type Database } from './persistence';

// Here order matters: insert parent rows first and load saved plans after completion triggers.
const importColumns = {
  sessions: ['id', 'last_plan_at'],
  accounts: ['id', 'email', 'display_name', 'password_hash', 'session_id', 'verified_at', 'verification_hash', 'verification_expires_at'],
  auth_sessions: ['token_hash', 'account_id', 'expires_at'],
  password_resets: ['account_id', 'token_hash', 'expires_at'],
  auth_limits: ['key', 'attempts', 'expires_at'],
  diary_entries: ['id', 'session_id', 'day', 'title', 'note', 'format', 'created_at'],
  diary_reminders: ['note_id', 'reminder_time', 'attempts', 'lease_until', 'retry_at', 'sent_at'],
  classrooms: ['id', 'session_id', 'subject_id', 'goal', 'daily_minutes', 'created_at', 'draft'],
  custom_subjects: ['classroom_id', 'session_id', 'topic_key', 'payload'],
  archived_classrooms: ['classroom_id'],
  completions: ['classroom_id', 'lesson_id', 'completed_at'],
  quiz_attempts: ['id', 'classroom_id', 'score', 'attempted_at'],
  study_plans: ['classroom_id', 'payload'],
  prepared_lessons: ['classroom_id', 'lesson_id', 'goal', 'daily_minutes', 'payload'],
  lesson_highlights: ['classroom_id', 'lesson_id', 'block', 'start_offset', 'end_offset', 'selected_text'],
  study_reminders: ['classroom_id', 'reminder_time'],
  reminder_deliveries: ['classroom_id', 'day', 'attempts', 'lease_until', 'retry_at', 'sent_at'],
} as const;

class ImportError extends Error {}

export async function importSqlite(sourcePath: string, target: Database) {
  if (target.dialect !== 'postgres') throw new ImportError('The import destination must be PostgreSQL.');
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    source.exec('BEGIN');
    const tables = new Set(source.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(({ name }) => name));
    if (!tables.has('sessions') || !tables.has('classrooms')) {
      throw new ImportError('The source file does not contain a StudieBerry database.');
    }
    if (source.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') {
      throw new ImportError('The SQLite backup failed its integrity check.');
    }
    const names = Object.keys(importColumns);
    return await target.transaction(async (tx) => {
      await tx.run(`LOCK TABLE ${names.join(', ')} IN SHARE ROW EXCLUSIVE MODE`);
      for (const name of names) {
        if (await tx.get(`SELECT 1 FROM ${name} LIMIT 1`)) {
          throw new ImportError(`The destination already contains rows in ${name}. Use an empty StudieBerry database or branch.`);
        }
      }
      const counts: Record<string, number> = {};
      for (const [table, expected] of Object.entries(importColumns)) {
        counts[table] = 0;
        if (!tables.has(table)) continue;
        const actual = new Set(source.prepare(`PRAGMA table_info(${table})`).all().map(({ name }) => name));
        const columns = expected.filter((column) => actual.has(column));
        if (!columns.length) throw new ImportError(`The SQLite table ${table} has no recognized columns.`);
        const read = source.prepare(`SELECT ${columns.join(', ')} FROM ${table} ORDER BY rowid`);
        read.setReadBigInts(true);
        const insert = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
        for (const row of read.iterate()) {
          await tx.run(insert, ...columns.map((column) => row[column] as SQLInputValue));
          counts[table] += 1;
        }
        const copied = await tx.get(`SELECT COUNT(*) AS count FROM ${table}`);
        if (Number(copied?.count) !== counts[table]) throw new ImportError(`Imported row count did not match for ${table}.`);
      }
      await tx.get(`
        SELECT setval(pg_get_serial_sequence('quiz_attempts', 'id'), COALESCE(MAX(id), 1), COUNT(*) > 0)
        FROM quiz_attempts
      `);
      return counts;
    });
  } finally {
    source.close();
  }
}

async function main() {
  const sourcePath = process.argv[2];
  const url = process.env.IMPORT_DATABASE_URL;
  if (!sourcePath || !url) {
    throw new ImportError('Provide a SQLite backup path and set IMPORT_DATABASE_URL to the empty PostgreSQL destination.');
  }
  const target = await openPostgres(url);
  try {
    const counts = await importSqlite(sourcePath, target);
    for (const [table, count] of Object.entries(counts)) console.log(`${table}: ${count}`);
    console.log('SQLite import committed successfully.');
  } finally {
    await target.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof ImportError ? error.message : 'SQLite import failed. Check the backup, target connection, and PostgreSQL permissions.');
    process.exitCode = 1;
  });
}
