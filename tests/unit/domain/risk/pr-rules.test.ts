// 04-risk-rules §6: per rule, (a) fires, (b) does not fire, (c) exact limit,
// (d) complete evidence.
import { describe, expect, it } from 'vitest';
import {
  ageDays,
  evaluatePullRequest,
  r01FailingChecks,
  r02NotApproved,
  r03Stale,
  r07Large,
} from '../../../../src/domain/risk/rules.js';
import { aPullRequest, daysAgo, NOW, THRESHOLDS } from '../../../support/domain-builders.js';

const failing = aPullRequest({
  checks: {
    state: 'failure',
    failed: [
      { name: 'unit-tests', url: 'https://example.test/c/1' },
      { name: 'lint', url: 'https://example.test/c/2' },
    ],
    total: 5,
  },
});

describe('ageDays', () => {
  it('rounds down to whole days', () => {
    expect(ageDays(daysAgo(7), NOW)).toBe(7);
    expect(ageDays(daysAgo(7, 86_399_999), NOW)).toBe(7);
    expect(ageDays(daysAgo(0, 1), NOW)).toBe(0);
  });
});

describe('R01 failing checks', () => {
  it('fires when checks failed, also for drafts', () => {
    expect(r01FailingChecks(failing, THRESHOLDS, NOW)?.level).toBe('HIGH');
    expect(r01FailingChecks({ ...failing, draft: true }, THRESHOLDS, NOW)).not.toBeNull();
  });

  it.each(['success', 'pending', 'none'] as const)('does not fire when checks are %s', (state) => {
    const pr = aPullRequest({ checks: { state, failed: [], total: 1 } });
    expect(r01FailingChecks(pr, THRESHOLDS, NOW)).toBeNull();
  });

  it('fires at the limit: a single failed check', () => {
    const pr = aPullRequest({
      checks: { state: 'failure', failed: [{ name: 'build', url: 'u' }], total: 1 },
    });
    expect(r01FailingChecks(pr, THRESHOLDS, NOW)?.evidence.failedChecks).toEqual(['build']);
  });

  it('reports complete evidence', () => {
    expect(r01FailingChecks(failing, THRESHOLDS, NOW)).toEqual({
      ruleId: 'R01',
      level: 'HIGH',
      title: 'PR #42 has failing checks',
      target: { kind: 'pull_request', id: '42', url: 'https://example.test/pr/42' },
      evidence: { checksState: 'failure', failedChecks: ['unit-tests', 'lint'] },
      evaluatedAt: NOW.toISOString(),
    });
  });
});

describe('R02 not approved', () => {
  const unapproved = aPullRequest({
    reviews: { approved: false, approvals: [], changesRequested: ['erin'] },
  });

  it('fires for a non-draft PR without approval', () => {
    expect(r02NotApproved(unapproved, THRESHOLDS, NOW)?.level).toBe('MEDIUM');
  });

  it('does not fire when approved', () => {
    expect(r02NotApproved(aPullRequest(), THRESHOLDS, NOW)).toBeNull();
  });

  it('does not fire for drafts', () => {
    expect(r02NotApproved({ ...unapproved, draft: true }, THRESHOLDS, NOW)).toBeNull();
  });

  it('fires at the limit: approvals given but approval still required', () => {
    const pr = aPullRequest({
      reviews: { approved: false, approvals: ['bob'], changesRequested: [] },
    });
    expect(r02NotApproved(pr, THRESHOLDS, NOW)?.evidence.approvals).toBe(1);
  });

  it('reports complete evidence', () => {
    expect(r02NotApproved(unapproved, THRESHOLDS, NOW)).toEqual({
      ruleId: 'R02',
      level: 'MEDIUM',
      title: 'PR #42 is not approved',
      target: { kind: 'pull_request', id: '42', url: 'https://example.test/pr/42' },
      evidence: { approvals: 0, changesRequested: ['erin'] },
      evaluatedAt: NOW.toISOString(),
    });
  });
});

describe('R03 stale', () => {
  it('fires when older than the threshold', () => {
    expect(r03Stale(aPullRequest({ createdAt: daysAgo(8) }), THRESHOLDS, NOW)?.level).toBe('LOW');
  });

  it('does not fire for a recent PR', () => {
    expect(r03Stale(aPullRequest({ createdAt: daysAgo(2) }), THRESHOLDS, NOW)).toBeNull();
  });

  it('does not fire exactly at the threshold, even with hours to spare', () => {
    const pr = aPullRequest({ createdAt: daysAgo(7, 86_399_999) });
    expect(r03Stale(pr, THRESHOLDS, NOW)).toBeNull();
  });

  it('does not fire for drafts', () => {
    const pr = aPullRequest({ createdAt: daysAgo(30), draft: true });
    expect(r03Stale(pr, THRESHOLDS, NOW)).toBeNull();
  });

  it('reports complete evidence', () => {
    const createdAt = daysAgo(8);
    expect(r03Stale(aPullRequest({ createdAt }), THRESHOLDS, NOW)).toEqual({
      ruleId: 'R03',
      level: 'LOW',
      title: 'PR #42 has been open for 8 days',
      target: { kind: 'pull_request', id: '42', url: 'https://example.test/pr/42' },
      evidence: { ageDays: 8, thresholdDays: 7, createdAt },
      evaluatedAt: NOW.toISOString(),
    });
  });
});

describe('R07 large', () => {
  const sized = (additions: number, deletions: number) =>
    aPullRequest({ changes: { files: 10, additions, deletions } });

  it('fires above the threshold, also for drafts', () => {
    expect(r07Large(sized(400, 101), THRESHOLDS, NOW)?.level).toBe('LOW');
    expect(r07Large({ ...sized(400, 101), draft: true }, THRESHOLDS, NOW)).not.toBeNull();
  });

  it('does not fire for a small PR', () => {
    expect(r07Large(sized(10, 5), THRESHOLDS, NOW)).toBeNull();
  });

  it('does not fire exactly at the threshold', () => {
    expect(r07Large(sized(400, 100), THRESHOLDS, NOW)).toBeNull();
  });

  it('reports complete evidence', () => {
    expect(r07Large(sized(450, 300), THRESHOLDS, NOW)).toEqual({
      ruleId: 'R07',
      level: 'LOW',
      title: 'PR #42 changes 750 lines',
      target: { kind: 'pull_request', id: '42', url: 'https://example.test/pr/42' },
      evidence: { additions: 450, deletions: 300, thresholdLines: 500 },
      evaluatedAt: NOW.toISOString(),
    });
  });
});

describe('evaluatePullRequest', () => {
  it('returns nothing for a healthy PR', () => {
    expect(evaluatePullRequest(aPullRequest(), THRESHOLDS, NOW)).toEqual([]);
  });

  it('applies all four PR rules', () => {
    const pr = aPullRequest({
      ...failing,
      createdAt: daysAgo(10),
      reviews: { approved: false, approvals: [], changesRequested: [] },
      changes: { files: 40, additions: 900, deletions: 0 },
    });
    expect(evaluatePullRequest(pr, THRESHOLDS, NOW).map((f) => f.ruleId)).toEqual([
      'R01',
      'R02',
      'R03',
      'R07',
    ]);
  });

  it('is deterministic for the same input', () => {
    expect(evaluatePullRequest(failing, THRESHOLDS, NOW)).toEqual(
      evaluatePullRequest(failing, THRESHOLDS, NOW),
    );
  });
});
