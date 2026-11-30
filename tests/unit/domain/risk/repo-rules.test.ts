// 04-risk-rules §6: per rule, (a) fires, (b) does not fire, (c) exact limit,
// (d) complete evidence.
import { describe, expect, it } from 'vitest';
import type { PipelineRun, RepositorySnapshot } from '../../../../src/domain/entities.js';
import {
  r04CriticalIssueUnassigned,
  r05RecurringPipelineFailure,
  r06OpenPullRequestGrowth,
} from '../../../../src/domain/risk/rules.js';
import type { RuleOutcome } from '../../../../src/domain/risk/types.js';
import {
  aPipelineRun,
  anIssue,
  daysAgo,
  NOW,
  THRESHOLDS,
} from '../../../support/domain-builders.js';

const findingsOf = (outcome: RuleOutcome) => {
  if (outcome.status !== 'evaluated') throw new Error(`skipped: ${outcome.reason}`);
  return outcome.findings;
};

describe('R04 critical issue without assignee', () => {
  const critical = anIssue({ labels: ['bug', 'Critical'], assignees: [] });

  it('fires for an open critical issue nobody owns', () => {
    expect(r04CriticalIssueUnassigned([critical], THRESHOLDS, NOW)).toHaveLength(1);
  });

  it('does not fire when assigned, closed or not critical', () => {
    const issues = [
      { ...critical, assignees: ['carol'] },
      { ...critical, state: 'closed' as const },
      anIssue({ labels: ['bug', 'critical-path'], assignees: [] }),
    ];
    expect(r04CriticalIssueUnassigned(issues, THRESHOLDS, NOW)).toEqual([]);
  });

  it.each(['P0', 'p0', 'PRIORITY:CRITICAL', 'Blocker'])(
    'matches the label %s case-insensitively at the limit: one critical label',
    (label) => {
      const issue = anIssue({ labels: [label], assignees: [] });
      expect(r04CriticalIssueUnassigned([issue], THRESHOLDS, NOW)[0]?.evidence.matchedLabel).toBe(
        label,
      );
    },
  );

  it('reports one finding per issue with complete evidence', () => {
    const second = anIssue({
      number: 8,
      url: 'https://example.test/issues/8',
      labels: ['P0'],
      assignees: [],
    });

    expect(r04CriticalIssueUnassigned([critical, second], THRESHOLDS, NOW)).toEqual([
      {
        ruleId: 'R04',
        level: 'HIGH',
        title: 'Critical issue #7 has no assignee',
        target: { kind: 'issue', id: '7', url: 'https://example.test/issues/7' },
        evidence: { labels: ['bug', 'Critical'], matchedLabel: 'Critical' },
        evaluatedAt: NOW.toISOString(),
      },
      {
        ruleId: 'R04',
        level: 'HIGH',
        title: 'Critical issue #8 has no assignee',
        target: { kind: 'issue', id: '8', url: 'https://example.test/issues/8' },
        evidence: { labels: ['P0'], matchedLabel: 'P0' },
        evaluatedAt: NOW.toISOString(),
      },
    ]);
  });
});

