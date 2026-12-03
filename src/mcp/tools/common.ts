// Schemas and helpers shared by every tool (02-mcp-contracts §1–2).
import type { StandardSchemaWithJSON } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { DomainError } from '../../domain/errors.js';

export const provider = z
  .enum(['github', 'gitlab', 'bitbucket'])
  .describe('Code host. Must match an entry in the configured repositories.');

export const repository = z
  .string()
  .min(3)
  .max(200)
  .regex(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)+$/)
  .describe(
    "Repository path: 'owner/repo' (GitHub), 'group/subgroup/project' (GitLab) or 'workspace/repo' (Bitbucket).",
  );

export const branch = z.string().min(1).max(255);

/** Read-only tools (02-mcp-contracts §1, rule 4). */
export const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const;

/**
 * Advertises `schema` in tools/list but lets every argument through the SDK,
 * so the handler validates it with `parseArgs` and answers with the
 * VALIDATION_ERROR envelope. The SDK's own validation would only return a
 * plain-text error without `code`, `retryable` or `hint`.
 */
export function advertise(schema: z.ZodObject): StandardSchemaWithJSON<unknown, unknown> {
  return {
    '~standard': {
      version: 1,
      vendor: 'mcp-engineering-intelligence',
      validate: (value) => ({ value: value ?? {} }),
      jsonSchema: schema['~standard'].jsonSchema,
    },
  };
}

/** Validates tool arguments; the hint names each invalid field. */
export function parseArgs<S extends z.ZodType>(schema: S, args: unknown): z.output<S> {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const fields = result.error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : 'arguments';
    return `${path}: ${issue.message}`;
  });
  throw new DomainError('VALIDATION_ERROR', 'Invalid arguments.', {
    hint: `Fix these fields: ${fields.join('; ')}.`,
  });
}

export const metadataSchema = z.object({
  provider,
  repository: z.string(),
  source: z.enum(['live', 'local']),
  fetchedAt: z.string(),
  stale: z.boolean(),
  truncated: z.boolean(),
  untrustedFields: z.array(z.string()),
});

/** `structuredContent` of a successful call: the envelope around `data`. */
export const successEnvelope = <T extends z.ZodType>(data: T) =>
  z.object({ success: z.literal(true), data, metadata: metadataSchema });

export const riskFindingSchema = z.object({
  ruleId: z.enum(['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07']),
  level: z.enum(['HIGH', 'MEDIUM', 'LOW']),
  title: z.string(),
  target: z.object({
    kind: z.enum(['pull_request', 'issue', 'pipeline', 'repository']),
    id: z.string(),
    url: z.string(),
  }),
  evidence: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
  ),
  evaluatedAt: z.string(),
});

export const pipelineStatus = z.enum(['success', 'failure', 'in_progress', 'cancelled']);

export const pipelineRunSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  branch: z.string().nullable(),
  commitSha: z.string().nullable(),
  status: pipelineStatus,
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  durationSeconds: z.number().nullable(),
  url: z.string(),
});
