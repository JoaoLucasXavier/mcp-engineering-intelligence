import { describe, expect, it } from 'vitest';
import { AnalyzeReleaseReadiness } from '../../../src/application/use-cases/analyze-release-readiness.js';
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

const healthyRuns = Array.from({ length: 5 }, (_, i) =>
  aPipelineRun({ id: String(i + 1), startedAt: daysAgo(i + 1) }),
);

describe('AnalyzeReleaseReadiness', () => {
  it('is READY for a healthy repository with a previous snapshot', async () => {
    const deps = makeDeps();
    deps.gateway.pullRequests = [aPullRequest({ number: 1 }), aPullRequest({ number: 2 })];
    deps.gateway.issues = [anIssue({ labels: ['critical'], assignees: ['carol'] })];
    deps.gateway.pipelineRuns = healthyRuns;
    deps.store.seedSnapshot(ALLOWED, aSnapshot({ openPullRequests: 2 }));

    const { data, metadata } = await new AnalyzeReleaseReadiness(deps).execute(REPO_INPUT);

    expect(data).toEqual({
      baseBranch: 'main',
      status: 'READY',
      summary: { openPullRequests: 2, draftPullRequests: 0, high: 0, medium: 0, low: 0 },
      findings: [],
      rulesEvaluated: ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07'],
      rulesSkipped: [],
      policyVersion: '1',
    });
    expect(metadata).toMatchObject({
      source: 'live',
      fetchedAt: NOW.toISOString(),
      truncated: false,
    });
  });

  it('is BLOCKED in a full scenario, with findings ordered HIGH to LOW', async () => {
    const deps = makeDeps();
    deps.gateway.pullRequests = [
      aPullRequest({
        number: 42,
        checks: { state: 'failure', failed: [{ name: 'test', url: 'u' }], total: 3 },
      }),
      aPullRequest({
        number: 43,
        reviews: { approved: false, approvals: [], changesRequested: [] },
        createdAt: daysAgo(12),
      }),
      aPullRequest({
        number: 44,
        targetBranch: 'develop',
        checks: { state: 'failure', failed: [], total: 1 },
      }),
    ];
    deps.gateway.issues = [
      anIssue({ number: 7, labels: ['critical', 'P0'], assignees: [] }),
      anIssue({ number: 8, labels: ['bug'], assignees: [] }),
    ];
    deps.gateway.pipelineRuns = Array.from({ length: 6 }, (_, i) =>
      aPipelineRun({ id: String(i), status: i < 3 ? 'failure' : 'success', startedAt: daysAgo(i) }),
    );
    deps.store.seedSnapshot(ALLOWED, aSnapshot({ openPullRequests: 5 }));

    const { data } = await new AnalyzeReleaseReadiness(deps).execute(REPO_INPUT);

    expect(data.status).toBe('BLOCKED');
    expect(data.findings.map((f) => `${f.ruleId}:${f.target.id}`)).toEqual([
      'R01:42',
      'R04:7',
      'R02:43',
      'R05:main',
      'R03:43',
    ]);
    expect(data.summary).toEqual({
      openPullRequests: 2,
      draftPullRequests: 0,
      high: 2,
      medium: 2,
      low: 1,
    });
    // The issue matched by two critical labels is counted once.
    expect(data.findings.filter((f) => f.ruleId === 'R04')).toHaveLength(1);
  });

  it('skips R06 without a previous snapshot', async () => {
    const deps = makeDeps();
    deps.gateway.pipelineRuns = healthyRuns;

    const { data } = await new AnalyzeReleaseReadiness(deps).execute(REPO_INPUT);

    expect(data.rulesSkipped).toEqual([
      { rule: 'R06', reason: 'no previous snapshot; run sync_repository' },
    ]);
    expect(data.rulesEvaluated).not.toContain('R06');
  });

  it('collects PRs for the base branch, critical issues per label and recent runs', async () => {
    const deps = makeDeps();

    const { data } = await new AnalyzeReleaseReadiness(deps).execute({
      ...REPO_INPUT,
      baseBranch: 'release/1.0',
    });

    expect(data.baseBranch).toBe('release/1.0');
    expect(deps.gateway.callsTo('listPullRequests')[0]?.arg).toEqual({
      state: 'open',
      targetBranch: 'release/1.0',
      limit: 50,
    });
    expect(deps.gateway.callsTo('listIssues').map((call) => call.arg)).toEqual(
      ['critical', 'blocker', 'P0', 'priority:critical'].map((label) => ({
        state: 'open',
        labels: [label],
        limit: 100,
      })),
    );
    expect(deps.gateway.callsTo('listPipelineRuns')[0]?.arg).toEqual({
      branch: 'release/1.0',
      status: 'all',
      limit: 20,
    });
  });

  it('uses the default branch when none is given', async () => {
    const deps = makeDeps();
    deps.gateway.repository = { defaultBranch: 'trunk', webUrl: 'https://example.test/r' };

    const { data } = await new AnalyzeReleaseReadiness(deps).execute(REPO_INPUT);

    expect(data.baseBranch).toBe('trunk');
  });

  it('flags truncation when the PR limit cut the list', async () => {
    const deps = makeDeps();
    deps.gateway.pullRequests = Array.from({ length: 51 }, (_, i) =>
      aPullRequest({ number: i + 1 }),
    );

    const { data, metadata } = await new AnalyzeReleaseReadiness(deps).execute(REPO_INPUT);

    expect(data.summary.openPullRequests).toBe(50);
    expect(metadata.truncated).toBe(true);
  });

  it('propagates gateway errors and rejects repositories outside the allowlist', async () => {
    const deps = makeDeps();
    deps.gateway.failWith('listPullRequests', new DomainError('UPSTREAM_ERROR', 'GitHub failed.'));

    await expect(new AnalyzeReleaseReadiness(deps).execute(REPO_INPUT)).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
    });

    const fresh = makeDeps();
    await expect(new AnalyzeReleaseReadiness(fresh).execute(NOT_ALLOWED)).rejects.toMatchObject({
      code: 'REPOSITORY_NOT_ALLOWED',
    });
    expect(fresh.gateway.calls).toHaveLength(0);
  });
});
