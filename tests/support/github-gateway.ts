// GitHub gateway wired to the fixtures through a fake fetch (no network).
import { createRepositoryRef } from '../../src/domain/repository-ref.js';
import { GithubGateway } from '../../src/infrastructure/providers/github/github.gateway.js';
import { fixtureFetch, type Route } from './fixture-fetch.js';

export const REPO = createRepositoryRef('github', 'acme/widgets');
export const API = '/repos/acme/widgets';
export const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
export const TOKEN = 'ghp_CONFIGUREDtokenCONFIGUREDtoken0001';

export const GITHUB_ROUTES: Record<string, Route> = {
  [API]: 'github/repo.json',
  [`${API}/issues`]: 'github/issues.json',
  [`${API}/pulls`]: 'github/pulls.json',
  [`${API}/pulls/42`]: 'github/pull-42.json',
  [`${API}/pulls/42/reviews`]: 'github/pull-42-reviews.json',
  [`${API}/commits/${SHA}/check-runs`]: 'github/check-runs.json',
  [`${API}/commits/${SHA}/status`]: 'github/commit-status.json',
  [`${API}/actions/runs`]: 'github/workflow-runs.json',
  [`${API}/actions/runs/9104`]: 'github/run-9104.json',
  [`${API}/actions/runs/9103`]: 'github/run-9103.json',
  [`${API}/actions/runs/9104/jobs`]: 'github/run-9104-jobs.json',
  [`${API}/actions/jobs/70002/logs`]: 'github/job-70002.log',
};

/** The fake token written in the job log fixture. */
export const LOG_FIXTURE_TOKEN = 'ghp_FAKEfakeFAKEfakeFAKEfakeFAKEfake0003';

export function makeGithubGateway(routes: Record<string, Route> = GITHUB_ROUTES) {
  const fake = fixtureFetch(routes);
  const gateway = new GithubGateway({
    baseUrl: 'https://api.github.test',
    token: TOKEN,
    timeoutMs: 1000,
    secrets: [TOKEN],
    fetch: fake.fetch,
    sleep: () => Promise.resolve(),
  });
  return { gateway, requests: fake.requests };
}
