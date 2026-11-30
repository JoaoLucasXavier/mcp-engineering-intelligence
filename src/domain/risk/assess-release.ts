// Combines every rule into one release verdict (04-risk-rules §4).
import type { Issue, PipelineRun, PullRequestDetails, RepositorySnapshot } from '../entities.js';
import {
  evaluatePullRequest,
  r04CriticalIssueUnassigned,
  r05RecurringPipelineFailure,
  r06OpenPullRequestGrowth,
} from './rules.js';
import {
  POLICY_VERSION,
  type RiskFinding,
  type RiskLevel,
  type RiskThresholds,
  type RuleId,
} from './types.js';

export type ReleaseStatus = 'READY' | 'AT_RISK' | 'BLOCKED';

export interface ReleaseAssessmentInput {
  repository: { path: string; url: string };
  baseBranch: string;
  /** Open PRs targeting the base branch. Anything not open is ignored. */
  pullRequests: readonly PullRequestDetails[];
  issues: readonly Issue[];
  /** Recent runs of the base branch. */
  pipelineRuns: readonly PipelineRun[];
  previousSnapshot: RepositorySnapshot | null;
  thresholds: RiskThresholds;
  now: Date;
}

export interface ReleaseAssessment {
  status: ReleaseStatus;
  summary: {
    openPullRequests: number;
    draftPullRequests: number;
    high: number;
    medium: number;
    low: number;
  };
  findings: RiskFinding[];
  rulesEvaluated: RuleId[];
  rulesSkipped: { rule: RuleId; reason: string }[];
  policyVersion: string;
}

const ALL_RULES: readonly RuleId[] = ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07'];
const LEVEL_ORDER: Record<RiskLevel, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

// PR and issue numbers compare numerically ("9" before "10"); other ids as text.
const compareIds = (a: string, b: string): number => {
  const numeric = /^\d+$/;
  if (numeric.test(a) && numeric.test(b)) return Number(a) - Number(b);
  return a < b ? -1 : a > b ? 1 : 0;
};

/** Level (HIGH → LOW), then rule id, then target id. */
export const compareFindings = (a: RiskFinding, b: RiskFinding): number =>
  LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
  a.ruleId.localeCompare(b.ruleId) ||
  compareIds(a.target.id, b.target.id);

/** BLOCKED with any HIGH finding, else AT_RISK with any MEDIUM, else READY (LOW is informative). */
export function releaseStatus(findings: readonly RiskFinding[]): ReleaseStatus {
  if (findings.some((finding) => finding.level === 'HIGH')) return 'BLOCKED';
  if (findings.some((finding) => finding.level === 'MEDIUM')) return 'AT_RISK';
  return 'READY';
}

export function assessRelease(input: ReleaseAssessmentInput): ReleaseAssessment {
  const { thresholds, now } = input;
  const openPrs = input.pullRequests.filter((pr) => pr.state === 'open');

  const r05 = r05RecurringPipelineFailure(input.pipelineRuns, input.baseBranch, thresholds, now);
  const r06 = r06OpenPullRequestGrowth(
    input.repository,
    openPrs.length,
    input.previousSnapshot,
    thresholds,
    now,
  );

  const findings: RiskFinding[] = [
    ...openPrs.flatMap((pr) => evaluatePullRequest(pr, thresholds, now)),
    ...r04CriticalIssueUnassigned(input.issues, thresholds, now),
  ];
  const rulesSkipped: ReleaseAssessment['rulesSkipped'] = [];
  for (const [rule, outcome] of [
    ['R05', r05],
    ['R06', r06],
  ] as const) {
    if (outcome.status === 'skipped') rulesSkipped.push({ rule, reason: outcome.reason });
    else findings.push(...outcome.findings);
  }
  findings.sort(compareFindings);

  const count = (level: RiskLevel) => findings.filter((finding) => finding.level === level).length;
  return {
    status: releaseStatus(findings),
    summary: {
      openPullRequests: openPrs.length,
      draftPullRequests: openPrs.filter((pr) => pr.draft).length,
      high: count('HIGH'),
      medium: count('MEDIUM'),
      low: count('LOW'),
    },
    findings,
    rulesEvaluated: ALL_RULES.filter((rule) => !rulesSkipped.some((s) => s.rule === rule)),
    rulesSkipped,
    policyVersion: POLICY_VERSION,
  };
}
