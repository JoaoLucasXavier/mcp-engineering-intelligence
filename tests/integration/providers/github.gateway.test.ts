import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import { createRepositoryRef } from '../../../src/domain/repository-ref.js';
import { REDACTED } from '../../../src/domain/sanitize.js';
import {
  API,
  GITHUB_ROUTES,
  LOG_FIXTURE_TOKEN,
  makeGithubGateway,
  REPO,
  SHA,
  TOKEN,
} from '../../support/github-gateway.js';
import { runGatewayContract } from './gateway-contract.js';

runGatewayContract('GitHub', () => ({
  gateway: makeGithubGateway().gateway,
  repo: REPO,
  pullRequest: 42,
  missingPullRequest: 999,
  failedRunId: '9104',
  secrets: [TOKEN, LOG_FIXTURE_TOKEN],
}));

async function domainError(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error('expected a DomainError');
}

describe('GithubGateway.getRepository', () => {
  it('returns the default branch and web URL', async () => {
    const { gateway } = makeGithubGateway();

    await expect(gateway.getRepository(REPO)).resolves.toEqual({
      defaultBranch: 'main',
      webUrl: 'https://github.com/acme/widgets',
    });
  });

  it('rejects paths that are not owner/repo before any request', async () => {
    const { gateway, requests } = makeGithubGateway();
    const nested = createRepositoryRef('github', 'acme/group/widgets');

    expect((await domainError(gateway.getRepository(nested))).code).toBe('VALIDATION_ERROR');
    expect(requests).toHaveLength(0);
  });
});

describe('GithubGateway.listIssues', () => {
  it('passes state, labels, assignee and page size to the API', async () => {
    const { gateway, requests } = makeGithubGateway();

    await gateway.listIssues(REPO, {
      state: 'open',
      labels: ['bug', 'critical'],
      assignee: 'none',
      updatedSince: '2026-10-26T12:00:00.000Z',
      limit: 20,
    });

    const params = Object.fromEntries(requests[0]?.searchParams ?? []);
    expect(requests[0]?.pathname).toBe(`${API}/issues`);
    expect(params).toEqual({
      state: 'open',
      labels: 'bug,critical',
      assignee: 'none',
      since: '2026-10-26T12:00:00.000Z',
      per_page: '20',
    });
  });

  it('omits empty filters', async () => {
    const { gateway, requests } = makeGithubGateway();

    await gateway.listIssues(REPO, { state: 'all', labels: [], limit: 150 });

    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({
      state: 'all',
      per_page: '100',
    });
  });

  it('excludes pull requests and respects the limit', async () => {
    const { gateway } = makeGithubGateway();

    const all = await gateway.listIssues(REPO, { state: 'open', labels: [], limit: 20 });
    const two = await gateway.listIssues(REPO, { state: 'open', labels: [], limit: 2 });

    expect(all.items.map((issue) => issue.number)).toEqual([7, 12, 15]);
    expect(all.hasMore).toBe(false);
    expect(two.items.map((issue) => issue.number)).toEqual([7, 12]);
    expect(two.hasMore).toBe(true);
  });

  it('follows pagination links until the limit', async () => {
    const page1 = Array.from({ length: 2 }, (_, i) => issueItem(i + 1));
    const page2 = Array.from({ length: 2 }, (_, i) => issueItem(i + 3));
    const { gateway, requests } = makeGithubGateway({
      [`${API}/issues`]: {
        status: 200,
        body: page1,
        headers: { link: `<https://api.github.test${API}/issues/p2>; rel="next"` },
      },
      [`${API}/issues/p2`]: { status: 200, body: page2 },
    });

    const page = await gateway.listIssues(REPO, { state: 'open', labels: [], limit: 3 });

    expect(page.items.map((issue) => issue.number)).toEqual([1, 2, 3]);
    expect(page.hasMore).toBe(true);
    expect(requests).toHaveLength(2);
  });
});

describe('GithubGateway.listPullRequests', () => {
  it('lists PRs for a base branch, newest first, within the limit', async () => {
    const { gateway, requests } = makeGithubGateway();

    const page = await gateway.listPullRequests(REPO, {
      state: 'open',
      targetBranch: 'main',
      limit: 2,
    });

    expect(page.items.map((pr) => pr.number)).toEqual([42, 43]);
    expect(page.hasMore).toBe(true);
    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({
      state: 'open',
      base: 'main',
      sort: 'created',
      direction: 'desc',
      per_page: '2',
    });
  });
});

describe('GithubGateway.getPullRequest', () => {
  it('combines the PR, its reviews and its checks', async () => {
    const { gateway, requests } = makeGithubGateway();

    const pr = await gateway.getPullRequest(REPO, 42);

    expect(pr).toMatchObject({
      number: 42,
      title: 'Add retry to payment client',
      changes: { files: 9, additions: 420, deletions: 130 },
      reviews: { approved: true, approvals: ['octo-bob', 'octo-carol'], changesRequested: [] },
      checks: { state: 'failure', failed: [{ name: 'test' }], total: 4 },
      linkedIssues: [7, 12],
    });
    expect(pr.description).toContain(REDACTED);
    expect(requests.map((url) => url.pathname).sort()).toEqual(
      [
        `${API}/commits/${SHA}/check-runs`,
        `${API}/commits/${SHA}/status`,
        `${API}/pulls/42`,
        `${API}/pulls/42/reviews`,
      ].sort(),
    );
  });

  it('is not approved when a reviewer still requests changes', async () => {
    const { gateway } = makeGithubGateway({
      ...GITHUB_ROUTES,
      [`${API}/pulls/42/reviews`]: {
        status: 200,
        body: [
          { user: { login: 'a' }, state: 'APPROVED', submitted_at: '2026-11-01T00:00:00Z' },
          {
            user: { login: 'b' },
            state: 'CHANGES_REQUESTED',
            submitted_at: '2026-11-02T00:00:00Z',
          },
        ],
      },
    });

    const pr = await gateway.getPullRequest(REPO, 42);

    expect(pr.reviews).toEqual({ approved: false, approvals: ['a'], changesRequested: ['b'] });
  });

  it('maps a missing PR to NOT_FOUND', async () => {
    const { gateway } = makeGithubGateway();

    expect((await domainError(gateway.getPullRequest(REPO, 999))).code).toBe('NOT_FOUND');
  });

  it('maps a rejected token to AUTH_ERROR without echoing it', async () => {
    const { gateway } = makeGithubGateway({
      [`${API}/pulls/42`]: { status: 401, body: { message: 'Bad credentials' } },
    });

    const error = await domainError(gateway.getPullRequest(REPO, 42));

    expect(error.code).toBe('AUTH_ERROR');
    expect(JSON.stringify({ m: error.message, h: error.hint })).not.toContain(TOKEN);
  });
});

