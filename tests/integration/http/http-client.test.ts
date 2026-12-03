import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import {
  bodyNext,
  HttpClient,
  linkNext,
  type FetchFn,
  type HttpClientOptions,
} from '../../../src/infrastructure/http/http-client.js';

const TOKEN = 'ghp_FAKEtokenFAKEtokenFAKEtoken123456';
const BASE = 'https://api.example.test';

type Reply = Response | Error | ((url: string, init: RequestInit) => Response | Promise<Response>);

interface Recorded {
  url: string;
  init: RequestInit;
}

/** Answers each request with the next reply in the list; records what was sent. */
function scriptedFetch(replies: Reply[]): { fetch: FetchFn; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const fetch: FetchFn = async (url, init) => {
    calls.push({ url, init });
    const reply = replies.shift();
    if (reply === undefined) throw new Error(`unexpected request ${url}`);
    if (reply instanceof Error) throw reply;
    return typeof reply === 'function' ? reply(url, init) : reply;
  };
  return { fetch, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

function makeClient(replies: Reply[], overrides: Partial<HttpClientOptions> = {}) {
  const scripted = scriptedFetch(replies);
  const sleeps: number[] = [];
  const client = new HttpClient({
    baseUrl: BASE,
    token: TOKEN,
    providerName: 'GitHub',
    timeoutMs: 1000,
    headers: { Accept: 'application/json' },
    fetch: scripted.fetch,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    random: () => 0.5,
    ...overrides,
  });
  return { client, calls: scripted.calls, sleeps };
}

async function domainError(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error('expected a DomainError');
}

describe('HttpClient requests', () => {
  it('sends GET with the bearer token, default headers and the query string', async () => {
    const { client, calls } = makeClient([json({ ok: true })]);

    const response = await client.getJson('/repos/a/b/issues', { state: 'open', skip: undefined });

    expect(response.body).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BASE}/repos/a/b/issues?state=open`);
    expect(calls[0]?.init.method).toBe('GET');
    expect(calls[0]?.init.headers).toEqual({
      Accept: 'application/json',
      Authorization: `Bearer ${TOKEN}`,
    });
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps a base URL path prefix (e.g. /api/v4)', async () => {
    const { client, calls } = makeClient([json([])], { baseUrl: 'https://gitlab.test/api/v4' });

    await client.getJson('projects/g%2Fp/issues');

    expect(calls[0]?.url).toBe('https://gitlab.test/api/v4/projects/g%2Fp/issues');
  });

  it('reads text bodies', async () => {
    const { client } = makeClient([new Response('line 1\nline 2')]);

    await expect(client.getText('/logs')).resolves.toBe('line 1\nline 2');
  });

  it('maps an unreadable JSON body to UPSTREAM_ERROR', async () => {
    const { client } = makeClient([new Response('<html>')]);

    expect((await domainError(client.getJson('/x'))).code).toBe('UPSTREAM_ERROR');
  });
});

describe('HttpClient errors', () => {
  it.each([
    [401, 'AUTH_ERROR'],
    [403, 'AUTH_ERROR'],
    [404, 'NOT_FOUND'],
    [422, 'UPSTREAM_ERROR'],
  ] as const)('maps %i to %s without retrying', async (status, code) => {
    const { client, calls } = makeClient([json({ message: 'nope' }, status)]);

    const error = await domainError(client.getJson('/x'));

    expect(error.code).toBe(code);
    expect(error.retryable).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('maps a timeout to TIMEOUT', async () => {
    const timeout = new DOMException('The operation timed out.', 'TimeoutError');
    const { client, calls } = makeClient([timeout]);

    const error = await domainError(client.getJson('/x'));

    expect(error.code).toBe('TIMEOUT');
    expect(error.retryable).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('aborts a real request after timeoutMs', async () => {
    const hanging: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      });
    const client = new HttpClient({
      baseUrl: BASE,
      token: TOKEN,
      providerName: 'GitHub',
      timeoutMs: 20,
      fetch: hanging,
    });

    expect((await domainError(client.getJson('/x'))).code).toBe('TIMEOUT');
  });

  it('maps 403 with an exhausted rate limit to RATE_LIMITED with the reset time', async () => {
    const reset = Date.parse('2026-11-25T20:15:00Z') / 1000;
    const { client } = makeClient([
      json({}, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }),
    ]);

    const error = await domainError(client.getJson('/x'));

    expect(error.code).toBe('RATE_LIMITED');
    expect(error.retryable).toBe(true);
    expect(error.hint).toBe("Retry after 2026-11-25T20:15:00.000Z or reduce 'limit'.");
  });

  it('maps 429 with a long Retry-After to RATE_LIMITED without retrying', async () => {
    const { client, calls } = makeClient([json({}, 429, { 'retry-after': '60' })]);

    const error = await domainError(client.getJson('/x'));

    expect(error.code).toBe('RATE_LIMITED');
    expect(error.hint).toMatch(/^Retry after .* or reduce 'limit'\.$/);
    expect(calls).toHaveLength(1);
  });

  it('retries a 429 with a short Retry-After, waiting the advised time', async () => {
    const { client, calls, sleeps } = makeClient([
      json({}, 429, { 'retry-after': '3' }),
      json({ ok: true }),
    ]);

    await expect(client.getJson('/x')).resolves.toMatchObject({ body: { ok: true } });
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([3000]);
  });

  it('retries 5xx at most twice with exponential backoff and jitter', async () => {
    const { client, calls, sleeps } = makeClient([json({}, 502), json({}, 503), json({}, 500)]);

    const error = await domainError(client.getJson('/x'));

    expect(error.code).toBe('UPSTREAM_ERROR');
    expect(error.retryable).toBe(true);
    expect(calls).toHaveLength(3);
    // base 500ms × 2^attempt, plus jitter random(0.5) × that base.
    expect(sleeps).toEqual([750, 1500]);
  });

  it('recovers when a retry succeeds after a network error', async () => {
    const { client, calls } = makeClient([new TypeError('fetch failed'), json({ ok: true })]);

    await expect(client.getJson('/x')).resolves.toMatchObject({ body: { ok: true } });
    expect(calls).toHaveLength(2);
  });

  it('maps a persistent network error to UPSTREAM_ERROR', async () => {
    const network = () => new TypeError('getaddrinfo ENOTFOUND');
    const { client } = makeClient([network(), network(), network()]);

    expect((await domainError(client.getJson('/x'))).code).toBe('UPSTREAM_ERROR');
  });

  it('never leaks the token, headers or URL into error messages or hints', async () => {
    const statuses = [401, 403, 404, 422, 429, 500, 500, 500];
    const replies: Reply[] = statuses.map((status) =>
      json({ message: `echo ${TOKEN}` }, status, { 'x-echo': TOKEN }),
    );
    replies.push(new TypeError(`connect failed Authorization: Bearer ${TOKEN}`));
    replies.push(new TypeError(`connect failed Authorization: Bearer ${TOKEN}`));
    replies.push(new TypeError(`connect failed Authorization: Bearer ${TOKEN}`));
    const { client } = makeClient(replies);

    const errors: DomainError[] = [];
    for (let i = 0; i < 6; i++) errors.push(await domainError(client.getJson('/x?secret=1')));

    expect(errors.map((e) => e.code)).toEqual([
      'AUTH_ERROR',
      'AUTH_ERROR',
      'NOT_FOUND',
      'UPSTREAM_ERROR',
      'RATE_LIMITED',
      'UPSTREAM_ERROR',
    ]);
    for (const error of [...errors, await domainError(client.getJson('/x'))]) {
      const text = `${error.message} ${error.hint ?? ''} ${JSON.stringify(error)}`;
      expect(text).not.toContain(TOKEN);
      expect(text).not.toMatch(/authorization|bearer|x-echo|secret=|api\.example/i);
    }
  });
});

describe('HttpClient usage', () => {
  it('counts every request (retries included) and keeps the last rate-limit value', async () => {
    const { client } = makeClient([
      json({}, 200, { 'x-ratelimit-remaining': '4999' }),
      json({}, 500),
      json({}, 200, { 'ratelimit-remaining': '1200' }),
    ]);
    expect(client.usage()).toEqual({ apiCalls: 0, rateLimitRemaining: null });

    await client.getJson('/a');
    await client.getJson('/b');

    expect(client.usage()).toEqual({ apiCalls: 3, rateLimitRemaining: 1200 });
  });
});

describe('HttpClient pagination', () => {
  const page = (items: number[], next: string | null) =>
    json(
      items,
      200,
      next === null ? {} : { link: `<${next}>; rel="next", <${BASE}/x?page=9>; rel="last"` },
    );

  it('follows Link headers until the limit and reports hasMore', async () => {
    const { client, calls } = makeClient([
      page([1, 2], `${BASE}/x?page=2`),
      page([3, 4], `${BASE}/x?page=3`),
    ]);

    const result = await client.paginate('/x', {
      query: { per_page: 2 },
      limit: 3,
      items: (body) => body as unknown[],
      next: (_body, headers) => linkNext(headers),
    });

    expect(result).toEqual({ items: [1, 2, 3], hasMore: true });
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/x?per_page=2`, `${BASE}/x?page=2`]);
  });

  it('stops at the last page with hasMore false', async () => {
    const { client, calls } = makeClient([page([1, 2], `${BASE}/x?page=2`), page([3], null)]);

    const result = await client.paginate('/x', {
      limit: 10,
      items: (body) => body as unknown[],
      next: (_body, headers) => linkNext(headers),
    });

    expect(result).toEqual({ items: [1, 2, 3], hasMore: false });
    expect(calls).toHaveLength(2);
  });

  it('reports hasMore when the limit is reached exactly and a next page exists', async () => {
    const { client, calls } = makeClient([page([1, 2], `${BASE}/x?page=2`)]);

    const result = await client.paginate('/x', {
      limit: 2,
      items: (body) => body as unknown[],
      next: (_body, headers) => linkNext(headers),
    });

    expect(result).toEqual({ items: [1, 2], hasMore: true });
    expect(calls).toHaveLength(1);
  });

  it('follows a `next` field in the body (Bitbucket style)', async () => {
    const { client } = makeClient([
      json({ values: ['a'], next: `${BASE}/x?page=2` }),
      json({ values: ['b'] }),
    ]);

    const result = await client.paginate('/x', {
      limit: 5,
      items: (body) => (body as { values: unknown[] }).values,
      next: (body) => bodyNext(body),
    });

    expect(result).toEqual({ items: ['a', 'b'], hasMore: false });
  });

  it('refuses a next-page link outside the API base', async () => {
    const { client, calls } = makeClient([page([1], 'https://evil.test/steal')]);

    const error = await domainError(
      client.paginate('/x', {
        limit: 5,
        items: (body) => body as unknown[],
        next: (_body, headers) => linkNext(headers),
      }),
    );

    expect(error.code).toBe('UPSTREAM_ERROR');
    expect(calls).toHaveLength(1);
  });
});

describe('next-page helpers', () => {
  it('linkNext returns null without a next relation', () => {
    expect(linkNext(new Headers())).toBeNull();
    expect(linkNext(new Headers({ link: '<https://a/x?page=1>; rel="prev"' }))).toBeNull();
  });

  it('bodyNext ignores non-string values', () => {
    expect(bodyNext({ next: 3 })).toBeNull();
    expect(bodyNext(null)).toBeNull();
    expect(bodyNext({ next: 'https://a/2' })).toBe('https://a/2');
  });
});
