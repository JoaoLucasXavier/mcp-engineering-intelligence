// SQLite connection and migration runner (03-data-model §2–3).
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

export type SqliteDatabase = Database.Database;

/** Copied next to the compiled module by the `postbuild` script. */
export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));

const MIGRATION_FILE = /^(\d{3})_[a-z0-9_]+\.sql$/;

/**
 * Opens the database, creating the parent folder when needed, and applies the
 * connection PRAGMAs. WAL lets reads run while a sync writes; `busy_timeout`
 * waits up to 5 s for a lock before failing.
 */
export function openDatabase(path: string): SqliteDatabase {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  return db;
}

interface Migration {
  version: number;
  file: string;
}

function listMigrations(dir: string): Migration[] {
  const migrations = readdirSync(dir)
    .map((file) => ({ file, match: MIGRATION_FILE.exec(file) }))
    .filter((entry) => entry.match !== null)
    .map(({ file, match }) => ({ version: Number(match?.[1]), file }))
    .sort((a, b) => a.version - b.version);

  // Versions must be 1, 2, 3…: a gap or duplicate means a misnamed file.
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) {
      throw new Error(
        `Migration ${migration.file} is out of sequence: expected ${String(index + 1)}.`,
      );
    }
  });
  return migrations;
}

/**
 * Applies pending migrations in order. Each one runs in its own transaction
 * together with the `user_version` bump, so a failing migration leaves the
 * schema and the version exactly as they were. Returns the versions applied.
 */
export function migrate(db: SqliteDatabase, dir: string = MIGRATIONS_DIR): number[] {
  const current = db.pragma('user_version', { simple: true }) as number;
  const pending = listMigrations(dir).filter((migration) => migration.version > current);

  for (const { version, file } of pending) {
    const sql = readFileSync(join(dir, file), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${String(version)}`);
    })();
  }
  return pending.map((migration) => migration.version);
}
