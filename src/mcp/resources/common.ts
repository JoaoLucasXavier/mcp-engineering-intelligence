// Helpers for the resources (02-mcp-contracts §4): JSON bodies in the same
// envelope as the tools, and templates keyed by {provider}/{path} with the
// repository path URL-encoded (`/` → `%2F`).
import {
  ResourceTemplate,
  type ReadResourceResult,
  type Variables,
} from '@modelcontextprotocol/server';
import type { Logger } from '../../application/ports.js';
import type { RepositoryInput } from '../../application/use-cases/common.js';
import { DomainError } from '../../domain/errors.js';
import { parseRepositoryRef, type RepositoryRef } from '../../domain/repository-ref.js';
import { toErrorEnvelope } from '../response.js';

export const JSON_MIME = 'application/json';

const json = (uri: URL, body: unknown): ReadResourceResult => ({
  contents: [{ uri: uri.toString(), mimeType: JSON_MIME, text: JSON.stringify(body, null, 2) }],
});

/**
 * Reads a resource without ever throwing: success bodies are
 * `{ success: true, data, metadata }`, failures the error envelope.
 */
export async function readJson(
  uri: URL,
  logger: Logger,
  read: () => Promise<{ data: unknown; metadata: unknown }> | { data: unknown; metadata: unknown },
): Promise<ReadResourceResult> {
  try {
    const { data, metadata } = await read();
    return json(uri, { success: true, data, metadata });
  } catch (error) {
    const envelope = toErrorEnvelope(error);
    logger.warn('resource read failed', { uri: uri.toString(), errorCode: envelope.error.code });
    return json(uri, envelope);
  }
}

/** Decodes and validates `{provider}` and `{path}` (format only; the use case checks the allowlist). */
export function repositoryFromVariables(variables: Variables): RepositoryInput {
  const value = (name: string) => {
    const raw = variables[name];
    return Array.isArray(raw) ? raw.join('/') : (raw ?? '');
  };
  let path: string;
  try {
    path = decodeURIComponent(value('path'));
  } catch {
    throw new DomainError('VALIDATION_ERROR', 'Invalid repository path encoding.', {
      hint: "Encode '/' in the path as %2F, e.g. group%2Fsub%2Fproject.",
    });
  }
  const ref = parseRepositoryRef(`${value('provider')}:${path}`);
  return { provider: ref.provider, repository: ref.path };
}

export const repositoryUri = (ref: RepositoryRef, kind: string): string =>
  `engineering://repository/${ref.provider}/${encodeURIComponent(ref.path)}/${kind}`;

/** Template whose `list` enumerates one resource per allowed repository. */
export function repositoryTemplate(
  kind: string,
  allowlist: readonly RepositoryRef[],
): ResourceTemplate {
  return new ResourceTemplate(`engineering://repository/{provider}/{path}/${kind}`, {
    list: () => ({
      resources: allowlist.map((ref) => ({
        uri: repositoryUri(ref, kind),
        name: `${ref.provider}:${ref.path} ${kind}`,
        mimeType: JSON_MIME,
      })),
    }),
  });
}
