import { describe, expect, it } from 'vitest';
import { GetPullRequestDetails } from '../../../src/application/use-cases/get-pull-request-details.js';
import { aPullRequest, daysAgo, NOW } from '../../support/builders.js';
import { makeDeps, NOT_ALLOWED, REPO_INPUT } from '../../support/use-case-deps.js';

const input = { ...REPO_INPUT, number: 42 };

const risky = {
  number: 42,
  createdAt: daysAgo(10),
  changes: { files: 30, additions: 600, deletions: 10 },
  reviews: { approved: false, approvals: [], changesRequested: ['bob'] },
  checks: { state: 'failure' as const, failed: [{ name: 'test', url: 'u' }], total: 2 },
};

describe('GetPullRequestDetails', () => {
  it('returns the PR with ageDays and the PR risk findings', async () => {
    const deps = makeDeps();
    deps.gateway.pullRequests = [aPullRequest(risky)];

    const { data, metadata } = await new GetPullRequestDetails(deps).execute(input);

    expect(data.ageDays).toBe(10);
    expect(data.risks.map((risk) => risk.ruleId)).toEqual(['R01', 'R02', 'R03', 'R07']);
    expect(data.risks[0]?.evaluatedAt).toBe(NOW.toISOString());
    expect(data.checks.state).toBe('failure');
    expect(metadata).toMatchObject({ source: 'live', truncated: false });
    expect(metadata.untrustedFields).toContain('description');
  });

  it('skips R02 and R03 for drafts', async () => {
    const deps = makeDeps();
    deps.gateway.pullRequests = [aPullRequest({ ...risky, draft: true })];

    const { data } = await new GetPullRequestDetails(deps).execute(input);

    expect(data.risks.map((risk) => risk.ruleId)).toEqual(['R01', 'R07']);
  });

  it('returns no risks for a healthy PR', async () => {
    const deps = makeDeps();
    deps.gateway.pullRequests = [aPullRequest()];

    const { data } = await new GetPullRequestDetails(deps).execute(input);

    expect(data.risks).toEqual([]);
  });

  it('flags a truncated description', async () => {
    const deps = makeDeps();
    deps.gateway.pullRequests = [aPullRequest({ description: 'x…[truncated]' })];

    const { metadata } = await new GetPullRequestDetails(deps).execute(input);

    expect(metadata.truncated).toBe(true);
  });

  it('propagates NOT_FOUND from the gateway', async () => {
    const deps = makeDeps();

    await expect(new GetPullRequestDetails(deps).execute(input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('rejects a repository outside the allowlist without calling the gateway', async () => {
    const deps = makeDeps();

    await expect(
      new GetPullRequestDetails(deps).execute({ ...input, ...NOT_ALLOWED }),
    ).rejects.toMatchObject({ code: 'REPOSITORY_NOT_ALLOWED' });
    expect(deps.gateway.calls).toHaveLength(0);
  });
});
