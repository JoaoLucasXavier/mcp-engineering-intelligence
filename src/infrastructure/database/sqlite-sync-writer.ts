// Writes of one sync's collections (03-data-model §5, step 4). Every function
// must run inside the transaction opened by SqliteStore.saveSync.
import type {
  Issue,
  PipelineRun,
  PullRequestDetails,
  RepositorySnapshot,
} from '../../domain/entities.js';
import { sanitize } from '../../domain/sanitize.js';
import type { SqliteDatabase } from './sqlite.js';

/** Normalizes any ISO-8601 timestamp to UTC with milliseconds (`…T20:00:00.000Z`). */
export const toUtc = (value: string): string => new Date(value).toISOString();

const toUtcOrNull = (value: string | null): string | null => (value === null ? null : toUtc(value));

/** Titles are stored sanitized and capped at 200 characters (03-data-model §4). */
const storedTitle = (title: string): string => sanitize(title, 'title').text;

/**
 * Stored items still `open` that the fetch did not return were closed on the
 * provider. A PR becomes `closed` until a later fetch says it was merged.
 */
function closeMissing(
  db: SqliteDatabase,
  table: 'issues' | 'pull_requests',
  repositoryId: number,
  fetchedNumbers: number[],
  syncedAt: string,
): void {
  db.prepare<[string, number, string]>(
    `UPDATE ${table} SET state = 'closed', synced_at = ?
     WHERE repository_id = ? AND state = 'open'
       AND number NOT IN (SELECT value FROM json_each(?))`,
  ).run(syncedAt, repositoryId, JSON.stringify(fetchedNumbers));
}

export function saveIssues(
  db: SqliteDatabase,
  repositoryId: number,
  issues: readonly Issue[],
  syncedAt: string,
): void {
  const upsert = db.prepare(
    `INSERT INTO issues (repository_id, number, title, state, labels, assignees, author, url,
                         created_at, updated_at, closed_at, synced_at)
     VALUES (@repositoryId, @number, @title, @state, @labels, @assignees, @author, @url,
             @createdAt, @updatedAt, @closedAt, @syncedAt)
     ON CONFLICT (repository_id, number) DO UPDATE SET
       title = excluded.title, state = excluded.state, labels = excluded.labels,
       assignees = excluded.assignees, author = excluded.author, url = excluded.url,
       created_at = excluded.created_at, updated_at = excluded.updated_at,
       closed_at = excluded.closed_at, synced_at = excluded.synced_at`,
  );
  for (const issue of issues) {
    upsert.run({
      repositoryId,
      number: issue.number,
      title: storedTitle(issue.title),
      state: issue.state,
      labels: JSON.stringify(issue.labels),
      assignees: JSON.stringify(issue.assignees),
      author: issue.author,
      url: issue.url,
      createdAt: toUtc(issue.createdAt),
      updatedAt: toUtc(issue.updatedAt),
      closedAt: toUtcOrNull(issue.closedAt),
      syncedAt,
    });
  }
  closeMissing(
    db,
    'issues',
    repositoryId,
    issues.filter((issue) => issue.state === 'open').map((issue) => issue.number),
    syncedAt,
  );
}

