// sync_repository (02-mcp-contracts §3.6; 03-data-model §5): fetches the
// current state from the provider and saves it, with an aggregated snapshot,
// in the local SQLite. Never writes to the provider.
import type {
  Issue,
  PipelineRun,
  PullRequestDetails,
  RepositorySnapshot,
  SnapshotDiff,
  SyncScope,
} from '../../domain/entities.js';
import { DomainError, type ErrorCode } from '../../domain/errors.js';
import type { RepositoryRef } from '../../domain/repository-ref.js';
import { buildSnapshot, diffSnapshots } from '../../domain/snapshot.js';
import type {
  Clock,
  CodeHostGateway,
  GatewayRegistry,
  IntelligenceStore,
  Logger,
} from '../ports.js';
import {
  liveMetadata,
  mapWithConcurrency,
  resolveRepository,
  type RepositoryInput,
  type UseCaseConfig,
  type UseCaseResult,
} from './common.js';

export interface SyncRepositoryInput extends RepositoryInput {
  scope: SyncScope;
}

type Collection = 'issues' | 'pullRequests' | 'pipelineRuns';

export interface SyncWarning {
  collection: Collection;
  code: ErrorCode;
  message: string;
}

export interface SyncRepositoryData {
  syncRunId: number;
  status: 'success' | 'partial';
  durationMs: number;
  counts: { issues: number; pullRequests: number; pipelineRuns: number };
  snapshotId: number;
  diffFromPrevious: SnapshotDiff | null;
  warnings: SyncWarning[];
}

/** Fetch limits from 02-mcp-contracts §3.6. */
export const SYNC_LIMITS = {
  issues: 500,
  issuesUpdatedWithinDays: 30,
  pullRequests: 200,
  pipelineRuns: 50,
} as const;

const DAY_MS = 86_400_000;
/** PR details need several requests each; keep a few in flight, not 200. */
const DETAIL_CONCURRENCY = 5;

const COLLECTIONS_BY_SCOPE: Record<SyncScope, readonly Collection[]> = {
  all: ['issues', 'pullRequests', 'pipelineRuns'],
  issues: ['issues'],
  pull_requests: ['pullRequests'],
  pipelines: ['pipelineRuns'],
};

// Snapshot metrics computed from each collection. When a collection was not
// fetched (outside the scope or failed), its metrics carry over from the
// previous snapshot instead of dropping to zero.
const METRICS_BY_COLLECTION: Record<Collection, readonly (keyof RepositorySnapshot)[]> = {
  issues: ['openIssues', 'criticalUnassignedIssues'],
  pullRequests: [
    'openPullRequests',
    'draftPullRequests',
    'unapprovedPullRequests',
    'failingPullRequests',
    'medianPrAgeDays',
  ],
  pipelineRuns: ['failedRunsLast50'],
};

interface Fetched {
  issues?: Issue[];
  pullRequests?: PullRequestDetails[];
  pipelineRuns?: PipelineRun[];
  truncated: boolean;
  warnings: SyncWarning[];
}

export class SyncRepository {
  constructor(
    private readonly deps: {
      registry: GatewayRegistry;
      store: IntelligenceStore;
      clock: Clock;
      config: UseCaseConfig;
      logger: Logger;
    },
  ) {}

