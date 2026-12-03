import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MIGRATIONS_DIR,
  migrate,
  openDatabase,
  type SqliteDatabase,
} from '../../../src/infrastructure/database/sqlite.js';
import { createTempDir, type TempDir } from '../../support/temp-database.js';

const TABLES = [
  'issues',
  'pipeline_runs',
  'pull_requests',
  'repositories',
  'repository_snapshots',
  'sync_runs',
];

let temp: TempDir;
let db: SqliteDatabase;

beforeEach(() => {
  temp = createTempDir();
  db = openDatabase(temp.file());
});

afterEach(() => {
  db.close();
  temp.remove();
});

const userVersion = (): number => db.pragma('user_version', { simple: true }) as number;

const schema = (): { type: string; name: string; sql: string | null }[] =>
  db
    .prepare<[], { type: string; name: string; sql: string | null }>(
      "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all();

const tableNames = (): string[] =>
  schema()
    .filter((entry) => entry.type === 'table')
    .map((entry) => entry.name);

/** A migrations folder with the real 001_init.sql plus the given extra files. */
function migrationsDir(extra: Record<string, string> = {}): string {
  const dir = temp.file('migrations');
  mkdirSync(dir);
  copyFileSync(join(MIGRATIONS_DIR, '001_init.sql'), join(dir, '001_init.sql'));
  for (const [name, sql] of Object.entries(extra)) writeFileSync(join(dir, name), sql);
  return dir;
}

describe('openDatabase', () => {
  it('applies the connection PRAGMAs', () => {
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('busy_timeout', { simple: true })).toBe(5000);
    expect(db.pragma('synchronous', { simple: true })).toBe(1); // NORMAL
  });

  it('creates the parent folder of DATABASE_PATH', () => {
    const nested = temp.file('a/b/c/engineering.db');
    const other = openDatabase(nested);
    other.close();
    expect(existsSync(nested)).toBe(true);
  });
});

describe('migrate', () => {
  it('creates the 001_init schema and sets user_version to 1', () => {
    expect(migrate(db)).toEqual([1]);
    expect(userVersion()).toBe(1);
    expect(tableNames()).toEqual(TABLES);
  });

  it('applies nothing when run twice', () => {
    migrate(db);
    const before = schema();
    expect(migrate(db)).toEqual([]);
    expect(userVersion()).toBe(1);
    expect(schema()).toEqual(before);
  });

  it('bumps user_version once per migration, applying only the pending ones', () => {
    const dir = migrationsDir();
    expect(migrate(db, dir)).toEqual([1]);

    writeFileSync(join(dir, '002_add_notes.sql'), 'CREATE TABLE notes (id INTEGER PRIMARY KEY);');
    expect(migrate(db, dir)).toEqual([2]);
    expect(userVersion()).toBe(2);
    expect(tableNames()).toContain('notes');
  });

  it('rolls back a failing migration entirely, keeping the previous version', () => {
    const dir = migrationsDir({
      '002_broken.sql': 'CREATE TABLE half_done (id INTEGER PRIMARY KEY);\nCREATE TABLE oops (;',
    });

    expect(() => migrate(db, dir)).toThrow();
    expect(userVersion()).toBe(1);
    expect(tableNames()).toEqual(TABLES);
    expect(tableNames()).not.toContain('half_done');
  });

  it('refuses migrations out of sequence', () => {
    const dir = migrationsDir({ '003_skipped_two.sql': 'SELECT 1;' });

    expect(() => migrate(db, dir)).toThrow(/out of sequence/);
    expect(userVersion()).toBe(0);
  });

  it('ships a 001_init.sql identical to the schema in 03-data-model §4', () => {
    const spec = readFileSync(new URL('../../../specs/03-data-model.md', import.meta.url), 'utf8');
    const section = spec.slice(spec.indexOf('## 4. Schema'));
    const block = /```sql\n([\s\S]*?)```/.exec(section)?.[1];

    expect(block).toBeDefined();
    expect(readFileSync(join(MIGRATIONS_DIR, '001_init.sql'), 'utf8')).toBe(block);
  });
});
