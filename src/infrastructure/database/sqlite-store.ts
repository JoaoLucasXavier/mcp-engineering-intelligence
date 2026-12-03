// SQLite implementation of the IntelligenceStore port (03-data-model §5).
// Rows never leave infrastructure/: every read is mapped to a domain type.
import type {
  Clock,
  DateRange,
  IntelligenceStore,
  RepositoryDetails,
  RepositoryHistory,
  RepositorySummary,
  SavedSync,
  SyncPayload,
} from '../../application/ports.js';
import type { PipelineRun, RepositorySnapshot, SyncRun, SyncScope } from '../../domain/entities.js';
import { DomainError, type ErrorCode } from '../../domain/errors.js';
import { createRepositoryRef, type RepositoryRef } from '../../domain/repository-ref.js';
import { sanitize } from '../../domain/sanitize.js';
import type { SqliteDatabase } from './sqlite.js';
import {
  type PipelineRunRow,
  type RepositoryRow,
  type SnapshotRow,
  type SyncRunRow,
  toPipelineRun,
  toSnapshot,
  toSyncRun,
} from './sqlite-rows.js';
import {
  insertSnapshot,
  saveIssues,
  savePipelineRuns,
  savePullRequests,
  toUtc,
} from './sqlite-sync-writer.js';

/** A `running` sync older than this belongs to a process that died (03-data-model §5). */
export const STALE_SYNC_MS = 10 * 60 * 1000;

/** Counts and API usage recorded when a sync finishes. */
export interface SyncOutcome {
  status: 'success' | 'partial';
  issuesCount: number;
  pullRequestsCount: number;
  pipelineRunsCount: number;
  apiCalls: number;
  rateLimitRemaining: number | null;
}

/**
 * Read queries, exported so a test can check with EXPLAIN QUERY PLAN that
 * each one is served by the index defined for it in 001_init.sql. The `id`
 * tiebreak keeps the order deterministic; SQLite sorts only rows sharing a
 * timestamp for it (TEMP B-TREE FOR LAST TERM).
 */
export const READ_QUERIES = {
  /** idx_snapshots_repo_time */
  latestSnapshots: `SELECT * FROM repository_snapshots WHERE repository_id = ?
    ORDER BY taken_at DESC, id DESC LIMIT ?`,
  /** idx_snapshots_repo_time: the most recent `limit` in the range, re-sorted oldest first. */
  snapshotsInRange: `SELECT * FROM (
      SELECT * FROM repository_snapshots WHERE repository_id = ? AND taken_at BETWEEN ? AND ?
      ORDER BY taken_at DESC, id DESC LIMIT ?
    ) ORDER BY taken_at, id`,
  /** idx_sync_runs_repo_time */
  syncRunsInRange: `SELECT * FROM sync_runs WHERE repository_id = ? AND started_at BETWEEN ? AND ?
    ORDER BY started_at, id`,
  /** idx_runs_repo_branch_time */
  recentPipelineRuns: `SELECT * FROM pipeline_runs WHERE repository_id = ? AND branch = ?
    ORDER BY started_at DESC LIMIT ?`,
} as const;

/**
 * Runs a synchronous database operation behind the async port. SQLite errors
 * become STORAGE_ERROR (retryable) without exposing SQL; DomainErrors pass through.
 */
function storage<T>(operation: () => T): Promise<T> {
  try {
    return Promise.resolve(operation());
  } catch (error) {
    if (error instanceof DomainError) return Promise.reject(error);
    return Promise.reject(
      new DomainError('STORAGE_ERROR', 'The local database operation failed.', {
        hint: 'Retry in a few seconds; if it persists, check DATABASE_PATH and disk space.',
        cause: error,
      }),
    );
  }
}