/** Stores only what the analysis needs: no description, diff or comments (03-data-model §1). */
export function savePullRequests(
  db: SqliteDatabase,
  repositoryId: number,
  pullRequests: readonly PullRequestDetails[],
  syncedAt: string,
): void {
  const upsert = db.prepare(
    `INSERT INTO pull_requests (repository_id, number, title, state, draft, author, source_branch,
                                target_branch, additions, deletions, approved, checks_state, url,
                                created_at, updated_at, synced_at)
     VALUES (@repositoryId, @number, @title, @state, @draft, @author, @sourceBranch,
             @targetBranch, @additions, @deletions, @approved, @checksState, @url,
             @createdAt, @updatedAt, @syncedAt)
     ON CONFLICT (repository_id, number) DO UPDATE SET
       title = excluded.title, state = excluded.state, draft = excluded.draft,
       author = excluded.author, source_branch = excluded.source_branch,
       target_branch = excluded.target_branch, additions = excluded.additions,
       deletions = excluded.deletions, approved = excluded.approved,
       checks_state = excluded.checks_state, url = excluded.url,
       created_at = excluded.created_at, updated_at = excluded.updated_at,
       synced_at = excluded.synced_at`,
  );
  for (const pr of pullRequests) {
    upsert.run({
      repositoryId,
      number: pr.number,
      title: storedTitle(pr.title),
      state: pr.state,
      draft: pr.draft ? 1 : 0,
      author: pr.author,
      sourceBranch: pr.sourceBranch,
      targetBranch: pr.targetBranch,
      additions: pr.changes.additions,
      deletions: pr.changes.deletions,
      approved: pr.reviews.approved ? 1 : 0,
      checksState: pr.checks.state,
      url: pr.url,
      createdAt: toUtc(pr.createdAt),
      updatedAt: toUtc(pr.updatedAt),
      syncedAt,
    });
  }
  closeMissing(
    db,
    'pull_requests',
    repositoryId,
    pullRequests.filter((pr) => pr.state === 'open').map((pr) => pr.number),
    syncedAt,
  );
}

/** Runs accumulate; a run seen again (e.g. it was in progress) gets its new status. */
export function savePipelineRuns(
  db: SqliteDatabase,
  repositoryId: number,
  runs: readonly PipelineRun[],
  syncedAt: string,
): void {
  const upsert = db.prepare(
    `INSERT INTO pipeline_runs (repository_id, external_id, name, branch, commit_sha, status,
                                started_at, finished_at, duration_seconds, url, synced_at)
     VALUES (@repositoryId, @externalId, @name, @branch, @commitSha, @status,
             @startedAt, @finishedAt, @durationSeconds, @url, @syncedAt)
     ON CONFLICT (repository_id, external_id) DO UPDATE SET
       name = excluded.name, branch = excluded.branch, commit_sha = excluded.commit_sha,
       status = excluded.status, started_at = excluded.started_at,
       finished_at = excluded.finished_at, duration_seconds = excluded.duration_seconds,
       url = excluded.url, synced_at = excluded.synced_at`,
  );
  for (const run of runs) {
    upsert.run({
      repositoryId,
      externalId: run.id,
      name: run.name,
      branch: run.branch,
      commitSha: run.commitSha,
      status: run.status,
      startedAt: toUtcOrNull(run.startedAt),
      finishedAt: toUtcOrNull(run.finishedAt),
      durationSeconds: run.durationSeconds,
      url: run.url,
      syncedAt,
    });
  }
}

/** Returns the new snapshot id. */
export function insertSnapshot(
  db: SqliteDatabase,
  repositoryId: number,
  syncRunId: number,
  snapshot: RepositorySnapshot,
): number {
  const row = db
    .prepare<Record<string, number | string | null>, { id: number }>(
      `INSERT INTO repository_snapshots (repository_id, sync_run_id, taken_at, open_issues,
         critical_unassigned_issues, open_pull_requests, draft_pull_requests,
         unapproved_pull_requests, failing_pull_requests, median_pr_age_days, failed_runs_last_50)
       VALUES (@repositoryId, @syncRunId, @takenAt, @openIssues, @criticalUnassignedIssues,
         @openPullRequests, @draftPullRequests, @unapprovedPullRequests, @failingPullRequests,
         @medianPrAgeDays, @failedRunsLast50)
       RETURNING id`,
    )
    .get({
      repositoryId,
      syncRunId,
      takenAt: toUtc(snapshot.takenAt),
      openIssues: snapshot.openIssues,
      criticalUnassignedIssues: snapshot.criticalUnassignedIssues,
      openPullRequests: snapshot.openPullRequests,
      draftPullRequests: snapshot.draftPullRequests,
      unapprovedPullRequests: snapshot.unapprovedPullRequests,
      failingPullRequests: snapshot.failingPullRequests,
      medianPrAgeDays: snapshot.medianPrAgeDays,
      failedRunsLast50: snapshot.failedRunsLast50,
    });
  if (row === undefined) throw new Error('Insert returned no row.');
  return row.id;
}
