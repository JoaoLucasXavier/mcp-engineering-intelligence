import { describe, expect, it } from 'vitest';
import { ListPipelineRuns } from '../../../src/application/use-cases/list-pipeline-runs.js';
import { aPipelineRun, NOW } from '../../support/builders.js';
import { makeDeps, NOT_ALLOWED, REPO_INPUT } from '../../support/use-case-deps.js';

const input = { ...REPO_INPUT, status: 'all' as const, limit: 20 };

describe('ListPipelineRuns', () => {
  it('passes branch, status and limit to the gateway', async () => {
    const deps = makeDeps();
    deps.gateway.pipelineRuns = [
      aPipelineRun({ id: '1', status: 'failure' }),
      aPipelineRun({ id: '2', status: 'success' }),
    ];

    const result = await new ListPipelineRuns(deps).execute({
      ...input,
      branch: 'main',
      status: 'failure',
      limit: 10,
    });

    expect(deps.gateway.callsTo('listPipelineRuns')[0]?.arg).toEqual({
      branch: 'main',
      status: 'failure',
      limit: 10,
    });
    expect(result.data).toEqual({ total: 1, items: [deps.gateway.pipelineRuns[0]] });
  });

  it('returns live metadata and flags truncation by the limit', async () => {
    const deps = makeDeps();
    deps.gateway.pipelineRuns = [aPipelineRun({ id: '1' }), aPipelineRun({ id: '2' })];

    const { metadata } = await new ListPipelineRuns(deps).execute({ ...input, limit: 1 });

    expect(metadata).toMatchObject({
      source: 'live',
      fetchedAt: NOW.toISOString(),
      stale: false,
      truncated: true,
      untrustedFields: ['items[].name', 'items[].branch'],
    });
  });

  it('rejects a repository outside the allowlist without calling the gateway', async () => {
    const deps = makeDeps();

    await expect(
      new ListPipelineRuns(deps).execute({ ...input, ...NOT_ALLOWED }),
    ).rejects.toMatchObject({ code: 'REPOSITORY_NOT_ALLOWED' });
    expect(deps.gateway.calls).toHaveLength(0);
  });
});
