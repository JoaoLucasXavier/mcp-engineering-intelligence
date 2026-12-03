// SQLite implementation of the IntelligenceStore port (03-data-model §5).
// Rows never leave this file: every read is mapped to a domain type.
import type {
  Clock,
  RepositoryDetails,
  RepositorySummary,
  SavedSync,
  SyncPayload,
} from '../../application/ports.js';
import type { SyncRun, SyncScope, SyncStatus } from '../../domain/entities.js';
import { DomainError, type ErrorCode } from '../../domain/errors.js';
import { createRepositoryRef, type RepositoryRef } from '../../domain/repository-ref.js';
import { sanitize } from '../../domain/sanitize.js';
import type { SqliteDatabase } from './sqlite.js';
import {
  insertSnapshot,
  saveIssues,
  savePipelineRuns,
  savePullRequests,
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

interface SyncRunRow {
  id: number;
  repository_id: number;
  scope: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  issues_count: number;
  prs_count: number;
  runs_count: number;
  api_calls: number;
  rate_limit_remaining: number | null;
  error_code: string | null;
  error_message: string | null;
}

interface RepositoryRow {
  provider: string;
  path: string;
  default_branch: string | null;
  web_url: string | null;
  last_synced_at: string | null;
}

const toSyncRun = (row: SyncRunRow): SyncRun => ({
  id: row.id,
  scope: row.scope as SyncScope,
  status: row.status as SyncStatus,
  startedAt: row.started_at,
  finishedAt: row.finished_at,
  durationMs: row.duration_ms,
  issuesCount: row.issues_count,
  pullRequestsCount: row.prs_count,
  pipelineRunsCount: row.runs_count,
  apiCalls: row.api_calls,
  rateLimitRemaining: row.rate_limit_remaining,
  errorCode: row.error_code,
  errorMessage: row.error_message,
});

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

export class SqliteStore {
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
