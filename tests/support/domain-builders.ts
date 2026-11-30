// Hand-written builders for domain entities. Each returns a valid, "healthy"
// value; tests override only the fields that matter to them.
import type { Issue, PipelineRun, PullRequestDetails } from '../../src/domain/entities.js';
import type { RiskThresholds } from '../../src/domain/risk/types.js';

/** Fixed clock value for deterministic ages. */
export const NOW = new Date('2026-11-25T12:00:00.000Z');

/** Defaults from 01-architecture §5. */
export const THRESHOLDS: RiskThresholds = {
  prStaleDays: 7,
  prLargeLines: 500,
  criticalLabels: ['critical', 'blocker', 'P0', 'priority:critical'],
  pipelineFailureWindow: 10,
  pipelineFailureMin: 3,
  openPrGrowthPct: 20,
};

/** ISO timestamp `days` days (plus optional ms) before NOW. */
export const daysAgo = (days: number, extraMs = 0): string =>
  new Date(NOW.getTime() - days * 86_400_000 - extraMs).toISOString();

export const aPullRequest = (overrides: Partial<PullRequestDetails> = {}): PullRequestDetails => ({
  number: 42,
  title: 'Add feature',
  state: 'open',
  draft: false,
  author: 'alice',
  sourceBranch: 'feature/x',
  targetBranch: 'main',
  url: 'https://example.test/pr/42',
  createdAt: daysAgo(1),
  updatedAt: daysAgo(0),
  description: '',
  changes: { files: 3, additions: 40, deletions: 10 },
  reviews: { approved: true, approvals: ['bob'], changesRequested: [] },
  checks: { state: 'success', failed: [], total: 4 },
  linkedIssues: [],
  ...overrides,
});

export const anIssue = (overrides: Partial<Issue> = {}): Issue => ({
  number: 7,
  title: 'Bug',
  state: 'open',
  labels: [],
  assignees: ['carol'],
  author: 'dave',
  url: 'https://example.test/issues/7',
  createdAt: daysAgo(3),
  updatedAt: daysAgo(1),
  closedAt: null,
  ...overrides,
});

export const aPipelineRun = (overrides: Partial<PipelineRun> = {}): PipelineRun => ({
  id: '1',
  name: 'CI',
  branch: 'main',
  commitSha: 'abc123',
  status: 'success',
  startedAt: daysAgo(1),
  finishedAt: daysAgo(1),
  durationSeconds: 120,
  url: 'https://example.test/runs/1',
  ...overrides,
});