describe('GithubGateway usage', () => {
  it('counts the API calls made', async () => {
    const { gateway } = makeGithubGateway();

    await gateway.getPullRequest(REPO, 42);

    expect(gateway.usage().apiCalls).toBe(4);
  });
});

function issueItem(number: number) {
  return {
    number,
    title: `Issue ${String(number)}`,
    state: 'open',
    labels: [],
    assignees: [],
    user: { login: 'octo-alice' },
    html_url: `https://github.com/acme/widgets/issues/${String(number)}`,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-02T00:00:00Z',
    closed_at: null,
  };
}

describe('GithubGateway.listPipelineRuns', () => {
  it('lists runs with normalized status', async () => {
    const { gateway, requests } = makeGithubGateway();

    const page = await gateway.listPipelineRuns(REPO, { status: 'all', limit: 20 });

    expect(page.items.map((run) => [run.id, run.status])).toEqual([
      ['9105', 'in_progress'],
      ['9104', 'failure'],
      ['9103', 'success'],
      ['9102', 'cancelled'],
      ['9101', 'failure'],
    ]);
    expect(page.hasMore).toBe(false);
    expect(requests[0]?.pathname).toBe(`${API}/actions/runs`);
    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({ per_page: '20' });
  });

  it('passes branch and status filters and keeps only matching runs', async () => {
    const { gateway, requests } = makeGithubGateway();

    const page = await gateway.listPipelineRuns(REPO, {
      branch: 'main',
      status: 'failure',
      limit: 10,
    });

    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({
      branch: 'main',
      status: 'failure',
      per_page: '10',
    });
    // The fake ignores the filter; the gateway still drops non-matching runs.
    expect(page.items.every((run) => run.status === 'failure')).toBe(true);
  });

  it('respects the limit', async () => {
    const { gateway } = makeGithubGateway();

    const page = await gateway.listPipelineRuns(REPO, { status: 'all', limit: 2 });

    expect(page.items).toHaveLength(2);
    expect(page.hasMore).toBe(true);
  });
});

describe('GithubGateway.getPipelineFailure', () => {
  it('summarizes failed jobs with a redacted log excerpt', async () => {
    const { gateway, requests } = makeGithubGateway();

    const failure = await gateway.getPipelineFailure(REPO, '9104');

    expect(failure.run).toMatchObject({ id: '9104', status: 'failure', branch: 'main' });
    expect(failure.failedJobs).toHaveLength(1);
    const [job] = failure.failedJobs;
    expect(job).toMatchObject({
      name: 'test (node 24)',
      url: 'https://github.com/acme/widgets/actions/runs/9104/job/70002',
      failedSteps: ['Run tests'],
    });
    expect(job?.log).toContain('AssertionError: expected 2 calls, received 3');
    expect(job?.log).toContain('##[error]Process completed with exit code 1.');
    expect(job?.log).toContain(`Bearer ${REDACTED}`);
    expect(job?.log).not.toContain(LOG_FIXTURE_TOKEN);
    expect(job?.log).not.toContain('ghp_');
    expect(job?.log.split('\n').length).toBeLessThanOrEqual(60);
    expect(job?.log.length).toBeLessThanOrEqual(4000);
    expect(Object.fromEntries(requests[1]?.searchParams ?? [])).toEqual({
      filter: 'latest',
      per_page: '100',
    });
    expect(requests.at(-1)?.pathname).toBe(`${API}/actions/jobs/70002/logs`);
  });

  it('returns no failed jobs, without fetching them, for a run that did not fail', async () => {
    const { gateway, requests } = makeGithubGateway();

    const failure = await gateway.getPipelineFailure(REPO, '9103');

    expect(failure.run.status).toBe('success');
    expect(failure.failedJobs).toEqual([]);
    expect(requests).toHaveLength(1);
  });

  it('keeps the summary when a job log is no longer available', async () => {
    const { gateway } = makeGithubGateway({
      ...GITHUB_ROUTES,
      [`${API}/actions/jobs/70002/logs`]: { status: 404 },
    });

    const failure = await gateway.getPipelineFailure(REPO, '9104');

    expect(failure.failedJobs[0]?.log).toMatch(/log unavailable/);
  });

  it('maps an unknown run to NOT_FOUND and a non-numeric id to VALIDATION_ERROR', async () => {
    const { gateway, requests } = makeGithubGateway();

    expect((await domainError(gateway.getPipelineFailure(REPO, '1'))).code).toBe('NOT_FOUND');
    expect((await domainError(gateway.getPipelineFailure(REPO, '../x'))).code).toBe(
      'VALIDATION_ERROR',
    );
    expect(requests).toHaveLength(1);
  });
});
