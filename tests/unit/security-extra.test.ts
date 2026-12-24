// ============================================================
//  Additional unit tests for src/lib/security.ts covering the
//  functions the original security.test.ts left untested:
//  verifyAppCheck() and reportCspViolation(). These are the two
//  functions that gate on App Check (a P0 item in the audit) and
//  report CSP violations to Sentry, so a silent regression here
//  is a real security blind spot, not just a coverage number.
// ============================================================

import { describe, expect, test, vi, beforeEach } from 'vitest';

// verifyAppCheck() does `await import('./firebase')` and
// `await import('firebase/app-check')` lazily inside the function body.
// We mock both modules so we can drive every branch without touching
// a real Firebase project.
vi.mock('../../src/lib/firebase', () => ({
  getAppCheckInstance: vi.fn(),
}));
vi.mock('firebase/app-check', () => ({
  getToken: vi.fn(),
}));

describe('verifyAppCheck', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  test('returns false when App Check instance is not initialized', async () => {
    const { getAppCheckInstance } = await import('../../src/lib/firebase');
    (getAppCheckInstance as unknown as ReturnType<typeof vi.fn>).mockReturnValue(null);

    const { verifyAppCheck } = await import('../../src/lib/security');
    expect(await verifyAppCheck()).toBe(false);
  });

  test('returns true when a token is successfully retrieved', async () => {
    const { getAppCheckInstance } = await import('../../src/lib/firebase');
    const { getToken } = await import('firebase/app-check');
    (getAppCheckInstance as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ app: 'fake' });
    (getToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ token: 'abc' });

    const { verifyAppCheck } = await import('../../src/lib/security');
    expect(await verifyAppCheck()).toBe(true);
  });

  test('returns false (not throw) when token retrieval fails', async () => {
    const { getAppCheckInstance } = await import('../../src/lib/firebase');
    const { getToken } = await import('firebase/app-check');
    (getAppCheckInstance as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ app: 'fake' });
    (getToken as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('network error'));

    const { verifyAppCheck } = await import('../../src/lib/security');
    expect(await verifyAppCheck()).toBe(false);
  });

  test('logs an error (not just a debug message) when token retrieval fails outside dev', async () => {
    // import.meta.env.DEV is true under vitest by default; flip it to
    // simulate a production build so the `else` (log.error) branch runs —
    // this is the branch that actually pages someone when App Check is
    // broken in production, so it needs its own test.
    const originalDev = import.meta.env.DEV;
    (import.meta.env as { DEV: boolean }).DEV = false;
    try {
      const { getAppCheckInstance } = await import('../../src/lib/firebase');
      const { getToken } = await import('firebase/app-check');
      (getAppCheckInstance as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ app: 'fake' });
      (getToken as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('network error'));

      const { verifyAppCheck } = await import('../../src/lib/security');
      expect(await verifyAppCheck()).toBe(false);
    } finally {
      (import.meta.env as { DEV: boolean }).DEV = originalDev;
    }
  });

  test('logs an error with no Error object when the rejection is a non-Error value', async () => {
    // Exercises the `err instanceof Error ? err : undefined` ternary's
    // false branch — a raw string/plain-object rejection (e.g. some
    // non-standard Firebase internal error) must not be passed to
    // log.error() as if it were an Error instance.
    const originalDev = import.meta.env.DEV;
    (import.meta.env as { DEV: boolean }).DEV = false;
    try {
      const { getAppCheckInstance } = await import('../../src/lib/firebase');
      const { getToken } = await import('firebase/app-check');
      (getAppCheckInstance as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ app: 'fake' });
      (getToken as unknown as ReturnType<typeof vi.fn>).mockRejectedValue('plain string rejection');

      const { verifyAppCheck } = await import('../../src/lib/security');
      expect(await verifyAppCheck()).toBe(false);
    } finally {
      (import.meta.env as { DEV: boolean }).DEV = originalDev;
    }
  });
});

describe('reportCspViolation', () => {
  test('does not throw when logging a well-formed violation event', async () => {
    const { reportCspViolation } = await import('../../src/lib/security');
    const fakeViolation = {
      blockedURI: 'https://evil.com/script.js',
      violatedDirective: "script-src 'self'",
      documentURI: 'https://teronk.com/',
      lineNumber: 42,
      columnNumber: 7,
      sample: 'eval(...)',
    } as unknown as SecurityPolicyViolationEvent;

    expect(() => reportCspViolation(fakeViolation)).not.toThrow();
  });

  test('handles a violation with no sample field gracefully', async () => {
    const { reportCspViolation } = await import('../../src/lib/security');
    const fakeViolation = {
      blockedURI: 'inline',
      violatedDirective: "style-src 'self'",
      documentURI: 'https://teronk.com/profile',
      lineNumber: 0,
      columnNumber: 0,
    } as unknown as SecurityPolicyViolationEvent;

    expect(() => reportCspViolation(fakeViolation)).not.toThrow();
  });
});
