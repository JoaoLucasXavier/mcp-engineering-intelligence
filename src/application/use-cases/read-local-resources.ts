// Data behind the MCP resources (02-mcp-contracts §4). Reads only the local
// SQLite and the configuration: resources never call the code host.
import type { RepositorySnapshot, SyncRun } from '../../domain/entities.js';
import { DomainError } from '../../domain/errors.js';
import {
  formatRepositoryRef,
  sameRepository,
  type RepositoryRef,
} from '../../domain/repository-ref.js';
import { describePolicy, type ReleasePolicy } from '../../domain/risk/policy.js';
import type { Clock, IntelligenceStore } from '../ports.js';
import {
  localMetadata,
  resolveRepository,
  type RepositoryInput,
  type ResultMetadata,
  type UseCaseConfig,
  type UseCaseResult,
} from './common.js';

/** Metadata of resources that are not about one repository. */
export interface GlobalMetadata {
  source: 'local' | 'config';
  fetchedAt: string;
}

export interface RepositoryEntry {
  provider: string;
  repository: string;
  ref: string;
  defaultBranch: string | null;
  webUrl: string | null;
  lastSyncedAt: string | null;
}

const METRICS_SNAPSHOTS = 30;
const SYNC_HISTORY_RUNS = 20;
const BEGINNING = new Date(0).toISOString();

const noLocalData = () =>
  new DomainError('NO_LOCAL_DATA', 'This repository has no local snapshot yet.', {
    hint: 'Run sync_repository first.',
  });

export class ReadLocalResources {
  constructor(
    private readonly deps: { store: IntelligenceStore; clock: Clock; config: UseCaseConfig },
  ) {}

  /** The allowlist, in configuration order, with the last sync of each repository. */
  async repositories(): Promise<{ data: RepositoryEntry[]; metadata: GlobalMetadata }> {
    const stored = await this.deps.store.listRepositories();
    const data = this.deps.config.allowlist.map((ref) => {
      const known = stored.find((summary) => sameRepository(summary.repository, ref));
      return {
        provider: ref.provider,
        repository: ref.path,
        ref: formatRepositoryRef(ref),
        defaultBranch: known?.defaultBranch ?? null,
        webUrl: known?.webUrl ?? null,
        lastSyncedAt: known?.lastSyncedAt ?? null,
      };
    });
    return { data, metadata: { source: 'local', fetchedAt: this.now() } };
  }

  /** Latest snapshot with its counts and whether it is stale. */
  async summary(
    input: RepositoryInput,
  ): Promise<UseCaseResult<{ lastSyncedAt: string | null; snapshot: RepositorySnapshot }>> {
    const ref = resolveRepository(input, this.deps.config);
    const [snapshot] = await this.deps.store.getLatestSnapshots(ref, 1);
    if (snapshot === undefined) throw noLocalData();
    const stored = await this.deps.store.listRepositories();
    const lastSyncedAt =
      stored.find((summary) => sameRepository(summary.repository, ref))?.lastSyncedAt ?? null;
    return { data: { lastSyncedAt, snapshot }, metadata: this.local(ref, snapshot.takenAt) };
  }

  /** The last 30 snapshots, oldest first. */
  async metrics(
    input: RepositoryInput,
  ): Promise<UseCaseResult<{ snapshots: RepositorySnapshot[] }>> {
    const ref = resolveRepository(input, this.deps.config);
    const snapshots = (await this.deps.store.getLatestSnapshots(ref, METRICS_SNAPSHOTS)).reverse();
    const latest = snapshots.at(-1);
    if (latest === undefined) throw noLocalData();
    return { data: { snapshots }, metadata: this.local(ref, latest.takenAt) };
  }

  /** The last 20 sync runs, newest first, with counts and errors. */
  async syncHistory(input: RepositoryInput): Promise<UseCaseResult<{ syncRuns: SyncRun[] }>> {
    const ref = resolveRepository(input, this.deps.config);
    const now = this.now();
    const history = await this.deps.store.getHistory(ref, { from: BEGINNING, to: now }, 1);
    const syncRuns = history.syncRuns.slice(-SYNC_HISTORY_RUNS).reverse();
    return {
      data: { syncRuns },
      metadata: this.local(ref, syncRuns[0]?.startedAt ?? now),
    };
  }

  /** Rules R01–R07 with the effective thresholds from the configuration. */
  policy(): { data: ReleasePolicy; metadata: GlobalMetadata } {
    return {
      data: describePolicy(this.deps.config.thresholds),
      metadata: { source: 'config', fetchedAt: this.now() },
    };
  }

  private now(): string {
    return this.deps.clock.now().toISOString();
  }

  private local(ref: RepositoryRef, fetchedAt: string): ResultMetadata {
    return localMetadata(ref, fetchedAt, this.deps.clock.now(), this.deps.config.staleAfterMinutes);
  }
}
