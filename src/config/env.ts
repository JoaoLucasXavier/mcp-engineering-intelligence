import { z } from 'zod';
import type { Provider } from '../domain/entities.js';
import { DomainError } from '../domain/errors.js';
import { parseRepositoryRef, type RepositoryRef } from '../domain/repository-ref.js';

const TOKEN_KEY = {
  github: 'GITHUB_TOKEN',
  gitlab: 'GITLAB_TOKEN',
  bitbucket: 'BITBUCKET_TOKEN',
} as const satisfies Record<Provider, string>;

/** Also used by `pnpm run db:migrate`, which runs without the full configuration. */
export const DEFAULT_DATABASE_PATH = './data/engineering.db';

const positiveInt = (fallback: number) => z.coerce.number().int().positive().default(fallback);

const csv = (raw: string): string[] =>
  raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

// Each entry goes through the RepositoryRef value object (same rules as the
// tool parameter). Messages never echo the entry itself (05-security: no
// values in config errors).
const repositories = z.string({ error: 'is required' }).transform((raw, ctx): RepositoryRef[] => {
  const entries = csv(raw);
  if (entries.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'must list at least one repository' });
    return z.NEVER;
  }
  const parsed: RepositoryRef[] = [];
  entries.forEach((entry, index) => {
    try {
      parsed.push(parseRepositoryRef(entry));
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      ctx.addIssue({
        code: 'custom',
        message: `entry #${String(index + 1)} must be "<github|gitlab|bitbucket>:<owner>/<repo>"`,
      });
    }
  });
  return parsed;
});

const envSchema = z
  .object({
    REPOSITORIES: repositories,
    GITHUB_TOKEN: z.string().optional(),
    GITHUB_API_URL: z.url().default('https://api.github.com'),
    GITLAB_TOKEN: z.string().optional(),
    GITLAB_API_URL: z.url().default('https://gitlab.com/api/v4'),
    BITBUCKET_TOKEN: z.string().optional(),
    BITBUCKET_API_URL: z.url().default('https://api.bitbucket.org/2.0'),
    DATABASE_PATH: z.string().default(DEFAULT_DATABASE_PATH),
    HTTP_TIMEOUT_MS: positiveInt(10000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    RISK_PR_STALE_DAYS: positiveInt(7),
    RISK_PR_LARGE_LINES: positiveInt(500),
    RISK_CRITICAL_LABELS: z
      .string()
      .default('critical,blocker,P0,priority:critical')
      .transform(csv),
    RISK_PIPELINE_FAILURE_WINDOW: positiveInt(10),
    RISK_PIPELINE_FAILURE_MIN: positiveInt(3),
    RISK_OPEN_PR_GROWTH_PCT: positiveInt(20),
    DATA_STALE_AFTER_MINUTES: positiveInt(60),
  })
  .superRefine(
    (env, ctx) => {
      const used = new Set(env.REPOSITORIES.map((repo) => repo.provider));
      for (const provider of used) {
        const key = TOKEN_KEY[provider];
        if (env[key] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `required because REPOSITORIES contains ${provider} repositories`,
          });
        }
      }
    },
    {
      // Run even when unrelated fields failed, so the error lists every problem at once.
      when: (payload) => !payload.issues.some((issue) => issue.path?.[0] === 'REPOSITORIES'),
    },
  );

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  override readonly name = 'EnvError';
}

const ENV_KEYS = Object.keys(envSchema.shape);

/**
 * Validates the process environment. Throws EnvError listing the invalid
 * fields by name only; values (tokens included) are never part of the message.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Only read known keys, and treat empty strings (common in .env files) as unset.
  const input = Object.fromEntries(
    ENV_KEYS.map((key) => [key, source[key] === '' ? undefined : source[key]]),
  );
  const result = envSchema.safeParse(input);
  if (result.success) return result.data;

  const lines = result.error.issues.map((issue) => {
    const field = issue.path.length > 0 ? issue.path.join('.') : 'environment';
    return `  - ${field}: ${issue.message}`;
  });
  throw new EnvError(`Invalid environment configuration:\n${lines.join('\n')}`);
}
