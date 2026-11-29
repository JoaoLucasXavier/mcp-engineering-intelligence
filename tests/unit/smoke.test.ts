import { describe, expect, it } from 'vitest';

describe('toolchain smoke test', () => {
  it('runs on Node.js 24 or newer', () => {
    const major = Number(process.versions.node.split('.')[0]);
    expect(major).toBeGreaterThanOrEqual(24);
  });
});
