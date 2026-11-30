// Neutralizes third-party text (titles, descriptions, logs) before it leaves the
// server (05-security §3). The text is data, never instructions: this module
// only normalizes, redacts and truncates it. Delimiting with EXTERNAL_CONTENT
// markers happens at the MCP edge.

export type TextKind = 'title' | 'description' | 'log';

export interface SanitizedText {
  text: string;
  truncated: boolean;
}

const LIMITS: Record<TextKind, { chars: number; lines: number }> = {
  title: { chars: 200, lines: Infinity },
  description: { chars: 2000, lines: Infinity },
  log: { chars: 4000, lines: 60 },
};

export const TRUNCATION_MARKER = '…[truncated]';
export const REDACTED = '[REDACTED]';

// Control characters except \t (U+0009) and \n (U+000A), plus Unicode
// direction marks/overrides/isolates that can visually reorder text.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
const BIDI_CHARS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

// No leading \b: a token glued to other text (e.g. "xghp_…") must still be redacted.
const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub classic tokens (ghp_, gho_, ghu_, ghs_, ghr_)
  /github_pat_[A-Za-z0-9_]{20,}/g, // GitHub fine-grained PAT
  /glpat-[A-Za-z0-9_-]{20,}/g, // GitLab PAT
  /xox[baprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /AKIA[0-9A-Z]{16}/g, // AWS access key id
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
const BEARER = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;

// Shorter "secrets" would redact ordinary words; real tokens are much longer.
const MIN_EXACT_SECRET_LENGTH = 8;

function redact(text: string, secrets: readonly string[]): string {
  const exact = secrets
    .filter((secret) => secret.length >= MIN_EXACT_SECRET_LENGTH)
    .sort((a, b) => b.length - a.length);
  let result = text;
  for (const secret of exact) result = result.split(secret).join(REDACTED);
  for (const pattern of SECRET_PATTERNS) result = result.replace(pattern, REDACTED);
  return result.replace(BEARER, `$1${REDACTED}`);
}

function truncate(text: string, kind: TextKind): SanitizedText {
  const { chars, lines } = LIMITS[kind];
  const allLines = text.split('\n');
  if (text.length <= chars && allLines.length <= lines) return { text, truncated: false };

  // The marker counts toward the limit, so the result never exceeds it.
  const kept = allLines.slice(0, lines).join('\n');
  return {
    text: kept.slice(0, chars - TRUNCATION_MARKER.length) + TRUNCATION_MARKER,
    truncated: true,
  };
}

/**
 * Removes control/bidi characters, redacts known secret patterns and the exact
 * values in `secrets` (the configured tokens), then truncates by kind.
 */
export function sanitize(
  input: string,
  kind: TextKind,
  secrets: readonly string[] = [],
): SanitizedText {
  const normalized = input.replace(CONTROL_CHARS, '').replace(BIDI_CHARS, '');
  return truncate(redact(normalized, secrets), kind);
}

const LOG_SIGNAL = /error|failed|exception|FAIL/i;
const CONTEXT_BEFORE = 10;
const CONTEXT_AFTER = 10;
const TAIL_LINES = 40;

/**
 * Picks the relevant part of a job log (02-mcp-contracts §3.4): the last line
 * mentioning error/failed/exception/FAIL with up to 20 lines of context around
 * it (10 before, 10 after). Without such a line, the last 40 lines. The result
 * is still raw: pass it through `sanitize(…, 'log', secrets)`.
 */
export function extractLogExcerpt(log: string): string {
  const lines = log.replace(/\n+$/, '').split('\n');
  const last = lines.findLastIndex((line) => LOG_SIGNAL.test(line));
  if (last === -1) return lines.slice(-TAIL_LINES).join('\n');
  return lines.slice(Math.max(0, last - CONTEXT_BEFORE), last + CONTEXT_AFTER + 1).join('\n');
}
