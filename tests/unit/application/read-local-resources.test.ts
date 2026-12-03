import { describe, expect, it } from 'vitest';
import { ReadLocalResources } from '../../../src/application/use-cases/read-local-resources.js';
import { aSnapshot, daysAgo, NOW } from '../../support/builders.js';
import { ALLOWED, makeDeps, NOT_ALLOWED, REPO_INPUT } from '../../support/use-case-deps.js';

describe('ReadLocalResources', () => {
  it('lists the allowlist with the last sync of each repository', async () => {
    const deps = makeDeps();
    deps.store.seedSnapshot(ALLOWED, aSnapshot());
    const [stored] = deps.store.repositories;
    if (stored !== undefined) stored.lastSyncedAt = daysAgo(1);

    const { data, metadata } = await new ReadLocalResources(deps).repositories();

    expect(data).toEqual([
      {
        provider: 'github',
        repository: 'acme/api',
        ref: 'github:acme/api',
        defaultBranch: null,
        webUrl: null,
        lastSyncedAt: daysAgo(1),
      },
      {
        provider: 'gitlab',
        repository: 'group/sub/proj',
        ref: 'gitlab:group/sub/proj',
        defaultBranch: null,
        webUrl: null,
        lastSyncedAt: null,
      },
    ]);
    expect(metadata).toEqual({ source: 'local', fetchedAt: NOW.toISOString() });
  });

  it('returns the latest snapshot as the summary, flagged stale when old', async () => {
    const deps = makeDeps({ staleAfterMinutes: 60 });
    deps.store.seedSnapshot(ALLOWED, aSnapshot({ takenAt: daysAgo(3), openIssues: 1 }));
    deps.store.seedSnapshot(ALLOWED, aSnapshot({ takenAt: daysAgo(2), openIssues: 2 }));

    const { data, metadata } = await new ReadLocalResources(deps).summary(REPO_INPUT);

    expect(data.snapshot.openIssues).toBe(2);
    expect(metadata).toMatchObject({ source: 'local', fetchedAt: daysAgo(2), stale: true });
  });

  it('returns up to 30 snapshots oldest first as metrics', async () => {
    const deps = makeDeps();
    for (let day = 35; day >= 1; day--)
      deps.store.seedSnapshot(ALLOWED, aSnapshot({ takenAt: daysAgo(day) }));

    const { data } = await new ReadLocalResources(deps).metrics(REPO_INPUT);

    expect(data.snapshots).toHaveLength(30);
    expect(data.snapshots[0]?.takenAt).toBe(daysAgo(30));
    expect(data.snapshots.at(-1)?.takenAt).toBe(daysAgo(1));
  });

  it('returns the last 20 sync runs newest first', async () => {
    const deps = makeDeps();
    for (let day = 25; day >= 1; day--)
      deps.store.seedSnapshot(ALLOWED, aSnapshot({ takenAt: daysAgo(day) }));

    const { data } = await new ReadLocalResources(deps).syncHistory(REPO_INPUT);

    expect(data.syncRuns).toHaveLength(20);
    expect(data.syncRuns[0]?.startedAt).toBe(daysAgo(1));
  });

  it('fails with NO_LOCAL_DATA before any sync and checks the allowlist', async () => {
    const deps = makeDeps();
    const resources = new ReadLocalResources(deps);

    await expect(resources.summary(REPO_INPUT)).rejects.toMatchObject({ code: 'NO_LOCAL_DATA' });
    await expect(resources.metrics(REPO_INPUT)).rejects.toMatchObject({ code: 'NO_LOCAL_DATA' });
    await expect(resources.syncHistory(REPO_INPUT)).resolves.toMatchObject({
      data: { syncRuns: [] },
    });
    await expect(resources.summary(NOT_ALLOWED)).rejects.toMatchObject({
      code: 'REPOSITORY_NOT_ALLOWED',
    });
  });

  it('publishes the policy with the effective thresholds', () => {
    const deps = makeDeps({
      thresholds: { ...makeDeps().config.thresholds, prStaleDays: 3, criticalLabels: ['sev1'] },
    });

    const { data, metadata } = new ReadLocalResources(deps).policy();

    expect(data.policyVersion).toBe('1');
    expect(data.rules.map((rule) => rule.id)).toEqual([
      'R01',
      'R02',
      'R03',
      'R04',
      'R05',
      'R06',
      'R07',
    ]);
    expect(data.rules.find((rule) => rule.id === 'R03')?.thresholds).toEqual({ prStaleDays: 3 });
    expect(data.rules.find((rule) => rule.id === 'R04')?.thresholds).toEqual({
      criticalLabels: ['sev1'],
    });
    expect(metadata.source).toBe('config');
  });
});
