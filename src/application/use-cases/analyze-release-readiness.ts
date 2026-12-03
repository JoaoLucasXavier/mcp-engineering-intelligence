// analyze_release_readiness (02-mcp-contracts §3.5): gathers live data and the
// last local snapshot, then delegates the verdict to the domain
// (`assessRelease`). No risk rule is evaluated here.
import type { Issue } from '../../domain/entities.js';
import { assessRelease, type ReleaseAssessment } from '../../domain/risk/assess-release.js';
import type { Clock, GatewayRegistry, IntelligenceStore } from '../ports.js';
import {
  liveMetadata,
  mapWithConcurrency,
  resolveRepository,
  type RepositoryInput,
  type UseCaseConfig,
  type UseCaseResult,
} from './common.js';

export interface AnalyzeReleaseReadinessInput extends RepositoryInput {
  /** Default: the repository's default branch. */
  baseBranch?: string;
}

export interface ReleaseReadinessData extends ReleaseAssessment {
  baseBranch: string;
}

/** 02-mcp-contracts §3.5: at most 50 open PRs, the most recent. */
const MAX_PULL_REQUESTS = 50;
const MAX_ISSUES_PER_LABEL = 100;
/** Extra runs so in-progress/cancelled ones do not shrink R05's window of completed runs. */
const EXTRA_RUNS = 10;
const MAX_RUNS = 50;
const DETAIL_CONCURRENCY = 5;

export class AnalyzeReleaseReadiness {
  constructor(
    private readonly deps: {
      registry: GatewayRegistry;
      store: IntelligenceStore;
      clock: Clock;
      config: UseCaseConfig;
    },
  ) {}

  async execute(input: AnalyzeReleaseReadinessInput): Promise<UseCaseResult<ReleaseReadinessData>> {
    const { config, store } = this.deps;
    const { thresholds } = config;
    const ref = resolveRepository(input, config);
    const gateway = this.deps.registry.get(ref.provider);

    const info = await gateway.getRepository(ref);
    const baseBranch = input.baseBranch ?? info.defaultBranch;

    const [prPage, issuePages, runPage, snapshots] = await Promise.all([
      gateway.listPullRequests(ref, {
        state: 'open',
        targetBranch: baseBranch,
        limit: MAX_PULL_REQUESTS,
      }),
      // Labels in a filter are ANDed, so each critical label is a separate query.
      Promise.all(
        thresholds.criticalLabels.map((label) =>
          gateway.listIssues(ref, { state: 'open', labels: [label], limit: MAX_ISSUES_PER_LABEL }),
        ),
      ),
      gateway.listPipelineRuns(ref, {
        branch: baseBranch,
        status: 'all',
        limit: Math.min(MAX_RUNS, thresholds.pipelineFailureWindow + EXTRA_RUNS),
      }),
      store.getLatestSnapshots(ref, 1),
    ]);
    const pullRequests = await mapWithConcurrency(prPage.items, DETAIL_CONCURRENCY, (pr) =>
      gateway.getPullRequest(ref, pr.number),
    );
    const issues = uniqueByNumber(issuePages.flatMap((page) => page.items));

    const now = this.deps.clock.now();
    const assessment = assessRelease({
      repository: { path: ref.path, url: info.webUrl },
      baseBranch,
      pullRequests,
      issues,
      pipelineRuns: runPage.items,
      previousSnapshot: snapshots[0] ?? null,
      thresholds,
      now,
    });
    return {
      data: { baseBranch, ...assessment },
      metadata: liveMetadata(ref, now, {
        truncated: prPage.hasMore || issuePages.some((page) => page.hasMore),
        untrustedFields: ['baseBranch', 'findings[].title', 'findings[].evidence'],
      }),
    };
  }
}

function uniqueByNumber(issues: readonly Issue[]): Issue[] {
  const byNumber = new Map<number, Issue>();
  for (const issue of issues) byNumber.set(issue.number, issue);
  return [...byNumber.values()];
}
