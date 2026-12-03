import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import { createRepositoryRef } from '../../../src/domain/repository-ref.js';
import { REDACTED } from '../../../src/domain/sanitize.js';
import {
  API,
  GITHUB_ROUTES,
  makeGithubGateway,
  REPO,
  SHA,
  TOKEN,
} from '../../support/github-gateway.js';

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