describe('R05 recurring pipeline failure', () => {
  // Newest first: run 1 started 1 day ago, run 2 two days ago, and so on.
  const history = (statuses: PipelineRun['status'][], branch = 'main'): PipelineRun[] =>
    statuses.map((status, i) =>
      aPipelineRun({
        id: String(i + 1),
        status,
        branch,
        startedAt: daysAgo(i + 1),
        url: `https://example.test/runs/${String(i + 1)}`,
      }),
    );

  it('fires when failures reach the minimum within the window', () => {
    const runs = history(['failure', 'success', 'failure', 'failure', 'success']);
    expect(findingsOf(r05RecurringPipelineFailure(runs, 'main', THRESHOLDS, NOW))).toHaveLength(1);
  });

  it('does not fire below the minimum', () => {
    const runs = history(['failure', 'success', 'failure', 'success']);
    expect(findingsOf(r05RecurringPipelineFailure(runs, 'main', THRESHOLDS, NOW))).toEqual([]);
  });

  it('fires with exactly the minimum, and ignores failures outside the window', () => {
    const inside = history([
      ...Array<'success'>(7).fill('success'),
      'failure',
      'failure',
      'failure',
    ]);
    expect(findingsOf(r05RecurringPipelineFailure(inside, 'main', THRESHOLDS, NOW))).toHaveLength(
      1,
    );

    const outside = history([
      ...Array<'success'>(8).fill('success'),
      'failure',
      'failure',
      'failure',
    ]);
    expect(findingsOf(r05RecurringPipelineFailure(outside, 'main', THRESHOLDS, NOW))).toEqual([]);
  });

  it('ignores in-progress and cancelled runs and other branches', () => {
    const runs = [
      ...history(['in_progress', 'cancelled', 'failure', 'failure']),
      ...history(['failure', 'failure'], 'feature/x'),
    ];
    expect(r05RecurringPipelineFailure(runs, 'main', THRESHOLDS, NOW)).toEqual({
      status: 'skipped',
      reason: 'insufficient runs (2)',
    });
  });

  it('is skipped with no runs at all', () => {
    expect(r05RecurringPipelineFailure([], 'main', THRESHOLDS, NOW)).toEqual({
      status: 'skipped',
      reason: 'insufficient runs (0)',
    });
  });

  it('orders runs by start time, not input order, and reports complete evidence', () => {
    const runs = history(['failure', 'success', 'failure', 'failure']).reverse();

    expect(r05RecurringPipelineFailure(runs, 'main', THRESHOLDS, NOW)).toEqual({
      status: 'evaluated',
      findings: [
        {
          ruleId: 'R05',
          level: 'MEDIUM',
          title: '3 of the last 4 pipeline runs on main failed',
          target: { kind: 'pipeline', id: 'main', url: 'https://example.test/runs/1' },
          evidence: { failures: 3, window: 4, lastFailureUrl: 'https://example.test/runs/1' },
          evaluatedAt: NOW.toISOString(),
        },
      ],
    });
  });
});

describe('R06 open pull request growth', () => {
  const repository = { path: 'acme/api', url: 'https://example.test/acme/api' };
  const snapshot = (openPullRequests: number): RepositorySnapshot => ({
    takenAt: daysAgo(1),
    openIssues: 0,
    criticalUnassignedIssues: 0,
    openPullRequests,
    draftPullRequests: 0,
    unapprovedPullRequests: 0,
    failingPullRequests: 0,
    medianPrAgeDays: null,
    failedRunsLast50: 0,
  });

  it('fires when growth reaches the threshold', () => {
    const outcome = r06OpenPullRequestGrowth(repository, 13, snapshot(10), THRESHOLDS, NOW);
    expect(findingsOf(outcome)).toHaveLength(1);
  });

  it('does not fire below the threshold or when shrinking', () => {
    expect(
      findingsOf(r06OpenPullRequestGrowth(repository, 11, snapshot(10), THRESHOLDS, NOW)),
    ).toEqual([]);
    expect(
      findingsOf(r06OpenPullRequestGrowth(repository, 5, snapshot(10), THRESHOLDS, NOW)),
    ).toEqual([]);
  });

  it('fires at exactly the threshold (10 → 12 = 20%)', () => {
    expect(
      findingsOf(r06OpenPullRequestGrowth(repository, 12, snapshot(10), THRESHOLDS, NOW)),
    ).toHaveLength(1);
  });

  it('respects the floor of 5 open PRs in the previous snapshot', () => {
    expect(
      findingsOf(r06OpenPullRequestGrowth(repository, 8, snapshot(4), THRESHOLDS, NOW)),
    ).toEqual([]);
    expect(
      findingsOf(r06OpenPullRequestGrowth(repository, 6, snapshot(5), THRESHOLDS, NOW)),
    ).toHaveLength(1);
  });

  it('is skipped without a previous snapshot', () => {
    expect(r06OpenPullRequestGrowth(repository, 50, null, THRESHOLDS, NOW)).toEqual({
      status: 'skipped',
      reason: 'no previous snapshot; run sync_repository',
    });
  });

  it('reports complete evidence', () => {
    const previous = snapshot(12);
    expect(r06OpenPullRequestGrowth(repository, 15, previous, THRESHOLDS, NOW)).toEqual({
      status: 'evaluated',
      findings: [
        {
          ruleId: 'R06',
          level: 'LOW',
          title: 'Open pull requests grew from 12 to 15',
          target: { kind: 'repository', id: 'acme/api', url: 'https://example.test/acme/api' },
          evidence: { before: 12, after: 15, growthPct: 25, previousSnapshotAt: previous.takenAt },
          evaluatedAt: NOW.toISOString(),
        },
      ],
    });
  });

  it('rounds growthPct to two decimals', () => {
    const [finding] = findingsOf(
      r06OpenPullRequestGrowth(repository, 9, snapshot(7), THRESHOLDS, NOW),
    );
    expect(finding?.evidence.growthPct).toBe(28.57);
  });
});
