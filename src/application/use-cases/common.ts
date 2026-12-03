// Shared pieces of the use cases: configuration, result shape and the
// allowlist check every use case starts with (02-mcp-contracts §1–2).
import type { Provider } from '../../domain/entities.js';
import {
  createRepositoryRef,
  assertAllowed,
  type RepositoryRef,
} from '../../domain/repository-ref.js';
import type { RiskThresholds } from '../../domain/risk/types.js';
import { TRUNCATION_MARKER } from '../../domain/sanitize.js';

export interface UseCaseConfig {
  /** REPOSITORIES: the only repositories any use case may touch. */
  allowlist: readonly RepositoryRef[];
  thresholds: RiskThresholds;
  /** DATA_STALE_AFTER_MINUTES. */
  staleAfterMinutes: number;
}

/** `metadata` of the response envelope, without MCP formatting. */
export interface ResultMetadata {
  provider: Provider;
  repository: string;
  source: 'live' | 'local';
  fetchedAt: string;
  stale: boolean;
  truncated: boolean;
  untrustedFields: string[];
}

export interface UseCaseResult<T> {
  data: T;
  metadata: ResultMetadata;
  /** Short facts for the reader (e.g. "the run did not fail"), shown before the JSON. */
  notes?: string[];
}

export interface RepositoryInput {
  provider: string;
  repository: string;
}

/** Validates the repository and checks the allowlist before anything else happens. */
export function resolveRepository(input: RepositoryInput, config: UseCaseConfig): RepositoryRef {
  const ref = createRepositoryRef(input.provider, input.repository);
  assertAllowed(ref, config.allowlist);
  return ref;
}

export function liveMetadata(
  ref: RepositoryRef,
  now: Date,
  fields: { truncated: boolean; untrustedFields: string[] },
): ResultMetadata {
  return {
    provider: ref.provider,
    repository: ref.path,
    source: 'live',
    fetchedAt: now.toISOString(),
    stale: false,
    ...fields,
  };
}

/** Whether local data taken at `takenAt` is older than DATA_STALE_AFTER_MINUTES. */
export const isStale = (takenAt: string, now: Date, staleAfterMinutes: number): boolean =>
  now.getTime() - Date.parse(takenAt) > staleAfterMinutes * 60_000;

/** Metadata of a response read from SQLite: `fetchedAt` is when the data came from the provider. */
export function localMetadata(
  ref: RepositoryRef,
  fetchedAt: string,
  now: Date,
  staleAfterMinutes: number,
): ResultMetadata {
  return {
    provider: ref.provider,
    repository: ref.path,
    source: 'local',
    fetchedAt,
    stale: isStale(fetchedAt, now, staleAfterMinutes),
    truncated: false,
    untrustedFields: [],
  };
}

/** True when `sanitize` cut any of the texts. */
export const anyTruncated = (texts: readonly string[]): boolean =>
  texts.some((text) => text.endsWith(TRUNCATION_MARKER));

/** Runs `task` over `items` with at most `concurrency` in flight, keeping the order. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}
