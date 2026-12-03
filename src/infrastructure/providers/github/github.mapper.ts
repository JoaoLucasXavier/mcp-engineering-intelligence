// GitHub REST payloads (unknown) → provider-neutral domain values
// (00-overview §4). Each payload is validated with a minimal Zod schema that
// only lists the fields read here. Third-party text goes through `sanitize`.
import { z } from 'zod';
import type { RepositoryInfo } from '../../../application/ports.js';
import type {
  ChecksSummary,
  Issue,
  PipelineRun,
  PipelineStatus,
  PullRequest,
  PullRequestDetails,
  PullRequestState,
  ReviewSummary,
} from '../../../domain/entities.js';
import { DomainError } from '../../../domain/errors.js';
import { sanitize } from '../../../domain/sanitize.js';

type Secrets = readonly string[];

const user = z.object({ login: z.string() }).nullable();

const issueSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  state: z.enum(['open', 'closed']),
  labels: z.array(z.union([z.string(), z.object({ name: z.string() })])),
  assignees: z.array(z.object({ login: z.string() })).nullish(),
  user,
  html_url: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  closed_at: z.string().nullable(),
  pull_request: z.unknown().optional(),
});

const pullSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  state: z.enum(['open', 'closed']),
  draft: z.boolean().optional(),
  merged_at: z.string().nullable(),
  user,
  head: z.object({ ref: z.string(), sha: z.string() }),
  base: z.object({ ref: z.string() }),
  html_url: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

const pullDetailSchema = pullSchema.extend({
  body: z.string().nullable(),
  additions: z.number().int(),
  deletions: z.number().int(),
  changed_files: z.number().int(),
});

const reviewsSchema = z.array(
  z.object({ user, state: z.string(), submitted_at: z.string().nullish() }),
);

const checkRunsSchema = z.object({
  check_runs: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
      html_url: z.string().nullable(),
    }),
  ),
});

const combinedStatusSchema = z.object({
  statuses: z.array(
    z.object({ context: z.string(), state: z.string(), target_url: z.string().nullable() }),
  ),
});

const runSchema = z.object({
  id: z.number().int(),
  name: z.string().nullable(),
  head_branch: z.string().nullable(),
  head_sha: z.string(),
  status: z.string().nullable(),
  conclusion: z.string().nullable(),
  html_url: z.string(),
  run_started_at: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
});

const runsSchema = z.object({ workflow_runs: z.array(runSchema) });

const jobsSchema = z.object({
  jobs: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      conclusion: z.string().nullable(),
      html_url: z.string().nullable(),
      steps: z.array(z.object({ name: z.string(), conclusion: z.string().nullable() })).optional(),
    }),
  ),
});

const repoSchema = z.object({ default_branch: z.string(), html_url: z.string() });

function parse<T>(schema: z.ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (result.success) return result.data;
  throw new DomainError('UPSTREAM_ERROR', 'GitHub returned an unexpected payload.');
}

const title = (text: string, secrets: Secrets) => sanitize(text, 'title', secrets).text;

/** Single-line identifiers (branch, label, login, check name) use the title limits. */
const short = title;

export function mapRepository(payload: unknown): RepositoryInfo {
  const repo = parse(repoSchema, payload);
  return { defaultBranch: repo.default_branch, webUrl: repo.html_url };
}

/** The issues endpoint also lists pull requests; those are dropped. */
export function mapIssues(payload: unknown, secrets: Secrets): Issue[] {
  return parse(z.array(issueSchema), payload)
    .filter((issue) => issue.pull_request === undefined)
    .map((issue) => ({
      number: issue.number,
      title: title(issue.title, secrets),
      state: issue.state,
      labels: issue.labels.map((label) =>
        short(typeof label === 'string' ? label : label.name, secrets),
      ),
      assignees: (issue.assignees ?? []).map((assignee) => assignee.login),
      author: issue.user?.login ?? null,
      url: issue.html_url,
      createdAt: issue.created_at,
      updatedAt: issue.updated_at,
      closedAt: issue.closed_at,
    }));
}

