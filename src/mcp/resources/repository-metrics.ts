import type { McpServer } from '@modelcontextprotocol/server';
import type { ServerDeps } from '../server.js';
import { JSON_MIME, readJson, repositoryFromVariables, repositoryTemplate } from './common.js';

export function registerRepositoryMetricsResource(server: McpServer, deps: ServerDeps): void {
  server.registerResource(
    'repository-metrics',
    repositoryTemplate('metrics', deps.allowlist),
    {
      title: 'Repository metrics',
      description:
        'Series of the engineering indicators over the last 30 local snapshots. Local data only.',
      mimeType: JSON_MIME,
    },
    (uri, variables) =>
      readJson(uri, deps.logger, () => deps.resources.metrics(repositoryFromVariables(variables))),
  );
}
