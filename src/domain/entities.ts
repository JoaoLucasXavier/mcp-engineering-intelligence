// Provider-neutral domain types (00-overview §4). Adapters translate each code
// host's vocabulary into these shapes; nothing here knows about GitHub, GitLab
// or Bitbucket specifics. Dates are ISO-8601 UTC strings.

export const PROVIDERS = ['github', 'gitlab', 'bitbucket'] as const;
export type Provider = (typeof PROVIDERS)[number];

/** One page of results. `hasMore` is true when the limit cut the list. */
export interface Page<T> {
  items: T[];
  hasMore: boolean;
}

export type IssueState = 'open' | 'closed';

export interface Issue {
  number: number;
  title: string;
  state: IssueState;
  labels: string[];
  assignees: string[];
  author: string | null;
  url: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export type PullRequestState = 'open' | 'closed' | 'merged';

/** Pull request (GitHub/Bitbucket) or merge request (GitLab), as listed. */
export interface PullRequest {
  number: number;
  title: string;
  state: PullRequestState;
  draft: boolean;
  author: string | null;
  sourceBranch: string;
  targetBranch: string;
  url: string;
  createdAt: string;
  updatedAt: string;
}

/** Approved reviews / approvals / approving participants, depending on the provider. */
export interface ReviewSummary {
  approved: boolean;
  approvals: string[];
  changesRequested: string[];
}

export type CheckState = 'success' | 'failure' | 'pending' | 'none';

/** Check runs, commit statuses or builds attached to the PR head. */
export interface ChecksSummary {
  state: CheckState;
  failed: { name: string; url: string }[];
  total: number;
}

export interface PullRequestDetails extends PullRequest {
  description: string;
  changes: { files: number; additions: number; deletions: number };
  reviews: ReviewSummary;
  checks: ChecksSummary;
  linkedIssues: number[];
}

export type PipelineStatus = 'success' | 'failure' | 'in_progress' | 'cancelled';

/** Workflow run (GitHub) or pipeline (GitLab/Bitbucket). `id` is a string: Bitbucket uses UUIDs. */
export interface PipelineRun {
  id: string;
  name: string | null;
  branch: string | null;
  commitSha: string | null;
  status: PipelineStatus;
  startedAt: string | null;
  finishedAt: string | null;
  durationSeconds: number | null;
  url: string;
}

/** A failed job (GitHub/GitLab) or step (Bitbucket). `log` is raw, untrusted text. */
export interface FailedJob {
  name: string;
  url: string;
  failedSteps: string[];
  log: string;
}

export interface PipelineFailure {
  run: PipelineRun;
  failedJobs: FailedJob[];
}

/** Aggregated indicators stored per sync (03-data-model §4, `repository_snapshots`). */
export interface RepositorySnapshot {
  takenAt: string;
  openIssues: number;
  criticalUnassignedIssues: number;
  openPullRequests: number;
  draftPullRequests: number;
  unapprovedPullRequests: number;
  failingPullRequests: number;
  medianPrAgeDays: number | null;
  failedRunsLast50: number;
}

export type SnapshotMetric = Exclude<keyof RepositorySnapshot, 'takenAt'>;

/** What a sync fetches (02-mcp-contracts §3.6). */
export type SyncScope = 'all' | 'issues' | 'pull_requests' | 'pipelines';

/** `partial`: some collection failed and the others were saved. */
export type SyncStatus = 'running' | 'success' | 'partial' | 'failed';

/** One execution of `sync_repository` (03-data-model §4, `sync_runs`). */
export interface SyncRun {
  id: number;
  scope: SyncScope;
  status: SyncStatus;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  issuesCount: number;
  pullRequestsCount: number;
  pipelineRunsCount: number;
  apiCalls: number;
  rateLimitRemaining: number | null;
  errorCode: string | null;
  /** Sanitized: never carries secrets. */
  errorMessage: string | null;
}

export interface SnapshotChange {
  metric: SnapshotMetric;
  before: number | null;
  after: number | null;
  delta: number | null;
}

/** Changes between two snapshots (02-mcp-contracts §3.7). */
export interface SnapshotDiff {
  from: string;
  to: string;
  changes: SnapshotChange[];
}
