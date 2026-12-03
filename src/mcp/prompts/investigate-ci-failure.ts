import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { promptMessage, promptRepositoryArgs, target } from './common.js';

export const investigateCiFailureArgs = z.object({
  ...promptRepositoryArgs,
  run_id: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9{}_-]+$/)
    .describe('Run/pipeline id (a UUID on Bitbucket).'),
});

export function registerInvestigateCiFailure(server: McpServer): void {
  server.registerPrompt(
    'investigate_ci_failure',
    {
      title: 'Investigate a CI failure',
      description: 'Find the probable cause of a failed CI/CD run and whether it is recurring.',
      argsSchema: investigateCiFailureArgs,
    },
    (args) =>
      promptMessage(`Investigate CI run ${args.run_id}`, [
        `Call get_pipeline_failure_summary with ${target(args)}, run_id "${args.run_id}".`,
        'Call list_pipeline_runs for the same branch (run.branch) to check whether the failure is recurring.',
        'List the probable cause, the evidence (failed steps and log lines) and the next steps, with links.',
      ]),
  );
}
