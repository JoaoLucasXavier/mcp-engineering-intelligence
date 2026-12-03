// Contract-test harness: a real MCP client connected over the SDK in-memory
// transport to createServer(), with a fake gateway, a real SQLite store on a
// temporary file and a fixed clock.
import type { Client } from '@modelcontextprotocol/client';
import { GatewayRegistry, type CodeHostGateway } from '../../src/application/ports.js';
import type { UseCaseConfig } from '../../src/application/use-cases/common.js';
import type { SqliteStore } from '../../src/infrastructure/database/sqlite-store.js';
import { NOW, THRESHOLDS } from '../support/builders.js';
import type { FakeClock } from '../support/fake-clock.js';
import { FakeGateway } from '../support/fake-gateway.js';
import { connectClient } from '../support/mcp-client.js';
import { MemoryLogger } from '../support/memory-logger.js';
import { createStoreFixture } from '../support/store-fixture.js';
import { ALLOWED } from '../support/use-case-deps.js';
import { createRepositoryRef } from '../../src/domain/repository-ref.js';

export interface TestFakes {
  gateway: FakeGateway;
  store: SqliteStore;
  clock: FakeClock;
  logger: MemoryLogger;
  config: UseCaseConfig;
}

export interface TestConnection {
  client: Client;
  fakes: TestFakes;
  close: () => Promise<void>;
}

export interface TestOverrides {
  config?: Partial<UseCaseConfig>;
  /** Replaces the fake gateway (e.g. a real adapter fed by fixtures). */
  gateways?: CodeHostGateway[];
}

export const DEFAULT_CONFIG: UseCaseConfig = {
  allowlist: [ALLOWED, createRepositoryRef('gitlab', 'group/sub/proj')],
  thresholds: THRESHOLDS,
  staleAfterMinutes: 60,
};

export async function connectTestClient(overrides: TestOverrides = {}): Promise<TestConnection> {
  const fixture = createStoreFixture(NOW);
  const gateway = new FakeGateway('github');
  const logger = new MemoryLogger();
  const config = { ...DEFAULT_CONFIG, ...overrides.config };
  const { client, close } = await connectClient({
    registry: new GatewayRegistry(overrides.gateways ?? [gateway]),
    store: fixture.store,
    clock: fixture.clock,
    config,
    logger,
  });
  return {
    client,
    fakes: { gateway, store: fixture.store, clock: fixture.clock, logger, config },
    close: async () => {
      await close();
      fixture.close();
    },
  };
}

export const REPO_ARGS = { provider: 'github', repository: 'acme/api' } as const;
