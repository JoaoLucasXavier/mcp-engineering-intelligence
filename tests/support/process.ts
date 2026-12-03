// Runs the built server (dist/index.js) as a child process for entrypoint tests.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';

export const DIST_ENTRY = 'dist/index.js';
export const hasBuild = (): boolean => existsSync(DIST_ENTRY);

export interface Spawned {
  child: ChildProcessWithoutNullStreams;
  stdout: () => string;
  stderr: () => string;
  exit: Promise<number | null>;
  /** Resolves once stderr contains `text`. */
  waitForStderr: (text: string, timeoutMs?: number) => Promise<void>;
}

export function spawnServer(env: Record<string, string>): Spawned {
  // Only PATH from the parent: no real tokens or .env values leak into the test.
  const child = spawn(process.execPath, [DIST_ENTRY], {
    env: { PATH: process.env.PATH ?? '', ...env },
    stdio: 'pipe',
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
  const exit = new Promise<number | null>((resolve) => child.on('exit', resolve));
  const waitForStderr = (text: string, timeoutMs = 5000) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`timed out waiting for "${text}" in stderr:\n${err}`));
      }, timeoutMs);
      const check = () => {
        if (!err.includes(text)) return;
        clearTimeout(timer);
        child.stderr.off('data', check);
        resolve();
      };
      child.stderr.on('data', check);
      check();
    });
  return { child, stdout: () => out, stderr: () => err, exit, waitForStderr };
}
