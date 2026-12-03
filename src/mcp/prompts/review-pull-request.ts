import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { numericString, promptMessage, promptRepositoryArgs, target } from './common.js';

export const reviewPullRequestArgs = z.object({
  ...promptRepositoryArgs,
  number: numericString('Pull request number (merge request iid on GitLab).'),
});

export function registerReviewPullRequest(server: McpServer): void {
  server.registerPrompt(
    'review_pull_request',
    {
      title: 'Review a pull request',
      description: 'Review a pull request using its details, checks and risk findings.',
      argsSchema: reviewPullRequestArgs,
    },
    (args) =>
      promptMessage(`Review pull request #${args.number}`, [
        `Call get_pull_request_details with ${target(args)}, number ${args.number}.`,
        'If checks.state is "failure", find the failing run with list_pipeline_runs on the PR source branch and call get_pipeline_failure_summary for it.',
        'Answer with: the risks (rule id, level, evidence), what blocks the merge, and concrete suggestions, each with its link.',
      ]),
  );
}
