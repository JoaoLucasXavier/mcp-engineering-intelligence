// In-memory IntelligenceStore for application tests. It follows the port's
// documented behavior closely enough for use cases; SQL details are covered by
// the SQLite integration tests.
import type {
  Clock,
  DateRange,
  IntelligenceStore,
  RepositoryDetails,
  RepositoryHistory,
  RepositorySummary,
  SavedSync,
  SyncPayload,
} from '../../src/application/ports.js';
import type {
  PipelineRun,
  RepositorySnapshot,
  SyncRun,
  SyncScope,
} from '../../src/domain/entities.js';
import { DomainError, type ErrorCode } from '../../src/domain/errors.js';
import { formatRepositoryRef, type RepositoryRef } from '../../src/domain/repository-ref.js';

export type StoreMethod = keyof IntelligenceStore;

interface StoredRepository extends RepositorySummary {
  id: number;
}

interface StoredSyncRun extends SyncRun {
  repositoryId: number;
}

interface StoredSnapshot {
  id: number;
  repositoryId: number;
  snapshot: RepositorySnapshot;
}

export class FakeStore implements IntelligenceStore {
  readonly repositories: StoredRepository[] = [];
  readonly syncRuns: StoredSyncRun[] = [];
  readonly snapshots: StoredSnapshot[] = [];
  readonly pipelineRuns = new Map<number, PipelineRun[]>();
  /** Payloads received by saveSync, in order. */
  readonly saved: SyncPayload[] = [];
  readonly calls: StoreMethod[] = [];
  private readonly errors = new Map<StoreMethod, Error>();

  constructor(private readonly clock: Clock) {}

  /** Makes every later call of `method` throw `error`. */
  failWith(method: StoreMethod, error: Error): this {
    this.errors.set(method, error);
    return this;
  }

  /** Seeds a snapshot (and the sync run it belongs to) for a repository. */
  seedSnapshot(repo: RepositoryRef, snapshot: RepositorySnapshot): void {
    const repositoryId = this.findOrCreate(repo).id;
    const syncRun = this.newSyncRun(repositoryId, 'all', snapshot.takenAt);
    Object.assign(syncRun, { status: 'success', finishedAt: snapshot.takenAt, durationMs: 1000 });
    this.snapshots.push({ id: this.snapshots.length + 1, repositoryId, snapshot });
  }

  upsertRepository(repo: RepositoryRef, details?: RepositoryDetails): Promise<number> {
    return this.answer('upsertRepository', () => {
      const stored = this.findOrCreate(repo);
      if (details?.defaultBranch !== undefined) stored.defaultBranch = details.defaultBranch;
      if (details?.webUrl !== undefined) stored.webUrl = details.webUrl;
      return stored.id;
    });
  }

  startSync(repositoryId: number, scope: SyncScope): Promise<number> {
    return this.answer('startSync', () => {
      const running = this.syncRuns.find(
        (run) => run.repositoryId === repositoryId && run.status === 'running',
      );
      if (running !== undefined) {
        throw new DomainError('STORAGE_ERROR', 'Another sync is running.', {
          hint: 'Wait for it to finish.',
        });
      }
      return this.newSyncRun(repositoryId, scope, this.clock.now().toISOString()).id;
    });
  }

  saveSync(payload: SyncPayload): Promise<SavedSync> {
    return this.answer('saveSync', () => {
      const run = this.syncRun(payload.syncRunId);
      const finishedAt = this.clock.now().toISOString();
      Object.assign(run, {
        status: payload.status,
        finishedAt,
        durationMs: Date.parse(finishedAt) - Date.parse(run.startedAt),
        issuesCount: payload.issues?.length ?? 0,
        pullRequestsCount: payload.pullRequests?.length ?? 0,
        pipelineRunsCount: payload.pipelineRuns?.length ?? 0,
        apiCalls: payload.apiCalls,
        rateLimitRemaining: payload.rateLimitRemaining,
      });
      const repository = this.repositories.find((repo) => repo.id === run.repositoryId);
      if (repository !== undefined) repository.lastSyncedAt = finishedAt;
      if (payload.pipelineRuns !== undefined) {
        this.pipelineRuns.set(run.repositoryId, [...payload.pipelineRuns]);
      }
      const snapshotId = this.snapshots.length + 1;
      this.snapshots.push({
        id: snapshotId,
        repositoryId: run.repositoryId,
        snapshot: payload.snapshot,
      });
      this.saved.push(payload);
      return { syncRun: strip(run), snapshotId };
    });
  }

