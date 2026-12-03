// Dependencies for use case tests: a fake gateway per provider, a fake store,
// a fixed clock and a config whose allowlist has one repository per provider.
import { GatewayRegistry } from '../../src/application/ports.js';
import type { UseCaseConfig } from '../../src/application/use-cases/common.js';
import { createRepositoryRef } from '../../src/domain/repository-ref.js';
import { NOW, THRESHOLDS } from './builders.js';
import { FakeClock } from './fake-clock.js';
import { FakeGateway } from './fake-gateway.js';
import { FakeStore } from './fake-store.js';

export const ALLOWED = createRepositoryRef('github', 'acme/api');
export const NOT_ALLOWED = { provider: 'github', repository: 'acme/secret' } as const;
export const REPO_INPUT = { provider: 'github', repository: 'acme/api' } as const;

export function makeDeps(config: Partial<UseCaseConfig> = {}) {
  const clock = new FakeClock(NOW);
  const gateway = new FakeGateway('github');
  const store = new FakeStore(clock);
  return {
    clock,
    gateway,
    store,
    registry: new GatewayRegistry([gateway]),
    config: {
      allowlist: [ALLOWED, createRepositoryRef('gitlab', 'group/sub/proj')],
      thresholds: THRESHOLDS,
      staleAfterMinutes: 60,
      ...config,
    },
  };
}
