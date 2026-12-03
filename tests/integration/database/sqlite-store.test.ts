import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import type { RepositoryRef } from '../../../src/domain/repository-ref.js';
import {
  migrate,
  openDatabase,
  type SqliteDatabase,
} from '../../../src/infrastructure/database/sqlite.js';
import {
  SqliteStore,
  type SyncOutcome,
} from '../../../src/infrastructure/database/sqlite-store.js';
import { FakeClock, MINUTE } from '../../support/fake-clock.js';
import { createTempDir, type TempDir } from '../../support/temp-database.js';

const API: RepositoryRef = { provider: 'github', path: 'acme/api' };
const WEB: RepositoryRef = { provider: 'gitlab', path: 'acme/frontend/web' };
const START = '2026-11-25T12:00:00.000Z';

const OUTCOME: SyncOutcome = {
  status: 'success',
  issuesCount: 3,
  pullRequestsCount: 2,
  pipelineRunsCount: 5,
  apiCalls: 7,
  rateLimitRemaining: 4990,
};

let temp: TempDir;
let db: SqliteDatabase;
let clock: FakeClock;
let store: SqliteStore;

beforeEach(() => {
  temp = createTempDir();
  db = openDatabase(temp.file());
  migrate(db);
  clock = new FakeClock(START);
  store = new SqliteStore(db, clock);
});

afterEach(() => {
  db.close();
  temp.remove();
});

const syncRunRow = (id: number) =>
  db.prepare<[number], Record<string, unknown>>('SELECT * FROM sync_runs WHERE id = ?').get(id);

async function expectDomainError(promise: Promise<unknown>): Promise<DomainError> {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(DomainError);
  return error as DomainError;
}

describe('upsertRepository', () => {
  it('is idempotent: same id, one row, created_at kept', async () => {
    const first = await store.upsertRepository(API);
    clock.advance(5 * MINUTE);
    const second = await store.upsertRepository(API);

    expect(second).toBe(first);
    const rows = db.prepare('SELECT * FROM repositories').all();
    expect(rows).toEqual([
      expect.objectContaining({
        id: first,
        provider: 'github',
        path: 'acme/api',
        created_at: START,
      }),
    ]);
  });

  it('gives each repository its own id', async () => {
    expect(await store.upsertRepository(API)).not.toBe(await store.upsertRepository(WEB));
  });

  it('updates the details it receives and keeps the omitted ones', async () => {
    await store.upsertRepository(API, {
      defaultBranch: 'main',
      webUrl: 'https://example.test/api',
    });
    await store.upsertRepository(API, { defaultBranch: 'trunk' });

    const [summary] = await store.listRepositories();
    expect(summary).toMatchObject({ defaultBranch: 'trunk', webUrl: 'https://example.test/api' });
  });
});

describe('listRepositories', () => {
  it('returns repositories sorted by provider and path with last_synced_at', async () => {
    const webId = await store.upsertRepository(WEB);
    await store.upsertRepository(API);
    expect((await store.listRepositories()).map((r) => r.lastSyncedAt)).toEqual([null, null]);

    const runId = await store.startSync(webId, 'all');
    clock.advance(MINUTE);
    await store.finishSync(runId, OUTCOME);

    expect(await store.listRepositories()).toEqual([
      { repository: API, defaultBranch: null, webUrl: null, lastSyncedAt: null },
      {
        repository: WEB,
        defaultBranch: null,
        webUrl: null,
        lastSyncedAt: '2026-11-25T12:01:00.000Z',
      },
    ]);
  });
});

