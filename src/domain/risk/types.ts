// Result shapes for the deterministic risk rules (04-risk-rules §2).

export const POLICY_VERSION = '1';

export type RiskLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export type RuleId = 'R01' | 'R02' | 'R03' | 'R04' | 'R05' | 'R06' | 'R07';

export interface RiskTarget {
  kind: 'pull_request' | 'issue' | 'pipeline' | 'repository';
  id: string;
  url: string;
}

export interface RiskFinding {
  ruleId: RuleId;
  level: RiskLevel;
  title: string;
  target: RiskTarget;
  /** The observed values that triggered the rule. */
  evidence: Record<string, string | number | boolean | string[]>;
  evaluatedAt: string;
}

/** Effective thresholds, read from the RISK_* environment variables. */
export interface RiskThresholds {
  prStaleDays: number;
  prLargeLines: number;
  criticalLabels: string[];
  pipelineFailureWindow: number;
  pipelineFailureMin: number;
  openPrGrowthPct: number;
}

/**
 * Outcome of a rule that may lack the data it needs. Skipped rules go to
 * `rulesSkipped` with the reason instead of assuming a default (04-risk-rules §1).
 */
export type RuleOutcome =
  { status: 'evaluated'; findings: RiskFinding[] } | { status: 'skipped'; reason: string };
