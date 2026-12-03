import { describe, expect, it } from 'vitest';
import { connectTestClient, REPO_ARGS } from './helpers.js';

describe('contract harness', () => {
  it('connects a client to a server backed by SQLite and the fake gateway', async () => {
    const { client, fakes, close } = await connectTestClient();

    const sync = await client.callTool({ name: 'sync_repository', arguments: REPO_ARGS });

    expect(sync.isError).toBeFalsy();
    expect(await fakes.store.listRepositories()).toHaveLength(1);
    expect(fakes.gateway.calls.length).toBeGreaterThan(0);
    await close();
  });

  it('applies config overrides', async () => {
    const { fakes, close } = await connectTestClient({ config: { staleAfterMinutes: 5 } });

    expect(fakes.config.staleAfterMinutes).toBe(5);
    await close();
  });
});