describe('sync run lifecycle', () => {
  it('startSync registers a running sync with scope and start time', async () => {
    const repoId = await store.upsertRepository(API);
    const runId = await store.startSync(repoId, 'pull_requests');

    expect(syncRunRow(runId)).toMatchObject({
      repository_id: repoId,
      scope: 'pull_requests',
      status: 'running',
      started_at: START,
      finished_at: null,
    });
  });

  it('finishSync records status, counts and duration, and updates last_synced_at', async () => {
    const repoId = await store.upsertRepository(API);
    const runId = await store.startSync(repoId, 'all');
    clock.advance(1500);

    const run = await store.finishSync(runId, { ...OUTCOME, status: 'partial' });

    expect(run).toEqual({
      id: runId,
      scope: 'all',
      status: 'partial',
      startedAt: START,
      finishedAt: '2026-11-25T12:00:01.500Z',
      durationMs: 1500,
      issuesCount: 3,
      pullRequestsCount: 2,
      pipelineRunsCount: 5,
      apiCalls: 7,
      rateLimitRemaining: 4990,
      errorCode: null,
      errorMessage: null,
    });
    const [summary] = await store.listRepositories();
    expect(summary?.lastSyncedAt).toBe('2026-11-25T12:00:01.500Z');
  });

  it('finishSync refuses a sync that is not running', async () => {
    const runId = await store.startSync(await store.upsertRepository(API), 'all');
    await store.finishSync(runId, OUTCOME);

    const error = await expectDomainError(store.finishSync(runId, OUTCOME));
    expect(error.code).toBe('STORAGE_ERROR');
    expect(error.retryable).toBe(false);
  });

  it('failSync stores the error code and a sanitized message', async () => {
    const runId = await store.startSync(await store.upsertRepository(API), 'all');
    clock.advance(2000);

    await store.failSync(runId, {
      code: 'UPSTREAM_ERROR',
      message: 'GitHub returned 502 using token ghp_abcdefghijklmnopqrstuvwxyz0123456789\u0007',
    });

    expect(syncRunRow(runId)).toMatchObject({
      status: 'failed',
      finished_at: '2026-11-25T12:00:02.000Z',
      duration_ms: 2000,
      error_code: 'UPSTREAM_ERROR',
      error_message: 'GitHub returned 502 using token [REDACTED]',
    });
    const [summary] = await store.listRepositories();
    expect(summary?.lastSyncedAt).toBeNull();
  });

  it('failSync leaves a finished sync untouched', async () => {
    const runId = await store.startSync(await store.upsertRepository(API), 'all');
    await store.finishSync(runId, OUTCOME);

    await store.failSync(runId, { code: 'INTERNAL_ERROR', message: 'late failure' });

    expect(syncRunRow(runId)).toMatchObject({ status: 'success', error_code: null });
  });
});

describe('sync concurrency', () => {
  it('rejects a second sync while another one is running for less than 10 minutes', async () => {
    const repoId = await store.upsertRepository(API);
    const first = await store.startSync(repoId, 'all');
    clock.advance(10 * MINUTE - 1);

    const error = await expectDomainError(store.startSync(repoId, 'all'));

    expect(error.code).toBe('STORAGE_ERROR');
    expect(error.retryable).toBe(true);
    expect(error.hint).toContain(START);
    expect(db.prepare('SELECT id FROM sync_runs').all()).toEqual([{ id: first }]);
  });

  it('marks a sync running for 10 minutes or more as failed and starts a new one', async () => {
    const repoId = await store.upsertRepository(API);
    const stale = await store.startSync(repoId, 'all');
    clock.advance(10 * MINUTE);

    const fresh = await store.startSync(repoId, 'all');

    expect(syncRunRow(stale)).toMatchObject({
      status: 'failed',
      error_code: 'INTERNAL_ERROR',
      duration_ms: 10 * MINUTE,
    });
    expect(syncRunRow(fresh)).toMatchObject({ status: 'running' });
  });

  it('only blocks syncs of the same repository', async () => {
    await store.startSync(await store.upsertRepository(API), 'all');

    await expect(store.startSync(await store.upsertRepository(WEB), 'all')).resolves.toBeTypeOf(
      'number',
    );
  });
});

describe('storage errors', () => {
  it('turns SQLite failures into STORAGE_ERROR without exposing SQL', async () => {
    const error = await expectDomainError(store.startSync(999, 'all')); // foreign key violation

    expect(error.code).toBe('STORAGE_ERROR');
    expect(error.retryable).toBe(true);
    expect(error.message).not.toMatch(/FOREIGN|INSERT|sync_runs/i);
    expect(error.cause).toBeDefined();
  });
});
