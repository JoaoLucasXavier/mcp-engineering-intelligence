// Error codes from 02-mcp-contracts §2. DomainError is thrown anywhere in the
// app and converted to the MCP error envelope only in src/mcp/response.ts.

const RETRYABLE_BY_CODE = {
  VALIDATION_ERROR: false,
  REPOSITORY_NOT_ALLOWED: false,
  NOT_FOUND: false,
  AUTH_ERROR: false,
  CAPABILITY_NOT_SUPPORTED: false,
  RATE_LIMITED: true,
  TIMEOUT: true,
  UPSTREAM_ERROR: true,
  NO_LOCAL_DATA: false,
  STORAGE_ERROR: true,
  INTERNAL_ERROR: false,
} as const;

export type ErrorCode = keyof typeof RETRYABLE_BY_CODE;

export const ERROR_CODES = Object.keys(RETRYABLE_BY_CODE) as ErrorCode[];

export interface DomainErrorOptions {
  /** Defaults to the value the spec defines for the code. */
  retryable?: boolean;
  /** Actionable advice for the model (e.g. allowed repositories, retry time). */
  hint?: string;
  cause?: unknown;
}

export class DomainError extends Error {
  override readonly name = 'DomainError';
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly hint: string | undefined;

  constructor(code: ErrorCode, message: string, options: DomainErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.code = code;
    this.retryable = options.retryable ?? RETRYABLE_BY_CODE[code];
    this.hint = options.hint;
  }
}
