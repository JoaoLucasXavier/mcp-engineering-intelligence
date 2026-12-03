// Entry point and composition root (01-architecture §1, rule 5): the only
// place that wires concrete adapters. Order: env → logger → database
// (migrations) → gateways → use cases → MCP server → stdio transport.
// stdout belongs to the MCP protocol; every diagnostic goes to stderr.
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { GatewayRegistry, type CodeHostGateway } from './application/ports.js';
import { AnalyzeReleaseReadiness } from './application/use-cases/analyze-release-readiness.js';
import type { UseCaseConfig } from './application/use-cases/common.js';
import { GetPipelineFailureSummary } from './application/use-cases/get-pipeline-failure-summary.js';
import { GetPullRequestDetails } from './application/use-cases/get-pull-request-details.js';
import { GetRepositoryHistory } from './application/use-cases/get-repository-history.js';
import { ListPipelineRuns } from './application/use-cases/list-pipeline-runs.js';
import { ReadLocalResources } from './application/use-cases/read-local-resources.js';
import { SearchIssues } from './application/use-cases/search-issues.js';
import { SyncRepository } from './application/use-cases/sync-repository.js';
import { EnvError, loadEnv, type Env } from './config/env.js';
import { migrate, openDatabase } from './infrastructure/database/sqlite.js';
import { SqliteStore } from './infrastructure/database/sqlite-store.js';
import { createLogger } from './infrastructure/logging/logger.js';
import { GithubGateway } from './infrastructure/providers/github/github.gateway.js';
import { createServer, SERVER_INFO } from './mcp/server.js';

const systemClock = { now: () => new Date() };

function loadEnvOrExit(): Env {
  try {
    return loadEnv();
  } catch (error) {
    if (!(error instanceof EnvError)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}

const env = loadEnvOrExit();
const logger = createLogger({ level: env.LOG_LEVEL });
const secrets = [env.GITHUB_TOKEN, env.GITLAB_TOKEN, env.BITBUCKET_TOKEN].filter(
  (token): token is string => token !== undefined,
);

const db = openDatabase(env.DATABASE_PATH);
const applied = migrate(db);
if (applied.length > 0) logger.info('migrations applied', { migrations: applied });
const store = new SqliteStore(db, systemClock);

// Only providers with a token get a gateway; the others fail with AUTH_ERROR.
const gateways: CodeHostGateway[] = [];
if (env.GITHUB_TOKEN !== undefined) {
  gateways.push(
    new GithubGateway({
      baseUrl: env.GITHUB_API_URL,
      token: env.GITHUB_TOKEN,
      timeoutMs: env.HTTP_TIMEOUT_MS,
      secrets,
      logger,
    }),
  );
}
const registry = new GatewayRegistry(gateways);

const config: UseCaseConfig = {
  allowlist: env.REPOSITORIES,
  thresholds: {
    prStaleDays: env.RISK_PR_STALE_DAYS,
    prLargeLines: env.RISK_PR_LARGE_LINES,
    criticalLabels: env.RISK_CRITICAL_LABELS,
    pipelineFailureWindow: env.RISK_PIPELINE_FAILURE_WINDOW,
    pipelineFailureMin: env.RISK_PIPELINE_FAILURE_MIN,
    openPrGrowthPct: env.RISK_OPEN_PR_GROWTH_PCT,
  },
  staleAfterMinutes: env.DATA_STALE_AFTER_MINUTES,
};
const live = { registry, clock: systemClock, config };

const server = createServer({
  logger,
  allowlist: env.REPOSITORIES,
  resources: new ReadLocalResources({ store, clock: systemClock, config }),
  useCases: {
    searchIssues: new SearchIssues(live),
    getPullRequestDetails: new GetPullRequestDetails(live),
    listPipelineRuns: new ListPipelineRuns(live),
    getPipelineFailureSummary: new GetPipelineFailureSummary(live),
    analyzeReleaseReadiness: new AnalyzeReleaseReadiness({ ...live, store }),
    syncRepository: new SyncRepository({ ...live, store, logger }),
    getRepositoryHistory: new GetRepositoryHistory({ store, clock: systemClock, config }),
  },
});

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  logger.info('shutting down', { signal });
  try {
    await server.close();
  } finally {
    db.close();
  }
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void shutdown(signal));
}
process.stdin.on('end', () => void shutdown('stdin closed'));

await server.connect(new StdioServerTransport());
logger.info('server started', {
  version: SERVER_INFO.version,
  repositories: env.REPOSITORIES.length,
  providers: gateways.map((gateway) => gateway.provider),
});
