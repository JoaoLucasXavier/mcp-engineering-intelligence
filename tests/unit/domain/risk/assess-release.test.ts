import { describe, expect, it } from 'vitest';
import type { PipelineRun, RepositorySnapshot } from '../../../../src/domain/entities.js';
import {
  assessRelease,
  compareFindings,
  releaseStatus,
  type ReleaseAssessmentInput,
} from '../../../../src/domain/risk/assess-release.js';
import type { RiskFinding, RiskLevel } from '../../../../src/domain/risk/types.js';
import {
  aPipelineRun,
  aPullRequest,
  anIssue,
  daysAgo,
  NOW,
  THRESHOLDS,
} from '../../../support/domain-builders.js';

const finding = (
  level: RiskLevel,
  ruleId: RiskFinding['ruleId'] = 'R01',
  id = '1',
): RiskFinding => ({
  ruleId,
  level,
  title: 't',
  target: { kind: 'pull_request', id, url: 'u' },
  evidence: {},
  evaluatedAt: NOW.toISOString(),
});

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

const greenRuns: PipelineRun[] = ['1', '2', '3'].map((id, i) =>
  aPipelineRun({ id, startedAt: daysAgo(i + 1) }),
);

const input = (overrides: Partial<ReleaseAssessmentInput> = {}): ReleaseAssessmentInput => ({
  repository: { path: 'acme/api', url: 'https://example.test/acme/api' },
  baseBranch: 'main',
  pullRequests: [],
  issues: [],
  pipelineRuns: greenRuns,
  previousSnapshot: snapshot(10),
  thresholds: THRESHOLDS,
  now: NOW,
  ...overrides,
});

describe('releaseStatus', () => {
  it.each([
    [[], 'READY'],
    [['LOW'], 'READY'],
    [['LOW', 'LOW'], 'READY'],
    [['MEDIUM'], 'AT_RISK'],
    [['MEDIUM', 'LOW'], 'AT_RISK'],
    [['HIGH'], 'BLOCKED'],
    [['HIGH', 'LOW'], 'BLOCKED'],
    [['HIGH', 'MEDIUM'], 'BLOCKED'],
    [['LOW', 'MEDIUM', 'HIGH'], 'BLOCKED'],
  ] as const)('%j → %s', (levels, expected) => {
    expect(releaseStatus(levels.map((level) => finding(level)))).toBe(expected);
  });
});

describe('compareFindings', () => {
  it('orders by level, then rule id, then numeric target id', () => {
    const sorted = [
      finding('LOW', 'R03', '1'),
      finding('HIGH', 'R04', '2'),
      finding('MEDIUM', 'R02', '10'),
      finding('HIGH', 'R01', '10'),
      finding('MEDIUM', 'R02', '9'),
      finding('HIGH', 'R01', '9'),
    ].sort(compareFindings);

    expect(sorted.map((f) => `${f.level}/${f.ruleId}/${f.target.id}`)).toEqual([
      'HIGH/R01/9',
      'HIGH/R01/10',
      'HIGH/R04/2',
      'MEDIUM/R02/9',
      'MEDIUM/R02/10',
      'LOW/R03/1',
    ]);
  });

  it('falls back to text order for non-numeric ids', () => {
    const a = {
      ...finding('LOW', 'R06'),
      target: { kind: 'repository' as const, id: 'a/x', url: '' },
    };
    const b = {
      ...finding('LOW', 'R06'),
      target: { kind: 'repository' as const, id: 'b/x', url: '' },
    };
    expect([b, a].sort(compareFindings)).toEqual([a, b]);
    expect(compareFindings(a, a)).toBe(0);
  });
});

describe('assessRelease', () => {
  it('is READY with all rules evaluated for a healthy repository', () => {
    expect(assessRelease(input({ pullRequests: [aPullRequest()] }))).toEqual({
      status: 'READY',
      summary: { openPullRequests: 1, draftPullRequests: 0, high: 0, medium: 0, low: 0 },
      findings: [],
      rulesEvaluated: ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07'],
      rulesSkipped: [],
      policyVersion: '1',
    });
  });

  it('combines PR, issue, pipeline and growth findings in deterministic order', () => {
    const prs = [
      aPullRequest({
        number: 10,
        url: 'pr/10',
        changes: { files: 1, additions: 600, deletions: 0 },
      }),
      aPullRequest({
        number: 9,
        url: 'pr/9',
        reviews: { approved: false, approvals: [], changesRequested: [] },
        checks: { state: 'failure', failed: [{ name: 'ci', url: 'c' }], total: 1 },
      }),
      aPullRequest({ number: 11, draft: true, createdAt: daysAgo(30) }),
      ...Array.from({ length: 10 }, (_, i) => aPullRequest({ number: 100 + i })),
    ];
    const runs = ['failure', 'failure', 'failure'].map((status, i) =>
      aPipelineRun({ id: String(i), status: status as 'failure', startedAt: daysAgo(i + 1) }),
    );
    const result = assessRelease(
      input({
        pullRequests: prs,
        issues: [anIssue({ labels: ['blocker'], assignees: [] })],
        pipelineRuns: runs,
      }),
    );

    expect(result.status).toBe('BLOCKED');
    expect(result.summary).toEqual({
      openPullRequests: 13,
      draftPullRequests: 1,
      high: 2,
      medium: 2,
      low: 2,
    });
    expect(result.findings.map((f) => `${f.ruleId}:${f.target.id}`)).toEqual([
      'R01:9',
      'R04:7',
      'R02:9',
      'R05:main',
      'R06:acme/api',
      'R07:10',
    ]);
    expect(result.rulesSkipped).toEqual([]);
  });

  it('ignores PRs that are not open', () => {
    const merged = aPullRequest({
      state: 'merged',
      checks: { state: 'failure', failed: [], total: 1 },
    });
    const result = assessRelease(input({ pullRequests: [merged] }));
    expect(result.summary.openPullRequests).toBe(0);
    expect(result.findings).toEqual([]);
  });

  it('lists skipped rules with their reason and leaves them out of rulesEvaluated', () => {
    const result = assessRelease(input({ pipelineRuns: [], previousSnapshot: null }));

    expect(result.rulesSkipped).toEqual([
      { rule: 'R05', reason: 'insufficient runs (0)' },
      { rule: 'R06', reason: 'no previous snapshot; run sync_repository' },
    ]);
    expect(result.rulesEvaluated).toEqual(['R01', 'R02', 'R03', 'R04', 'R07']);
    expect(result.status).toBe('READY');
  });

  it('is AT_RISK when the worst finding is MEDIUM', () => {
    const pr = aPullRequest({ reviews: { approved: false, approvals: [], changesRequested: [] } });
    expect(assessRelease(input({ pullRequests: [pr] })).status).toBe('AT_RISK');
  });

  it('returns the same result for the same input regardless of input order', () => {
    const prs = [
      aPullRequest({ number: 1, checks: { state: 'failure', failed: [], total: 1 } }),
      aPullRequest({ number: 2, checks: { state: 'failure', failed: [], total: 1 } }),
    ];
    expect(assessRelease(input({ pullRequests: prs }))).toEqual(
      assessRelease(input({ pullRequests: [...prs].reverse() })),
    );
  });
});
