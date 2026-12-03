import { describe, expect, it } from 'vitest';
import { GetRepositoryHistory } from '../../../src/application/use-cases/get-repository-history.js';
import { DomainError } from '../../../src/domain/errors.js';
import { aSnapshot, daysAgo, NOW } from '../../support/builders.js';
import { ALLOWED, makeDeps, NOT_ALLOWED, REPO_INPUT } from '../../support/use-case-deps.js';

const input = { ...REPO_INPUT, limit: 30 };
const MINUTE = 60_000;

describe('GetRepositoryHistory', () => {
  it('returns snapshots, the diff between the last two and the sync runs', async () => {
    const deps = makeDeps();
    deps.store.seedSnapshot(ALLOWED, aSnapshot({ takenAt: daysAgo(2), openPullRequests: 12 }));
    deps.store.seedSnapshot(
      ALLOWED,
      aSnapshot({ takenAt: daysAgo(0, 10 * MINUTE), openPullRequests: 15 }),
    );

    const { data, metadata } = await new GetRepositoryHistory(deps).execute(input);

    expect(data.snapshots).toHaveLength(2);
    expect(data.snapshots[1]).toEqual({
      takenAt: daysAgo(0, 10 * MINUTE),
      openIssues: 10,
      criticalUnassignedIssues: 0,
      openPullRequests: 15,
      failedRunsLast50: 3,
      medianPrAgeDays: 2,
    });
    expect(data.diff).toEqual({
      from: daysAgo(2),
      to: daysAgo(0, 10 * MINUTE),
      changes: [{ metric: 'openPullRequests', before: 12, after: 15, delta: 3 }],
    });
    expect(data.syncRuns).toEqual([
      { id: 1, startedAt: daysAgo(2), status: 'success', durationMs: 1000 },
      { id: 2, startedAt: daysAgo(0, 10 * MINUTE), status: 'success', durationMs: 1000 },
    ]);
    expect(metadata).toEqual({
      provider: 'github',
      repository: 'acme/api',
      source: 'local',
      fetchedAt: daysAgo(0, 10 * MINUTE),
      stale: false,
      truncated: false,
      untrustedFields: [],
    });
  });

  it('defaults to the last 30 days until now', async () => {
    const deps = makeDeps();
    deps.store.seedSnapshot(ALLOWED, aSnapshot({ takenAt: daysAgo(31) }));
    deps.store.seedSnapshot(ALLOWED, aSnapshot({ takenAt: daysAgo(29) }));

    const { data } = await new GetRepositoryHistory(deps).execute(input);

    expect(data.snapshots.map((snapshot) => snapshot.takenAt)).toEqual([daysAgo(29)]);
    expect(data.diff).toBeNull();
  });

  it('treats date-only bounds as whole days and applies the limit', async () => {
    const deps = makeDeps();
    for (const takenAt of [
      '2026-11-01T00:00:00.000Z',
      '2026-11-02T10:00:00.000Z',
      '2026-11-03T23:59:59.000Z',
      '2026-11-04T00:00:00.000Z',
    ]) {
      deps.store.seedSnapshot(ALLOWED, aSnapshot({ takenAt }));
    }

    const all = await new GetRepositoryHistory(deps).execute({
      ...input,
      fromDate: '2026-11-01',
      toDate: '2026-11-03',
    });
    const limited = await new GetRepositoryHistory(deps).execute({
      ...input,
      fromDate: '2026-11-01',
      toDate: '2026-11-03',
      limit: 1,
    });

    expect(all.data.snapshots.map((s) => s.takenAt)).toEqual([
      '2026-11-01T00:00:00.000Z',
      '2026-11-02T10:00:00.000Z',
      '2026-11-03T23:59:59.000Z',
    ]);
    expect(limited.data.snapshots.map((s) => s.takenAt)).toEqual(['2026-11-03T23:59:59.000Z']);
  });

  it('marks data older than DATA_STALE_AFTER_MINUTES as stale', async () => {
    const deps = makeDeps({ staleAfterMinutes: 60 });
    deps.store.seedSnapshot(
      ALLOWED,
      aSnapshot({ takenAt: new Date(NOW.getTime() - 61 * MINUTE).toISOString() }),
    );

    const { metadata } = await new GetRepositoryHistory(deps).execute(input);

    expect(metadata.stale).toBe(true);
  });

  it('throws NO_LOCAL_DATA without snapshots in the period', async () => {
    const deps = makeDeps();

    const promise = new GetRepositoryHistory(deps).execute(input);

    await expect(promise).rejects.toBeInstanceOf(DomainError);
    await expect(promise).rejects.toMatchObject({
      code: 'NO_LOCAL_DATA',
      hint: expect.stringContaining('sync_repository') as unknown,
    });
  });

  it('rejects invalid or inverted dates with VALIDATION_ERROR', async () => {
    const deps = makeDeps();
    const useCase = new GetRepositoryHistory(deps);

    await expect(useCase.execute({ ...input, fromDate: 'yesterday' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(
      useCase.execute({ ...input, fromDate: '2026-11-10', toDate: '2026-11-01' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('rejects a repository outside the allowlist without reading the store', async () => {
    const deps = makeDeps();

    await expect(
      new GetRepositoryHistory(deps).execute({ ...input, ...NOT_ALLOWED }),
    ).rejects.toMatchObject({ code: 'REPOSITORY_NOT_ALLOWED' });
    expect(deps.store.calls).toHaveLength(0);
  });
});
