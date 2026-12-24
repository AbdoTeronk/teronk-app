// Closes a real coverage gap: src/lib/version.ts was at 0%. It is the
// single source of truth for version metadata (see this file's own
// header comment) — regressing it (e.g. a typo desyncing
// APP_VERSION_SHORT from APP_VERSION) would silently ship a wrong
// version label with no test to catch it.

import { describe, it, expect } from 'vitest';
import { APP_VERSION, APP_VERSION_SHORT, BUILD_TIMESTAMP, RELEASE_CANDIDATE } from '../../src/lib/version';

describe('version', () => {
  it('exposes a semver-shaped APP_VERSION', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('keeps APP_VERSION_SHORT in sync with the major version in APP_VERSION', () => {
    const major = APP_VERSION.split('.')[0];
    expect(APP_VERSION_SHORT).toBe(`V${major}`);
  });

  it('exposes a valid ISO build timestamp', () => {
    expect(() => new Date(BUILD_TIMESTAMP).toISOString()).not.toThrow();
    expect(new Date(BUILD_TIMESTAMP).toString()).not.toBe('Invalid Date');
  });

  it('exposes a boolean RELEASE_CANDIDATE flag', () => {
    expect(typeof RELEASE_CANDIDATE).toBe('boolean');
  });
});
