import { describe, expect, it } from 'vitest';
import type { Logger } from '../../../src/application/ports.js';
import { SyncRepository } from '../../../src/application/use-cases/sync-repository.js';
import { DomainError } from '../../../src/domain/errors.js';
import {
  aPipelineRun,
  aPullRequest,
  anIssue,
  aSnapshot,
  daysAgo,
  NOW,
} from '../../support/builders.js';
import { ALLOWED, makeDeps, NOT_ALLOWED, REPO_INPUT } from '../../support/use-case-deps.js';

const silent: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

function setup() {
  const deps = makeDeps();
  deps.gateway.issues = [
    anIssue({ number: 1, labels: ['critical'], assignees: [] }),
    anIssue({ number: 2 }),
  ];
  deps.gateway.pullRequests = [
    aPullRequest({ number: 10 }),
    aPullRequest({ number: 11, draft: true }),
  ];
  deps.gateway.pipelineRuns = [
    aPipelineRun({ id: '1', status: 'failure' }),
    aPipelineRun({ id: '2' }),
  ];
  const useCase = new SyncRepository({ ...deps, logger: silent });
  return { deps, useCase };
}

describe('SyncRepository', () => {
  it('follows the flow: sync run, fetch, then one saveSync', async () => {
    const { deps, useCase } = setup();

    const { data, metadata } = await useCase.execute({ ...REPO_INPUT, scope: 'all' });

    expect(deps.store.calls).toEqual([
      'upsertRepository',
      'startSync',
      'getLatestSnapshots',
      'upsertRepository',
      'saveSync',
    ]);
    expect(data).toEqual({
      syncRunId: 1,
      status: 'success',
      durationMs: 0,
      counts: { issues: 2, pullRequests: 2, pipelineRuns: 2 },
      snapshotId: 1,
      diffFromPrevious: null,
      warnings: [],
    });
    expect(metadata).toMatchObject({ source: 'live', fetchedAt: NOW.toISOString() });
    expect(deps.store.repositories[0]).toMatchObject({
      defaultBranch: 'main',
      webUrl: 'https://example.test/acme/api',
    });
  });

  it('fetches with the spec limits and saves the computed snapshot and API usage', async () => {
    const { deps, useCase } = setup();

    await useCase.execute({ ...REPO_INPUT, scope: 'all' });

    expect(deps.gateway.callsTo('listIssues')[0]?.arg).toEqual({
      state: 'open',
      labels: [],
      updatedSince: daysAgo(30),
      limit: 500,
    });
    expect(deps.gateway.callsTo('listPullRequests')[0]?.arg).toEqual({ state: 'open', limit: 200 });
    expect(deps.gateway.callsTo('listPipelineRuns')[0]?.arg).toEqual({ status: 'all', limit: 50 });
    expect(deps.gateway.callsTo('getPullRequest').map((call) => call.arg)).toEqual([10, 11]);

    const saved = deps.store.saved[0];
    expect(saved?.snapshot).toMatchObject({
      takenAt: NOW.toISOString(),
      openIssues: 2,
      criticalUnassignedIssues: 1,
      openPullRequests: 2,
      draftPullRequests: 1,
      failedRunsLast50: 1,
    });
    // getRepository + 3 lists + 2 PR details.
    expect(saved?.apiCalls).toBe(6);
    expect(saved?.rateLimitRemaining).toBe(4999);
  });

  it('respects the scope and carries over metrics of collections not fetched', async () => {
    const { deps, useCase } = setup();
    deps.store.seedSnapshot(ALLOWED, aSnapshot({ takenAt: daysAgo(1), openIssues: 40 }));

    const { data } = await useCase.execute({ ...REPO_INPUT, scope: 'pipelines' });

    expect(deps.gateway.callsTo('listIssues')).toHaveLength(0);
    expect(deps.gateway.callsTo('listPullRequests')).toHaveLength(0);
    const saved = deps.store.saved[0];
    expect(saved?.issues).toBeUndefined();
    expect(saved?.pullRequests).toBeUndefined();
    expect(saved?.pipelineRuns).toHaveLength(2);
    expect(saved?.snapshot).toMatchObject({
      openIssues: 40,
      openPullRequests: 5,
      failedRunsLast50: 1,
    });
    expect(data.counts).toEqual({ issues: 0, pullRequests: 0, pipelineRuns: 2 });
    expect(data.diffFromPrevious?.changes).toEqual([
      { metric: 'failedRunsLast50', before: 3, after: 1, delta: -2 },
    ]);
  });

  it('turns CAPABILITY_NOT_SUPPORTED in one collection into a partial sync with a warning', async () => {
    const { deps, useCase } = setup();
    deps.gateway.failWith(
      'listIssues',
      new DomainError('CAPABILITY_NOT_SUPPORTED', 'Issue tracker is disabled.'),
    );

    const { data } = await useCase.execute({ ...REPO_INPUT, scope: 'all' });

    expect(data.status).toBe('partial');
    expect(data.warnings).toEqual([
      {
        collection: 'issues',
        code: 'CAPABILITY_NOT_SUPPORTED',
        message: 'Issue tracker is disabled.',
      },
    ]);
    expect(deps.store.saved[0]?.status).toBe('partial');
    expect(deps.store.saved[0]?.issues).toBeUndefined();
    expect(data.counts.pullRequests).toBe(2);
  });

  it('fails the sync and records the error when every collection fails', async () => {
    const { deps, useCase } = setup();
    deps.gateway.failWith(
      'listIssues',
      new DomainError('RATE_LIMITED', 'GitHub rate limit exceeded.'),
    );

    await expect(useCase.execute({ ...REPO_INPUT, scope: 'issues' })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });

    expect(deps.store.calls).not.toContain('saveSync');
    expect(deps.store.syncRuns[0]).toMatchObject({
      status: 'failed',
      errorCode: 'RATE_LIMITED',
      errorMessage: 'GitHub rate limit exceeded.',
    });
  });

  it('records a failed save and an unexpected error as failed syncs', async () => {
    const { deps, useCase } = setup();
    deps.store.failWith('saveSync', new DomainError('STORAGE_ERROR', 'database is locked'));

    await expect(useCase.execute({ ...REPO_INPUT, scope: 'all' })).rejects.toMatchObject({
      code: 'STORAGE_ERROR',
    });
    expect(deps.store.syncRuns[0]).toMatchObject({ status: 'failed', errorCode: 'STORAGE_ERROR' });

    const other = setup();
    other.deps.gateway.failWith('getRepository', new TypeError('boom'));
    await expect(other.useCase.execute({ ...REPO_INPUT, scope: 'all' })).rejects.toThrow('boom');
    expect(other.deps.store.syncRuns[0]).toMatchObject({
      status: 'failed',
      errorCode: 'INTERNAL_ERROR',
      errorMessage: 'Unexpected error during sync.',
    });
  });

  it('keeps the original error when recording the failure also fails', async () => {
    const { deps } = setup();
    const logged: string[] = [];
    const logger: Logger = { ...silent, error: (message) => logged.push(message) };
    deps.gateway.failWith('getRepository', new DomainError('AUTH_ERROR', 'Bad token.'));
    deps.store.failWith('failSync', new DomainError('STORAGE_ERROR', 'locked'));

    await expect(
      new SyncRepository({ ...deps, logger }).execute({ ...REPO_INPUT, scope: 'all' }),
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });
    expect(logged).toEqual(['could not record the failed sync']);
  });

  it('returns the diff from the previous snapshot; a repeated sync has an empty diff', async () => {
    const { deps, useCase } = setup();

    await useCase.execute({ ...REPO_INPUT, scope: 'all' });
    deps.clock.advance(60_000);
    const second = await useCase.execute({ ...REPO_INPUT, scope: 'all' });

    expect(second.data.snapshotId).toBe(2);
    expect(second.data.diffFromPrevious).toEqual({
      from: NOW.toISOString(),
      to: new Date(NOW.getTime() + 60_000).toISOString(),
      changes: [],
    });
  });

  it('rejects a repository outside the allowlist before touching store or gateway', async () => {
    const { deps, useCase } = setup();

    await expect(useCase.execute({ ...NOT_ALLOWED, scope: 'all' })).rejects.toMatchObject({
      code: 'REPOSITORY_NOT_ALLOWED',
    });
    expect(deps.gateway.calls).toHaveLength(0);
    expect(deps.store.calls).toHaveLength(0);
  });
});
