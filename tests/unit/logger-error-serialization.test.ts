// ============================================================
//  Regression tests — logger must never swallow Error details
// ============================================================
//
//  Root cause (found from a real dev console session):
//    `log.warn('[Sentry] init failed', err)` printed `{}` and
//    `log.error('Error fetching products', err)` printed `{} FirebaseError…`.
//    `redactPii()` walked the Error with Object.entries(), but an Error's
//    `message` and `stack` are NON-enumerable, so every Error passed as (or
//    nested inside) the context was reduced to `{}` — hiding the real cause
//    of failures. `error()` additionally printed a meaningless `{}` before
//    the real Error.
//
//  Run: `npx vitest run tests/unit/logger-error-serialization.test.ts`
// ============================================================

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { inspect } from 'node:util';
import { createLogger } from '../../src/lib/logger';

type CodedError = Error & { code?: string };

function firebaseLikeError(): CodedError {
  const e: CodedError = new Error('The query requires an index. Create it in the console.');
  e.name = 'FirebaseError';
  e.code = 'failed-precondition';
  return e;
}

const printed = (spy: { mock: { calls: unknown[][] } }): string =>
  spy.mock.calls.map((args) => args.map((a) => inspect(a, { depth: 6 })).join(' ')).join('\n');

describe('logger — Error details are never swallowed', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  test('warn(msg, err): the Error message is printed (was `{}`)', () => {
    const log = createLogger('t-warn-direct');
    log.warn('[Sentry] init failed', new TypeError('Failed to fetch dynamically imported module'));
    expect(printed(warnSpy)).toContain('Failed to fetch dynamically imported module');
  });

  test('warn(msg, err): name and Firebase `code` are preserved', () => {
    const log = createLogger('t-warn-code');
    log.warn('profile fetch failed', firebaseLikeError());
    const out = printed(warnSpy);
    expect(out).toContain('FirebaseError');
    expect(out).toContain('failed-precondition');
    expect(out).toContain('The query requires an index');
  });

  test('warn(msg, { error }): an Error nested in the context keeps its message', () => {
    const log = createLogger('t-warn-nested');
    log.warn('Firestore profile fetch failed', { uid: 'u1', error: new Error('nested boom') });
    const out = printed(warnSpy);
    expect(out).toContain('nested boom');
    expect(out).toContain('u1');
  });

  test('error(msg, err): does not print a meaningless empty `{}` before the Error', () => {
    const log = createLogger('t-error-empty');
    log.error('Error fetching products', firebaseLikeError());
    const args = errorSpy.mock.calls[0] as unknown[];
    const emptyPlainObjects = args.filter(
      (a) => a !== null && typeof a === 'object' && !(a instanceof Error) && Object.keys(a as object).length === 0,
    );
    expect(emptyPlainObjects).toHaveLength(0);
    expect(args.some((a) => a instanceof Error)).toBe(true);
  });

  test('PII inside an Error message is still redacted', () => {
    const log = createLogger('t-warn-pii');
    log.warn('lookup failed', new Error('no account for jane.doe@example.com'));
    const out = printed(warnSpy);
    expect(out).not.toContain('jane.doe@example.com');
  });


  test('PII in the log message and error passed to error() is redacted', () => {
    const log = createLogger('t-error-message-pii');
    log.error('Request failed for jane.doe@example.com', new Error('token=super-secret-value'));
    const out = printed(errorSpy);
    expect(out).not.toContain('jane.doe@example.com');
    expect(out).not.toContain('super-secret-value');
    expect(out).toContain('[EMAIL]');
    expect(out).toContain('[REDACTED]');
  });

  test('plain (non-Error) context objects keep working unchanged', () => {
    const log = createLogger('t-warn-plain');
    log.warn('plain', { count: 3, email: 'a@b.co' });
    const out = printed(warnSpy);
    expect(out).toContain('count');
    expect(out).not.toContain('a@b.co');
  });
});
