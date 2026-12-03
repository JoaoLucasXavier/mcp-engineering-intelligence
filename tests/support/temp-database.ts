// Unique SQLite file under os.tmpdir() per test (06-testing §2), removed at the end.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface TempDir {
  path: string;
  /** Path for a database file inside the folder. */
  file(name?: string): string;
  remove(): void;
}

export function createTempDir(): TempDir {
  const path = mkdtempSync(join(tmpdir(), 'mcp-ei-'));
  return {
    path,
    file: (name = 'test.db') => join(path, name),
    remove: () => {
      rmSync(path, { recursive: true, force: true });
    },
  };
}