  failSync(syncRunId: number, error: { code: ErrorCode; message: string }): Promise<void> {
    return this.answer('failSync', () => {
      const run = this.syncRun(syncRunId);
      const finishedAt = this.clock.now().toISOString();
      Object.assign(run, {
        status: 'failed',
        finishedAt,
        durationMs: Date.parse(finishedAt) - Date.parse(run.startedAt),
        errorCode: error.code,
        errorMessage: error.message,
      });
    });
  }

  getLatestSnapshots(repo: RepositoryRef, limit: number): Promise<RepositorySnapshot[]> {
    return this.answer('getLatestSnapshots', () =>
      this.snapshotsOf(repo)
        .sort((a, b) => b.takenAt.localeCompare(a.takenAt))
        .slice(0, limit),
    );
  }

  getHistory(repo: RepositoryRef, range: DateRange, limit: number): Promise<RepositoryHistory> {
    return this.answer('getHistory', () => {
      const inRange = (at: string) => at >= range.from && at <= range.to;
      const id = this.find(repo)?.id;
      const snapshots = this.snapshotsOf(repo)
        .filter((snapshot) => inRange(snapshot.takenAt))
        .sort((a, b) => a.takenAt.localeCompare(b.takenAt))
        .slice(-limit);
      const syncRuns = this.syncRuns
        .filter((run) => run.repositoryId === id && inRange(run.startedAt))
        .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
        .map(strip);
      return { snapshots, syncRuns };
    });
  }

  getRecentPipelineRuns(
    repo: RepositoryRef,
    branch: string,
    limit: number,
  ): Promise<PipelineRun[]> {
    return this.answer('getRecentPipelineRuns', () => {
      const id = this.find(repo)?.id;
      const runs = id === undefined ? [] : (this.pipelineRuns.get(id) ?? []);
      return runs
        .filter((run) => run.branch === branch)
        .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
        .slice(0, limit);
    });
  }

  listRepositories(): Promise<RepositorySummary[]> {
    return this.answer('listRepositories', () =>
      this.repositories.map(({ repository, defaultBranch, webUrl, lastSyncedAt }) => ({
        repository,
        defaultBranch,
        webUrl,
        lastSyncedAt,
      })),
    );
  }

  private answer<T>(method: StoreMethod, produce: () => T): Promise<T> {
    this.calls.push(method);
    const error = this.errors.get(method);
    if (error !== undefined) return Promise.reject(error);
    // The executor turns a throw inside `produce` into a rejection.
    return new Promise((resolve) => {
      resolve(produce());
    });
  }

  private find(repo: RepositoryRef): StoredRepository | undefined {
    const key = formatRepositoryRef(repo);
    return this.repositories.find((stored) => formatRepositoryRef(stored.repository) === key);
  }

  private findOrCreate(repo: RepositoryRef): StoredRepository {
    const existing = this.find(repo);
    if (existing !== undefined) return existing;
    const created: StoredRepository = {
      id: this.repositories.length + 1,
      repository: repo,
      defaultBranch: null,
      webUrl: null,
      lastSyncedAt: null,
    };
    this.repositories.push(created);
    return created;
  }

  private newSyncRun(repositoryId: number, scope: SyncScope, startedAt: string): StoredSyncRun {
    const run: StoredSyncRun = {
      id: this.syncRuns.length + 1,
      repositoryId,
      scope,
      status: 'running',
      startedAt,
      finishedAt: null,
      durationMs: null,
      issuesCount: 0,
      pullRequestsCount: 0,
      pipelineRunsCount: 0,
      apiCalls: 0,
      rateLimitRemaining: null,
      errorCode: null,
      errorMessage: null,
    };
    this.syncRuns.push(run);
    return run;
  }

  private syncRun(id: number): StoredSyncRun {
    const run = this.syncRuns.find((candidate) => candidate.id === id);
    if (run === undefined)
      throw new DomainError('STORAGE_ERROR', `Unknown sync run ${String(id)}.`);
    return run;
  }

  private snapshotsOf(repo: RepositoryRef): RepositorySnapshot[] {
    const id = this.find(repo)?.id;
    return this.snapshots
      .filter((stored) => stored.repositoryId === id)
      .map((stored) => stored.snapshot);
  }
}

function strip(stored: StoredSyncRun): SyncRun {
  const run: SyncRun & { repositoryId?: number } = { ...stored };
  delete run.repositoryId;
  return run;
}
