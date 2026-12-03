// GitHub adapter for the CodeHostGateway port. Endpoints are fixed here; the
// repository path is validated and each segment URL-encoded (05-security §1).
// Read-only: only GET requests.
import type {
  CodeHostGateway,
  GatewayUsage,
  IssueFilter,
  Logger,
  PullRequestFilter,
  RepositoryInfo,
} from '../../../application/ports.js';
import type {
  Issue,
  Page,
  PipelineFailure,
  PipelineRun,
  PullRequest,
  PullRequestDetails,
} from '../../../domain/entities.js';
import { DomainError } from '../../../domain/errors.js';
import type { RepositoryRef } from '../../../domain/repository-ref.js';
import { HttpClient, linkNext, type FetchFn } from '../../http/http-client.js';
import {
  headSha,
  isPullRequestItem,
  mapIssues,
  mapPullRequestDetails,
  mapPullRequests,
  mapRepository,
} from './github.mapper.js';

export interface GithubGatewayOptions {
  baseUrl: string;
  token: string;
  timeoutMs: number;
  /** Exact values redacted from every text (the configured tokens). */
  secrets: readonly string[];
  fetch?: FetchFn;
  sleep?: (ms: number) => Promise<void>;
  logger?: Logger;
}

const MAX_PAGE_SIZE = 100;

const asArray = (body: unknown): unknown[] => (Array.isArray(body) ? body : []);

export class GithubGateway implements CodeHostGateway {
  readonly provider = 'github' as const;
  private readonly http: HttpClient;
  private readonly secrets: readonly string[];

  constructor(options: GithubGatewayOptions) {
    this.secrets = options.secrets;
    this.http = new HttpClient({
      baseUrl: options.baseUrl,
      token: options.token,
      providerName: 'GitHub',
      timeoutMs: options.timeoutMs,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'mcp-engineering-intelligence',
      },
      fetch: options.fetch,
      sleep: options.sleep,
      logger: options.logger,
    });
  }

  usage(): GatewayUsage {
    return this.http.usage();
  }

  async getRepository(repo: RepositoryRef): Promise<RepositoryInfo> {
    const response = await this.http.getJson(this.repoPath(repo));
    return mapRepository(response.body);
  }

  async listIssues(repo: RepositoryRef, filter: IssueFilter): Promise<Page<Issue>> {
    const page = await this.http.paginate(`${this.repoPath(repo)}/issues`, {
      query: {
        state: filter.state,
        labels: filter.labels.length > 0 ? filter.labels.join(',') : undefined,
        assignee: filter.assignee,
        since: filter.updatedSince,
        per_page: Math.min(MAX_PAGE_SIZE, filter.limit),
      },
      limit: filter.limit,
      // The issues endpoint mixes in pull requests: drop them before counting.
      items: (body) => asArray(body).filter((item) => !isPullRequestItem(item)),
      next: (_body, headers) => linkNext(headers),
    });
    return { items: mapIssues(page.items, this.secrets), hasMore: page.hasMore };
  }

  async listPullRequests(
    repo: RepositoryRef,
    filter: PullRequestFilter,
  ): Promise<Page<PullRequest>> {
    const page = await this.http.paginate(`${this.repoPath(repo)}/pulls`, {
      query: {
        state: filter.state,
        base: filter.targetBranch,
        sort: 'created',
        direction: 'desc',
        per_page: Math.min(MAX_PAGE_SIZE, filter.limit),
      },
      limit: filter.limit,
      items: asArray,
      next: (_body, headers) => linkNext(headers),
    });
    return { items: mapPullRequests(page.items, this.secrets), hasMore: page.hasMore };
  }

  async getPullRequest(repo: RepositoryRef, number: number): Promise<PullRequestDetails> {
    const base = this.repoPath(repo);
    const pull = await this.http.getJson(`${base}/pulls/${String(number)}`);
    const sha = encodeURIComponent(headSha(pull.body));
    const [reviews, checkRuns, status] = await Promise.all([
      this.http.getJson(`${base}/pulls/${String(number)}/reviews`, { per_page: MAX_PAGE_SIZE }),
      this.http.getJson(`${base}/commits/${sha}/check-runs`, { per_page: MAX_PAGE_SIZE }),
      this.http.getJson(`${base}/commits/${sha}/status`, { per_page: MAX_PAGE_SIZE }),
    ]);
    return mapPullRequestDetails(
      pull.body,
      reviews.body,
      checkRuns.body,
      status.body,
      this.secrets,
    );
  }

  // Implemented in T4.6.
  listPipelineRuns(): Promise<Page<PipelineRun>> {
    return Promise.reject(new DomainError('CAPABILITY_NOT_SUPPORTED', 'Not implemented yet.'));
  }

  getPipelineFailure(): Promise<PipelineFailure> {
    return Promise.reject(new DomainError('CAPABILITY_NOT_SUPPORTED', 'Not implemented yet.'));
  }

  /** `repos/{owner}/{repo}`. GitHub repositories have exactly two segments. */
  private repoPath(repo: RepositoryRef): string {
    const segments = repo.path.split('/');
    if (segments.length !== 2) {
      throw new DomainError('VALIDATION_ERROR', 'GitHub repositories are "owner/repo".', {
        hint: 'Use the owner/repo form, e.g. acme/widgets.',
      });
    }
    return `repos/${segments.map(encodeURIComponent).join('/')}`;
  }
}
