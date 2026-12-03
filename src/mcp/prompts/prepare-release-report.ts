import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { branch } from '../tools/common.js';
import { promptMessage, promptRepositoryArgs, target } from './common.js';

export const prepareReleaseReportArgs = z.object({
  ...promptRepositoryArgs,
  base_branch: branch
    .optional()
    .describe("Release branch. Default: the repository's default branch."),
});

export function registerPrepareReleaseReport(server: McpServer): void {
  server.registerPrompt(
    'prepare_release_report',
    {
      title: 'Prepare a release report',
      description: 'Write a release readiness report with status, blockers and trends.',
      argsSchema: prepareReleaseReportArgs,
    },
    (args) => {
      const base = args.base_branch === undefined ? '' : `, base_branch "${args.base_branch}"`;
      return promptMessage('Prepare a release report', [
        `Call analyze_release_readiness with ${target(args)}${base}.`,
        `Call get_repository_history with ${target(args)} to see the trends (if it returns NO_LOCAL_DATA, say that no history exists yet).`,
        'Write a report with: the status, the blockers (HIGH findings), the risks (MEDIUM/LOW), the rules skipped and the trends, with links.',
      ]);
    },
  );
}
