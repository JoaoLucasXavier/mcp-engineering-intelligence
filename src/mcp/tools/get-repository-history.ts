import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ok, withToolLogging } from '../response.js';
import type { ServerDeps } from '../server.js';
import {
  advertise,
  parseArgs,
  provider,
  READ_ONLY,
  repository,
  successEnvelope,
} from './common.js';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/, 'expected an ISO-8601 date');
const nullableNumber = z.number().nullable();

export const getRepositoryHistoryInput = z.object({
  provider,
  repository,
  from_date: isoDate.optional().describe('Start of the period (ISO date). Default: 30 days ago.'),
  to_date: isoDate
    .optional()
    .describe('End of the period (ISO date; a date alone covers the whole day). Default: now.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(30)
    .describe('Max snapshots returned, the most recent in the period (1-100).'),
});

export const getRepositoryHistoryOutput = successEnvelope(
  z.object({
    snapshots: z.array(
      z.object({
        takenAt: z.string(),
        openIssues: z.number().int(),
        criticalUnassignedIssues: z.number().int(),
        openPullRequests: z.number().int(),
        failedRunsLast50: z.number().int(),
        medianPrAgeDays: nullableNumber,
      }),
    ),
    diff: z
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
      .nullable()
      .describe('Latest snapshot compared with the previous one.'),
    syncRuns: z.array(
      z.object({
        id: z.number().int(),
        startedAt: z.string(),
        status: z.enum(['running', 'success', 'partial', 'failed']),
        durationMs: z.number().int().nullable(),
      }),
    ),
  }),
);

export function registerGetRepositoryHistory(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    'get_repository_history',
    {
      title: 'Get repository history',
      description:
        'Show how the engineering indicators of a repository evolved between syncs (open ' +
        'issues and PRs, critical unassigned issues, failed runs, median PR age), with the diff ' +
        'between the last two snapshots. Use it for trends and "what changed since the last ' +
        'sync". Read-only: reads only the local history; run sync_repository first if empty.',
      inputSchema: advertise(getRepositoryHistoryInput),
      outputSchema: getRepositoryHistoryOutput,
      annotations: READ_ONLY,
    },
    withToolLogging('get_repository_history', deps.logger, async (args) => {
      const {
        from_date: fromDate,
        to_date: toDate,
        ...rest
      } = parseArgs(getRepositoryHistoryInput, args);
      return ok(await deps.useCases.getRepositoryHistory.execute({ ...rest, fromDate, toDate }));
    }),
  );
}
