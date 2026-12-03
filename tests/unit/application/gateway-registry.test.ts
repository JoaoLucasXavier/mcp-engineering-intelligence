import { describe, expect, it } from 'vitest';
import { GatewayRegistry, type CodeHostGateway } from '../../../src/application/ports.js';
import { DomainError } from '../../../src/domain/errors.js';

const stubGateway = (provider: CodeHostGateway['provider']): CodeHostGateway => {
  const unused = () => Promise.reject(new Error('not used'));
  return {
    provider,
    listIssues: unused,
    listPullRequests: unused,
    getPullRequest: unused,
    listPipelineRuns: unused,
    getPipelineFailure: unused,
    getRepository: unused,
    usage: () => ({ apiCalls: 0, rateLimitRemaining: null }),
  };
};

describe('GatewayRegistry', () => {
  it('returns the gateway registered for the provider', () => {
    const github = stubGateway('github');
    const gitlab = stubGateway('gitlab');
    const registry = new GatewayRegistry([github, gitlab]);

    expect(registry.get('github')).toBe(github);
    expect(registry.get('gitlab')).toBe(gitlab);
  });

  it('throws AUTH_ERROR with a hint when the provider is not configured', () => {
    const registry = new GatewayRegistry([stubGateway('github')]);

    let caught: unknown;
    try {
      registry.get('bitbucket');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(DomainError);
    const error = caught as DomainError;
    expect(error.code).toBe('AUTH_ERROR');
    expect(error.retryable).toBe(false);
    expect(error.hint).toContain('BITBUCKET_TOKEN');
  });
});
