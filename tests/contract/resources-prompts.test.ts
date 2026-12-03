// 06-testing §3: resources and prompts over the protocol, on a real SQLite store.
import { describe, expect, it } from 'vitest';
import { FIXED_INSTRUCTIONS } from '../../src/mcp/prompts/common.js';
import { anIssue } from '../support/builders.js';
import { connectTestClient, REPO_ARGS } from './helpers.js';

const bodyOf = (result: { contents: object[] }): Record<string, unknown> => {
  const first = result.contents[0];
  const text = first !== undefined && 'text' in first ? String(first.text) : '{}';
  return JSON.parse(text) as Record<string, unknown>;
};

const PER_REPOSITORY = ['summary', 'metrics', 'sync-history'];

describe('resources', () => {
  it('lists static resources plus one per allowed repository and template', async () => {
    const { client, close } = await connectTestClient();

    const { resources } = await client.listResources();
    const { resourceTemplates } = await client.listResourceTemplates();

    expect(resources.map((resource) => resource.uri).sort()).toEqual(
      [
        'engineering://policies/release-readiness',
        'engineering://repositories',
        ...PER_REPOSITORY.flatMap((kind) => [
          `engineering://repository/github/acme%2Fapi/${kind}`,
          `engineering://repository/gitlab/group%2Fsub%2Fproj/${kind}`,
        ]),
      ].sort(),
    );
    expect(resources.every((resource) => resource.mimeType === 'application/json')).toBe(true);
    expect(resourceTemplates).toHaveLength(3);
    await close();
  });

  it('reads every URI after a sync, without calling the code host during reads', async () => {
    const { client, fakes, close } = await connectTestClient();
    fakes.gateway.issues = [anIssue()];
    await client.callTool({ name: 'sync_repository', arguments: REPO_ARGS });
    const callsAfterSync = fakes.gateway.calls.length;

    const repositories = bodyOf(await client.readResource({ uri: 'engineering://repositories' }));
    const policy = bodyOf(
      await client.readResource({ uri: 'engineering://policies/release-readiness' }),
    );
    const perRepository = await Promise.all(
      PER_REPOSITORY.map(async (kind) =>
        bodyOf(
          await client.readResource({ uri: `engineering://repository/github/acme%2Fapi/${kind}` }),
        ),
      ),
    );

    expect(repositories).toMatchObject({
      success: true,
      data: [
        { ref: 'github:acme/api', lastSyncedAt: '2026-11-25T12:00:00.000Z' },
        { ref: 'gitlab:group/sub/proj', lastSyncedAt: null },
      ],
    });
    expect(policy).toMatchObject({
      success: true,
      data: { policyVersion: '1' },
      metadata: { source: 'config' },
    });
    const [summary, metrics, syncHistory] = perRepository;
    expect(summary).toMatchObject({
      success: true,
      data: { snapshot: { openIssues: 1 } },
      metadata: { source: 'local', stale: false },
    });
    expect(metrics).toMatchObject({ success: true, data: { snapshots: [{ openIssues: 1 }] } });
    expect(syncHistory).toMatchObject({
      success: true,
      data: { syncRuns: [{ status: 'success', issuesCount: 1 }] },
    });
    expect(fakes.gateway.calls).toHaveLength(callsAfterSync);
    await close();
  });

  it('marks the summary stale once DATA_STALE_AFTER_MINUTES has passed', async () => {
    const { client, fakes, close } = await connectTestClient();
    await client.callTool({ name: 'sync_repository', arguments: REPO_ARGS });
    fakes.clock.advance(61 * 60_000);

    const summary = bodyOf(
      await client.readResource({ uri: 'engineering://repository/github/acme%2Fapi/summary' }),
    );

    expect(summary).toMatchObject({ metadata: { stale: true } });
    await close();
  });

  it('reads a GitLab path encoded with %2F', async () => {
    const { client, close } = await connectTestClient();

    const body = bodyOf(
      await client.readResource({
        uri: 'engineering://repository/gitlab/group%2Fsub%2Fproj/sync-history',
      }),
    );

    expect(body).toMatchObject({
      success: true,
      data: { syncRuns: [] },
      metadata: { provider: 'gitlab', repository: 'group/sub/proj' },
    });
    await close();
  });

  it('answers NO_LOCAL_DATA and REPOSITORY_NOT_ALLOWED in the error envelope', async () => {
    const { client, close } = await connectTestClient();

    const empty = bodyOf(
      await client.readResource({ uri: 'engineering://repository/github/acme%2Fapi/summary' }),
    );
    const denied = bodyOf(
      await client.readResource({ uri: 'engineering://repository/github/acme%2Fsecret/summary' }),
    );

    expect(empty).toMatchObject({
      success: false,
      error: { code: 'NO_LOCAL_DATA', hint: 'Run sync_repository first.' },
    });
    expect(denied).toMatchObject({ success: false, error: { code: 'REPOSITORY_NOT_ALLOWED' } });
    await close();
  });
});

describe('prompts', () => {
  it('lists the 4 prompts', async () => {
    const { client, close } = await connectTestClient();

    const { prompts } = await client.listPrompts();

    expect(prompts.map((prompt) => prompt.name).sort()).toEqual([
      'investigate_ci_failure',
      'prepare_release_report',
      'review_pull_request',
      'weekly_engineering_summary',
    ]);
    const report = prompts.find((prompt) => prompt.name === 'prepare_release_report');
    expect(report?.arguments?.find((arg) => arg.name === 'base_branch')?.required).toBeFalsy();
    await close();
  });

  it('gets a prompt with valid arguments', async () => {
    const { client, close } = await connectTestClient();

    const result = await client.getPrompt({
      name: 'investigate_ci_failure',
      arguments: { ...REPO_ARGS, run_id: '9104' },
    });

    expect(result.messages).toHaveLength(1);
    const content = result.messages[0]?.content;
    const text = content?.type === 'text' ? content.text : '';
    expect(text).toContain('get_pipeline_failure_summary');
    expect(text).toContain('run_id "9104"');
    for (const rule of FIXED_INSTRUCTIONS) expect(text).toContain(rule);
    await close();
  });

  it('fails when a required argument is missing', async () => {
    const { client, close } = await connectTestClient();

    await expect(
      client.getPrompt({ name: 'investigate_ci_failure', arguments: REPO_ARGS }),
    ).rejects.toThrow(/run_id/);
    await close();
  });
});
