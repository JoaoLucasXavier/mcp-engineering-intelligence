// Aggregated repository indicators saved on each sync (03-data-model §4) and
// the diff between two of them (02-mcp-contracts §3.7).
import type {
  Issue,
  PipelineRun,
  PullRequestDetails,
  RepositorySnapshot,
  SnapshotDiff,
  SnapshotMetric,
} from './entities.js';
import { ageDays, r04CriticalIssueUnassigned } from './risk/rules.js';
import type { RiskThresholds } from './risk/types.js';

const RECENT_RUNS = 50;

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

/**
 * Computes the snapshot from the synced collections. Only open issues/PRs
 * count; "unapproved" follows R02 (non-draft, not approved) and "critical
 * unassigned" follows R04. `medianPrAgeDays` is null when no PR is open.
 */
export function buildSnapshot(
  issues: readonly Issue[],
  pullRequests: readonly PullRequestDetails[],
  runs: readonly PipelineRun[],
  thresholds: RiskThresholds,
  now: Date,
): RepositorySnapshot {
  const openPrs = pullRequests.filter((pr) => pr.state === 'open');
  const recentRuns = [...runs]
    .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
    .slice(0, RECENT_RUNS);

  return {
    takenAt: now.toISOString(),
    openIssues: issues.filter((issue) => issue.state === 'open').length,
    criticalUnassignedIssues: r04CriticalIssueUnassigned(issues, thresholds, now).length,
    openPullRequests: openPrs.length,
    draftPullRequests: openPrs.filter((pr) => pr.draft).length,
    unapprovedPullRequests: openPrs.filter((pr) => !pr.draft && !pr.reviews.approved).length,
    failingPullRequests: openPrs.filter((pr) => pr.checks.state === 'failure').length,
    medianPrAgeDays: median(openPrs.map((pr) => ageDays(pr.createdAt, now))),
    failedRunsLast50: recentRuns.filter((run) => run.status === 'failure').length,
  };
}

const METRICS: readonly SnapshotMetric[] = [
  'openIssues',
  'criticalUnassignedIssues',
  'openPullRequests',
  'draftPullRequests',
  'unapprovedPullRequests',
  'failingPullRequests',
  'medianPrAgeDays',
  'failedRunsLast50',
];

/** Lists only the metrics that changed, in a fixed order. `delta` is null when a side is null. */
export function diffSnapshots(
  previous: RepositorySnapshot,
  current: RepositorySnapshot,
): SnapshotDiff {
  const changes = METRICS.filter((metric) => previous[metric] !== current[metric]).map((metric) => {
    const before = previous[metric];
    const after = current[metric];
    return {
      metric,
      before,
      after,
      delta: before === null || after === null ? null : after - before,
    };
  });
  return { from: previous.takenAt, to: current.takenAt, changes };
}
