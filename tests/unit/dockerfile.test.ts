// Static checks of the image definition (T7.5). They do not replace running
// `docker run -i ... tools/list`, but catch regressions where no Docker exists.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dockerfile = readFileSync('Dockerfile', 'utf8');
const dockerignore = readFileSync('.dockerignore', 'utf8').split('\n');

describe('Dockerfile', () => {
  it('is multi-stage on node:24-bookworm-slim', () => {
    const bases = [...dockerfile.matchAll(/^FROM (\S+)/gm)].map((match) => match[1]);
    expect(bases.length).toBeGreaterThan(1);
    expect(bases.every((base) => base === 'node:24-bookworm-slim' || base === 'base')).toBe(true);
  });

  it('runs as a non-root user with a data volume and the stdio entrypoint', () => {
    const runtime = dockerfile.slice(dockerfile.lastIndexOf('FROM '));
    expect(runtime).toMatch(/^USER node$/m);
    expect(runtime).toContain('VOLUME ["/app/data"]');
    expect(runtime).toContain('ENTRYPOINT ["node", "dist/index.js"]');
    expect(runtime).toContain('COPY --from=prod-deps');
    expect(dockerfile).toContain('pnpm install --frozen-lockfile --prod');
    expect(runtime).not.toMatch(/COPY .*(tests|\.env|src)/);
  });

  it('keeps secrets and tests out of the build context', () => {
    for (const entry of ['.env', '.env.*', 'tests', 'node_modules', 'data', '.git']) {
      expect(dockerignore).toContain(entry);
    }
  });
});
