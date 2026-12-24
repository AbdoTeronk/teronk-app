// ============================================================
//  Unit tests for src/lib/logger.ts — PRODUCTION-mode branches
// ============================================================
//
//  logger.ts computes `isDev`/`isProd` as module-scope constants from
//  `import.meta.env.DEV` at *import time*, not per-call. logger.test.ts
//  covers the (default, dev) branches; this file covers the production
//  branches (debug/info hard no-op, warn/error Sentry forwarding,
//  getSentry()'s dynamic-import success/failure paths) by flipping
//  `import.meta.env.DEV` to false *before* a fresh module import via
//  `vi.resetModules()`.
//
//  Run: `npx vitest run tests/unit/logger-prod.test.ts`
// ============================================================

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const addBreadcrumb = vi.fn();
const captureException = vi.fn();
const captureMessage = vi.fn();

vi.mock('@sentry/react', () => ({
  addBreadcrumb: (...args: unknown[]) => addBreadcrumb(...args),
  captureException: (...args: unknown[]) => captureException(...args),
  captureMessage: (...args: unknown[]) => captureMessage(...args),
}));

let originalDev: boolean;

beforeEach(() => {
  originalDev = import.meta.env.DEV;
  (import.meta.env as { DEV: boolean }).DEV = false;
  vi.resetModules();
  addBreadcrumb.mockClear();
  captureException.mockClear();
  captureMessage.mockClear();
});

afterEach(async () => {
  // getSentry() forwards via a dynamic `import()` + `.then()` chain, which
  // takes at least one extra microtask tick beyond the synchronous test
  // body. Flush that here so a still-pending callback from this test never
  // lands (and pollutes mock.calls) after the next test's beforeEach has
  // already cleared the mocks.
  await new Promise((r) => setTimeout(r, 10));
  addBreadcrumb.mockClear();
  captureException.mockClear();
  captureMessage.mockClear();
  (import.meta.env as { DEV: boolean }).DEV = originalDev;
  vi.resetModules();
});

// Re-registers the real (working) @sentry/react mock. Needed after a test
// uses vi.doMock(...) to simulate a load failure: vi.doUnmock() does NOT
// restore the original vi.mock() factory (confirmed empirically — it falls
// through to the real, un-mocked package instead), so the only reliable way
// back is to vi.doMock() the working implementation again.
function restoreWorkingSentryMock() {
  vi.doMock('@sentry/react', () => ({
    addBreadcrumb: (...args: unknown[]) => addBreadcrumb(...args),
    captureException: (...args: unknown[]) => captureException(...args),
    captureMessage: (...args: unknown[]) => captureMessage(...args),
  }));
}

