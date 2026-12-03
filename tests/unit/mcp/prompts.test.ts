import { describe, expect, it } from 'vitest';
import { FIXED_INSTRUCTIONS } from '../../../src/mcp/prompts/common.js';
import { connectClient } from '../../support/mcp-client.js';
import { MemoryLogger } from '../../support/memory-logger.js';
import { makeDeps } from '../../support/use-case-deps.js';

async function setup() {
  const deps = { ...makeDeps(), logger: new MemoryLogger() };
  return { ...deps, ...(await connectClient(deps)) };
}

const repo = { provider: 'github', repository: 'acme/api' };

const cases = [
  [
    'review_pull_request',
    { ...repo, number: '42' },
    ['get_pull_request_details', 'get_pipeline_failure_summary'],
  ],
  [
    'investigate_ci_failure',
    { ...repo, run_id: '9104' },
    ['get_pipeline_failure_summary', 'list_pipeline_runs'],
  ],
  [
    'prepare_release_report',
    { ...repo, base_branch: 'main' },
    ['analyze_release_readiness', 'get_repository_history'],
  ],
  [
    'weekly_engineering_summary',
    repo,
    ['sync_repository', 'get_repository_history', 'list_pipeline_runs'],
  ],
] as const;

describe('prompts', () => {
  it('lists the four prompts with their arguments', async () => {
    const { client, close } = await setup();

    const { prompts } = await client.listPrompts();

    expect(prompts.map((prompt) => prompt.name).sort()).toEqual([
      'investigate_ci_failure',
      'prepare_release_report',
      'review_pull_request',
      'weekly_engineering_summary',
    ]);
    const review = prompts.find((prompt) => prompt.name === 'review_pull_request');
    expect(review?.arguments?.map((arg) => [arg.name, arg.required])).toEqual([
      ['provider', true],
      ['repository', true],
      ['number', true],
    ]);
    await close();
  });

  it.each(cases)(
    '%s names its tools in order and carries the fixed rules',
    async (name, args, tools) => {
      const { client, gateway, close } = await setup();

      const result = await client.getPrompt({ name, arguments: args });

      const message = result.messages[0];
      const text = message?.content.type === 'text' ? message.content.text : '';
      const positions = tools.map((tool) => text.indexOf(tool));
      expect(positions.every((position) => position >= 0)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      for (const rule of FIXED_INSTRUCTIONS) expect(text).toContain(rule);
      expect(text).toContain('acme/api');
      // Prompts never run anything.
      expect(gateway.calls).toHaveLength(0);
      await close();
    },
  );

  it('rejects a missing or invalid argument', async () => {
    const { client, close } = await setup();

    await expect(
      client.getPrompt({ name: 'review_pull_request', arguments: repo }),
    ).rejects.toThrow();
    await expect(
      client.getPrompt({ name: 'review_pull_request', arguments: { ...repo, number: 'abc' } }),
    ).rejects.toThrow();
    await close();
  });
});
