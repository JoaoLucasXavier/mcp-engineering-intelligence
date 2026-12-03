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

describe('live read tools', () => {
  it('lists the four live tools with schemas and read-only annotations', async () => {
    const { client, close } = await setup();

    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'get_pipeline_failure_summary',
      'get_pull_request_details',
      'list_pipeline_runs',
      'search_issues',
    ]);
    for (const tool of tools) {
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
