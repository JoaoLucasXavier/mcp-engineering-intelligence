import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { promptMessage, promptRepositoryArgs, target } from './common.js';

export const weeklyEngineeringSummaryArgs = z.object(promptRepositoryArgs);

export function registerWeeklyEngineeringSummary(server: McpServer): void {
  server.registerPrompt(
    'weekly_engineering_summary',
    {
      title: 'Weekly engineering summary',
      description: 'Summarize the week: deliveries, problems and trends.',
      argsSchema: weeklyEngineeringSummaryArgs,
    },
    (args) =>
      promptMessage('Weekly engineering summary', [
        `Call sync_repository with ${target(args)} to refresh the local history.`,
        `Call get_repository_history with ${target(args)} and from_date set to 7 days ago.`,
        `Call list_pipeline_runs with ${target(args)} to see recent CI health.`,
        'Summarize deliveries, problems and trends of the week, with links.',
      ]),
  );
}
