// Fake `fetch` that routes each request by URL path to a fixture file
// (06-testing §2). No network, no HTTP mocking library.
import { readFileSync } from 'node:fs';
import type { FetchFn } from '../../src/infrastructure/http/http-client.js';

export type Route =
  | string // fixture file under tests/fixtures/, served as JSON (.json) or text
  | { status: number; body?: unknown; headers?: Record<string, string> };

export interface FixtureFetch {
  fetch: FetchFn;
  /** Every requested URL, in order. */
  requests: URL[];
}

/** `routes` maps a URL pathname (exact) to what it answers. Unknown paths answer 404. */
export function fixtureFetch(routes: Record<string, Route>): FixtureFetch {
  const requests: URL[] = [];
  const fetch: FetchFn = (input, init) => {
    if (init.method !== 'GET') throw new Error(`unexpected method ${String(init.method)}`);
    const url = new URL(input);
    requests.push(url);
    const route = routes[url.pathname];
    if (route === undefined) {
      return Promise.resolve(new Response('{"message":"Not Found"}', { status: 404 }));
    }
    if (typeof route === 'string') {
      const body = readFileSync(`tests/fixtures/${route}`, 'utf8');
      const type = route.endsWith('.json') ? 'application/json' : 'text/plain';
      return Promise.resolve(new Response(body, { headers: { 'content-type': type } }));
    }
    return Promise.resolve(
      new Response(route.body === undefined ? null : JSON.stringify(route.body), {
        status: route.status,
        headers: route.headers,
      }),
    );
  };
  return { fetch, requests };
}
