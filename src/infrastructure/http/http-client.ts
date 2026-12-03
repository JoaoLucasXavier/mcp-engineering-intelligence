// One HTTP client for the three code hosts (05-security §4): fixed base URL,
// timeout, bounded retries, rate-limit tracking, pagination and error
// mapping. Error messages never carry headers, URLs with query strings or the
// token.
import type { GatewayUsage, Logger } from '../../application/ports.js';
import { DomainError } from '../../domain/errors.js';

export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;
export type Query = Record<string, string | number | undefined>;

export interface HttpClientOptions {
  /** e.g. https://api.github.com. Every request (and every next-page URL) must stay under it. */
  baseUrl: string;
  token: string;
  /** Human name used in error messages, e.g. "GitHub". */
  providerName: string;
  timeoutMs: number;
  /** Sent on every request (Accept, API version…). Authorization is added by the client. */
  headers?: Record<string, string>;
  fetch?: FetchFn;
  sleep?: (ms: number) => Promise<void>;
  /** Source of jitter in [0, 1). */
  random?: () => number;
  logger?: Logger;
}

export interface HttpResponse<T> {
  body: T;
  headers: Headers;
}

export interface PaginateOptions {
  query?: Query;
  limit: number;
  /** Items of one page. */
  items: (body: unknown) => unknown[];
  /** Absolute URL of the next page, or null on the last one. */
  next: (body: unknown, headers: Headers) => string | null;
}

export interface PageResult {
  items: unknown[];
  hasMore: boolean;
}

const MAX_RETRIES = 2;
const BASE_DELAY_MS = 500;
const MAX_RETRY_AFTER_S = 10;

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** `<url>; rel="next"` from a Link header (GitHub, GitLab). */
export function linkNext(headers: Headers): string | null {
  const link = headers.get('link');
  if (link === null) return null;
  for (const part of link.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part);
    if (match?.[1] !== undefined) return match[1];
  }
  return null;
}

/** `next` field of the body (Bitbucket). */
export function bodyNext(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('next' in body)) return null;
  return typeof body.next === 'string' ? body.next : null;
}

const parseIntHeader = (headers: Headers, ...names: string[]): number | null => {
  for (const name of names) {
    const value = headers.get(name);
    if (value !== null && /^\d+$/.test(value.trim())) return Number(value);
  }
  return null;
};

/** Seconds to wait from Retry-After (seconds or HTTP date), or null. */
function retryAfterSeconds(headers: Headers, now: number): number | null {
  const value = headers.get('retry-after');
  if (value === null) return null;
  if (/^\d+$/.test(value.trim())) return Number(value);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - now) / 1000));
}

class RetryableFailure extends Error {
  constructor(
    readonly error: DomainError,
    readonly waitMs?: number,
  ) {
    super(error.message);
  }
}

export class HttpClient {
  private readonly base: URL;
  private readonly fetchFn: FetchFn;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private apiCalls = 0;
  private rateLimitRemaining: number | null = null;

  constructor(private readonly options: HttpClientOptions) {
    this.base = new URL(options.baseUrl.endsWith('/') ? options.baseUrl : `${options.baseUrl}/`);
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
  }

  usage(): GatewayUsage {
    return { apiCalls: this.apiCalls, rateLimitRemaining: this.rateLimitRemaining };
  }

  /** GET a JSON resource. `path` is relative to the base URL and already encoded. */
  async getJson(path: string, query?: Query): Promise<HttpResponse<unknown>> {
    return this.requestUrl(this.buildUrl(path, query), 'json');
  }

  /** GET a text resource (e.g. a job log). Redirects are followed. */
  async getText(path: string, query?: Query): Promise<string> {
    const response = await this.requestUrl(this.buildUrl(path, query), 'text');
    return response.body;
  }

  /** Follows next-page links until `limit` items are collected. Never fetches beyond that. */
  async paginate(path: string, options: PaginateOptions): Promise<PageResult> {
    const items: unknown[] = [];
    let url: URL | null = this.buildUrl(path, options.query);
    let more = false;
    while (url !== null) {
      const response = await this.requestUrl(url, 'json');
      items.push(...options.items(response.body));
      const next = options.next(response.body, response.headers);
      if (items.length >= options.limit) {
        more = items.length > options.limit || next !== null;
        break;
      }
      url = next === null ? null : this.sameOrigin(next);
    }
    return { items: items.slice(0, options.limit), hasMore: more };
  }