  async execute(input: SyncRepositoryInput): Promise<UseCaseResult<SyncRepositoryData>> {
    const { store, clock } = this.deps;
    const ref = resolveRepository(input, this.deps.config);
    const gateway = this.deps.registry.get(ref.provider);

    const repositoryId = await store.upsertRepository(ref);
    const syncRunId = await store.startSync(repositoryId, input.scope);
    try {
      const before = gateway.usage();
      const [previous] = await store.getLatestSnapshots(ref, 1);
      const info = await gateway.getRepository(ref);
      await store.upsertRepository(ref, info);
      const fetched = await this.fetch(gateway, ref, COLLECTIONS_BY_SCOPE[input.scope]);

      const now = clock.now();
      const snapshot = carryOver(
        buildSnapshot(
          fetched.issues ?? [],
          fetched.pullRequests ?? [],
          fetched.pipelineRuns ?? [],
          this.deps.config.thresholds,
          now,
        ),
        previous,
        fetched,
      );
      const after = gateway.usage();
      const saved = await store.saveSync({
        syncRunId,
        status: fetched.warnings.length > 0 ? 'partial' : 'success',
        issues: fetched.issues,
        pullRequests: fetched.pullRequests,
        pipelineRuns: fetched.pipelineRuns,
        snapshot,
        apiCalls: after.apiCalls - before.apiCalls,
        rateLimitRemaining: after.rateLimitRemaining,
      });

      const run = saved.syncRun;
      return {
        data: {
          syncRunId,
          status: run.status === 'partial' ? 'partial' : 'success',
          durationMs: run.durationMs ?? 0,
          counts: {
            issues: run.issuesCount,
            pullRequests: run.pullRequestsCount,
            pipelineRuns: run.pipelineRunsCount,
          },
          snapshotId: saved.snapshotId,
          diffFromPrevious: previous === undefined ? null : diffSnapshots(previous, snapshot),
          warnings: fetched.warnings,
        },
        metadata: liveMetadata(ref, now, { truncated: fetched.truncated, untrustedFields: [] }),
      };
    } catch (error) {
      await this.recordFailure(syncRunId, error);
      throw error;
    }
  }

  /**
   * Fetches each collection of the scope. A collection that fails with a
   * DomainError becomes a warning (partial sync); if every collection fails,
   * the first error is thrown and the sync fails.
   */
  private async fetch(
    gateway: CodeHostGateway,
    ref: RepositoryRef,
    collections: readonly Collection[],
  ): Promise<Fetched> {
    const fetched: Fetched = { truncated: false, warnings: [] };
    const errors: DomainError[] = [];
    for (const collection of collections) {
      try {
        await this.fetchCollection(gateway, ref, collection, fetched);
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        errors.push(error);
        fetched.warnings.push({ collection, code: error.code, message: error.message });
      }
    }
    if (errors.length === collections.length && errors[0] !== undefined) throw errors[0];
    return fetched;
  }

  private async fetchCollection(
    gateway: CodeHostGateway,
    ref: RepositoryRef,
    collection: Collection,
    into: Fetched,
  ): Promise<void> {
    if (collection === 'issues') {
      const since = new Date(
        this.deps.clock.now().getTime() - SYNC_LIMITS.issuesUpdatedWithinDays * DAY_MS,
      );
      const page = await gateway.listIssues(ref, {
        state: 'open',
        labels: [],
        updatedSince: since.toISOString(),
        limit: SYNC_LIMITS.issues,
      });
      into.issues = page.items;
      into.truncated ||= page.hasMore;
    } else if (collection === 'pullRequests') {
      const page = await gateway.listPullRequests(ref, {
        state: 'open',
        limit: SYNC_LIMITS.pullRequests,
      });
      into.pullRequests = await mapWithConcurrency(page.items, DETAIL_CONCURRENCY, (pr) =>
        gateway.getPullRequest(ref, pr.number),
      );
      into.truncated ||= page.hasMore;
    } else {
      const page = await gateway.listPipelineRuns(ref, {
        status: 'all',
        limit: SYNC_LIMITS.pipelineRuns,
      });
      into.pipelineRuns = page.items;
      into.truncated ||= page.hasMore;
    }
  }

  private async recordFailure(syncRunId: number, error: unknown): Promise<void> {
    const failure =
      error instanceof DomainError
        ? { code: error.code, message: error.message }
        : { code: 'INTERNAL_ERROR' as const, message: 'Unexpected error during sync.' };
    try {
      await this.deps.store.failSync(syncRunId, failure);
    } catch (storeError) {
      // The original error matters more to the caller; keep the store failure in the log.
      this.deps.logger.error('could not record the failed sync', {
        syncRunId,
        errorCode: storeError instanceof DomainError ? storeError.code : 'INTERNAL_ERROR',
      });
    }
  }
}

function carryOver(
  current: RepositorySnapshot,
  previous: RepositorySnapshot | undefined,
  fetched: Fetched,
): RepositorySnapshot {
  if (previous === undefined) return current;
  const result = { ...current };
  for (const collection of Object.keys(METRICS_BY_COLLECTION) as Collection[]) {
    if (fetched[collection] !== undefined) continue;
    for (const metric of METRICS_BY_COLLECTION[collection]) {
      Object.assign(result, { [metric]: previous[metric] });
    }
  }
  return result;
}
