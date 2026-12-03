import type { McpServer } from '@modelcontextprotocol/server';
import type { ServerDeps } from '../server.js';
import { JSON_MIME, readJson } from './common.js';

export function registerReleasePolicyResource(server: McpServer, deps: ServerDeps): void {
  server.registerResource(
    'release-readiness-policy',
    'engineering://policies/release-readiness',
    {
      title: 'Release readiness policy',
      description:
        'Deterministic risk rules R01-R07 with their levels and the effective thresholds of ' +
        'this server, as used by analyze_release_readiness.',
      mimeType: JSON_MIME,
    },
    (uri) => readJson(uri, deps.logger, () => deps.resources.policy()),
  );
}