/** True when the item is a pull request, which the issues endpoint mixes in. */
export const isPullRequestItem = (item: unknown): boolean =>
  typeof item === 'object' && item !== null && 'pull_request' in item;

function toPullRequest(pull: z.infer<typeof pullSchema>, secrets: Secrets): PullRequest {
  const state: PullRequestState =
    pull.state === 'open' ? 'open' : pull.merged_at !== null ? 'merged' : 'closed';
  return {
    number: pull.number,
    title: title(pull.title, secrets),
    state,
    draft: pull.draft ?? false,
    author: pull.user?.login ?? null,
    sourceBranch: short(pull.head.ref, secrets),
    targetBranch: short(pull.base.ref, secrets),
    url: pull.html_url,
    createdAt: pull.created_at,
    updatedAt: pull.updated_at,
  };
}

export function mapPullRequests(payload: unknown, secrets: Secrets): PullRequest[] {
  return parse(z.array(pullSchema), payload).map((pull) => toPullRequest(pull, secrets));
}

/** Head commit SHA of a PR detail payload, needed to fetch its checks. */
export function headSha(payload: unknown): string {
  return parse(pullSchema, payload).head.sha;
}

const REVIEW_DECISIONS = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);

/**
 * Approval = the last decisive review of each reviewer is APPROVED and none is
 * CHANGES_REQUESTED. Comments and pending reviews do not change a decision; a
 * dismissed review clears it.
 */
export function mapReviews(payload: unknown): ReviewSummary {
  const latest = new Map<string, string>();
  const reviews = parse(reviewsSchema, payload)
    .map((review, index) => ({ ...review, index }))
    .sort(
      (a, b) => (a.submitted_at ?? '').localeCompare(b.submitted_at ?? '') || a.index - b.index,
    );
  for (const review of reviews) {
    if (review.user === null || !REVIEW_DECISIONS.has(review.state)) continue;
    latest.set(review.user.login, review.state);
  }
  const withState = (state: string) =>
    [...latest]
      .filter(([, s]) => s === state)
      .map(([login]) => login)
      .sort();
  const approvals = withState('APPROVED');
  const changesRequested = withState('CHANGES_REQUESTED');
  return {
    approved: approvals.length > 0 && changesRequested.length === 0,
    approvals,
    changesRequested,
  };
}

type Outcome = 'success' | 'failure' | 'pending';

// Check-run conclusions: neutral/skipped pass, stale waits for a re-run.
const CHECK_RUN_FAILURES = new Set([
  'failure',
  'timed_out',
  'cancelled',
  'action_required',
  'startup_failure',
]);

function checkRunOutcome(status: string, conclusion: string | null): Outcome {
  if (status !== 'completed' || conclusion === null || conclusion === 'stale') return 'pending';
  return CHECK_RUN_FAILURES.has(conclusion) ? 'failure' : 'success';
}

function statusOutcome(state: string): Outcome {
  if (state === 'success') return 'success';
  return state === 'pending' ? 'pending' : 'failure'; // failure, error
}

/**
 * Combines check runs and commit statuses: any failure → failure, else any
 * pending → pending, else success; nothing attached → none. The combined
 * `state` field is not used: GitHub reports `pending` when there are no statuses.
 */
export function mapChecks(
  checkRunsPayload: unknown,
  statusPayload: unknown,
  secrets: Secrets,
): ChecksSummary {
  const results = [
    ...parse(checkRunsSchema, checkRunsPayload).check_runs.map((run) => ({
      name: run.name,
      url: run.html_url ?? '',
      outcome: checkRunOutcome(run.status, run.conclusion),
    })),
    ...parse(combinedStatusSchema, statusPayload).statuses.map((status) => ({
      name: status.context,
      url: status.target_url ?? '',
      outcome: statusOutcome(status.state),
    })),
  ];
  const failed = results.filter((result) => result.outcome === 'failure');
  const state: ChecksSummary['state'] =
    results.length === 0
      ? 'none'
      : failed.length > 0
        ? 'failure'
        : results.some((result) => result.outcome === 'pending')
          ? 'pending'
          : 'success';
  return {
    state,
    failed: failed.map((result) => ({ name: short(result.name, secrets), url: result.url })),
    total: results.length,
  };
}