describe('logger in production (import.meta.env.DEV = false)', () => {
  test('debug() is a hard no-op — never reaches console, even at debug level', async () => {
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-debug');
    log.setLevel('debug');
    const spy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    log.debug('should never appear', { anything: true });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('info() is a hard no-op — never reaches console, even at debug level', async () => {
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-info');
    log.setLevel('debug');
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    log.info('should never appear', { anything: true });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('warn() does not mirror to console in production (Sentry-only)', async () => {
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-warn');
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    log.warn('rate limit near', { remaining: 2 });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('warn() forwards a breadcrumb to Sentry with PII-redacted data', async () => {
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-warn-sentry');
    log.warn('user event', { email: 'nested-in-message@example.com', message: 'call me at +201234567890' });
    // getSentry() resolves asynchronously (dynamic import + .then chain).
    await vi.waitFor(() => expect(addBreadcrumb).toHaveBeenCalledTimes(1));
    const call = addBreadcrumb.mock.calls[0][0];
    expect(call.category).toBe('prod-warn-sentry');
    expect(call.message).toBe('user event');
    expect(call.level).toBe('warning');
    expect(JSON.stringify(call.data)).not.toContain('+201234567890');
  });

  test('error() does not mirror to console in production', async () => {
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-error');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    log.error('boom', new Error('boom'));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('error() forwards captureException to Sentry when an Error is provided', async () => {
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-error-exc');
    const err = new Error('network timeout');
    log.error('fetch failed', { url: 'https://api.example.com' }, err);
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledTimes(1));
    const [sentErr, opts] = captureException.mock.calls[0];
    // The logger forwards a SANITIZED copy, never the original Error object
    // (its message/stack may carry PII, tokens or request URLs).
    expect(sentErr).toBeInstanceOf(Error);
    expect(sentErr).not.toBe(err);
    expect((sentErr as Error).message).toBe('network timeout');
    expect((sentErr as Error).name).toBe('Error');
    expect(opts).toEqual(
      expect.objectContaining({
        tags: { module: 'prod-error-exc' },
        extra: { url: 'https://api.example.com' },
      }),
    );
  });

  test('error() never forwards the original stack or PII from the Error message to Sentry', async () => {
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-error-pii');
    const err = new Error('failed for user leak-me@example.com');
    log.error('lookup failed', err);
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledTimes(1));
    const [sentErr] = captureException.mock.calls[0];
    expect((sentErr as Error).message).not.toContain('leak-me@example.com');
    expect((sentErr as Error).stack ?? '').not.toContain('leak-me@example.com');
  });

  test('error() forwards captureMessage to Sentry when no Error object is available', async () => {
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-error-msg');
    log.error('something went wrong', { reason: 'unknown' });
    await vi.waitFor(() => expect(captureMessage).toHaveBeenCalledTimes(1));
    expect(captureMessage).toHaveBeenCalledWith(
      'something went wrong',
      expect.objectContaining({ level: 'error', tags: { module: 'prod-error-msg' } }),
    );
  });

  test('getSentry() failure (dynamic import rejects) is swallowed — warn() never throws', async () => {
    vi.doMock('@sentry/react', () => {
      throw new Error('chunk load failed');
    });
    vi.resetModules();
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-sentry-fail');
    expect(() => log.warn('still works', {})).not.toThrow();
    // Give the rejected dynamic import's .catch() a tick to run so it
    // doesn't surface as an unhandled rejection in a later test.
    await new Promise((r) => setTimeout(r, 20));
    restoreWorkingSentryMock();
  });

  test('getSentry() failure also makes error() a no-op (sentry === null short-circuit)', async () => {
    vi.doMock('@sentry/react', () => {
      throw new Error('chunk load failed');
    });
    vi.resetModules();
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-sentry-fail-error');
    expect(() => log.error('still works', new Error('x'))).not.toThrow();
    await new Promise((r) => setTimeout(r, 20));
    expect(captureException).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
    restoreWorkingSentryMock();
  });

  test('getSentry() caches the module — a second call in the same session skips re-importing', async () => {
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-sentry-cache');
    log.error('first', new Error('e1'));
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledTimes(1));
    log.error('second', new Error('e2'));
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledTimes(2));
  });

  test('debug()/info() still no-op if the live import.meta.env.DEV flips after module load', async () => {
    // isDev/isProd are cached once at module-eval time. debug()/info() defend
    // against drift between that cached value and a live re-check of
    // import.meta.env.DEV — e.g. a test harness or HMR mutating env after
    // load. Import with DEV=true (cached isDev=true, isProd=false) so the
    // first guard (`if (isProd) return`) passes, then flip the live flag.
    (import.meta.env as { DEV: boolean }).DEV = true;
    vi.resetModules();
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('prod-live-flip');
    log.setLevel('debug');

    (import.meta.env as { DEV: boolean }).DEV = false;
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    log.debug('should not print');
    log.info('should not print');
    expect(debugSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    debugSpy.mockRestore();
    infoSpy.mockRestore();
  });
});

describe('redactPii — depth limiting (via logger.warn)', () => {
  test('bottoms out at [DepthLimit] for an object nested beyond 10 levels', async () => {
    (import.meta.env as { DEV: boolean }).DEV = true;
    vi.resetModules();
    const { createLogger } = await import('../../src/lib/logger');
    const log = createLogger('depth-test');
    log.setLevel('warn');

    let deep: Record<string, unknown> = { bottom: 'value' };
    for (let i = 0; i < 14; i++) {
      deep = { nested: deep };
    }
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => log.warn('deep object', deep)).not.toThrow();
    const serialized = JSON.stringify(spy.mock.calls[0]);
    expect(serialized).toContain('[DepthLimit]');
    spy.mockRestore();
  });
});
