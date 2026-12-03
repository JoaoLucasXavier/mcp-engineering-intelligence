// Contracts the use cases depend on (01-architecture §3). Infrastructure
// implements them; application/ never imports infrastructure/ directly.
import type {
  Issue,
  IssueState,
  Page,
  PipelineFailure,
  PipelineRun,
  PipelineStatus,
  Provider,
  PullRequest,
  PullRequestDetails,
  RepositorySnapshot,
  SyncRun,
  SyncScope,
} from '../domain/entities.js';
import { DomainError, type ErrorCode } from '../domain/errors.js';
import type { RepositoryRef } from '../domain/repository-ref.js';

export interface IssueFilter {
  state: IssueState | 'all';
  /** Every label must be present (AND). */
  labels: readonly string[];
  /** Login/username; `'none'` means no assignee. Omitted: any. */
  assignee?: string;
  /** Only issues updated at or after this ISO-8601 UTC time. */
  updatedSince?: string;
  /** Maximum items returned. */
  limit: number;
}

export interface PullRequestFilter {
  state: 'open' | 'closed' | 'all';
  /** Only PRs targeting this branch. */
  targetBranch?: string;
  limit: number;
}

export interface PipelineFilter {
  branch?: string;
  status: PipelineStatus | 'all';
  limit: number;
}

export interface RepositoryInfo {
  defaultBranch: string;
  webUrl: string;
}

/** Cumulative HTTP usage of a gateway, read before and after a sync to record its cost. */
export interface GatewayUsage {
  apiCalls: number;
  /** Last value the provider reported; null when it never sent one. */
  rateLimitRemaining: number | null;
}

/**
 * Read-only access to a code host (01-architecture §3). One adapter per
 * provider; all of them return provider-neutral, sanitized domain values and
 * throw `DomainError` (NOT_FOUND, AUTH_ERROR, RATE_LIMITED, TIMEOUT,
 * UPSTREAM_ERROR, CAPABILITY_NOT_SUPPORTED).
 */
export interface CodeHostGateway {
  readonly provider: Provider;
  listIssues(repo: RepositoryRef, filter: IssueFilter): Promise<Page<Issue>>;
  listPullRequests(repo: RepositoryRef, filter: PullRequestFilter): Promise<Page<PullRequest>>;
  getPullRequest(repo: RepositoryRef, number: number): Promise<PullRequestDetails>;
  listPipelineRuns(repo: RepositoryRef, filter: PipelineFilter): Promise<Page<PipelineRun>>;
  getPipelineFailure(repo: RepositoryRef, runId: string): Promise<PipelineFailure>;
  /** Default branch and web URL; the branch is used when a caller does not name one. */
  getRepository(repo: RepositoryRef): Promise<RepositoryInfo>;
  usage(): GatewayUsage;
}

/** Picks the adapter by `RepositoryRef.provider`. Only providers with a token are registered. */
export class GatewayRegistry {
  private readonly gateways: ReadonlyMap<Provider, CodeHostGateway>;

  constructor(gateways: readonly CodeHostGateway[]) {
    this.gateways = new Map(gateways.map((gateway) => [gateway.provider, gateway]));
  }

  /** Throws AUTH_ERROR when the provider has no configured gateway (no token). */
  get(provider: Provider): CodeHostGateway {
    const gateway = this.gateways.get(provider);
    if (gateway !== undefined) return gateway;
    throw new DomainError('AUTH_ERROR', `Provider '${provider}' is not configured.`, {
      hint: `Set ${provider.toUpperCase()}_TOKEN in the server environment and restart it.`,
    });
  }
}

/** Source of the current time, so ages and staleness are deterministic in tests. */
export interface Clock {
  now(): Date;
}

/** Structured logger. Implementations write to stderr only: stdout is the MCP channel. */
export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

/** Inclusive interval of ISO-8601 UTC timestamps. */
export interface DateRange {
  from: string;
  to: string;
}

/** Repository metadata known to the provider; omitted fields keep their stored value. */
export interface RepositoryDetails {
  defaultBranch?: string;
  webUrl?: string;
}

/** A synced repository, as listed by `engineering://repositories`. */
export interface RepositorySummary {
  repository: RepositoryRef;
  defaultBranch: string | null;
  webUrl: string | null;
  lastSyncedAt: string | null;
}

/**
 * Data fetched by one sync, saved in a single transaction (03-data-model §5,
 * step 4). A collection left `undefined` was not fetched (outside the scope or
 * failed in a `partial` sync): its stored rows stay untouched. A fetched
 * collection is the full set of open items, so stored open items missing from
 * it become `closed`.
 */
export interface SyncPayload {
  syncRunId: number;
  status: 'success' | 'partial';
  issues?: readonly Issue[];
  pullRequests?: readonly PullRequestDetails[];
  pipelineRuns?: readonly PipelineRun[];
  /** Computed by the domain (`buildSnapshot`); the store only persists it. */
  snapshot: RepositorySnapshot;
  apiCalls: number;
  rateLimitRemaining: number | null;
}

export interface SavedSync {
  syncRun: SyncRun;
  snapshotId: number;
}

/** Snapshots and sync runs inside a date range, both oldest first. */
export interface RepositoryHistory {
  snapshots: RepositorySnapshot[];
  syncRuns: SyncRun[];
}

/**
 * Local history (SQLite). Failures surface as `DomainError('STORAGE_ERROR')`.
 * Lifecycle of a sync: `upsertRepository` → `startSync` → fetch from the
 * provider (outside any transaction) → `saveSync`, or `failSync` on error.
 */
export interface IntelligenceStore {
  /** Idempotent. Returns the local repository id. */
  upsertRepository(repo: RepositoryRef, details?: RepositoryDetails): Promise<number>;
  /**
   * Registers a `running` sync and returns its id. Throws STORAGE_ERROR when
   * another sync of the same repository has been running for less than 10
   * minutes; an older one is marked `failed` (its process died).
   */
  startSync(repositoryId: number, scope: SyncScope): Promise<number>;
  /** Saves everything in one transaction and finishes the sync run. */
  saveSync(payload: SyncPayload): Promise<SavedSync>;
  /** Marks a running sync as `failed`. The message is sanitized before it is stored. */
  failSync(syncRunId: number, error: { code: ErrorCode; message: string }): Promise<void>;
  /** Newest first. */
  getLatestSnapshots(repo: RepositoryRef, limit: number): Promise<RepositorySnapshot[]>;
  /** At most `limit` snapshots (the most recent ones in the range). */
  getHistory(repo: RepositoryRef, range: DateRange, limit: number): Promise<RepositoryHistory>;
  /** Newest first, by start time. */
  getRecentPipelineRuns(repo: RepositoryRef, branch: string, limit: number): Promise<PipelineRun[]>;
  listRepositories(): Promise<RepositorySummary[]>;
}
