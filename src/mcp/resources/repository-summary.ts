import type { McpServer } from '@modelcontextprotocol/server';
import type { ServerDeps } from '../server.js';
import { JSON_MIME, readJson, repositoryFromVariables, repositoryTemplate } from './common.js';

export function registerRepositorySummaryResource(server: McpServer, deps: ServerDeps): void {
  server.registerResource(
    'repository-summary',
    repositoryTemplate('summary', deps.allowlist),
    {
      title: 'Repository summary',
      description:
        'Latest local snapshot of the repository with its counts and whether it is stale. Local data only.',
      mimeType: JSON_MIME,
    },
    (uri, variables) =>
      readJson(uri, deps.logger, () => deps.resources.summary(repositoryFromVariables(variables))),
  );
}
