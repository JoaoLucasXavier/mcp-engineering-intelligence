import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import { REDACTED } from '../../../src/domain/sanitize.js';
import {
  extractLinkedIssues,
  headSha,
  isPullRequestItem,
  mapChecks,
  mapFailedJobs,
  mapIssues,
  mapPipelineRun,
  mapPipelineRuns,
  mapPullRequestDetails,
  mapPullRequests,
  mapRepository,
  mapReviews,
  normalizeRunStatus,
} from '../../../src/infrastructure/providers/github/github.mapper.js';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`tests/fixtures/github/${name}.json`, 'utf8'));

const SECRETS = ['configured-token-value-123'];

describe('mapRepository', () => {
  it('reads the default branch and web URL', () => {
    expect(mapRepository(fixture('repo'))).toEqual({
      defaultBranch: 'main',
      webUrl: 'https://github.com/acme/widgets',
    });
  });
});

describe('mapIssues', () => {
  const issues = mapIssues(fixture('issues'), SECRETS);

  it('drops items that are pull requests', () => {
    expect(issues.map((issue) => issue.number)).toEqual([7, 12, 15]);
    expect(isPullRequestItem((fixture('issues') as unknown[])[2])).toBe(true);
  });

  it('maps fields to the domain shape', () => {
    expect(issues[0]).toEqual({
      number: 7,
      title: 'Checkout fails when cart is empty',
      state: 'open',
      labels: ['bug', 'critical'],
      assignees: [],
      author: 'octo-dave',
      url: 'https://github.com/acme/widgets/issues/7',
      createdAt: '2026-11-20T09:15:00Z',
      updatedAt: '2026-11-24T18:02:11Z',
      closedAt: null,
    });
    expect(issues[2]?.assignees).toEqual(['octo-bob', 'octo-carol']);
  });

  it('sanitizes titles: control characters, secrets and length', () => {
    const [raw] = fixture('issues') as Record<string, unknown>[];
    const hostile = {
      ...raw,
      title: `Fix‮ bug ghp_${'a'.repeat(36)} configured-token-value-123 ${'x'.repeat(300)}`,
    };

    const [issue] = mapIssues([hostile], SECRETS);

    expect(issue?.title).not.toContain('‮');
    expect(issue?.title).not.toContain('ghp_');
    expect(issue?.title).not.toContain('configured-token-value-123');
    expect(issue?.title).toContain(REDACTED);
    expect(issue?.title.length).toBeLessThanOrEqual(200);
    expect(issue?.title.endsWith('…[truncated]')).toBe(true);
  });

  it('rejects an unexpected payload with UPSTREAM_ERROR', () => {
    expect(() => mapIssues({ message: 'Not Found' }, SECRETS)).toThrow(DomainError);
    try {
      mapIssues([{ number: 'x' }], SECRETS);
    } catch (error) {
      expect((error as DomainError).code).toBe('UPSTREAM_ERROR');
    }
  });
});

describe('mapPullRequests', () => {
  it('maps the list, including drafts', () => {
    const prs = mapPullRequests(fixture('pulls'), SECRETS);

    expect(prs.map((pr) => [pr.number, pr.draft])).toEqual([
      [42, false],
      [43, true],
      [44, false],
    ]);
    expect(prs[0]).toMatchObject({
      state: 'open',
      author: 'octo-alice',
      sourceBranch: 'feature/payment-retry',
      targetBranch: 'main',
      url: 'https://github.com/acme/widgets/pull/42',
    });
  });

  it('marks closed PRs with merged_at as merged', () => {
    const [raw] = fixture('pulls') as Record<string, unknown>[];
    const merged = { ...raw, state: 'closed', merged_at: '2026-11-25T00:00:00Z' };
    const closed = { ...raw, state: 'closed', merged_at: null };

    expect(mapPullRequests([merged, closed], SECRETS).map((pr) => pr.state)).toEqual([
      'merged',
      'closed',
    ]);
  });
});

describe('mapReviews', () => {
  it('uses the last decisive review of each reviewer', () => {
    expect(mapReviews(fixture('pull-42-reviews'))).toEqual({
      approved: true,
      approvals: ['octo-bob', 'octo-carol'],
      changesRequested: [],
    });
  });

  it('is not approved while any reviewer requests changes', () => {
    const reviews = [
      { user: { login: 'a' }, state: 'APPROVED', submitted_at: '2026-11-01T00:00:00Z' },
      { user: { login: 'b' }, state: 'CHANGES_REQUESTED', submitted_at: '2026-11-02T00:00:00Z' },
    ];

    expect(mapReviews(reviews)).toEqual({
      approved: false,
      approvals: ['a'],
      changesRequested: ['b'],
    });
  });

  it('lets a dismissal clear a decision and ignores comments', () => {
    const reviews = [
      { user: { login: 'a' }, state: 'APPROVED', submitted_at: '2026-11-01T00:00:00Z' },
      { user: { login: 'a' }, state: 'DISMISSED', submitted_at: '2026-11-02T00:00:00Z' },
      { user: { login: 'c' }, state: 'COMMENTED', submitted_at: '2026-11-03T00:00:00Z' },
    ];

    expect(mapReviews(reviews)).toEqual({ approved: false, approvals: [], changesRequested: [] });
  });
});

