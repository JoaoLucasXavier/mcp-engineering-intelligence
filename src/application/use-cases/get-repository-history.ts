// get_repository_history (02-mcp-contracts §3.7): snapshots and sync runs
// saved locally. Reads only SQLite, never the provider.
import type { SnapshotDiff, SyncStatus } from '../../domain/entities.js';
import { DomainError } from '../../domain/errors.js';
import { diffSnapshots } from '../../domain/snapshot.js';
import type { Clock, IntelligenceStore } from '../ports.js';
import {
  localMetadata,
  resolveRepository,
  type RepositoryInput,
  type UseCaseConfig,
  type UseCaseResult,
} from './common.js';

export interface GetRepositoryHistoryInput extends RepositoryInput {
  /** ISO date or date-time; default: 30 days before now. */
  fromDate?: string;
  /** ISO date or date-time; default: now. A date alone means the end of that day. */
  toDate?: string;
  limit: number;
}

export interface RepositoryHistoryData {
  snapshots: {
    takenAt: string;
    openIssues: number;
    criticalUnassignedIssues: number;
    openPullRequests: number;
    failedRunsLast50: number;
    medianPrAgeDays: number | null;
  }[];
  diff: SnapshotDiff | null;
  syncRuns: { id: number; startedAt: string; status: SyncStatus; durationMs: number | null }[];
}

const DAY_MS = 86_400_000;
const DEFAULT_RANGE_DAYS = 30;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value: string, field: string, endOfDay: boolean): Date {
  const iso = DATE_ONLY.test(value)
    ? `${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`
    : value;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new DomainError('VALIDATION_ERROR', `Invalid ${field}.`, {
      hint: `Use an ISO-8601 date, e.g. 2026-11-01 or 2026-11-01T12:00:00Z (field: ${field}).`,
    });
  }
  return date;
}

export class GetRepositoryHistory {
  constructor(
    private readonly deps: { store: IntelligenceStore; clock: Clock; config: UseCaseConfig },
  ) {}

  async execute(input: GetRepositoryHistoryInput): Promise<UseCaseResult<RepositoryHistoryData>> {
    const ref = resolveRepository(input, this.deps.config);
    const now = this.deps.clock.now();
    const to = input.toDate === undefined ? now : parseDate(input.toDate, 'to_date', true);
    const from =
      input.fromDate === undefined
        ? new Date(now.getTime() - DEFAULT_RANGE_DAYS * DAY_MS)
        : parseDate(input.fromDate, 'from_date', false);
    if (from > to) {
      throw new DomainError('VALIDATION_ERROR', 'from_date is after to_date.', {
        hint: 'Use a from_date earlier than to_date.',
      });
    }

    const history = await this.deps.store.getHistory(
      ref,
      { from: from.toISOString(), to: to.toISOString() },
      input.limit,
    );
    const latest = history.snapshots.at(-1);
    if (latest === undefined) {
      throw new DomainError('NO_LOCAL_DATA', 'No local snapshots in this period.', {
        hint: 'Run sync_repository first, or widen from_date/to_date.',
      });
    }
    const previous = history.snapshots.at(-2);

    return {
      data: {
        snapshots: history.snapshots.map((snapshot) => ({
          takenAt: snapshot.takenAt,
          openIssues: snapshot.openIssues,
          criticalUnassignedIssues: snapshot.criticalUnassignedIssues,
          openPullRequests: snapshot.openPullRequests,
          failedRunsLast50: snapshot.failedRunsLast50,
          medianPrAgeDays: snapshot.medianPrAgeDays,
        })),
        diff: previous === undefined ? null : diffSnapshots(previous, latest),
        syncRuns: history.syncRuns.map((run) => ({
          id: run.id,
          startedAt: run.startedAt,
          status: run.status,
          durationMs: run.durationMs,
        })),
      },
      metadata: localMetadata(ref, latest.takenAt, now, this.deps.config.staleAfterMinutes),
    };
  }
}
