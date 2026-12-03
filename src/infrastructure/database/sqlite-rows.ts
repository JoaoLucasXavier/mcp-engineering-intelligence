// Row shapes of the 001_init schema and their mapping to domain types.
// Rows never leave infrastructure/.
import type {
  PipelineRun,
  PipelineStatus,
  RepositorySnapshot,
  SyncRun,
  SyncScope,
  SyncStatus,
} from '../../domain/entities.js';

export interface RepositoryRow {
  provider: string;
  path: string;
  default_branch: string | null;
  web_url: string | null;
  last_synced_at: string | null;
}

export interface SyncRunRow {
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

export interface SnapshotRow {
  taken_at: string;
  open_issues: number;
  critical_unassigned_issues: number;
  open_pull_requests: number;
  draft_pull_requests: number;
  unapproved_pull_requests: number;
  failing_pull_requests: number;
  median_pr_age_days: number | null;
  failed_runs_last_50: number;
}

export interface PipelineRunRow {
  external_id: string;
  name: string | null;
  branch: string | null;
  commit_sha: string | null;
  status: string;
  started_at: string | null;
  finished_at: string | null;
  duration_seconds: number | null;
  url: string;
}

// The CHECK constraints in 001_init.sql guarantee the enum values cast below.

export const toSyncRun = (row: SyncRunRow): SyncRun => ({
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

export const toSnapshot = (row: SnapshotRow): RepositorySnapshot => ({
  takenAt: row.taken_at,
  openIssues: row.open_issues,
  criticalUnassignedIssues: row.critical_unassigned_issues,
  openPullRequests: row.open_pull_requests,
  draftPullRequests: row.draft_pull_requests,
  unapprovedPullRequests: row.unapproved_pull_requests,
  failingPullRequests: row.failing_pull_requests,
  medianPrAgeDays: row.median_pr_age_days,
  failedRunsLast50: row.failed_runs_last_50,
});

export const toPipelineRun = (row: PipelineRunRow): PipelineRun => ({
  id: row.external_id,
  name: row.name,
  branch: row.branch,
  commitSha: row.commit_sha,
  status: row.status as PipelineStatus,
  startedAt: row.started_at,
  finishedAt: row.finished_at,
  durationSeconds: row.duration_seconds,
  url: row.url,
});
