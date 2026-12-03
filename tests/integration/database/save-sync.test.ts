import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SyncPayload } from '../../../src/application/ports.js';
import type {
  Issue,
  PipelineRun,
  PipelineStatus,
  PullRequestDetails,
  RepositorySnapshot,
} from '../../../src/domain/entities.js';
import { DomainError } from '../../../src/domain/errors.js';
import type { RepositoryRef } from '../../../src/domain/repository-ref.js';
import { buildSnapshot, diffSnapshots } from '../../../src/domain/snapshot.js';
import {
  aPipelineRun,
  aPullRequest,
  anIssue,
  NOW,
  THRESHOLDS,
} from '../../support/domain-builders.js';
import { MINUTE } from '../../support/fake-clock.js';
import { createStoreFixture, type StoreFixture } from '../../support/store-fixture.js';

const API: RepositoryRef = { provider: 'github', path: 'acme/api' };

const ISSUES: Issue[] = [
  anIssue({ number: 1, labels: ['bug'] }),
  anIssue({ number: 2, labels: ['critical'], assignees: [] }),
  anIssue({ number: 3, state: 'closed', closedAt: NOW.toISOString() }),
];
const PULL_REQUESTS: PullRequestDetails[] = [
  aPullRequest({ number: 10 }),
  aPullRequest({ number: 11, draft: true, checks: { state: 'failure', failed: [], total: 1 } }),
];
const RUNS: PipelineRun[] = [
  aPipelineRun({ id: '100' }),
  aPipelineRun({ id: '101', status: 'failure' }),
];

let f: StoreFixture;

beforeEach(() => {
  f = createStoreFixture(NOW);
});

afterEach(() => {
  f.close();
});

