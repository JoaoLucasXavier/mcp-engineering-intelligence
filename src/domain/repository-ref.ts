import { PROVIDERS, type Provider } from './entities.js';
import { DomainError } from './errors.js';

/** A repository on a code host: `owner/repo`, `group/sub/project` or `workspace/repo`. */
export interface RepositoryRef {
  readonly provider: Provider;
  readonly path: string;
}

// Same rule as the `repository` tool parameter (02-mcp-contracts §1).
const PATH_PATTERN = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)+$/;
const PATH_MIN = 3;
const PATH_MAX = 200;

const isProvider = (value: string): value is Provider =>
  (PROVIDERS as readonly string[]).includes(value);

/**
 * Validates provider and path. The pattern already rejects spaces, empty
 * segments and double slashes; `.` and `..` segments are rejected on top of it
 * so a path can never walk up when it becomes part of a URL.
 */
export function createRepositoryRef(provider: string, path: string): RepositoryRef {
  if (!isProvider(provider)) {
    throw new DomainError('VALIDATION_ERROR', 'Unknown provider.', {
      hint: `Use one of: ${PROVIDERS.join(', ')}.`,
    });
  }
  const valid =
    path.length >= PATH_MIN &&
    path.length <= PATH_MAX &&
    PATH_PATTERN.test(path) &&
    !path.split('/').some((segment) => segment === '.' || segment === '..');
  if (!valid) {
    throw new DomainError('VALIDATION_ERROR', 'Invalid repository path.', {
      hint: "Use 'owner/repo', 'group/subgroup/project' or 'workspace/repo'.",
    });
  }
  return { provider, path };
}

/** Parses `provider:path`, e.g. `gitlab:group/sub/proj`. */
export function parseRepositoryRef(raw: string): RepositoryRef {
  const separator = raw.indexOf(':');
  if (separator <= 0) {
    throw new DomainError('VALIDATION_ERROR', 'Repository must be "<provider>:<path>".', {
      hint: 'Example: github:owner/repo',
    });
  }
  return createRepositoryRef(raw.slice(0, separator), raw.slice(separator + 1));
}

export const formatRepositoryRef = (ref: RepositoryRef): string => `${ref.provider}:${ref.path}`;

/**
 * GitHub and Bitbucket treat owner/workspace and repository names
 * case-insensitively (`Acme/API` resolves to `acme/api`), so the allowlist
 * does too. GitLab paths are compared exactly: the project lookup by path is
 * case-sensitive there, and a looser match could authorize a project that was
 * never listed.
 */
export function sameRepository(a: RepositoryRef, b: RepositoryRef): boolean {
  if (a.provider !== b.provider) return false;
  if (a.provider === 'gitlab') return a.path === b.path;
  return a.path.toLowerCase() === b.path.toLowerCase();
}

/** Throws REPOSITORY_NOT_ALLOWED, listing the allowlist in `hint`, when `ref` is not in it. */
export function assertAllowed(ref: RepositoryRef, allowlist: readonly RepositoryRef[]): void {
  if (allowlist.some((allowed) => sameRepository(allowed, ref))) return;
  throw new DomainError('REPOSITORY_NOT_ALLOWED', 'Repository is not in the allowlist.', {
    hint: `Allowed repositories: ${allowlist.map(formatRepositoryRef).join(', ')}.`,
  });
}
