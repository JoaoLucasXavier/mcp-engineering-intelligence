// Deterministic risk rules, policyVersion 1 (04-risk-rules §3). Pure functions:
// same input, same output. `now` comes from the injected Clock.
import type { Issue, PipelineRun, PullRequestDetails, RepositorySnapshot } from '../entities.js';
import type { RiskFinding, RiskThresholds, RuleOutcome } from './types.js';

const DAY_MS = 86_400_000;

/** Whole days since `createdAt`, rounded down. */
export const ageDays = (createdAt: string, now: Date): number =>
  Math.floor((now.getTime() - Date.parse(createdAt)) / DAY_MS);

const prTarget = (pr: PullRequestDetails): RiskFinding['target'] => ({
  kind: 'pull_request',
  id: String(pr.number),
  url: pr.url,
});

export type PullRequestRule = (
  pr: PullRequestDetails,
  thresholds: RiskThresholds,
  now: Date,
) => RiskFinding | null;

/** R01: failing checks. Applies to drafts too. */
export const r01FailingChecks: PullRequestRule = (pr, _thresholds, now) => {
  if (pr.checks.state !== 'failure') return null;
  return {
    ruleId: 'R01',
    level: 'HIGH',
    title: `PR #${String(pr.number)} has failing checks`,
    target: prTarget(pr),
    evidence: {
      checksState: pr.checks.state,
      failedChecks: pr.checks.failed.map((check) => check.name),
    },
    evaluatedAt: now.toISOString(),
  };
};

/** R02: not approved. Drafts are excluded. */
export const r02NotApproved: PullRequestRule = (pr, _thresholds, now) => {
  if (pr.draft || pr.reviews.approved) return null;
  return {
    ruleId: 'R02',
    level: 'MEDIUM',
    title: `PR #${String(pr.number)} is not approved`,
    target: prTarget(pr),
    evidence: {
      approvals: pr.reviews.approvals.length,
      changesRequested: pr.reviews.changesRequested,
    },
    evaluatedAt: now.toISOString(),
  };
};

/** R03: stale, i.e. open for more than RISK_PR_STALE_DAYS. Drafts are excluded. */
export const r03Stale: PullRequestRule = (pr, thresholds, now) => {
  const age = ageDays(pr.createdAt, now);
  if (pr.draft || age <= thresholds.prStaleDays) return null;
  return {
    ruleId: 'R03',
    level: 'LOW',
    title: `PR #${String(pr.number)} has been open for ${String(age)} days`,
    target: prTarget(pr),
    evidence: { ageDays: age, thresholdDays: thresholds.prStaleDays, createdAt: pr.createdAt },
    evaluatedAt: now.toISOString(),
  };
};

/** R07: large change, i.e. more than RISK_PR_LARGE_LINES added + deleted. Applies to drafts too. */
export const r07Large: PullRequestRule = (pr, thresholds, now) => {
  const { additions, deletions } = pr.changes;
  if (additions + deletions <= thresholds.prLargeLines) return null;
  return {
    ruleId: 'R07',
    level: 'LOW',
    title: `PR #${String(pr.number)} changes ${String(additions + deletions)} lines`,
    target: prTarget(pr),
    evidence: { additions, deletions, thresholdLines: thresholds.prLargeLines },
    evaluatedAt: now.toISOString(),
  };
};

/** The rules exposed by get_pull_request_details (04-risk-rules §5). */
export const PULL_REQUEST_RULES = [r01FailingChecks, r02NotApproved, r03Stale, r07Large] as const;

export function evaluatePullRequest(
  pr: PullRequestDetails,
  thresholds: RiskThresholds,
  now: Date,
): RiskFinding[] {
  return PULL_REQUEST_RULES.map((rule) => rule(pr, thresholds, now)).filter(
    (finding) => finding !== null,
  );
}

