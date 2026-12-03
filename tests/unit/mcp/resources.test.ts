import { describe, expect, it } from 'vitest';
import { aSnapshot } from '../../support/builders.js';
import { connectClient } from '../../support/mcp-client.js';
import { MemoryLogger } from '../../support/memory-logger.js';
import { ALLOWED, makeDeps } from '../../support/use-case-deps.js';

async function setup() {
  const deps = { ...makeDeps(), logger: new MemoryLogger() };
  return { ...deps, ...(await connectClient(deps)) };
}

const body = (result: { contents: object[] }): Record<string, unknown> => {
  const first = result.contents[0];
  const text = first !== undefined && 'text' in first ? String(first.text) : '{}';
  return JSON.parse(text) as Record<string, unknown>;
};

describe('resources', () => {
  it('lists the static resources and enumerates the templates over the allowlist', async () => {
    const { client, close } = await setup();

    const { resources } = await client.listResources();
    const { resourceTemplates } = await client.listResourceTemplates();

    const uris = resources.map((resource) => resource.uri);
    expect(uris).toContain('engineering://repositories');
    expect(uris).toContain('engineering://policies/release-readiness');
    expect(uris).toContain('engineering://repository/github/acme%2Fapi/summary');
    expect(uris).toContain('engineering://repository/gitlab/group%2Fsub%2Fproj/sync-history');
    expect(resourceTemplates.map((template) => template.uriTemplate).sort()).toEqual([
      'engineering://repository/{provider}/{path}/metrics',
      'engineering://repository/{provider}/{path}/summary',
      'engineering://repository/{provider}/{path}/sync-history',
    ]);
    await close();
  });

  it('reads a repository summary in the JSON envelope without calling the provider', async () => {
    const { client, store, gateway, close } = await setup();
    store.seedSnapshot(ALLOWED, aSnapshot({ openIssues: 4 }));

    const result = await client.readResource({
      uri: 'engineering://repository/github/acme%2Fapi/summary',
    });

    expect(result.contents[0]?.mimeType).toBe('application/json');
    expect(body(result)).toMatchObject({
      success: true,
      data: { snapshot: { openIssues: 4 } },
      metadata: { source: 'local', repository: 'acme/api' },
    });
    expect(gateway.calls).toHaveLength(0);
    await close();
  });

  it('decodes GitLab paths with %2F', async () => {
    const { client, close } = await setup();

    const result = await client.readResource({
      uri: 'engineering://repository/gitlab/group%2Fsub%2Fproj/sync-history',
    });

    expect(body(result)).toMatchObject({
      success: true,
      metadata: { provider: 'gitlab', repository: 'group/sub/proj' },
    });
    await close();
  });

  it('answers with the error envelope for repositories outside the allowlist or bad paths', async () => {
    const { client, close } = await setup();

    const denied = await client.readResource({
      uri: 'engineering://repository/github/acme%2Fsecret/metrics',
    });
    const invalid = await client.readResource({
      uri: 'engineering://repository/github/..%2F..%2Fetc/metrics',
    });

    expect(body(denied)).toMatchObject({
      success: false,
      error: { code: 'REPOSITORY_NOT_ALLOWED' },
    });
    expect(body(invalid)).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    await close();
  });

  it('reads the release policy with effective thresholds', async () => {
    const { client, close } = await setup();

    const result = await client.readResource({ uri: 'engineering://policies/release-readiness' });

    expect(body(result)).toMatchObject({
      success: true,
      data: {
        policyVersion: '1',
        rules: expect.arrayContaining([expect.objectContaining({ id: 'R05' })]) as unknown,
      },
    });
    await close();
  });
});
