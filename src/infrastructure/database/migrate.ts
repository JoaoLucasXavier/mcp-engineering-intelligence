// `pnpm run db:migrate`: applies pending migrations to DATABASE_PATH.
// Reads only DATABASE_PATH, so it works without the rest of the configuration.
import { DEFAULT_DATABASE_PATH } from '../../config/env.js';
import { migrate, openDatabase } from './sqlite.js';

const path = process.env['DATABASE_PATH'] || DEFAULT_DATABASE_PATH;
const db = openDatabase(path);
try {
  const applied = migrate(db);
  const summary = applied.length === 0 ? 'already up to date' : `applied ${applied.join(', ')}`;
  process.stderr.write(`db:migrate: ${path}: ${summary}\n`);
} finally {
  db.close();
}