  private buildUrl(path: string, query: Query = {}): URL {
    const url = new URL(path.replace(/^\//, ''), this.base);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return url;
  }

  // Next-page URLs come from the provider response: refuse any that leave the API base.
  private sameOrigin(raw: string): URL {
    const url = new URL(raw, this.base);
    if (url.origin !== this.base.origin || !url.pathname.startsWith(this.base.pathname)) {
      throw new DomainError(
        'UPSTREAM_ERROR',
        `${this.options.providerName} returned an unexpected pagination link.`,
      );
    }
    return url;
  }

  private async requestUrl(url: URL, kind: 'json'): Promise<HttpResponse<unknown>>;
  private async requestUrl(url: URL, kind: 'text'): Promise<HttpResponse<string>>;
  private async requestUrl(url: URL, kind: 'json' | 'text'): Promise<HttpResponse<unknown>> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.attempt(url, kind);
      } catch (failure) {
        if (!(failure instanceof RetryableFailure)) throw failure;
        if (attempt >= MAX_RETRIES) throw failure.error;
        const backoff = BASE_DELAY_MS * 2 ** attempt;
        await this.sleep(failure.waitMs ?? backoff + Math.floor(this.random() * backoff));
      }
    }
  }

  private async attempt(url: URL, kind: 'json' | 'text'): Promise<HttpResponse<unknown>> {
    const name = this.options.providerName;
    const started = Date.now();
    this.apiCalls++;
    let response: Response;
    try {
      response = await this.fetchFn(url.toString(), {
        method: 'GET',
        headers: { ...this.options.headers, Authorization: `Bearer ${this.options.token}` },
        signal: AbortSignal.timeout(this.options.timeoutMs),
        redirect: 'follow',
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new DomainError('TIMEOUT', `${name} did not answer in time.`, {
          hint: 'Retry later or reduce the request size (e.g. a lower limit).',
        });
      }
      throw new RetryableFailure(new DomainError('UPSTREAM_ERROR', `Could not reach ${name}.`));
    }

    this.options.logger?.debug('http request', {
      method: 'GET',
      host: url.host,
      path: url.pathname,
      status: response.status,
      durationMs: Date.now() - started,
    });
    const remaining = parseIntHeader(
      response.headers,
      'x-ratelimit-remaining',
      'ratelimit-remaining',
    );
    if (remaining !== null) this.rateLimitRemaining = remaining;

    if (!response.ok) throw this.mapStatus(response, remaining);

    try {
      const body: unknown = kind === 'json' ? await response.json() : await response.text();
      return { body, headers: response.headers };
    } catch {
      throw new DomainError('UPSTREAM_ERROR', `${name} returned an unreadable response.`);
    }
  }

  private mapStatus(response: Response, remaining: number | null): Error {
    const name = this.options.providerName;
    const { status, headers } = response;
    const now = Date.now();
    const retryAfter = retryAfterSeconds(headers, now);

    if (status === 429 || (status === 403 && (remaining === 0 || retryAfter !== null))) {
      const rateLimited = new DomainError('RATE_LIMITED', `${name} rate limit exceeded.`, {
        hint: this.rateLimitHint(headers, retryAfter, now),
      });
      // Only a short, explicit wait is worth retrying (05-security §4).
      if (status === 429 && retryAfter !== null && retryAfter <= MAX_RETRY_AFTER_S) {
        return new RetryableFailure(rateLimited, retryAfter * 1000);
      }
      return rateLimited;
    }
    if (status === 401) {
      return new DomainError('AUTH_ERROR', `${name} rejected the token.`, {
        hint: 'Check that the configured token is valid and not expired.',
      });
    }
    if (status === 403) {
      return new DomainError(
        'AUTH_ERROR',
        `The ${name} token lacks permission for this resource.`,
        {
          hint: 'Grant the token read access to this repository and resource.',
        },
      );
    }
    if (status === 404) {
      return new DomainError('NOT_FOUND', `${name} resource not found.`, {
        hint: 'Check the repository path and the number or id requested.',
      });
    }
    if (status >= 500) {
      return new RetryableFailure(
        new DomainError('UPSTREAM_ERROR', `${name} failed with status ${String(status)}.`),
      );
    }
    return new DomainError(
      'UPSTREAM_ERROR',
      `${name} rejected the request with status ${String(status)}.`,
      { retryable: false },
    );
  }

  private rateLimitHint(headers: Headers, retryAfter: number | null, now: number): string {
    const reset = parseIntHeader(headers, 'x-ratelimit-reset', 'ratelimit-reset');
    const at =
      retryAfter !== null
        ? new Date(now + retryAfter * 1000)
        : reset !== null
          ? new Date(reset * 1000)
          : null;
    return at === null
      ? "Retry later or reduce 'limit'."
      : `Retry after ${at.toISOString()} or reduce 'limit'.`;
  }
}
