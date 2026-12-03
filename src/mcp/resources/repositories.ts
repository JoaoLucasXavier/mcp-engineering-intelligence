import type { McpServer } from '@modelcontextprotocol/server';
import type { ServerDeps } from '../server.js';
import { JSON_MIME, readJson } from './common.js';

export function registerRepositoriesResource(server: McpServer, deps: ServerDeps): void {
  server.registerResource(
    'repositories',
    'engineering://repositories',
    {
      title: 'Allowed repositories',
      description: 'Repositories in the allowlist and the time of their last local sync.',
      mimeType: JSON_MIME,
    },
    (uri) => readJson(uri, deps.logger, () => deps.resources.repositories()),
  );
}
