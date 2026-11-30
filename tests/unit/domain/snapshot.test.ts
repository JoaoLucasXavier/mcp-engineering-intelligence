import { describe, expect, it } from 'vitest';
import type { RepositorySnapshot } from '../../../src/domain/entities.js';
import { buildSnapshot, diffSnapshots } from '../../../src/domain/snapshot.js';
import {
  aPipelineRun,
  aPullRequest,
  anIssue,
  daysAgo,
  NOW,
  THRESHOLDS,
} from '../../support/domain-builders.js';

describe('buildSnapshot', () => {
  it('computes every indicator from open items only', () => {
    const issues = [
      anIssue({ number: 1 }),
      anIssue({ number: 2, labels: ['critical'], assignees: [] }),
      anIssue({ number: 3, state: 'closed', labels: ['critical'], assignees: [] }),
    ];
    const prs = [
      aPullRequest({ number: 1, createdAt: daysAgo(2) }),
      aPullRequest({ number: 2, createdAt: daysAgo(10), draft: true }),
      aPullRequest({
        number: 3,
        createdAt: daysAgo(4),
        reviews: { approved: false, approvals: [], changesRequested: [] },
        checks: { state: 'failure', failed: [], total: 1 },
      }),
      aPullRequest({ number: 4, state: 'merged', createdAt: daysAgo(100) }),
    ];
    const runs = [
      aPipelineRun({ status: 'failure' }),
      aPipelineRun({ status: 'success' }),
      aPipelineRun({ status: 'failure', branch: 'feature/x' }),
    ];

    expect(buildSnapshot(issues, prs, runs, THRESHOLDS, NOW)).toEqual({
      takenAt: NOW.toISOString(),
      openIssues: 2,
      criticalUnassignedIssues: 1,
      openPullRequests: 3,
      draftPullRequests: 1,
      unapprovedPullRequests: 1,
      failingPullRequests: 1,
      medianPrAgeDays: 4,
      failedRunsLast50: 2,
    });
  });

  it('averages the two middle ages for an even number of PRs', () => {
    const prs = [1, 2, 5, 9].map((days, i) =>
      aPullRequest({ number: i, createdAt: daysAgo(days) }),
    );
    expect(buildSnapshot([], prs, [], THRESHOLDS, NOW).medianPrAgeDays).toBe(3.5);
  });

  it('reports a null median and zeros for an empty repository', () => {
    expect(buildSnapshot([], [], [], THRESHOLDS, NOW)).toEqual({
      takenAt: NOW.toISOString(),
      openIssues: 0,
      criticalUnassignedIssues: 0,
      openPullRequests: 0,
      draftPullRequests: 0,
      unapprovedPullRequests: 0,
      failingPullRequests: 0,
      medianPrAgeDays: null,
      failedRunsLast50: 0,
    });
  });

  it('counts failures among the 50 most recent runs only', () => {
    const recent = Array.from({ length: 50 }, (_, i) =>
      aPipelineRun({ id: `r${String(i)}`, status: 'success', startedAt: daysAgo(1, i) }),
    );
    const old = aPipelineRun({ id: 'old', status: 'failure', startedAt: daysAgo(30) });
    expect(buildSnapshot([], [], [old, ...recent], THRESHOLDS, NOW).failedRunsLast50).toBe(0);
  });
});

describe('diffSnapshots', () => {
  const base: RepositorySnapshot = {
    takenAt: daysAgo(1),
    openIssues: 5,
    criticalUnassignedIssues: 0,
    openPullRequests: 12,
    draftPullRequests: 1,
    unapprovedPullRequests: 3,
    failingPullRequests: 0,
    medianPrAgeDays: 2,
    failedRunsLast50: 4,
  };

  it('lists only the metrics that changed, with delta', () => {
    const current = {
      ...base,
      takenAt: NOW.toISOString(),
      openPullRequests: 15,
      failedRunsLast50: 1,
    };

    expect(diffSnapshots(base, current)).toEqual({
      from: base.takenAt,
      to: NOW.toISOString(),
      changes: [
        { metric: 'openPullRequests', before: 12, after: 15, delta: 3 },
        { metric: 'failedRunsLast50', before: 4, after: 1, delta: -3 },
      ],
    });
  });

  it('returns no changes for identical numbers (idempotent sync)', () => {
    expect(diffSnapshots(base, { ...base, takenAt: NOW.toISOString() }).changes).toEqual([]);
  });

  it('uses a null delta when the median appears or disappears', () => {
    expect(diffSnapshots(base, { ...base, medianPrAgeDays: null }).changes).toEqual([
      { metric: 'medianPrAgeDays', before: 2, after: null, delta: null },
    ]);
  });
});