/** R04: open issue with a critical label (case-insensitive) and nobody assigned. One finding per issue. */
export function r04CriticalIssueUnassigned(
  issues: readonly Issue[],
  thresholds: RiskThresholds,
  now: Date,
): RiskFinding[] {
  const critical = new Set(thresholds.criticalLabels.map((label) => label.toLowerCase()));
  return issues.flatMap((issue) => {
    if (issue.state !== 'open' || issue.assignees.length > 0) return [];
    const matchedLabel = issue.labels.find((label) => critical.has(label.toLowerCase()));
    if (matchedLabel === undefined) return [];
    return [
      {
        ruleId: 'R04',
        level: 'HIGH',
        title: `Critical issue #${String(issue.number)} has no assignee`,
        target: { kind: 'issue', id: String(issue.number), url: issue.url },
        evidence: { labels: issue.labels, matchedLabel },
        evaluatedAt: now.toISOString(),
      },
    ];
  });
}

const newestFirst = (a: PipelineRun, b: PipelineRun): number =>
  (b.startedAt ?? '').localeCompare(a.startedAt ?? '');

/**
 * R05: recurring pipeline failure on the base branch. Looks at the latest
 * RISK_PIPELINE_FAILURE_WINDOW completed runs; in-progress and cancelled runs
 * do not count. With fewer completed runs than RISK_PIPELINE_FAILURE_MIN the
 * rule cannot fire, so it is skipped.
 */
export function r05RecurringPipelineFailure(
  runs: readonly PipelineRun[],
  baseBranch: string,
  thresholds: RiskThresholds,
  now: Date,
): RuleOutcome {
  const completed = runs
    .filter((run) => run.branch === baseBranch)
    .filter((run) => run.status === 'success' || run.status === 'failure')
    .sort(newestFirst);
  if (completed.length < thresholds.pipelineFailureMin) {
    return { status: 'skipped', reason: `insufficient runs (${String(completed.length)})` };
  }

  const window = completed.slice(0, thresholds.pipelineFailureWindow);
  const failed = window.filter((run) => run.status === 'failure');
  const lastFailure = failed[0];
  if (lastFailure === undefined || failed.length < thresholds.pipelineFailureMin) {
    return { status: 'evaluated', findings: [] };
  }
  return {
    status: 'evaluated',
    findings: [
      {
        ruleId: 'R05',
        level: 'MEDIUM',
        title: `${String(failed.length)} of the last ${String(window.length)} pipeline runs on ${baseBranch} failed`,
        target: { kind: 'pipeline', id: baseBranch, url: lastFailure.url },
        evidence: {
          failures: failed.length,
          window: window.length,
          lastFailureUrl: lastFailure.url,
        },
        evaluatedAt: now.toISOString(),
      },
    ],
  };
}

/** Below this many open PRs in the previous snapshot, growth is noise (1 → 2 = +100%). */
const R06_MIN_PREVIOUS_OPEN_PRS = 5;

/** R06: open pull requests grew by at least RISK_OPEN_PR_GROWTH_PCT since the previous snapshot. */
export function r06OpenPullRequestGrowth(
  repository: { path: string; url: string },
  openPullRequests: number,
  previous: RepositorySnapshot | null,
  thresholds: RiskThresholds,
  now: Date,
): RuleOutcome {
  if (previous === null) {
    return { status: 'skipped', reason: 'no previous snapshot; run sync_repository' };
  }
  const before = previous.openPullRequests;
  if (before < R06_MIN_PREVIOUS_OPEN_PRS) return { status: 'evaluated', findings: [] };

  const growthPct = ((openPullRequests - before) / before) * 100;
  if (growthPct < thresholds.openPrGrowthPct) return { status: 'evaluated', findings: [] };
  return {
    status: 'evaluated',
    findings: [
      {
        ruleId: 'R06',
        level: 'LOW',
        title: `Open pull requests grew from ${String(before)} to ${String(openPullRequests)}`,
        target: { kind: 'repository', id: repository.path, url: repository.url },
        evidence: {
          before,
          after: openPullRequests,
          growthPct: Math.round(growthPct * 100) / 100,
          previousSnapshotAt: previous.takenAt,
        },
        evaluatedAt: now.toISOString(),
      },
    ],
  };
}
