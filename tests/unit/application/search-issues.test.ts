import { describe, expect, it } from 'vitest';
import { SearchIssues } from '../../../src/application/use-cases/search-issues.js';
import { DomainError } from '../../../src/domain/errors.js';
import { anIssue, NOW } from '../../support/builders.js';
import { makeDeps, NOT_ALLOWED, REPO_INPUT } from '../../support/use-case-deps.js';

const input = { ...REPO_INPUT, state: 'open' as const, labels: [], limit: 20 };

describe('SearchIssues', () => {
  it('passes the filters to the gateway and maps the items', async () => {
    const deps = makeDeps();
    deps.gateway.issues = [anIssue({ number: 7, labels: ['bug'], assignees: [] })];

    const result = await new SearchIssues(deps).execute({
      ...input,
      labels: ['bug'],
      assignee: 'none',
      limit: 5,
    });

    expect(deps.gateway.callsTo('listIssues')[0]?.arg).toEqual({
      state: 'open',
      labels: ['bug'],
      assignee: 'none',
      limit: 5,
    });
    expect(result.data.total).toBe(1);
    expect(result.data.items[0]).toEqual({
      number: 7,
      title: 'Bug',
      state: 'open',
      labels: ['bug'],
      assignees: [],
      author: 'dave',
      createdAt: anIssue().createdAt,
      updatedAt: anIssue().updatedAt,
      url: 'https://example.test/issues/7',
    });
  });

  it('fills live metadata from the clock', async () => {
    const deps = makeDeps();
    deps.gateway.issues = [anIssue()];

    const { metadata } = await new SearchIssues(deps).execute(input);

    expect(metadata).toEqual({
      provider: 'github',
      repository: 'acme/api',
      source: 'live',
      fetchedAt: NOW.toISOString(),
      stale: false,
      truncated: false,
      untrustedFields: ['items[].title', 'items[].labels'],
    });
  });

  it('marks truncated when the limit cut the list or a title was cut', async () => {
    const deps = makeDeps();
    deps.gateway.issues = [anIssue({ number: 1 }), anIssue({ number: 2 })];

    const cut = await new SearchIssues(deps).execute({ ...input, limit: 1 });
    deps.gateway.issues = [anIssue({ title: 'long…[truncated]' })];
    const longTitle = await new SearchIssues(deps).execute(input);

    expect(cut.metadata.truncated).toBe(true);
    expect(cut.data.total).toBe(1);
    expect(longTitle.metadata.truncated).toBe(true);
  });

  it('rejects a repository outside the allowlist without calling the gateway', async () => {
    const deps = makeDeps();

    await expect(
      new SearchIssues(deps).execute({ ...input, ...NOT_ALLOWED }),
    ).rejects.toMatchObject({ code: 'REPOSITORY_NOT_ALLOWED' });
    expect(deps.gateway.calls).toHaveLength(0);
  });

  it('propagates gateway errors', async () => {
    const deps = makeDeps();
    deps.gateway.failWith('listIssues', new DomainError('RATE_LIMITED', 'Slow down.'));

    await expect(new SearchIssues(deps).execute(input)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('fails with AUTH_ERROR for an allowed provider without a gateway', async () => {
    const deps = makeDeps();

    await expect(
      new SearchIssues(deps).execute({
        ...input,
        provider: 'gitlab',
        repository: 'group/sub/proj',
      }),
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });
  });
});
