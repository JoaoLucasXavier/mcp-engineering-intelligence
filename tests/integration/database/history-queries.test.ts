import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PipelineRun, RepositorySnapshot } from '../../../src/domain/entities.js';
import type { RepositoryRef } from '../../../src/domain/repository-ref.js';
import { READ_QUERIES } from '../../../src/infrastructure/database/sqlite-store.js';
import { aPipelineRun, NOW } from '../../support/domain-builders.js';
import { MINUTE } from '../../support/fake-clock.js';
import { createStoreFixture, type StoreFixture } from '../../support/store-fixture.js';

const API: RepositoryRef = { provider: 'github', path: 'acme/api' };
const WEB: RepositoryRef = { provider: 'gitlab', path: 'acme/frontend/web' };
const UNKNOWN: RepositoryRef = { provider: 'bitbucket', path: 'acme/never-synced' };
const HOUR = 60 * MINUTE;

let f: StoreFixture;

beforeEach(() => {
  f = createStoreFixture(NOW);
});

afterEach(() => {
  f.close();
});

const snapshotWith = (openPullRequests: number): RepositorySnapshot => ({
  takenAt: f.clock.now().toISOString(),
  openIssues: 4,
  criticalUnassignedIssues: 1,
  openPullRequests,
  draftPullRequests: 0,
  unapprovedPullRequests: 2,
  failingPullRequests: 0,
  medianPrAgeDays: 1.5,
  failedRunsLast50: 3,
});

/** One successful sync of `repo` at the current clock time; returns its snapshot. */
async function syncAt(
  repo: RepositoryRef,
  openPullRequests: number,
  pipelineRuns?: PipelineRun[],
): Promise<RepositorySnapshot> {
  const syncRunId = await f.store.startSync(await f.store.upsertRepository(repo), 'all');
  const snapshot = snapshotWith(openPullRequests);
  await f.store.saveSync({
    syncRunId,
    status: 'success',
    pipelineRuns,
    snapshot,
    apiCalls: 1,
    rateLimitRemaining: null,
  });
  return snapshot;
}

describe('getLatestSnapshots', () => {
  it('returns domain snapshots newest first, up to the limit, for that repository only', async () => {
    const first = await syncAt(API, 5);
    f.clock.advance(HOUR);
    await syncAt(WEB, 99);
    const second = await syncAt(API, 6);
    f.clock.advance(HOUR);
    const third = await syncAt(API, 7);

    expect(await f.store.getLatestSnapshots(API, 2)).toEqual([third, second]);
    expect(await f.store.getLatestSnapshots(API, 10)).toEqual([third, second, first]);
  });

  it('returns nothing for a repository that was never synced', async () => {
    expect(await f.store.getLatestSnapshots(UNKNOWN, 5)).toEqual([]);
  });
});

describe('getHistory', () => {
  it('returns snapshots and sync runs inside the range, oldest first', async () => {
    await syncAt(API, 5); // 12:00, before the range
    f.clock.advance(HOUR);
    const inside1 = await syncAt(API, 6); // 13:00
    f.clock.advance(HOUR);
    const failedId = await f.store.startSync(await f.store.upsertRepository(API), 'issues'); // 14:00
    await f.store.failSync(failedId, { code: 'RATE_LIMITED', message: 'rate limited' });
    f.clock.advance(HOUR);
    const inside2 = await syncAt(API, 7); // 15:00
    f.clock.advance(HOUR);
    await syncAt(API, 8); // 16:00, after the range

    const history = await f.store.getHistory(
      API,
      { from: '2026-11-25T13:00:00Z', to: '2026-11-25T12:00:00-03:00' }, // 13:00–15:00 UTC, inclusive
      30,
    );

    expect(history.snapshots).toEqual([inside1, inside2]);
    expect(history.syncRuns.map((run) => [run.startedAt, run.status, run.scope])).toEqual([
      ['2026-11-25T13:00:00.000Z', 'success', 'all'],
      ['2026-11-25T14:00:00.000Z', 'failed', 'issues'],
      ['2026-11-25T15:00:00.000Z', 'success', 'all'],
    ]);
    expect(history.syncRuns[1]).toMatchObject({ errorCode: 'RATE_LIMITED', durationMs: 0 });
  });

  it('keeps the most recent snapshots when the range holds more than the limit', async () => {
    await syncAt(API, 5);
    f.clock.advance(HOUR);
    const second = await syncAt(API, 6);
    f.clock.advance(HOUR);
    const third = await syncAt(API, 7);

    const history = await f.store.getHistory(
      API,
      { from: '2026-11-01T00:00:00Z', to: '2026-11-30T00:00:00Z' },
      2,
    );

    expect(history.snapshots).toEqual([second, third]);
    expect(history.syncRuns).toHaveLength(3);
  });

  it('returns empty history for a repository that was never synced', async () => {
    expect(
      await f.store.getHistory(
        UNKNOWN,
        { from: '2026-11-01T00:00:00Z', to: '2026-11-30T00:00:00Z' },
        30,
      ),
    ).toEqual({ snapshots: [], syncRuns: [] });
  });
});

describe('getRecentPipelineRuns', () => {
  it('returns domain runs of the branch, newest first, up to the limit', async () => {
    const at = (hour: number) => `2026-11-25T${String(hour).padStart(2, '0')}:00:00.000Z`;
    await syncAt(API, 5, [
      aPipelineRun({ id: 'a', branch: 'main', startedAt: at(8) }),
      aPipelineRun({ id: 'b', branch: 'main', startedAt: at(10), status: 'failure' }),
      aPipelineRun({ id: 'c', branch: 'feature/x', startedAt: at(11) }),
      aPipelineRun({ id: 'd', branch: 'main', startedAt: at(9) }),
      aPipelineRun({ id: 'e', branch: 'main', startedAt: null, status: 'in_progress' }),
    ]);
    await syncAt(WEB, 5, [aPipelineRun({ id: 'z', branch: 'main', startedAt: at(11) })]);

    const runs = await f.store.getRecentPipelineRuns(API, 'main', 3);

    expect(runs.map((run) => run.id)).toEqual(['b', 'd', 'a']);
    expect(runs[0]).toEqual(
      aPipelineRun({ id: 'b', branch: 'main', startedAt: at(10), status: 'failure' }),
    );
    expect((await f.store.getRecentPipelineRuns(API, 'main', 10)).map((run) => run.id)).toEqual([
      'b',
      'd',
      'a',
      'e',
    ]);
  });

  it('returns nothing for a repository that was never synced', async () => {
    expect(await f.store.getRecentPipelineRuns(UNKNOWN, 'main', 10)).toEqual([]);
  });
});

describe('read queries use the indexes from 001_init.sql', () => {
  const plan = (sql: string, params: unknown[]): string =>
    f.db
      .prepare<unknown[], { detail: string }>(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...params)
      .map((row) => row.detail)
      .join('\n');

  it.each([
    ['latestSnapshots', [1, 5], 'idx_snapshots_repo_time'],
    ['snapshotsInRange', [1, '2026-11-01', '2026-11-30', 30], 'idx_snapshots_repo_time'],
    ['syncRunsInRange', [1, '2026-11-01', '2026-11-30'], 'idx_sync_runs_repo_time'],
    ['recentPipelineRuns', [1, 'main', 10], 'idx_runs_repo_branch_time'],
  ] as const)('%s → %s', (query, params, index) => {
    expect(plan(READ_QUERIES[query], [...params])).toContain(`USING INDEX ${index}`);
  });
});
