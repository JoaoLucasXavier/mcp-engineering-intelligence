// get_pull_request_details (02-mcp-contracts §3.2): one PR with its age and
// the PR risk rules (R01, R02, R03, R07) computed by the domain.
import type { PullRequestDetails } from '../../domain/entities.js';
import { ageDays, evaluatePullRequest } from '../../domain/risk/rules.js';
import type { RiskFinding } from '../../domain/risk/types.js';
import type { Clock, GatewayRegistry } from '../ports.js';
import {
  anyTruncated,
  liveMetadata,
  resolveRepository,
  type RepositoryInput,
  type UseCaseConfig,
  type UseCaseResult,
} from './common.js';

export interface GetPullRequestDetailsInput extends RepositoryInput {
  number: number;
}

export interface PullRequestDetailsData extends PullRequestDetails {
  ageDays: number;
  risks: RiskFinding[];
}

export class GetPullRequestDetails {
  constructor(
    private readonly deps: { registry: GatewayRegistry; clock: Clock; config: UseCaseConfig },
  ) {}

  async execute(input: GetPullRequestDetailsInput): Promise<UseCaseResult<PullRequestDetailsData>> {
    const ref = resolveRepository(input, this.deps.config);
    const pr = await this.deps.registry.get(ref.provider).getPullRequest(ref, input.number);
    const now = this.deps.clock.now();
    return {
      data: {
        ...pr,
        ageDays: ageDays(pr.createdAt, now),
        risks: evaluatePullRequest(pr, this.deps.config.thresholds, now),
      },
      metadata: liveMetadata(ref, now, {
        truncated: anyTruncated([pr.title, pr.description]),
        untrustedFields: [
          'title',
          'description',
          'sourceBranch',
          'targetBranch',
          'checks.failed[].name',
        ],
      }),
    };
  }
}
