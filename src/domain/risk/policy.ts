// Human-readable release policy with the effective thresholds (04-risk-rules
// §3, §5), published by engineering://policies/release-readiness so the model
// knows exactly which criteria were applied.
import { POLICY_VERSION, type RiskLevel, type RiskThresholds, type RuleId } from './types.js';

export interface PolicyRule {
  id: RuleId;
  name: string;
  level: RiskLevel;
  target: 'pull_request' | 'issue' | 'pipeline' | 'repository';
  condition: string;
  thresholds: Record<string, number | string[]>;
}

export interface ReleasePolicy {
  policyVersion: string;
  status: Record<'BLOCKED' | 'AT_RISK' | 'READY', string>;
  rules: PolicyRule[];
}

export function describePolicy(t: RiskThresholds): ReleasePolicy {
  return {
    policyVersion: POLICY_VERSION,
    status: {
      BLOCKED: 'at least one HIGH finding',
      AT_RISK: 'no HIGH finding and at least one MEDIUM finding',
      READY: 'only LOW findings (informative) or none',
    },
    rules: [
      {
        id: 'R01',
        name: 'PR with failing checks',
        level: 'HIGH',
        target: 'pull_request',
        condition: 'checks.state is failure (drafts included)',
        thresholds: {},
      },
      {
        id: 'R02',
        name: 'PR without approval',
        level: 'MEDIUM',
        target: 'pull_request',
        condition: 'non-draft PR and reviews.approved is false',
        thresholds: {},
      },
      {
        id: 'R03',
        name: 'Stale PR',
        level: 'LOW',
        target: 'pull_request',
        condition: 'non-draft PR open for more than prStaleDays days',
        thresholds: { prStaleDays: t.prStaleDays },
      },
      {
        id: 'R04',
        name: 'Critical issue without assignee',
        level: 'HIGH',
        target: 'issue',
        condition: 'open issue with a critical label (case-insensitive) and no assignee',
        thresholds: { criticalLabels: t.criticalLabels },
      },
      {
        id: 'R05',
        name: 'Recurring pipeline failure',
        level: 'MEDIUM',
        target: 'pipeline',
        condition:
          'at least pipelineFailureMin failures among the last pipelineFailureWindow completed runs of the base branch',
        thresholds: {
          pipelineFailureWindow: t.pipelineFailureWindow,
          pipelineFailureMin: t.pipelineFailureMin,
        },
      },
      {
        id: 'R06',
        name: 'Open pull request growth',
        level: 'LOW',
        target: 'repository',
        condition:
          'previous snapshot had at least 5 open PRs and open PRs grew by at least openPrGrowthPct percent',
        thresholds: { openPrGrowthPct: t.openPrGrowthPct },
      },
      {
        id: 'R07',
        name: 'Large PR',
        level: 'LOW',
        target: 'pull_request',
        condition: 'additions + deletions above prLargeLines (drafts included)',
        thresholds: { prLargeLines: t.prLargeLines },
      },
    ],
  };
}
