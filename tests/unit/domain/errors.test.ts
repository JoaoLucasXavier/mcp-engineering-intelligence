import { describe, expect, it } from 'vitest';
import { DomainError, ERROR_CODES } from '../../../src/domain/errors.js';

describe('DomainError', () => {
  it('exposes every error code from the spec', () => {
    expect(ERROR_CODES).toEqual([
      'VALIDATION_ERROR',
      'REPOSITORY_NOT_ALLOWED',
      'NOT_FOUND',
      'AUTH_ERROR',
      'CAPABILITY_NOT_SUPPORTED',
      'RATE_LIMITED',
      'TIMEOUT',
      'UPSTREAM_ERROR',
      'NO_LOCAL_DATA',
      'STORAGE_ERROR',
      'INTERNAL_ERROR',
    ]);
  });

  it.each([
    ['RATE_LIMITED', true],
    ['TIMEOUT', true],
    ['UPSTREAM_ERROR', true],
    ['STORAGE_ERROR', true],
    ['VALIDATION_ERROR', false],
    ['NOT_FOUND', false],
    ['INTERNAL_ERROR', false],
  ] as const)('defaults retryable for %s to %s', (code, retryable) => {
    expect(new DomainError(code, 'x').retryable).toBe(retryable);
  });

  it('carries message, hint, cause and an explicit retryable override', () => {
    const cause = new Error('socket hang up');
    const error = new DomainError('UPSTREAM_ERROR', 'GitHub returned 502.', {
      retryable: false,
      hint: 'Try again later.',
      cause,
    });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('DomainError');
    expect(error.code).toBe('UPSTREAM_ERROR');
    expect(error.message).toBe('GitHub returned 502.');
    expect(error.retryable).toBe(false);
    expect(error.hint).toBe('Try again later.');
    expect(error.cause).toBe(cause);
  });

  it('leaves hint undefined when not given', () => {
    expect(new DomainError('NOT_FOUND', 'PR #9 not found.').hint).toBeUndefined();
  });
});
