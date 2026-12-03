// get_pipeline_failure_summary (02-mcp-contracts §3.4): failed jobs of a run
// with a sanitized log excerpt (the gateway already applied the excerpt rule
// and redaction).
import type { PipelineStatus } from '../../domain/entities.js';
import type { Clock, GatewayRegistry } from '../ports.js';
import {
  anyTruncated,
  liveMetadata,
  resolveRepository,
  type RepositoryInput,
  type UseCaseConfig,
  type UseCaseResult,
} from './common.js';

export interface GetPipelineFailureSummaryInput extends RepositoryInput {
  runId: string;
}

export interface PipelineFailureData {
  run: {
    id: string;
    name: string | null;
    branch: string | null;
    commitSha: string | null;
    status: PipelineStatus;
    url: string;
  };
  failedJobs: { name: string; url: string; failedSteps: string[]; logExcerpt: string }[];
}

export class GetPipelineFailureSummary {
  constructor(
    private readonly deps: { registry: GatewayRegistry; clock: Clock; config: UseCaseConfig },
  ) {}

  async execute(
    input: GetPipelineFailureSummaryInput,
  ): Promise<UseCaseResult<PipelineFailureData>> {
    const ref = resolveRepository(input, this.deps.config);
    const { run, failedJobs } = await this.deps.registry
      .get(ref.provider)
      .getPipelineFailure(ref, input.runId);
    const jobs = failedJobs.map((job) => ({
      name: job.name,
      url: job.url,
      failedSteps: job.failedSteps,
      logExcerpt: job.log,
    }));
    const notes =
      run.status === 'failure'
        ? []
        : [`Run ${run.id} did not fail (status: ${run.status}); there are no failed jobs.`];
    return {
      data: {
        run: {
          id: run.id,
          name: run.name,
          branch: run.branch,
          commitSha: run.commitSha,
          status: run.status,
          url: run.url,
        },
        failedJobs: jobs,
      },
      metadata: liveMetadata(ref, this.deps.clock.now(), {
        truncated: anyTruncated(jobs.map((job) => job.logExcerpt)),
        untrustedFields: [
          'run.name',
          'run.branch',
          'failedJobs[].name',
          'failedJobs[].failedSteps',
          'failedJobs[].logExcerpt',
        ],
      }),
      notes,
    };
  }
}
