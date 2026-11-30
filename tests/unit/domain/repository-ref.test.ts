import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import {
  assertAllowed,
  createRepositoryRef,
  formatRepositoryRef,
  parseRepositoryRef,
  type RepositoryRef,
} from '../../../src/domain/repository-ref.js';

const errorOf = (fn: () => unknown): DomainError => {
  try {
    fn();
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error('expected a DomainError');
};

describe('parseRepositoryRef', () => {
  it.each([
    ['github:acme/api', { provider: 'github', path: 'acme/api' }],
    ['gitlab:group/sub/proj', { provider: 'gitlab', path: 'group/sub/proj' }],
    ['bitbucket:ws/repo.name_1-x', { provider: 'bitbucket', path: 'ws/repo.name_1-x' }],
  ])('parses %s', (raw, expected) => {
    expect(parseRepositoryRef(raw)).toEqual(expected);
  });

  it.each([
    ['missing separator', 'acme/api'],
    ['empty provider', ':acme/api'],
    ['unknown provider', 'svn:acme/api'],
    ['empty path', 'github:'],
    ['single segment', 'github:acme'],
    ['parent segment', 'github:acme/../secret'],
    ['current segment', 'github:./api'],
    ['space', 'github:acme/my api'],
    ['double slash', 'github:acme//api'],
    ['leading slash', 'github:/acme/api'],
    ['trailing slash', 'github:acme/api/'],
    ['url', 'github:https://evil.example/x'],
    ['too long', `github:acme/${'a'.repeat(200)}`],
  ])('rejects %s', (_case, raw) => {
    expect(errorOf(() => parseRepositoryRef(raw)).code).toBe('VALIDATION_ERROR');
  });

  it('does not echo the invalid input in the error', () => {
    const error = errorOf(() => parseRepositoryRef('github:acme/<script>'));
    expect(error.message).not.toContain('<script>');
    expect(error.hint).not.toContain('<script>');
  });
});

describe('createRepositoryRef', () => {
  it('validates provider and path separately', () => {
    expect(createRepositoryRef('gitlab', 'a/b/c')).toEqual({ provider: 'gitlab', path: 'a/b/c' });
    expect(errorOf(() => createRepositoryRef('svn', 'a/b')).hint).toMatch(/github, gitlab/);
  });
});

describe('formatRepositoryRef', () => {
  it('round-trips with parse', () => {
    expect(formatRepositoryRef(parseRepositoryRef('gitlab:g/s/p'))).toBe('gitlab:g/s/p');
  });
});

describe('assertAllowed', () => {
  const allowlist: RepositoryRef[] = [
    { provider: 'github', path: 'acme/api' },
    { provider: 'gitlab', path: 'Group/Proj' },
    { provider: 'bitbucket', path: 'ws/repo' },
  ];

  it('accepts repositories in the allowlist', () => {
    expect(() => {
      assertAllowed({ provider: 'github', path: 'acme/api' }, allowlist);
    }).not.toThrow();
  });

  it('compares GitHub and Bitbucket paths case-insensitively', () => {
    expect(() => {
      assertAllowed({ provider: 'github', path: 'ACME/Api' }, allowlist);
      assertAllowed({ provider: 'bitbucket', path: 'WS/Repo' }, allowlist);
    }).not.toThrow();
  });

  it('compares GitLab paths case-sensitively', () => {
    expect(() => {
      assertAllowed({ provider: 'gitlab', path: 'Group/Proj' }, allowlist);
    }).not.toThrow();
    expect(
      errorOf(() => {
        assertAllowed({ provider: 'gitlab', path: 'group/proj' }, allowlist);
      }).code,
    ).toBe('REPOSITORY_NOT_ALLOWED');
  });

  it('does not match the same path on another provider', () => {
    expect(
      errorOf(() => {
        assertAllowed({ provider: 'gitlab', path: 'acme/api' }, allowlist);
      }).code,
    ).toBe('REPOSITORY_NOT_ALLOWED');
  });

  it('lists the allowlist in the hint and is not retryable', () => {
    const error = errorOf(() => {
      assertAllowed({ provider: 'github', path: 'other/repo' }, allowlist);
    });

    expect(error.code).toBe('REPOSITORY_NOT_ALLOWED');
    expect(error.retryable).toBe(false);
    expect(error.hint).toBe(
      'Allowed repositories: github:acme/api, gitlab:Group/Proj, bitbucket:ws/repo.',
    );
  });
});