const count = (table: string): number =>
  (f.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

const rows = (sql: string): Record<string, unknown>[] =>
  f.db.prepare<[], Record<string, unknown>>(sql).all();

/** Starts a sync and saves the given collections with a snapshot computed by the domain. */
async function sync(
  collections: Pick<SyncPayload, 'issues' | 'pullRequests' | 'pipelineRuns'> = {
    issues: ISSUES,
    pullRequests: PULL_REQUESTS,
    pipelineRuns: RUNS,
  },
  status: SyncPayload['status'] = 'success',
) {
  const repositoryId = await f.store.upsertRepository(API);
  const syncRunId = await f.store.startSync(repositoryId, 'all');
  const snapshot = buildSnapshot(
    collections.issues ?? [],
    collections.pullRequests ?? [],
    collections.pipelineRuns ?? [],
    THRESHOLDS,
    f.clock.now(),
  );
  const saved = await f.store.saveSync({
    syncRunId,
    status,
    ...collections,
    snapshot,
    apiCalls: 4,
    rateLimitRemaining: 4000,
  });
  return { ...saved, syncRunId, snapshot };
}

describe('saveSync', () => {
  it('saves issues, pull requests, runs and the snapshot, and finishes the sync', async () => {
    const { syncRun, snapshotId, syncRunId } = await sync();

    expect(count('issues')).toBe(3);
    expect(count('pull_requests')).toBe(2);
    expect(count('pipeline_runs')).toBe(2);
    expect(
      rows('SELECT id, sync_run_id, open_issues, open_pull_requests FROM repository_snapshots'),
    ).toEqual([{ id: snapshotId, sync_run_id: syncRunId, open_issues: 2, open_pull_requests: 2 }]);
    expect(syncRun).toMatchObject({
      id: syncRunId,
      status: 'success',
      issuesCount: 3,
      pullRequestsCount: 2,
      pipelineRunsCount: 2,
      apiCalls: 4,
      rateLimitRemaining: 4000,
    });
  });

  it('maps pull request details to the stored columns', async () => {
    await sync();

    expect(rows('SELECT * FROM pull_requests WHERE number = 11')[0]).toMatchObject({
      draft: 1,
      approved: 1,
      checks_state: 'failure',
      additions: 40,
      deletions: 10,
      source_branch: 'feature/x',
      target_branch: 'main',
    });
  });

  it('stores dates as ISO-8601 UTC with milliseconds', async () => {
    await sync({
      issues: [
        anIssue({ createdAt: '2026-11-20T09:30:00+02:00', updatedAt: '2026-11-21T10:00:00Z' }),
      ],
      pipelineRuns: [aPipelineRun({ startedAt: '2026-11-20T10:00:00-03:00', finishedAt: null })],
    });

    expect(rows('SELECT created_at, updated_at, synced_at FROM issues')).toEqual([
      {
        created_at: '2026-11-20T07:30:00.000Z',
        updated_at: '2026-11-21T10:00:00.000Z',
        synced_at: NOW.toISOString(),
      },
    ]);
    expect(rows('SELECT started_at, finished_at FROM pipeline_runs')).toEqual([
      { started_at: '2026-11-20T13:00:00.000Z', finished_at: null },
    ]);
  });

  it('stores titles sanitized and capped at 200 characters', async () => {
    await sync({ issues: [anIssue({ title: `Crash\u0007 ${'x'.repeat(300)}` })] });

    const [issue] = rows('SELECT title FROM issues');
    expect(String(issue?.title)).toHaveLength(200);
    expect(String(issue?.title)).toMatch(/^Crash x+…\[truncated\]$/);
  });

  it('never stores pull request descriptions (03-data-model §1)', async () => {
    const description = 'SECRET-DESCRIPTION-MARKER';
    await sync({ pullRequests: [aPullRequest({ description })] });

    expect(f.db.serialize().includes(Buffer.from(description))).toBe(false);
  });

  it('updates stored rows instead of duplicating them', async () => {
    await sync({
      issues: [anIssue({ title: 'Old' })],
      pipelineRuns: [aPipelineRun({ status: 'in_progress' })],
    });
    f.clock.advance(MINUTE);
    await sync({
      issues: [anIssue({ title: 'New' })],
      pipelineRuns: [aPipelineRun({ status: 'success' })],
    });

    expect(rows('SELECT title FROM issues')).toEqual([{ title: 'New' }]);
    expect(rows('SELECT status FROM pipeline_runs')).toEqual([{ status: 'success' }]);
  });

  it('closes open items the fetch no longer returns; a closed PR later becomes merged', async () => {
    await sync();
    f.clock.advance(MINUTE);
    await sync({
      issues: [ISSUES[0] as Issue],
      pullRequests: [PULL_REQUESTS[0] as PullRequestDetails],
    });

    expect(rows('SELECT number, state FROM issues ORDER BY number')).toEqual([
      { number: 1, state: 'open' },
      { number: 2, state: 'closed' },
      { number: 3, state: 'closed' },
    ]);
    expect(rows('SELECT number, state FROM pull_requests ORDER BY number')).toEqual([
      { number: 10, state: 'open' },
      { number: 11, state: 'closed' },
    ]);

    f.clock.advance(MINUTE);
    await sync({
      pullRequests: [
        PULL_REQUESTS[0] as PullRequestDetails,
        aPullRequest({ number: 11, state: 'merged' }),
      ],
    });
    expect(rows('SELECT state FROM pull_requests WHERE number = 11')).toEqual([
      { state: 'merged' },
    ]);
  });

  it('leaves collections that were not fetched untouched', async () => {
    await sync();
    f.clock.advance(MINUTE);
    const { syncRun } = await sync({ issues: [] }, 'partial');

    expect(rows("SELECT COUNT(*) AS n FROM issues WHERE state = 'open'")).toEqual([{ n: 0 }]);
    expect(rows("SELECT COUNT(*) AS n FROM pull_requests WHERE state = 'open'")).toEqual([
      { n: 2 },
    ]);
    expect(count('pipeline_runs')).toBe(2);
    expect(syncRun).toMatchObject({ status: 'partial', issuesCount: 0, pullRequestsCount: 0 });
  });

  it('rolls back everything when a write fails midway', async () => {
    const repositoryId = await f.store.upsertRepository(API);
    const syncRunId = await f.store.startSync(repositoryId, 'all');
    const brokenRun = aPipelineRun({ status: 'exploded' as PipelineStatus }); // violates the CHECK

    const error: unknown = await f.store
      .saveSync({
        syncRunId,
        status: 'success',
        issues: ISSUES,
        pullRequests: PULL_REQUESTS,
        pipelineRuns: [RUNS[0] as PipelineRun, brokenRun],
        snapshot: buildSnapshot(ISSUES, PULL_REQUESTS, RUNS, THRESHOLDS, NOW),
        apiCalls: 4,
        rateLimitRemaining: null,
      })
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe('STORAGE_ERROR');
    for (const table of ['issues', 'pull_requests', 'pipeline_runs', 'repository_snapshots']) {
      expect(count(table), table).toBe(0);
    }
    expect(rows('SELECT status FROM sync_runs')).toEqual([{ status: 'running' }]);
    expect(rows('SELECT last_synced_at FROM repositories')).toEqual([{ last_synced_at: null }]);
  });

  it('refuses a sync that is not running and writes nothing', async () => {
    const { syncRunId, snapshot } = await sync();

    await expect(
      f.store.saveSync({
        syncRunId,
        status: 'success',
        issues: [anIssue({ number: 99 })],
        snapshot,
        apiCalls: 0,
        rateLimitRemaining: null,
      }),
    ).rejects.toMatchObject({ code: 'STORAGE_ERROR' });
    expect(rows('SELECT number FROM issues WHERE number = 99')).toEqual([]);
  });
});

describe('saveSync idempotency (03-data-model §5)', () => {
  /** State tables without `synced_at` and `last_synced_at`, which record when a sync ran. */
  const state = () => ({
    repositories: rows(
      'SELECT id, provider, path, default_branch, web_url, created_at FROM repositories',
    ),
    issues: rows(
      'SELECT id, repository_id, number, title, state, labels, assignees, author, url, created_at, updated_at, closed_at FROM issues ORDER BY id',
    ),
    pullRequests: rows(
      'SELECT id, repository_id, number, title, state, draft, author, source_branch, target_branch, additions, deletions, approved, checks_state, url, created_at, updated_at, closed_at FROM pull_requests ORDER BY id',
    ),
    pipelineRuns: rows(
      'SELECT id, repository_id, external_id, name, branch, commit_sha, status, started_at, finished_at, duration_seconds, url FROM pipeline_runs ORDER BY id',
    ),
  });

  const storedSnapshots = (): RepositorySnapshot[] =>
    rows('SELECT * FROM repository_snapshots ORDER BY taken_at').map((row) => ({
      takenAt: String(row.taken_at),
      openIssues: Number(row.open_issues),
      criticalUnassignedIssues: Number(row.critical_unassigned_issues),
      openPullRequests: Number(row.open_pull_requests),
      draftPullRequests: Number(row.draft_pull_requests),
      unapprovedPullRequests: Number(row.unapproved_pull_requests),
      failingPullRequests: Number(row.failing_pull_requests),
      medianPrAgeDays: row.median_pr_age_days === null ? null : Number(row.median_pr_age_days),
      failedRunsLast50: Number(row.failed_runs_last_50),
    }));

  it('two syncs with the same payload leave identical state tables and an empty diff', async () => {
    await sync();
    const afterFirst = state();
    f.clock.advance(MINUTE);
    await sync();

    expect(state()).toEqual(afterFirst);
    const [previous, current] = storedSnapshots();
    expect(previous && current && diffSnapshots(previous, current).changes).toEqual([]);
    expect(count('sync_runs')).toBe(2);
  });
});
