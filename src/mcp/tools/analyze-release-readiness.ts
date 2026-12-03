import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ok, withToolLogging } from '../response.js';
import type { ServerDeps } from '../server.js';
import {
  advertise,
  branch,
  parseArgs,
  provider,
  READ_ONLY,
  repository,
  riskFindingSchema,
  successEnvelope,
} from './common.js';

const ruleId = z.enum(['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07']);

export const analyzeReleaseReadinessInput = z.object({
  provider,
  repository,
  base_branch: branch
    .optional()
    .describe("Branch the release is cut from. Default: the repository's default branch."),
});

export const analyzeReleaseReadinessOutput = successEnvelope(
  z.object({
    baseBranch: z.string(),
    status: z.enum(['READY', 'AT_RISK', 'BLOCKED']),
    summary: z.object({
      openPullRequests: z.number().int(),
      draftPullRequests: z.number().int(),
      high: z.number().int(),
      medium: z.number().int(),
      low: z.number().int(),
    }),
    findings: z.array(riskFindingSchema).describe('Ordered HIGH to LOW.'),
    rulesEvaluated: z.array(ruleId),
    rulesSkipped: z.array(z.object({ rule: ruleId, reason: z.string() })),
    policyVersion: z.string(),
  }),
);

export function registerAnalyzeReleaseReadiness(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    'analyze_release_readiness',
    {
      title: 'Analyze release readiness',
      description:
        'Classify whether a branch is ready to release (READY, AT_RISK or BLOCKED) with the ' +
        'deterministic risk rules R01-R07, each finding with its evidence and link. Use it ' +
        'before a release or to list what blocks it; explain the result, never change the ' +
        'classification. Read-only: reads the code host and the local history, writes nothing. ' +
        'Finding evidence may quote untrusted third-party text.',
      inputSchema: advertise(analyzeReleaseReadinessInput),
      outputSchema: analyzeReleaseReadinessOutput,
      annotations: READ_ONLY,
    },
    withToolLogging('analyze_release_readiness', deps.logger, async (args) => {
      const { base_branch: baseBranch, ...rest } = parseArgs(analyzeReleaseReadinessInput, args);
      return ok(await deps.useCases.analyzeReleaseReadiness.execute({ ...rest, baseBranch }));
    }),
  );
}
