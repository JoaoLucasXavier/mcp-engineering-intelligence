import { describe, expect, it } from 'vitest';
import { GetPipelineFailureSummary } from '../../../src/application/use-cases/get-pipeline-failure-summary.js';
import { DomainError } from '../../../src/domain/errors.js';
import { aPipelineRun } from '../../support/builders.js';
import { makeDeps, NOT_ALLOWED, REPO_INPUT } from '../../support/use-case-deps.js';

const input = { ...REPO_INPUT, runId: '9104' };

describe('GetPipelineFailureSummary', () => {
  it('returns the run and its failed jobs with the log excerpt', async () => {
    const deps = makeDeps();
    const run = aPipelineRun({ id: '9104', status: 'failure' });
    deps.gateway.failures.set('9104', {
      run,
      failedJobs: [
        { name: 'test', url: 'https://x/job', failedSteps: ['Run tests'], log: 'FAIL a' },
      ],
    });

    const result = await new GetPipelineFailureSummary(deps).execute(input);

    expect(deps.gateway.callsTo('getPipelineFailure')[0]?.arg).toBe('9104');
    expect(result.data).toEqual({
      run: {
        id: '9104',
        name: 'CI',
        branch: 'main',
        commitSha: 'abc123',
        status: 'failure',
        url: run.url,
      },
      failedJobs: [
        { name: 'test', url: 'https://x/job', failedSteps: ['Run tests'], logExcerpt: 'FAIL a' },
      ],
    });
    expect(result.notes).toEqual([]);
    expect(result.metadata.untrustedFields).toContain('failedJobs[].logExcerpt');
  });

  it('explains a run that did not fail', async () => {
    const deps = makeDeps();
    deps.gateway.pipelineRuns = [aPipelineRun({ id: '9104', status: 'success' })];

    const result = await new GetPipelineFailureSummary(deps).execute(input);

    expect(result.data.failedJobs).toEqual([]);
    expect(result.notes).toEqual([
      'Run 9104 did not fail (status: success); there are no failed jobs.',
    ]);
  });

  it('flags a truncated log excerpt', async () => {
    const deps = makeDeps();
    deps.gateway.failures.set('9104', {
      run: aPipelineRun({ id: '9104', status: 'failure' }),
      failedJobs: [{ name: 'test', url: 'u', failedSteps: [], log: 'x…[truncated]' }],
    });

    const result = await new GetPipelineFailureSummary(deps).execute(input);

    expect(result.metadata.truncated).toBe(true);
  });

  it('propagates gateway errors as DomainError', async () => {
    const deps = makeDeps();
    deps.gateway.failWith('getPipelineFailure', new DomainError('TIMEOUT', 'Too slow.'));

    const promise = new GetPipelineFailureSummary(deps).execute(input);

    await expect(promise).rejects.toBeInstanceOf(DomainError);
    await expect(promise).rejects.toMatchObject({ code: 'TIMEOUT', retryable: true });
  });

  it('rejects a repository outside the allowlist without calling the gateway', async () => {
    const deps = makeDeps();

    await expect(
      new GetPipelineFailureSummary(deps).execute({ ...input, ...NOT_ALLOWED }),
    ).rejects.toMatchObject({ code: 'REPOSITORY_NOT_ALLOWED' });
    expect(deps.gateway.calls).toHaveLength(0);
  });
});
