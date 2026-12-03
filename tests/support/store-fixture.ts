// Real SQLite store on a temporary file, migrated, with a fake clock.
import {
  migrate,
  openDatabase,
  type SqliteDatabase,
} from '../../src/infrastructure/database/sqlite.js';
import { SqliteStore } from '../../src/infrastructure/database/sqlite-store.js';
import { FakeClock } from './fake-clock.js';
import { createTempDir } from './temp-database.js';

export interface StoreFixture {
  db: SqliteDatabase;
  clock: FakeClock;
  store: SqliteStore;
  close(): void;
}

export function createStoreFixture(start: Date | string): StoreFixture {
  const temp = createTempDir();
  const db = openDatabase(temp.file());
  migrate(db);
  const clock = new FakeClock(start);
  return {
    db,
    clock,
    store: new SqliteStore(db, clock),
    close: () => {
      db.close();
      temp.remove();
    },
  };
}
