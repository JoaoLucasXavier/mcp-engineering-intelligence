import { describe, expect, it } from 'vitest';
import { anIssue } from '../../support/builders.js';
import { connectClient } from '../../support/mcp-client.js';
import { MemoryLogger } from '../../support/memory-logger.js';
import { makeDeps } from '../../support/use-case-deps.js';

async function setup() {
  const deps = { ...makeDeps(), logger: new MemoryLogger() };
  const connection = await connectClient(deps);
  return { ...deps, ...connection };
}

describe('tools', () => {
  it('lists the seven tools with described schemas and correct annotations', async () => {
    const { client, close } = await setup();

    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'analyze_release_readiness',
      'get_pipeline_failure_summary',
      'get_pull_request_details',
      'get_repository_history',
      'list_pipeline_runs',
      'search_issues',
      'sync_repository',
    ]);
    for (const tool of tools) {
      if (tool.name === 'sync_repository') {
        expect(tool.annotations).toMatchObject({
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
        });
        expect(tool.description).toMatch(/only writes locally/);
        continue;
      }
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: true });
      expect(tool.outputSchema).toBeDefined();
      expect(tool.description).toMatch(/read-only/i);
      const properties = tool.inputSchema.properties as Record<string, { description?: string }>;
      for (const [name, property] of Object.entries(properties)) {
        expect(property.description, `${tool.name}.${name}`).toBeTruthy();
      }
    }
    await close();
  });

  it('answers search_issues with the success envelope', async () => {
    const { client, gateway, close } = await setup();
    gateway.issues = [anIssue({ number: 7 })];

    const result = await client.callTool({
      name: 'search_issues',
      arguments: { provider: 'github', repository: 'acme/api' },
    });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      success: true,
      data: { total: 1, items: [{ number: 7 }] },
      metadata: { source: 'live', untrustedFields: ['items[].title', 'items[].labels'] },
    });
    await close();
  });

  it('answers invalid arguments with the VALIDATION_ERROR envelope naming the field', async () => {
    const { client, gateway, close } = await setup();

    const result = await client.callTool({
      name: 'search_issues',
      arguments: { provider: 'github', repository: 'acme/api', limit: 500 },
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      success: false,
      error: { code: 'VALIDATION_ERROR', retryable: false },
    });
    expect((result.structuredContent as { error: { hint: string } }).error.hint).toContain('limit');
    expect(gateway.calls).toHaveLength(0);
    await close();
  });

  it('maps run_id for get_pipeline_failure_summary', async () => {
    const { client, gateway, close } = await setup();

    await client.callTool({
      name: 'get_pipeline_failure_summary',
      arguments: { provider: 'github', repository: 'acme/api', run_id: '42' },
    });

    expect(gateway.callsTo('getPipelineFailure')[0]?.arg).toBe('42');
    await close();
  });
});

describe('analysis, sync and history tools', () => {
  it('maps base_branch, syncs and then reads the history', async () => {
    const { client, gateway, close } = await setup();

    const analysis = await client.callTool({
      name: 'analyze_release_readiness',
      arguments: { provider: 'github', repository: 'acme/api', base_branch: 'release' },
    });
    const sync = await client.callTool({
      name: 'sync_repository',
      arguments: { provider: 'github', repository: 'acme/api' },
    });
    const history = await client.callTool({
      name: 'get_repository_history',
      arguments: { provider: 'github', repository: 'acme/api', from_date: '2026-11-01' },
    });

    expect(analysis.structuredContent).toMatchObject({ data: { baseBranch: 'release' } });
    expect(gateway.callsTo('listPullRequests')[0]?.arg).toMatchObject({ targetBranch: 'release' });
    expect(sync.structuredContent).toMatchObject({ data: { status: 'success', snapshotId: 1 } });
    expect(history.structuredContent).toMatchObject({
      data: { snapshots: [{ openIssues: 0 }], diff: null },
      metadata: { source: 'local', stale: false },
    });
    await close();
  });

  it('returns NO_LOCAL_DATA before any sync', async () => {
    const { client, close } = await setup();

    const result = await client.callTool({
      name: 'get_repository_history',
      arguments: { provider: 'github', repository: 'acme/api' },
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { code: 'NO_LOCAL_DATA' } });
    await close();
  });
});
