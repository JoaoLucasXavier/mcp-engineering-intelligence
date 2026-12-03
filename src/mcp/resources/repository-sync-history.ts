import type { McpServer } from '@modelcontextprotocol/server';
import type { ServerDeps } from '../server.js';
import { JSON_MIME, readJson, repositoryFromVariables, repositoryTemplate } from './common.js';

export function registerRepositorySyncHistoryResource(server: McpServer, deps: ServerDeps): void {
  server.registerResource(
    'repository-sync-history',
    repositoryTemplate('sync-history', deps.allowlist),
    {
      title: 'Repository sync history',
      description: 'Last 20 sync runs: status, duration, counts and error. Local data only.',
      mimeType: JSON_MIME,
    },
    (uri, variables) =>
      readJson(uri, deps.logger, () =>
        deps.resources.syncHistory(repositoryFromVariables(variables)),
      ),
  );
}
