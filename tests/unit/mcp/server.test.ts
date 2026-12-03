import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { createServer, SERVER_INFO, type UseCases } from '../../../src/mcp/server.js';
import { MemoryLogger } from '../../support/memory-logger.js';

describe('createServer', () => {
  it('builds a server that a client can initialize without stdio', async () => {
    const server = createServer({ logger: new MemoryLogger(), useCases: {} as UseCases });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1.0.0' });

    await server.connect(serverTransport);
    await client.connect(clientTransport);

    expect(client.getServerVersion()).toMatchObject(SERVER_INFO);
    await client.close();
    await server.close();
  });
});
