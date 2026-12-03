import { describe, expect, it } from 'vitest';
import { SERVER_INFO } from '../../../src/mcp/server.js';
import { connectClient } from '../../support/mcp-client.js';
import { MemoryLogger } from '../../support/memory-logger.js';
import { makeDeps } from '../../support/use-case-deps.js';

describe('createServer', () => {
  it('builds a server that a client can initialize without stdio', async () => {
    const { client, close } = await connectClient({ ...makeDeps(), logger: new MemoryLogger() });

    expect(client.getServerVersion()).toMatchObject(SERVER_INFO);
    expect(client.getServerCapabilities()).toMatchObject({
      tools: {},
      resources: {},
    });
    await close();
  });
});