const LINKED_ISSUE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b/gi;

/** Issue numbers referenced as `closes #N`, `fixes #N` or `resolves #N` (and their variants). */
export function extractLinkedIssues(text: string): number[] {
  const numbers = new Set<number>();
  for (const match of text.matchAll(LINKED_ISSUE)) numbers.add(Number(match[1]));
  return [...numbers].sort((a, b) => a - b);
}

export function mapPullRequestDetails(
  pullPayload: unknown,
  reviewsPayload: unknown,
  checkRunsPayload: unknown,
  statusPayload: unknown,
  secrets: Secrets,
): PullRequestDetails {
  const pull = parse(pullDetailSchema, pullPayload);
  const body = pull.body ?? '';
  return {
    ...toPullRequest(pull, secrets),
    description: sanitize(body, 'description', secrets).text,
    changes: { files: pull.changed_files, additions: pull.additions, deletions: pull.deletions },
    reviews: mapReviews(reviewsPayload),
    checks: mapChecks(checkRunsPayload, statusPayload, secrets),
    linkedIssues: extractLinkedIssues(body),
  };
}

// Run conclusions without a neutral counterpart: skipped/stale runs did not
// complete their work, so they count as cancelled; neutral passes.
const RUN_CONCLUSIONS: Record<string, PipelineStatus> = {
  success: 'success',
  neutral: 'success',
  failure: 'failure',
  timed_out: 'failure',
  startup_failure: 'failure',
  action_required: 'failure',
  cancelled: 'cancelled',
  skipped: 'cancelled',
  stale: 'cancelled',
};

/** Normalized status: anything not completed (queued, waiting, in_progress…) is `in_progress`. */
export function normalizeRunStatus(
  status: string | null,
  conclusion: string | null,
): PipelineStatus {
  if (status !== 'completed' || conclusion === null) return 'in_progress';
  return RUN_CONCLUSIONS[conclusion] ?? 'failure';
}

/** GitHub API value for a normalized status filter (`status` query parameter). */
export const RUN_STATUS_QUERY: Record<PipelineStatus, string> = {
  success: 'success',
  failure: 'failure',
  in_progress: 'in_progress',
  cancelled: 'cancelled',
};

function toPipelineRun(run: z.infer<typeof runSchema>, secrets: Secrets): PipelineRun {
  const status = normalizeRunStatus(run.status, run.conclusion);
  const startedAt = run.run_started_at ?? run.created_at;
  const finished = status !== 'in_progress';
  return {
    id: String(run.id),
    name: run.name === null ? null : short(run.name, secrets),
    branch: run.head_branch === null ? null : short(run.head_branch, secrets),
    commitSha: run.head_sha,
    status,
    startedAt,
    finishedAt: finished ? run.updated_at : null,
    durationSeconds: finished
      ? Math.max(0, Math.round((Date.parse(run.updated_at) - Date.parse(startedAt)) / 1000))
      : null,
    url: run.html_url,
  };
}

export function mapPipelineRuns(payload: unknown, secrets: Secrets): PipelineRun[] {
  return parse(runsSchema, payload).workflow_runs.map((run) => toPipelineRun(run, secrets));
}

export function mapPipelineRun(payload: unknown, secrets: Secrets): PipelineRun {
  return toPipelineRun(parse(runSchema, payload), secrets);
}

export interface FailedJobRef {
  id: number;
  name: string;
  url: string;
  failedSteps: string[];
}

/** Jobs with `conclusion = failure` and the names of their failed steps. */
export function mapFailedJobs(payload: unknown, secrets: Secrets): FailedJobRef[] {
  return parse(jobsSchema, payload)
    .jobs.filter((job) => job.conclusion === 'failure')
    .map((job) => ({
      id: job.id,
      name: short(job.name, secrets),
      url: job.html_url ?? '',
      failedSteps: (job.steps ?? [])
        .filter((step) => step.conclusion === 'failure')
        .map((step) => short(step.name, secrets)),
    }));
}
