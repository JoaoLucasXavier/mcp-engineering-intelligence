// Pino logger behind the Logger port (05-security §5). Always JSON on stderr:
// stdout is the MCP stdio channel. Every line written while a tool call runs
// carries that call's requestId (AsyncLocalStorage), including HTTP debug logs.
import { AsyncLocalStorage } from 'node:async_hooks';
import pino from 'pino';
import type { Logger } from '../../application/ports.js';

export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface LoggerOptions {
  level: LogLevel;
  /** Default: file descriptor 2 (stderr). Tests pass an in-memory stream. */
  destination?: pino.DestinationStream;
}

const requestContext = new AsyncLocalStorage<{ requestId: string }>();

/** Runs `fn` with `requestId` attached to every log line it produces. */
export function runWithRequestId<T>(requestId: string, fn: () => Promise<T>): Promise<T> {
  return requestContext.run({ requestId }, fn);
}

export const REDACT_PATHS = [
  'token',
  'authorization',
  '*.token',
  '*.authorization',
  'headers.authorization',
  'env.GITHUB_TOKEN',
  'env.GITLAB_TOKEN',
  'env.BITBUCKET_TOKEN',
];

const DEBUG_LEVELS = new Set<LogLevel>(['debug', 'trace']);

export function createLogger(options: LoggerOptions): Logger {
  const base = pino(
    {
      level: options.level,
      base: undefined,
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      mixin: () => requestContext.getStore() ?? {},
    },
    options.destination ?? pino.destination(2),
  );
  // Stacks only with LOG_LEVEL=debug (05-security §5).
  const withStack = DEBUG_LEVELS.has(options.level);
  const write =
    (level: 'debug' | 'info' | 'warn' | 'error') =>
    (message: string, context: Record<string, unknown> = {}) => {
      if (!withStack && 'err' in context) {
        const rest = { ...context };
        delete rest.err;
        base[level](rest, message);
        return;
      }
      base[level](context, message);
    };
  return { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') };
}
