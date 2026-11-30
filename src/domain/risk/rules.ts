// Deterministic risk rules, policyVersion 1 (04-risk-rules §3). Pure functions:
// same input, same output. `now` comes from the injected Clock.
import type { PullRequestDetails } from '../entities.js';
import type { RiskFinding, RiskThresholds } from './types.js';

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