describe('mapChecks', () => {
  const runs = (...items: { status: string; conclusion: string | null }[]) => ({
    check_runs: items.map((item, i) => ({
      name: `c${String(i)}`,
      html_url: `u${String(i)}`,
      ...item,
    })),
  });
  const statuses = (...states: string[]) => ({
    statuses: states.map((state, i) => ({ context: `s${String(i)}`, state, target_url: null })),
  });

  it('combines check runs and commit statuses from the fixtures', () => {
    expect(mapChecks(fixture('check-runs'), fixture('commit-status'), SECRETS)).toEqual({
      state: 'failure',
      failed: [{ name: 'test', url: 'https://github.com/acme/widgets/runs/6002' }],
      total: 4,
    });
  });

  it('reports none when nothing is attached', () => {
    expect(mapChecks(runs(), statuses(), SECRETS)).toEqual({ state: 'none', failed: [], total: 0 });
  });

  it('reports pending when something is still running and nothing failed', () => {
    const result = mapChecks(
      runs(
        { status: 'completed', conclusion: 'success' },
        { status: 'in_progress', conclusion: null },
      ),
      statuses('success'),
      SECRETS,
    );
    expect(result.state).toBe('pending');
  });

  it('a failing commit status alone makes the state failure', () => {
    const result = mapChecks(
      runs({ status: 'completed', conclusion: 'success' }),
      statuses('pending', 'error'),
      SECRETS,
    );
    expect(result).toEqual({ state: 'failure', failed: [{ name: 's1', url: '' }], total: 3 });
  });

  it('treats neutral and skipped check runs as passing', () => {
    const result = mapChecks(
      runs(
        { status: 'completed', conclusion: 'neutral' },
        { status: 'completed', conclusion: 'skipped' },
      ),
      statuses(),
      SECRETS,
    );
    expect(result.state).toBe('success');
  });
});

describe('extractLinkedIssues', () => {
  it('finds closes/fixes/resolves references, sorted and unique', () => {
    expect(extractLinkedIssues('Closes #7, fixes #12. Fixed #7. resolved: #3; see #99')).toEqual([
      3, 7, 12,
    ]);
  });

  it('ignores mentions without a keyword', () => {
    expect(extractLinkedIssues('Related to #5 and prefix#6')).toEqual([]);
  });
});

describe('mapPullRequestDetails', () => {
  const details = mapPullRequestDetails(
    fixture('pull-42'),
    fixture('pull-42-reviews'),
    fixture('check-runs'),
    fixture('commit-status'),
    SECRETS,
  );

  it('maps changes, reviews, checks and linked issues', () => {
    expect(details).toMatchObject({
      number: 42,
      state: 'open',
      draft: false,
      changes: { files: 9, additions: 420, deletions: 130 },
      reviews: { approved: true },
      checks: { state: 'failure', total: 4 },
      linkedIssues: [7, 12],
    });
  });

  it('sanitizes the description and redacts the fake token', () => {
    expect(details.description).toContain('Closes #7');
    expect(details.description).toContain(REDACTED);
    expect(details.description).not.toContain('ghp_');
    expect(details.description).not.toContain('\r');
  });

  it('truncates long descriptions to 2000 characters', () => {
    const long = { ...(fixture('pull-42') as object), body: 'y'.repeat(5000) };
    const result = mapPullRequestDetails(long, [], { check_runs: [] }, { statuses: [] }, SECRETS);
    expect(result.description.length).toBe(2000);
    expect(result.description.endsWith('…[truncated]')).toBe(true);
  });

  it('reads the head SHA used to fetch checks', () => {
    expect(headSha(fixture('pull-42'))).toBe('a1b2c3d4e5f60718293a4b5c6d7e8f9012345678');
  });
});

describe('pipeline runs', () => {
  it('normalizes status and computes durations', () => {
    const runs = mapPipelineRuns(fixture('workflow-runs'), SECRETS);

    expect(runs.map((run) => [run.id, run.status])).toEqual([
      ['9105', 'in_progress'],
      ['9104', 'failure'],
      ['9103', 'success'],
      ['9102', 'cancelled'],
      ['9101', 'failure'],
    ]);
    expect(runs[0]).toMatchObject({ finishedAt: null, durationSeconds: null });
    expect(runs[1]).toEqual({
      id: '9104',
      name: 'CI',
      branch: 'main',
      commitSha: 'e5f60718293a4b5c6d7e8f901234567890123456',
      status: 'failure',
      startedAt: '2026-11-25T09:00:00Z',
      finishedAt: '2026-11-25T09:07:30Z',
      durationSeconds: 450,
      url: 'https://github.com/acme/widgets/actions/runs/9104',
    });
  });

  it.each([
    ['queued', null, 'in_progress'],
    ['waiting', null, 'in_progress'],
    ['completed', 'success', 'success'],
    ['completed', 'neutral', 'success'],
    ['completed', 'failure', 'failure'],
    ['completed', 'startup_failure', 'failure'],
    ['completed', 'cancelled', 'cancelled'],
    ['completed', 'skipped', 'cancelled'],
  ] as const)('normalizes status %s / conclusion %s to %s', (status, conclusion, expected) => {
    expect(normalizeRunStatus(status, conclusion)).toBe(expected);
  });

  it('maps a single run payload', () => {
    const run = (fixture('workflow-runs') as { workflow_runs: unknown[] }).workflow_runs[1];
    expect(mapPipelineRun(run, SECRETS).id).toBe('9104');
  });
});

describe('mapFailedJobs', () => {
  it('keeps only jobs with conclusion failure and their failed steps', () => {
    expect(mapFailedJobs(fixture('run-9104-jobs'), SECRETS)).toEqual([
      {
        id: 70002,
        name: 'test (node 24)',
        url: 'https://github.com/acme/widgets/actions/runs/9104/job/70002',
        failedSteps: ['Run tests'],
      },
    ]);
  });
});
