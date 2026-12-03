// Shared assertions every CodeHostGateway adapter must pass (06-testing §2):
// the domain sees GitHub, GitLab and Bitbucket the same way.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { CodeHostGateway } from '../../../src/application/ports.js';
import { DomainError } from '../../../src/domain/errors.js';
import type { RepositoryRef } from '../../../src/domain/repository-ref.js';

export interface GatewayScenario {
  gateway: CodeHostGateway;
  repo: RepositoryRef;
  /** A PR/MR number the fixtures know. */
  pullRequest: number;
  /** A PR/MR number the fixtures answer with 404. */
  missingPullRequest: number;
  /** A run that failed, with at least one failed job. */
  failedRunId: string;
  /** Secrets present in the fixtures that must never come out. */
  secrets: readonly string[];
}

const isoDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'ISO date');
const pipelineStatus = z.enum(['success', 'failure', 'in_progress', 'cancelled']);

const issueSchema = z.strictObject({
  number: z.number().int().positive(),
  title: z.string(),
  state: z.enum(['open', 'closed']),
  labels: z.array(z.string()),
  assignees: z.array(z.string()),
  author: z.string().nullable(),
  url: z.url(),
  createdAt: isoDate,
  updatedAt: isoDate,
  closedAt: isoDate.nullable(),
});

const pullRequestShape = {
  number: z.number().int().positive(),
  title: z.string(),
  state: z.enum(['open', 'closed', 'merged']),
  draft: z.boolean(),
  author: z.string().nullable(),
  sourceBranch: z.string(),
  targetBranch: z.string(),
  url: z.url(),
  createdAt: isoDate,
  updatedAt: isoDate,
};
const pullRequestSchema = z.strictObject(pullRequestShape);

const pullRequestDetailsSchema = z.strictObject({
  ...pullRequestShape,
  description: z.string().max(2000),
  changes: z.strictObject({
    files: z.number().int().nonnegative(),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
  }),
  reviews: z.strictObject({
    approved: z.boolean(),
    approvals: z.array(z.string()),
    changesRequested: z.array(z.string()),
  }),
  checks: z.strictObject({
    state: z.enum(['success', 'failure', 'pending', 'none']),
    failed: z.array(z.strictObject({ name: z.string(), url: z.string() })),
    total: z.number().int().nonnegative(),
  }),
  linkedIssues: z.array(z.number().int().positive()),
});

const pipelineRunSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().nullable(),
  branch: z.string().nullable(),
  commitSha: z.string().nullable(),
  status: pipelineStatus,
  startedAt: isoDate.nullable(),
  finishedAt: isoDate.nullable(),
  durationSeconds: z.number().int().nonnegative().nullable(),
  url: z.url(),
});

const pipelineFailureSchema = z.strictObject({
  run: pipelineRunSchema,
  failedJobs: z.array(
    z.strictObject({
      name: z.string(),
      url: z.string(),
      failedSteps: z.array(z.string()),
      log: z.string().max(4000),
    }),
  ),
});

// Same families sanitize redacts (05-security §3).
const SECRET_PATTERN =
  /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|glpat-|xox[baprs]-|AKIA[0-9A-Z]{16}|PRIVATE KEY-----/;
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F؜‎‏‪-‮⁦-⁩]/;

function expectSanitized(texts: readonly string[], secrets: readonly string[]): void {
  for (const text of texts) {
    expect(text).not.toMatch(SECRET_PATTERN);
    expect(text).not.toMatch(UNSAFE_CHARS);
    for (const secret of secrets) expect(text).not.toContain(secret);
  }
}

async function rejection(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error('expected a DomainError');
}

export function runGatewayContract(name: string, makeScenario: () => GatewayScenario): void {
  describe(`${name} gateway contract`, () => {
    it('returns valid issues within the limit', async () => {
      const { gateway, repo, secrets } = makeScenario();

      const page = await gateway.listIssues(repo, { state: 'all', labels: [], limit: 100 });
      const limited = await gateway.listIssues(repo, { state: 'all', labels: [], limit: 1 });

      expect(page.items.length).toBeGreaterThan(1);
      for (const issue of page.items) {
        issueSchema.parse(issue);
        expect(issue.title.length).toBeLessThanOrEqual(200);
      }
      expectSanitized(
        page.items.flatMap((issue) => [issue.title, ...issue.labels]),
        secrets,
      );
      expect(limited.items).toHaveLength(1);
      expect(limited.hasMore).toBe(true);
    });

    it('returns valid pull requests within the limit', async () => {
      const { gateway, repo, secrets } = makeScenario();

      const page = await gateway.listPullRequests(repo, { state: 'all', limit: 100 });
      const limited = await gateway.listPullRequests(repo, { state: 'all', limit: 1 });

      expect(page.items.length).toBeGreaterThan(1);
      for (const pr of page.items) pullRequestSchema.parse(pr);
      expectSanitized(
        page.items.flatMap((pr) => [pr.title, pr.sourceBranch, pr.targetBranch]),
        secrets,
      );
      expect(limited.items).toHaveLength(1);
      expect(limited.hasMore).toBe(true);
    });

    it('returns valid, sanitized pull request details', async () => {
      const { gateway, repo, pullRequest, secrets } = makeScenario();

      const details = await gateway.getPullRequest(repo, pullRequest);

      pullRequestDetailsSchema.parse(details);
      expect(details.number).toBe(pullRequest);
      expectSanitized([details.title, details.description], secrets);
    });

    it('throws NOT_FOUND for a pull request that does not exist', async () => {
      const { gateway, repo, missingPullRequest } = makeScenario();

      const error = await rejection(gateway.getPullRequest(repo, missingPullRequest));

      expect(error.code).toBe('NOT_FOUND');
      expect(error.retryable).toBe(false);
    });

    it('returns pipeline runs with a normalized status within the limit', async () => {
      const { gateway, repo, secrets } = makeScenario();

      const page = await gateway.listPipelineRuns(repo, { status: 'all', limit: 50 });
      const limited = await gateway.listPipelineRuns(repo, { status: 'all', limit: 1 });

      expect(page.items.length).toBeGreaterThan(1);
      for (const run of page.items) pipelineRunSchema.parse(run);
      expectSanitized(
        page.items.flatMap((run) => [run.name ?? '', run.branch ?? '']),
        secrets,
      );
      expect(limited.items).toHaveLength(1);
      expect(limited.hasMore).toBe(true);
    });

    it('summarizes a failed run with sanitized log excerpts', async () => {
      const { gateway, repo, failedRunId, secrets } = makeScenario();

      const failure = await gateway.getPipelineFailure(repo, failedRunId);

      pipelineFailureSchema.parse(failure);
      expect(failure.run.status).toBe('failure');
      expect(failure.failedJobs.length).toBeGreaterThan(0);
      for (const job of failure.failedJobs) {
        expect(job.log.split('\n').length).toBeLessThanOrEqual(60);
      }
      expectSanitized(
        failure.failedJobs.flatMap((job) => [job.name, job.log, ...job.failedSteps]),
        secrets,
      );
    });

    it('reports the default branch and counts API calls', async () => {
      const { gateway, repo } = makeScenario();
      const before = gateway.usage().apiCalls;

      const info = await gateway.getRepository(repo);

      expect(info.defaultBranch.length).toBeGreaterThan(0);
      z.url().parse(info.webUrl);
      expect(gateway.usage().apiCalls).toBeGreaterThan(before);
    });
  });
}
