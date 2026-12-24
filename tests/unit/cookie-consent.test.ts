// ============================================================
//  V21 Phase 8 — Unit tests for src/lib/cookie-consent.ts
// ============================================================
//
//  Cookie-consent uses `window.localStorage` directly (guarded by
//  `typeof window === 'undefined'`). In the vitest node environment,
//  we install a minimal localStorage stub on a `globalThis.window`
//  proxy so the helper's "browser" branch executes.
//
//  The "default" referred to in the task spec is the fail-closed
//  behavior the helper guarantees: any invalid input → `getCookieConsent`
//  returns `null`, which the rest of the app treats as "no analytics,
//  banner re-prompts" (the all-false-except-necessary state set by
//  `setCookieConsent(false)`).
//
//  Run: `npx vitest run tests/unit/cookie-consent.test.ts`
// ============================================================

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  ESSENTIAL_ONLY_CONSENT,
  getCookieConsent,
  hasAnalyticsConsent,
  setCookieConsent,
  type CookieConsent,
} from '../../src/lib/cookie-consent';

// ── Minimal localStorage stub ─────────────────────────────────────────────
//
//  cookie-consent.ts reads via `window.localStorage.getItem` and writes
//  via `setItem` + dispatches a CustomEvent on `window`. We provide just
//  enough surface for the helper to work; Map-backed storage mirrors
//  the real localStorage's string-only contract.

interface StubStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

function makeStorage(): StubStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => { map.clear(); },
  };
}

declare global {
  // eslint-disable-next-line no-var
  var window: typeof globalThis & {
    localStorage: StubStorage;
    dispatchEvent: (e: Event) => boolean;
    CustomEvent: typeof CustomEvent;
  };
}

let storage: StubStorage;