export class SqliteStore implements IntelligenceStore {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly clock: Clock,
  ) {}

  /** Idempotent: the same repository always maps to the same id; `created_at` never changes. */
  upsertRepository(repo: RepositoryRef, details: RepositoryDetails = {}): Promise<number> {
    return storage(() => {
      const row = this.db
        .prepare<[string, string, string | null, string | null, string], { id: number }>(
          `INSERT INTO repositories (provider, path, default_branch, web_url, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (provider, path) DO UPDATE SET
             default_branch = COALESCE(excluded.default_branch, default_branch),
             web_url        = COALESCE(excluded.web_url, web_url)
           RETURNING id`,
        )
        .get(
          repo.provider,
          repo.path,
          details.defaultBranch ?? null,
          details.webUrl ?? null,
          this.nowIso(),
        );
      if (row === undefined) throw new Error('Upsert returned no row.');
      return row.id;
    });
  }

  /**
   * Registers a `running` sync. Checking for another running sync and
   * inserting happen in one IMMEDIATE transaction, so two processes cannot
   * both pass the check.
   */
  startSync(repositoryId: number, scope: SyncScope): Promise<number> {
    return storage(() =>
      this.db
        .transaction(() => {
          const now = this.clock.now();
          const running = this.db
            .prepare<[number], Pick<SyncRunRow, 'id' | 'started_at'>>(
              "SELECT id, started_at FROM sync_runs WHERE repository_id = ? AND status = 'running'",
            )
            .all(repositoryId);

          for (const run of running) {
            const ageMs = now.getTime() - Date.parse(run.started_at);
            if (ageMs < STALE_SYNC_MS) {
              throw new DomainError(
                'STORAGE_ERROR',
                'Another sync of this repository is running.',
                {
                  hint: `A sync started at ${run.started_at} is still running; wait for it to finish and try again.`,
                },
              );
            }
            this.markFailed(run.id, now, {
              code: 'INTERNAL_ERROR',
              message: 'Sync did not finish within 10 minutes; its process probably stopped.',
            });
          }

          const inserted = this.db
            .prepare<[number, string, string], { id: number }>(
              "INSERT INTO sync_runs (repository_id, scope, status, started_at) VALUES (?, ?, 'running', ?) RETURNING id",
            )
            .get(repositoryId, scope, now.toISOString());
          if (inserted === undefined) throw new Error('Insert returned no row.');
          return inserted.id;
        })
        .immediate(),
    );
  }

  /** Finishes a running sync and updates `repositories.last_synced_at`. */
  finishSync(syncRunId: number, outcome: SyncOutcome): Promise<SyncRun> {
    return storage(() => this.db.transaction(() => this.finishRunning(syncRunId, outcome))());
  }

  /**
   * Saves the fetched collections, the snapshot and the sync outcome in one
   * transaction: any error rolls everything back and leaves the sync
   * `running`, for the caller to `failSync`. Collections left `undefined`
   * were not fetched and keep their stored rows.
   */
  saveSync(payload: SyncPayload): Promise<SavedSync> {
    return storage(() =>
      this.db.transaction((): SavedSync => {
        const repositoryId = this.runningSync(payload.syncRunId).repository_id;
        const syncedAt = this.nowIso();
        const { issues, pullRequests, pipelineRuns } = payload;

        if (issues) saveIssues(this.db, repositoryId, issues, syncedAt);
        if (pullRequests) savePullRequests(this.db, repositoryId, pullRequests, syncedAt);
        if (pipelineRuns) savePipelineRuns(this.db, repositoryId, pipelineRuns, syncedAt);
        const snapshotId = insertSnapshot(
          this.db,
          repositoryId,
          payload.syncRunId,
          payload.snapshot,
        );

        const syncRun = this.finishRunning(payload.syncRunId, {
          status: payload.status,
          issuesCount: issues?.length ?? 0,
          pullRequestsCount: pullRequests?.length ?? 0,
          pipelineRunsCount: pipelineRuns?.length ?? 0,
          apiCalls: payload.apiCalls,
          rateLimitRemaining: payload.rateLimitRemaining,
        });
        return { syncRun, snapshotId };
      })(),
    );
  }

  /**
   * Marks a running sync as `failed` with a sanitized message. A sync that is
   * no longer running is left as it is: this runs on error paths and must not
   * hide the original error.
   */
  failSync(syncRunId: number, error: { code: ErrorCode; message: string }): Promise<void> {
    return storage(() => {
      this.markFailed(syncRunId, this.clock.now(), error);
    });
  }

  /** Every stored repository with its last successful sync, sorted by provider and path. */
  listRepositories(): Promise<RepositorySummary[]> {
    return storage(() =>
      this.db
        .prepare<[], RepositoryRow>(
          `SELECT provider, path, default_branch, web_url, last_synced_at
           FROM repositories ORDER BY provider, path`,
        )
        .all()
        .map((row) => ({
          repository: createRepositoryRef(row.provider, row.path),
          defaultBranch: row.default_branch,
          webUrl: row.web_url,
          lastSyncedAt: row.last_synced_at,
        })),
    );
  }

  getLatestSnapshots(repo: RepositoryRef, limit: number): Promise<RepositorySnapshot[]> {
    return storage(() => {
      const repositoryId = this.repositoryId(repo);
      if (repositoryId === null) return [];
      return this.db
        .prepare<[number, number], SnapshotRow>(READ_QUERIES.latestSnapshots)
        .all(repositoryId, limit)
        .map(toSnapshot);
    });
  }

  /** Bounds are inclusive and normalized to UTC; an unknown repository has no history. */
  getHistory(repo: RepositoryRef, range: DateRange, limit: number): Promise<RepositoryHistory> {
    return storage(() => {
      const repositoryId = this.repositoryId(repo);
      if (repositoryId === null) return { snapshots: [], syncRuns: [] };
      const from = toUtc(range.from);
      const to = toUtc(range.to);
      return {
        snapshots: this.db
          .prepare<[number, string, string, number], SnapshotRow>(READ_QUERIES.snapshotsInRange)
          .all(repositoryId, from, to, limit)
          .map(toSnapshot),
        syncRuns: this.db
          .prepare<[number, string, string], SyncRunRow>(READ_QUERIES.syncRunsInRange)
          .all(repositoryId, from, to)
          .map(toSyncRun),
      };
    });
  }

  /** Runs without a start time come last. */
  getRecentPipelineRuns(
    repo: RepositoryRef,
    branch: string,
    limit: number,
  ): Promise<PipelineRun[]> {
    return storage(() => {
      const repositoryId = this.repositoryId(repo);
      if (repositoryId === null) return [];
      return this.db
        .prepare<[number, string, number], PipelineRunRow>(READ_QUERIES.recentPipelineRuns)
        .all(repositoryId, branch, limit)
        .map(toPipelineRun);
    });
  }

  private repositoryId(repo: RepositoryRef): number | null {
    const row = this.db
      .prepare<[string, string], { id: number }>(
        'SELECT id FROM repositories WHERE provider = ? AND path = ?',
      )
      .get(repo.provider, repo.path);
    return row?.id ?? null;
  }

  private nowIso(): string {
    return this.clock.now().toISOString();
  }

  private runningSync(syncRunId: number): SyncRunRow {
    const row = this.db
      .prepare<[number], SyncRunRow>("SELECT * FROM sync_runs WHERE id = ? AND status = 'running'")
      .get(syncRunId);
    if (row === undefined) {
      throw new DomainError('STORAGE_ERROR', 'The sync run is not running.', {
        retryable: false,
        hint: 'Start a new sync with sync_repository.',
      });
    }
    return row;
  }

  /** Must run inside a transaction. */
  private finishRunning(syncRunId: number, outcome: SyncOutcome): SyncRun {
    const run = this.runningSync(syncRunId);
    const now = this.clock.now();
    const finishedAt = now.toISOString();
    const row = this.db
      .prepare<
        [string, string, number, number, number, number, number, number | null, number],
        SyncRunRow
      >(
        `UPDATE sync_runs SET status = ?, finished_at = ?, duration_ms = ?,
           issues_count = ?, prs_count = ?, runs_count = ?, api_calls = ?, rate_limit_remaining = ?
         WHERE id = ? RETURNING *`,
      )
      .get(
        outcome.status,
        finishedAt,
        now.getTime() - Date.parse(run.started_at),
        outcome.issuesCount,
        outcome.pullRequestsCount,
        outcome.pipelineRunsCount,
        outcome.apiCalls,
        outcome.rateLimitRemaining,
        syncRunId,
      );
    if (row === undefined) throw new Error('Update returned no row.');
    this.db
      .prepare<[string, number]>('UPDATE repositories SET last_synced_at = ? WHERE id = ?')
      .run(finishedAt, run.repository_id);
    return toSyncRun(row);
  }

  private markFailed(syncRunId: number, now: Date, error: { code: string; message: string }): void {
    this.db
      .prepare<[string, string, string, string, number]>(
        `UPDATE sync_runs SET status = 'failed', finished_at = ?,
           duration_ms = CAST(ROUND((julianday(?) - julianday(started_at)) * 86400000) AS INTEGER),
           error_code = ?, error_message = ?
         WHERE id = ? AND status = 'running'`,
      )
      .run(
        now.toISOString(),
        now.toISOString(),
        error.code,
        sanitize(error.message, 'description').text,
        syncRunId,
      );
  }
}
