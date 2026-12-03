// list_pipeline_runs (02-mcp-contracts §3.3): live runs with a normalized status.
import type { PipelineRun, PipelineStatus } from '../../domain/entities.js';
import type { Clock, GatewayRegistry } from '../ports.js';
import {
  anyTruncated,
  liveMetadata,
  resolveRepository,
  type RepositoryInput,
  type UseCaseConfig,
  type UseCaseResult,
} from './common.js';

export interface ListPipelineRunsInput extends RepositoryInput {
  branch?: string;
  status: PipelineStatus | 'all';
  limit: number;
}

export interface ListPipelineRunsData {
  total: number;
  items: PipelineRun[];
}

export class ListPipelineRuns {
  constructor(
    private readonly deps: { registry: GatewayRegistry; clock: Clock; config: UseCaseConfig },
  ) {}

  async execute(input: ListPipelineRunsInput): Promise<UseCaseResult<ListPipelineRunsData>> {
    const ref = resolveRepository(input, this.deps.config);
    const page = await this.deps.registry.get(ref.provider).listPipelineRuns(ref, {
      branch: input.branch,
      status: input.status,
      limit: input.limit,
    });
    const items = page.items.map((run) => ({ ...run }));
    return {
      data: { total: items.length, items },
      metadata: liveMetadata(ref, this.deps.clock.now(), {
        truncated:
          page.hasMore || anyTruncated(items.flatMap((run) => [run.name ?? '', run.branch ?? ''])),
        untrustedFields: ['items[].name', 'items[].branch'],
      }),
    };
  }
}