beforeEach(() => {
  storage = makeStorage();
  // Patch `globalThis.window` so the helper's `typeof window === 'undefined'`
  // guard takes the browser branch. The dispatchEvent stub is a no-op so
  // the analytics.ts subscription (which we're not testing here) doesn't
  // blow up if it were ever imported.
  (globalThis as Record<string, unknown>).window = {
    localStorage: storage,
    dispatchEvent: () => true,
    CustomEvent: class CustomEventStub {
      type: string;
      detail: unknown;
      constructor(type: string, init?: { detail?: unknown }) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
  };
});

afterEach(() => {
  // Restore the node-environment state (no `window`).
  delete (globalThis as Record<string, unknown>).window;
});

describe('getCookieConsent', () => {
  test('returns null when no record exists (fresh visitor)', () => {
    expect(getCookieConsent()).toBeNull();
  });

  test('parses a valid full consent record', () => {
    const record: CookieConsent = {
      necessary: true,
      analytics: true,
      marketing: false,
      ts: 1700000000000,
    };
    storage.setItem('teronk_cookie_consent', JSON.stringify(record));
    expect(getCookieConsent()).toEqual(record);
  });

  test('parses a valid essential-only record', () => {
    const record: CookieConsent = {
      necessary: true,
      analytics: false,
      marketing: false,
      ts: 1700000000000,
    };
    storage.setItem('teronk_cookie_consent', JSON.stringify(record));
    expect(getCookieConsent()).toEqual(record);
  });
});

describe('getCookieConsent — fail-closed on corrupt input', () => {
  // The "default" behavior is `null` (no consent → banner re-prompts,
  // analytics stays off). All corrupt inputs must fail CLOSED — never
  // treat a corrupt record as implicit analytics consent.

  test('returns null for invalid JSON', () => {
    storage.setItem('teronk_cookie_consent', '{not valid json');
    expect(getCookieConsent()).toBeNull();
  });

  test('returns null for a non-object JSON value (number)', () => {
    storage.setItem('teronk_cookie_consent', '42');
    expect(getCookieConsent()).toBeNull();
  });

  test('returns null for a non-object JSON value (string)', () => {
    storage.setItem('teronk_cookie_consent', '"hello"');
    expect(getCookieConsent()).toBeNull();
  });

  test('returns null for a JSON array (typeof object but wrong shape)', () => {
    storage.setItem('teronk_cookie_consent', '[1,2,3]');
    expect(getCookieConsent()).toBeNull();
  });

  test('returns null when necessary is not strictly true', () => {
    storage.setItem('teronk_cookie_consent', JSON.stringify({
      necessary: false, analytics: true, marketing: false, ts: 1,
    }));
    expect(getCookieConsent()).toBeNull();
  });

  test('returns null when analytics is missing', () => {
    storage.setItem('teronk_cookie_consent', JSON.stringify({
      necessary: true, marketing: false, ts: 1,
    }));
    expect(getCookieConsent()).toBeNull();
  });

  test('returns null when marketing is missing', () => {
    storage.setItem('teronk_cookie_consent', JSON.stringify({
      necessary: true, analytics: false, ts: 1,
    }));
    expect(getCookieConsent()).toBeNull();
  });

  test('returns null when ts is missing', () => {
    storage.setItem('teronk_cookie_consent', JSON.stringify({
      necessary: true, analytics: false, marketing: false,
    }));
    expect(getCookieConsent()).toBeNull();
  });

  test('returns null when ts is non-finite (Infinity)', () => {
    storage.setItem('teronk_cookie_consent', JSON.stringify({
      necessary: true, analytics: false, marketing: false, ts: Infinity,
    }));
    expect(getCookieConsent()).toBeNull();
  });

  test('returns null when analytics is the wrong type (string "true")', () => {
    storage.setItem('teronk_cookie_consent', JSON.stringify({
      necessary: true, analytics: 'true', marketing: false, ts: 1,
    }));
    expect(getCookieConsent()).toBeNull();
  });
});

describe('ESSENTIAL_ONLY_CONSENT constant', () => {
  test('matches the documented all-false-except-necessary shape', () => {
    expect(ESSENTIAL_ONLY_CONSENT).toEqual({
      necessary: true,
      analytics: false,
      marketing: false,
      ts: 0,
    });
  });
});

describe('setCookieConsent', () => {
  test('persists a record with a fresh timestamp', () => {
    const before = Date.now();
    const out = setCookieConsent(true, false);
    const after = Date.now();
    expect(out.necessary).toBe(true);
    expect(out.analytics).toBe(true);
    expect(out.marketing).toBe(false);
    expect(out.ts).toBeGreaterThanOrEqual(before);
    expect(out.ts).toBeLessThanOrEqual(after);
    // Verify it round-trips through getCookieConsent.
    expect(getCookieConsent()).toEqual(out);
  });

  test('defaults marketing to false when not specified', () => {
    const out = setCookieConsent(false);
    expect(out.marketing).toBe(false);
  });

  test('persists a marketing-accepted record', () => {
    setCookieConsent(true, true);
    const read = getCookieConsent();
    expect(read?.marketing).toBe(true);
  });
});

describe('getCookieConsent — no window (SSR / non-browser context)', () => {
  test('returns null when window is undefined', () => {
    // Simulate SSR by removing the patched window for this one test.
    delete (globalThis as Record<string, unknown>).window;
    expect(getCookieConsent()).toBeNull();
    // Restore for subsequent tests in this file (afterEach also deletes it,
    // but beforeEach re-installs it before the next test runs).
  });
});

describe('setCookieConsent — localStorage failure (private mode / quota)', () => {
  test('still returns the record and dispatches the event when localStorage.setItem throws', () => {
    storage.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    let dispatched: CustomEvent | undefined;
    (globalThis as unknown as { window: { dispatchEvent: (e: Event) => boolean } }).window.dispatchEvent =
      (e: Event) => { dispatched = e as CustomEvent; return true; };

    const out = setCookieConsent(true, false);

    expect(out.analytics).toBe(true);
    // The event still fires even though persistence failed — same-tab
    // listeners (analytics.ts) still need to know the in-memory decision.
    expect(dispatched).toBeDefined();
    expect((dispatched as CustomEvent).detail).toEqual(out);
  });
});

describe('hasAnalyticsConsent', () => {
  test('returns false when no record exists (default)', () => {
    expect(hasAnalyticsConsent()).toBe(false);
  });

  test('returns false when analytics is explicitly false', () => {
    setCookieConsent(false, false);
    expect(hasAnalyticsConsent()).toBe(false);
  });

  test('returns true only when analytics === true', () => {
    setCookieConsent(true, false);
    expect(hasAnalyticsConsent()).toBe(true);
  });

  test('returns false when the record is corrupt (fail-closed)', () => {
    storage.setItem('teronk_cookie_consent', '{invalid');
    expect(hasAnalyticsConsent()).toBe(false);
  });

  test('returns false after the record is removed', () => {
    setCookieConsent(true);
    expect(hasAnalyticsConsent()).toBe(true);
    storage.removeItem('teronk_cookie_consent');
    expect(hasAnalyticsConsent()).toBe(false);
  });
});
