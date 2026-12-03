import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ok, withToolLogging } from '../response.js';
import type { ServerDeps } from '../server.js';
import { advertise, parseArgs, provider, repository, successEnvelope } from './common.js';

const count = z.number().int();
const nullableNumber = z.number().nullable();

export const syncRepositoryInput = z.object({
  provider,
  repository,
  scope: z
    .enum(['all', 'issues', 'pull_requests', 'pipelines'])
    .default('all')
    .describe('Which collections to fetch and save locally.'),
});

export const syncRepositoryOutput = successEnvelope(
  z.object({
    syncRunId: count,
    status: z.enum(['success', 'partial']),
    durationMs: count,
    counts: z.object({ issues: count, pullRequests: count, pipelineRuns: count }),
    snapshotId: count,
    diffFromPrevious: z
      .object({
        from: z.string(),
        to: z.string(),
        changes: z.array(
          z.object({
            metric: z.string(),
            before: nullableNumber,
            after: nullableNumber,
            delta: nullableNumber,
          }),
        ),
      })
      .nullable(),
    warnings: z
      .array(z.object({ collection: z.string(), code: z.string(), message: z.string() }))
      .describe('Collections that failed in a partial sync.'),
  }),
);

export function registerSyncRepository(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    'sync_repository',
    {
      title: 'Sync repository',
      description:
        'Fetch the current issues, open pull requests and recent pipeline runs of an allowed ' +
        'repository and save them, with an aggregated snapshot, in the local SQLite history. ' +
        'Use it before get_repository_history or to refresh stale data. It only writes ' +
        'locally: it never changes anything on the code host. Running it twice is safe.',
      inputSchema: advertise(syncRepositoryInput),
      outputSchema: syncRepositoryOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    withToolLogging('sync_repository', deps.logger, async (args) => {
      const input = parseArgs(syncRepositoryInput, args);
      return ok(await deps.useCases.syncRepository.execute(input));
    }),
  );
}
