// Connects a real MCP client to createServer() over the SDK in-memory
// transport, with real use cases on top of the given fakes/store.
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import type {
  Clock,
  GatewayRegistry,
  IntelligenceStore,
  Logger,
} from '../../src/application/ports.js';
import { AnalyzeReleaseReadiness } from '../../src/application/use-cases/analyze-release-readiness.js';
import type { UseCaseConfig } from '../../src/application/use-cases/common.js';
import { GetPipelineFailureSummary } from '../../src/application/use-cases/get-pipeline-failure-summary.js';
import { GetPullRequestDetails } from '../../src/application/use-cases/get-pull-request-details.js';
import { GetRepositoryHistory } from '../../src/application/use-cases/get-repository-history.js';
import { ListPipelineRuns } from '../../src/application/use-cases/list-pipeline-runs.js';
import { ReadLocalResources } from '../../src/application/use-cases/read-local-resources.js';
import { SearchIssues } from '../../src/application/use-cases/search-issues.js';
import { SyncRepository } from '../../src/application/use-cases/sync-repository.js';
import { createServer, type UseCases } from '../../src/mcp/server.js';

export interface AppDeps {
  registry: GatewayRegistry;
  store: IntelligenceStore;
  clock: Clock;
  config: UseCaseConfig;
  logger: Logger;
}

/** Same wiring as src/index.ts, minus the real adapters. */
export function buildUseCases(deps: AppDeps): UseCases {
  return {
    searchIssues: new SearchIssues(deps),
    getPullRequestDetails: new GetPullRequestDetails(deps),
    listPipelineRuns: new ListPipelineRuns(deps),
    getPipelineFailureSummary: new GetPipelineFailureSummary(deps),
    analyzeReleaseReadiness: new AnalyzeReleaseReadiness(deps),
    syncRepository: new SyncRepository(deps),
    getRepositoryHistory: new GetRepositoryHistory(deps),
  };
}

export async function connectClient(
  deps: AppDeps,
): Promise<{ client: Client; close: () => Promise<void> }> {
  const server = createServer({
    logger: deps.logger,
    useCases: buildUseCases(deps),
    resources: new ReadLocalResources(deps),
    allowlist: deps.config.allowlist,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'contract-test', version: '1.0.0' });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}
