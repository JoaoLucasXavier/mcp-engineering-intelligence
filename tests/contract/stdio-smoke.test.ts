// Smoke test of the built server over real stdio (06-testing §2): the only
// test that runs dist/index.js as an MCP server. `pnpm run verify` builds
// before testing.
import { Client, LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DIST_ENTRY, hasBuild, spawnServer } from '../support/process.js';
import { createTempDir, type TempDir } from '../support/temp-database.js';

const FAKE_TOKEN = 'ghp_FAKEfakeFAKEfakeFAKEfakeFAKEfake7777';

describe.skipIf(!hasBuild())('stdio smoke test (dist/index.js)', () => {
  let temp: TempDir;
  let env: Record<string, string>;

  beforeEach(() => {
    temp = createTempDir();
    env = {
      PATH: process.env.PATH ?? '',
      REPOSITORIES: 'github:acme/api',
      GITHUB_TOKEN: FAKE_TOKEN,
      DATABASE_PATH: temp.file(),
      LOG_LEVEL: 'debug',
    };
  });
  afterEach(() => {
    temp.remove();
  });

  it('answers tools/list to a real client over StdioClientTransport', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [DIST_ENTRY],
      env,
      stderr: 'pipe',
    });
    const client = new Client({ name: 'stdio-smoke', version: '1.0.0' });

    await client.connect(transport);
    const { tools } = await client.listTools();
    await client.close();

    expect(tools).toHaveLength(7);
  });

  it('writes nothing but JSON-RPC messages to stdout', async () => {
    const server = spawnServer(env);
    const send = (message: object) => server.child.stdin.write(`${JSON.stringify(message)}\n`);
    await server.waitForStderr('server started');

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: LATEST_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'raw', version: '1.0.0' },
      },
    });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    await waitFor(() => server.stdout().includes('"id":2'));
    server.child.stdin.end();
    const code = await server.exit;

    const lines = server
      .stdout()
      .split('\n')
      .filter((line) => line.length > 0);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      expect(JSON.parse(line)).toMatchObject({ jsonrpc: '2.0' });
    }
    expect(code).toBe(0);
    // Logs went to stderr, without the token.
    expect(server.stderr()).toContain('"msg":"server started"');
    expect(server.stderr()).not.toContain(FAKE_TOKEN);
  });
});

async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
