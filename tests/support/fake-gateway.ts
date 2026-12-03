// In-memory CodeHostGateway for application and contract tests. Tests program
// the data it serves and the error each method throws; every call is recorded.
import type {
  CodeHostGateway,
  GatewayUsage,
  IssueFilter,
  PipelineFilter,
  PullRequestFilter,
  RepositoryInfo,
} from '../../src/application/ports.js';
import type {
  Issue,
  Page,
  PipelineFailure,
  PipelineRun,
  Provider,
  PullRequest,
  PullRequestDetails,
} from '../../src/domain/entities.js';
import { DomainError } from '../../src/domain/errors.js';
import type { RepositoryRef } from '../../src/domain/repository-ref.js';

export type GatewayMethod =
  | 'listIssues'
  | 'listPullRequests'
  | 'getPullRequest'
  | 'listPipelineRuns'
  | 'getPipelineFailure'
  | 'getRepository';

export interface GatewayCall {
  method: GatewayMethod;
  repo: RepositoryRef;
  arg?: unknown;
}

const page = <T>(items: readonly T[], limit: number): Page<T> => ({
  items: items.slice(0, limit),
  hasMore: items.length > limit,
});

const toSummary = (pr: PullRequestDetails): PullRequest => ({
  number: pr.number,
  title: pr.title,
  state: pr.state,
  draft: pr.draft,
  author: pr.author,
  sourceBranch: pr.sourceBranch,
  targetBranch: pr.targetBranch,
  url: pr.url,
  createdAt: pr.createdAt,
  updatedAt: pr.updatedAt,
});

export class FakeGateway implements CodeHostGateway {
  issues: Issue[] = [];
  pullRequests: PullRequestDetails[] = [];
  pipelineRuns: PipelineRun[] = [];
  /** Keyed by run id. */
  failures = new Map<string, PipelineFailure>();
  repository: RepositoryInfo = { defaultBranch: 'main', webUrl: 'https://example.test/acme/api' };
  rateLimitRemaining: number | null = 4999;
  readonly calls: GatewayCall[] = [];
  private readonly errors = new Map<GatewayMethod, Error>();

  constructor(readonly provider: Provider = 'github') {}

  /** Makes every later call of `method` throw `error`. */
  failWith(method: GatewayMethod, error: Error): this {
    this.errors.set(method, error);
    return this;
  }

  callsTo(method: GatewayMethod): GatewayCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  usage(): GatewayUsage {
    return { apiCalls: this.calls.length, rateLimitRemaining: this.rateLimitRemaining };
  }

  getRepository(repo: RepositoryRef): Promise<RepositoryInfo> {
    return this.answer('getRepository', repo, undefined, () => this.repository);
  }

  listIssues(repo: RepositoryRef, filter: IssueFilter): Promise<Page<Issue>> {
    return this.answer('listIssues', repo, filter, () => {
      const matching = this.issues.filter(
        (issue) =>
          (filter.state === 'all' || issue.state === filter.state) &&
          filter.labels.every((label) => issue.labels.includes(label)) &&
          (filter.assignee === undefined ||
            (filter.assignee === 'none'
              ? issue.assignees.length === 0
              : issue.assignees.includes(filter.assignee))) &&
          (filter.updatedSince === undefined || issue.updatedAt >= filter.updatedSince),
      );
      return page(matching, filter.limit);
    });
  }

  listPullRequests(repo: RepositoryRef, filter: PullRequestFilter): Promise<Page<PullRequest>> {
    return this.answer('listPullRequests', repo, filter, () => {
      const matching = this.pullRequests.filter(
        (pr) =>
          (filter.state === 'all' ||
            (filter.state === 'open' ? pr.state === 'open' : pr.state !== 'open')) &&
          (filter.targetBranch === undefined || pr.targetBranch === filter.targetBranch),
      );
      return page(matching.map(toSummary), filter.limit);
    });
  }

  getPullRequest(repo: RepositoryRef, number: number): Promise<PullRequestDetails> {
    return this.answer('getPullRequest', repo, number, () => {
      const pr = this.pullRequests.find((candidate) => candidate.number === number);
      if (pr === undefined) throw new DomainError('NOT_FOUND', 'Pull request not found.');
      return pr;
    });
  }

  listPipelineRuns(repo: RepositoryRef, filter: PipelineFilter): Promise<Page<PipelineRun>> {
    return this.answer('listPipelineRuns', repo, filter, () => {
      const matching = this.pipelineRuns.filter(
        (run) =>
          (filter.branch === undefined || run.branch === filter.branch) &&
          (filter.status === 'all' || run.status === filter.status),
      );
      return page(matching, filter.limit);
    });
  }

  getPipelineFailure(repo: RepositoryRef, runId: string): Promise<PipelineFailure> {
    return this.answer('getPipelineFailure', repo, runId, () => {
      const failure = this.failures.get(runId);
      if (failure !== undefined) return failure;
      const run = this.pipelineRuns.find((candidate) => candidate.id === runId);
      if (run === undefined) throw new DomainError('NOT_FOUND', 'Pipeline run not found.');
      return { run, failedJobs: [] };
    });
  }

  private answer<T>(
    method: GatewayMethod,
    repo: RepositoryRef,
    arg: unknown,
    produce: () => T,
  ): Promise<T> {
    this.calls.push({ method, repo, arg });
    const error = this.errors.get(method);
    if (error !== undefined) return Promise.reject(error);
    // The executor turns a throw inside `produce` into a rejection.
    return new Promise((resolve) => {
      resolve(produce());
    });
  }
}
