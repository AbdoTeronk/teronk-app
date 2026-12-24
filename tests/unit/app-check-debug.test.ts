// ============================================================
//  App Check debug-mode helpers + dev diagnostics
// ============================================================
//
//  Observed: every Firestore/Auth call in dev logged
//    `POST …/exchangeDebugToken 403 (Forbidden)`
//  with only the SDK's cryptic "Fetch server returned an HTTP error status",
//  while the app's own log said "Initialized with reCAPTCHA Enterprise" —
//  pointing the developer at reCAPTCHA although in debug mode reCAPTCHA is
//  never used. A 403 on exchangeDebugToken means the DEBUG TOKEN was rejected
//  (not registered / deleted / App Check API disabled / API-key restriction).
//
//  Also: a debug token registered in Firebase lets ANYONE who knows it mint
//  App Check tokens, so a hand-typed / guessable value is a security risk.
//
//  Run: `npx vitest run tests/unit/app-check-debug.test.ts`
// ============================================================

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { describeAppCheckFailure, isUuidV4 } from '../../src/lib/firebase/app-check-debug';

describe('isUuidV4', () => {
  test('accepts a real v4 UUID (any case)', () => {
    expect(isUuidV4('3b241101-e2bb-4255-8caf-4136c566a962')).toBe(true);
    expect(isUuidV4('3B241101-E2BB-4255-8CAF-4136C566A962')).toBe(true);
  });
  test('rejects hand-typed / guessable values', () => {
    for (const bad of ['', 'teronk-dev', 'test123', '12345678-1234-1234-1234-123456789012', ' 3b241101-e2bb-4255-8caf-4136c566a962']) {
      expect(isUuidV4(bad)).toBe(false);
    }
  });
});

describe('describeAppCheckFailure', () => {
  const fetchStatusError = (httpStatus: number) =>
    Object.assign(new Error('AppCheck: Fetch server returned an HTTP error status.'), {
      name: 'FirebaseError', code: 'appCheck/fetch-status-error', customData: { httpStatus },
    });

  test('403 → explains the debug token was rejected and lists the console fixes', () => {
    const d = describeAppCheckFailure(fetchStatusError(403));
    expect(d.httpStatus).toBe(403);
    expect(d.hint).toMatch(/Manage debug tokens/);
    expect(d.hint).toMatch(/App Check API/);
    expect(d.hint).toMatch(/API key/i);
  });

  test('other statuses / unknown errors → generic hint, never throws', () => {
    expect(describeAppCheckFailure(fetchStatusError(500)).httpStatus).toBe(500);
    expect(describeAppCheckFailure(new Error('x')).httpStatus).toBeNull();
    expect(describeAppCheckFailure('weird').hint).toBeTruthy();
    expect(describeAppCheckFailure(undefined).hint).toBeTruthy();
  });
});

// ── initAppCheck wiring (SDK mocked) ───────────────────────────────────────
const onTokenChanged = vi.fn();
const initializeAppCheck = vi.fn(() => ({ fake: 'appcheck' }));
vi.mock('firebase/app-check', () => ({
  initializeAppCheck: (...a: unknown[]) => initializeAppCheck(...(a as [])),
  ReCaptchaEnterpriseProvider: class { constructor(public key: string) {} },
  getToken: vi.fn(),
  onTokenChanged: (...a: unknown[]) => onTokenChanged(...a),
}));
vi.mock('../../src/lib/firebase/app', () => ({ getFirebaseApp: () => ({ fake: 'app' }) }));

describe('initAppCheck — dev diagnostics', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  const GOOD = '3b241101-e2bb-4255-8caf-4136c566a962';

  beforeEach(() => {
    vi.resetModules();
    onTokenChanged.mockReset();
    initializeAppCheck.mockClear();
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    // `self` exists in browsers (where initAppCheck runs) but not in Vitest's node env.
    vi.stubGlobal('self', globalThis);
    vi.stubEnv('VITE_RECAPTCHA_SITE_KEY', 'site-key');
    vi.stubEnv('VITE_APPCHECK_DEBUG_TOKEN', GOOD);
  });
  afterEach(() => {
    delete (globalThis as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const printed = () => warnSpy.mock.calls.map((c: unknown[]) => c.map(String).join(' ')).join('\n');

  test('403 on the first token exchange → ONE actionable warning, then unsubscribes', async () => {
    const unsubscribe = vi.fn();
    onTokenChanged.mockReturnValue(unsubscribe);
    const { initAppCheck } = await import('../../src/lib/firebase/app-check');
    initAppCheck();

    const observer = onTokenChanged.mock.calls[0]![1] as { next: () => void; error: (e: unknown) => void };
    observer.error(Object.assign(new Error('x'), { code: 'appCheck/fetch-status-error', customData: { httpStatus: 403 } }));

    expect(printed()).toMatch(/Manage debug tokens/);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  test('a successful first token → no warning, unsubscribes', async () => {
    const unsubscribe = vi.fn();
    onTokenChanged.mockReturnValue(unsubscribe);
    const { initAppCheck } = await import('../../src/lib/firebase/app-check');
    initAppCheck();
    (onTokenChanged.mock.calls[0]![1] as { next: () => void }).next();
    expect(printed()).not.toMatch(/Manage debug tokens/);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  test('a fixed debug token that is not a v4 UUID triggers a security warning', async () => {
    vi.stubEnv('VITE_APPCHECK_DEBUG_TOKEN', 'teronk-dev');
    onTokenChanged.mockReturnValue(vi.fn());
    const { initAppCheck } = await import('../../src/lib/firebase/app-check');
    initAppCheck();
    expect(printed()).toMatch(/randomUUID/);
  });

  test('a proper v4 UUID does not trigger the format warning', async () => {
    onTokenChanged.mockReturnValue(vi.fn());
    const { initAppCheck } = await import('../../src/lib/firebase/app-check');
    initAppCheck();
    expect(printed()).not.toMatch(/randomUUID/);
  });

  test('a listener that was never registered cannot leak: init failure path still returns null', async () => {
    initializeAppCheck.mockImplementationOnce(() => { throw new Error('boom'); });
    const { initAppCheck } = await import('../../src/lib/firebase/app-check');
    expect(initAppCheck()).toBeNull();
    expect(onTokenChanged).not.toHaveBeenCalled();
  });
});
