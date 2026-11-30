import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from '../../../src/config/env.js';

const SECRET = 'ghp_test_secret_value_123';

const errorOf = (source: NodeJS.ProcessEnv): EnvError => {
  try {
    loadEnv(source);
  } catch (error) {
    if (error instanceof EnvError) return error;
    throw error;
  }
  throw new Error('expected loadEnv to throw');
};

describe('loadEnv', () => {
  it('parses a valid environment and applies the documented defaults', () => {
    const env = loadEnv({ REPOSITORIES: 'github:acme/api', GITHUB_TOKEN: SECRET });

    expect(env).toEqual({
      REPOSITORIES: [{ provider: 'github', path: 'acme/api' }],
      GITHUB_TOKEN: SECRET,
      GITHUB_API_URL: 'https://api.github.com',
      GITLAB_API_URL: 'https://gitlab.com/api/v4',
      BITBUCKET_API_URL: 'https://api.bitbucket.org/2.0',
      DATABASE_PATH: './data/engineering.db',
      HTTP_TIMEOUT_MS: 10000,
      LOG_LEVEL: 'info',
      RISK_PR_STALE_DAYS: 7,
      RISK_PR_LARGE_LINES: 500,
      RISK_CRITICAL_LABELS: ['critical', 'blocker', 'P0', 'priority:critical'],
      RISK_PIPELINE_FAILURE_WINDOW: 10,
      RISK_PIPELINE_FAILURE_MIN: 3,
      RISK_OPEN_PR_GROWTH_PCT: 20,
      DATA_STALE_AFTER_MINUTES: 60,
    });
  });

  it('parses multiple providers, nested GitLab groups and overrides', () => {
    const env = loadEnv({
      REPOSITORIES: ' github:acme/api , gitlab:group/sub/proj,bitbucket:ws/repo ',
      GITHUB_TOKEN: 'a',
      GITLAB_TOKEN: 'b',
      BITBUCKET_TOKEN: 'c',
      HTTP_TIMEOUT_MS: '2500',
      LOG_LEVEL: 'debug',
      RISK_CRITICAL_LABELS: 'sev1, sev2',
    });

    expect(env.REPOSITORIES).toEqual([
      { provider: 'github', path: 'acme/api' },
      { provider: 'gitlab', path: 'group/sub/proj' },
      { provider: 'bitbucket', path: 'ws/repo' },
    ]);
    expect(env.HTTP_TIMEOUT_MS).toBe(2500);
    expect(env.LOG_LEVEL).toBe('debug');
    expect(env.RISK_CRITICAL_LABELS).toEqual(['sev1', 'sev2']);
  });

  it('ignores unrelated variables', () => {
    const env = loadEnv({ REPOSITORIES: 'github:acme/api', GITHUB_TOKEN: 'a', PATH: '/usr/bin' });
    expect(env).not.toHaveProperty('PATH');
  });

  it('fails when REPOSITORIES is missing', () => {
    expect(errorOf({ GITHUB_TOKEN: SECRET }).message).toMatch(/- REPOSITORIES: is required/);
  });

  it('treats an empty string as missing', () => {
    expect(errorOf({ REPOSITORIES: '', GITHUB_TOKEN: SECRET }).message).toMatch(/- REPOSITORIES:/);
  });

  it('fails when the token for a provider in the allowlist is missing', () => {
    const { message } = errorOf({
      REPOSITORIES: 'github:acme/api,gitlab:group/proj',
      GITHUB_TOKEN: SECRET,
    });

    expect(message).toMatch(/- GITLAB_TOKEN: required because REPOSITORIES contains gitlab/);
    expect(message).not.toMatch(/GITHUB_TOKEN/);
    expect(message).not.toMatch(/BITBUCKET_TOKEN/);
  });

  it('rejects malformed allowlist entries without echoing them', () => {
    const { message } = errorOf({
      REPOSITORIES: 'github:acme/api,svn:foo/bar,github:no-slash,github:acme/../up',
      GITHUB_TOKEN: SECRET,
    });

    expect(message).toMatch(/entry #2/);
    expect(message).toMatch(/entry #3/);
    expect(message).toMatch(/entry #4/);
    expect(message).not.toMatch(/svn|no-slash|\.\./);
  });

  it('lists every invalid field by name and never includes values', () => {
    const { message } = errorOf({
      REPOSITORIES: 'github:acme/api,gitlab:group/proj',
      GITHUB_TOKEN: SECRET,
      GITHUB_API_URL: `not-a-url-${SECRET}`,
      HTTP_TIMEOUT_MS: `-5${SECRET}`,
      LOG_LEVEL: SECRET,
    });

    expect(message).toMatch(/- GITHUB_API_URL:/);
    expect(message).toMatch(/- HTTP_TIMEOUT_MS:/);
    expect(message).toMatch(/- LOG_LEVEL:/);
    expect(message).toMatch(/- GITLAB_TOKEN:/);
    expect(message).not.toContain(SECRET);
  });

  it('rejects non-positive numbers', () => {
    expect(
      errorOf({ REPOSITORIES: 'github:acme/api', GITHUB_TOKEN: 'a', RISK_PR_STALE_DAYS: '0' })
        .message,
    ).toMatch(/- RISK_PR_STALE_DAYS:/);
  });
});
