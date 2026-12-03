// search_issues (02-mcp-contracts §3.1): live issues of an allowed repository.
import type { IssueState } from '../../domain/entities.js';
import type { Clock, GatewayRegistry } from '../ports.js';
import {
  anyTruncated,
  liveMetadata,
  resolveRepository,
  type RepositoryInput,
  type UseCaseConfig,
  type UseCaseResult,
} from './common.js';

export interface SearchIssuesInput extends RepositoryInput {
  state: IssueState | 'all';
  labels: string[];
  assignee?: string;
  limit: number;
}

export interface IssueItem {
  number: number;
  title: string;
  state: IssueState;
  labels: string[];
  assignees: string[];
  author: string | null;
  createdAt: string;
  updatedAt: string;
  url: string;
}

export interface SearchIssuesData {
  /** Items returned; `metadata.truncated` says whether there are more. */
  total: number;
  items: IssueItem[];
}

export class SearchIssues {
  constructor(
    private readonly deps: { registry: GatewayRegistry; clock: Clock; config: UseCaseConfig },
  ) {}

  async execute(input: SearchIssuesInput): Promise<UseCaseResult<SearchIssuesData>> {
    const ref = resolveRepository(input, this.deps.config);
    const page = await this.deps.registry.get(ref.provider).listIssues(ref, {
      state: input.state,
      labels: input.labels,
      assignee: input.assignee,
      limit: input.limit,
    });
    const items = page.items.map((issue) => ({
      number: issue.number,
      title: issue.title,
      state: issue.state,
      labels: issue.labels,
      assignees: issue.assignees,
      author: issue.author,
      createdAt: issue.createdAt,
      updatedAt: issue.updatedAt,
      url: issue.url,
    }));
    return {
      data: { total: items.length, items },
      metadata: liveMetadata(ref, this.deps.clock.now(), {
        truncated: page.hasMore || anyTruncated(items.map((item) => item.title)),
        untrustedFields: ['items[].title', 'items[].labels'],
      }),
    };
  }
}
