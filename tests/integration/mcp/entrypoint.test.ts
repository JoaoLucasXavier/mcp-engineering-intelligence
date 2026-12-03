import { describe, expect, it } from 'vitest';
import { hasBuild, spawnServer } from '../../support/process.js';
import { createTempDir } from '../../support/temp-database.js';

// Needs `pnpm run build` first; `pnpm run verify` builds before testing.
describe.skipIf(!hasBuild())('entrypoint (dist/index.js)', () => {
  it('exits with code 1 and a message on stderr when the configuration is invalid', async () => {
    const server = spawnServer({ GITHUB_TOKEN: 'ghp_SHOULDnotLEAKshouldNOTleak000000000' });

    const code = await server.exit;

    expect(code).toBe(1);
    expect(server.stderr()).toContain('REPOSITORIES');
    expect(server.stderr()).not.toContain('SHOULDnotLEAK');
    expect(server.stdout()).toBe('');
  });

  it('migrates the database, starts and shuts down cleanly on SIGTERM', async () => {
    const temp = createTempDir();
    try {
      const server = spawnServer({
        REPOSITORIES: 'github:acme/api',
        GITHUB_TOKEN: 'ghp_FAKEfakeFAKEfakeFAKEfakeFAKEfake9999',
        DATABASE_PATH: temp.file('nested/engineering.db'),
        LOG_LEVEL: 'info',
      });
      await server.waitForStderr('server started');

      server.child.kill('SIGTERM');

      expect(await server.exit).toBe(0);
      expect(server.stderr()).toContain('migrations applied');
      expect(server.stderr()).toContain('shutting down');
      expect(server.stderr()).not.toContain('FAKEfake');
      expect(server.stdout()).toBe('');
    } finally {
      temp.remove();
    }
  });
});
