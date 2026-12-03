import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import { createRepositoryRef } from '../../../src/domain/repository-ref.js';
import {
  aPipelineRun,
  aPullRequest,
  aPullRequestSummary,
  anIssue,
  aSnapshot,
  NOW,
} from '../../support/builders.js';
import { FakeClock } from '../../support/fake-clock.js';
import { FakeGateway } from '../../support/fake-gateway.js';
import { FakeStore } from '../../support/fake-store.js';

const REPO = createRepositoryRef('github', 'acme/api');

describe('builders', () => {
  it('apply partial overrides on valid defaults', () => {
    expect(aPullRequest({ number: 7, draft: true })).toMatchObject({
      number: 7,
      draft: true,
      state: 'open',
    });
    expect(aPullRequestSummary({ number: 7 })).not.toHaveProperty('reviews');
    expect(aSnapshot({ openIssues: 1 }).openIssues).toBe(1);
  });
});

describe('FakeGateway', () => {
  it('serves programmed data with filters and limits, recording calls', async () => {
    const gateway = new FakeGateway();
    gateway.issues = [
      anIssue({ number: 1, labels: ['bug'], assignees: [] }),
      anIssue({ number: 2, labels: ['bug', 'critical'] }),
      anIssue({ number: 3, state: 'closed' }),
    ];
    gateway.pipelineRuns = [aPipelineRun({ id: '1' }), aPipelineRun({ id: '2', branch: 'dev' })];

    const bugs = await gateway.listIssues(REPO, { state: 'open', labels: ['bug'], limit: 1 });
    const unassigned = await gateway.listIssues(REPO, {
      state: 'all',
      labels: [],
      assignee: 'none',
      limit: 10,
    });
    const runs = await gateway.listPipelineRuns(REPO, { branch: 'dev', status: 'all', limit: 5 });

    expect(bugs).toEqual({ items: [gateway.issues[0]], hasMore: true });
    expect(unassigned.items.map((issue) => issue.number)).toEqual([1]);
    expect(runs.items.map((run) => run.id)).toEqual(['2']);
    expect(gateway.callsTo('listIssues')).toHaveLength(2);
    expect(gateway.usage().apiCalls).toBe(3);
  });

  it('throws programmed errors per method and NOT_FOUND for unknown items', async () => {
    const gateway = new FakeGateway().failWith(
      'listIssues',
      new DomainError('RATE_LIMITED', 'Slow down.'),
    );
    gateway.pullRequests = [aPullRequest({ number: 5 })];

    await expect(
      gateway.listIssues(REPO, { state: 'open', labels: [], limit: 1 }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await expect(gateway.getPullRequest(REPO, 5)).resolves.toMatchObject({ number: 5 });
    await expect(gateway.getPullRequest(REPO, 6)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(gateway.getPipelineFailure(REPO, 'x')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('FakeStore', () => {
  it('runs the sync lifecycle and answers history queries', async () => {
    const clock = new FakeClock(NOW);
    const store = new FakeStore(clock);
    const id = await store.upsertRepository(REPO, { defaultBranch: 'main' });
    const syncRunId = await store.startSync(id, 'all');
    await expect(store.startSync(id, 'all')).rejects.toMatchObject({ code: 'STORAGE_ERROR' });
    clock.advance(1500);

    const saved = await store.saveSync({
      syncRunId,
      status: 'success',
      issues: [anIssue()],
      snapshot: aSnapshot({ takenAt: NOW.toISOString() }),
      apiCalls: 3,
      rateLimitRemaining: 10,
    });

    expect(saved).toMatchObject({
      snapshotId: 1,
      syncRun: { status: 'success', durationMs: 1500, issuesCount: 1, apiCalls: 3 },
    });
    expect(await store.getLatestSnapshots(REPO, 5)).toHaveLength(1);
    expect((await store.listRepositories())[0]?.lastSyncedAt).not.toBeNull();
  });

  it('throws programmed errors per method', async () => {
    const store = new FakeStore(new FakeClock(NOW)).failWith(
      'getHistory',
      new DomainError('STORAGE_ERROR', 'busy'),
    );

    await expect(store.getHistory(REPO, { from: 'a', to: 'z' }, 1)).rejects.toMatchObject({
      code: 'STORAGE_ERROR',
    });
  });
});
