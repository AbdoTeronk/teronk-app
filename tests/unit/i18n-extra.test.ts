// ============================================================
//  Unit tests for src/lib/i18n.ts — remaining gaps
// ============================================================
//
//  Complements tests/unit/i18n.test.ts (t/formatNumber/formatCurrency/
//  getStoredLocale happy paths) and i18n-locale.comprehensive.test.ts.
//  This file covers: formatDate, formatTimeAgo (both the RelativeTimeFormat
//  and the plain-language fallback paths), the useLocale() React hook,
//  localeToLegacyLang, and the remaining Intl-throws / localStorage-throws
//  catch branches in formatNumber/formatCurrency/setStoredLocale.
//
//  Run: `npx vitest run tests/unit/i18n-extra.test.ts`
// ============================================================

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import React from 'react';
import { act, create } from 'react-test-renderer';

const store = new Map<string, string>();
let dispatchedEvents: CustomEvent[] = [];
let listeners: Record<string, ((e: Event) => void)[]> = {};

class FakeCustomEvent<T = unknown> {
  type: string;
  detail: T | undefined;
  constructor(type: string, init?: { detail?: T }) {
    this.type = type;
    this.detail = init?.detail;
  }
}

beforeEach(() => {
  store.clear();
  dispatchedEvents = [];
  listeners = {};

  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: () => null,
    length: 0,
  });
  vi.stubGlobal('document', {
    documentElement: { lang: '', dir: '' },
  });
  vi.stubGlobal('CustomEvent', FakeCustomEvent);
  vi.stubGlobal('window', {
    dispatchEvent: (e: CustomEvent) => {
      dispatchedEvents.push(e);
      for (const cb of listeners[e.type] || []) cb(e as unknown as Event);
      return true;
    },
    addEventListener: (type: string, cb: (e: Event) => void) => {
      (listeners[type] ||= []).push(cb);
    },
    removeEventListener: (type: string, cb: (e: Event) => void) => {
      listeners[type] = (listeners[type] || []).filter((l) => l !== cb);
    },
    CustomEvent: FakeCustomEvent,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

import {
  formatDate,
  formatTimeAgo,
  localeToLegacyLang,
  setStoredLocale,
  useLocale,
  type Locale,
} from '../../src/lib/i18n';

function renderHook<T>(hook: () => T) {
  const result: { current: T } = { current: undefined as unknown as T };
  function TestComponent() {
    result.current = hook();
    return null;
  }
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(React.createElement(TestComponent));
  });
  return { result, unmount: () => act(() => renderer.unmount()) };
}

// ── formatDate ───────────────────────────────────────────────────────────

describe('formatDate', () => {
  test('formats a Date for en', () => {
    const d = new Date('2026-03-15T00:00:00Z');
    const out = formatDate(d, 'en');
    expect(typeof out).toBe('string');
    expect(out.length).toBeGreaterThan(0);
  });

  test('formats a timestamp (number) the same as an equivalent Date', () => {
    const d = new Date('2026-03-15T00:00:00Z');
    expect(formatDate(d.getTime(), 'en')).toBe(formatDate(d, 'en'));
  });

  test('falls back to ISO string when Intl.DateTimeFormat options are invalid', () => {
    const d = new Date('2026-03-15T00:00:00Z');
    const out = formatDate(d, 'en', { dateStyle: 'bogus' as unknown as 'full' });
    expect(out).toBe(d.toISOString());
  });
});

// ── formatTimeAgo ────────────────────────────────────────────────────────

describe('formatTimeAgo — RelativeTimeFormat path', () => {
  test('formats seconds ago', () => {
    const out = formatTimeAgo(Date.now() - 10_000, 'en');
    expect(out.toLowerCase()).toMatch(/second|now/);
  });

  test('formats minutes ago', () => {
    const out = formatTimeAgo(Date.now() - 5 * 60_000, 'en');
    expect(out.toLowerCase()).toContain('minute');
  });

  test('formats hours ago', () => {
    const out = formatTimeAgo(Date.now() - 3 * 3_600_000, 'en');
    expect(out.toLowerCase()).toContain('hour');
  });

  test('formats days ago', () => {
    const out = formatTimeAgo(Date.now() - 3 * 86_400_000, 'en');
    expect(out.toLowerCase()).toContain('day');
  });

  test('formats months ago', () => {
    const out = formatTimeAgo(Date.now() - 60 * 86_400_000, 'en');
    expect(out.toLowerCase()).toContain('month');
  });

  test('formats years ago', () => {
    const out = formatTimeAgo(Date.now() - 400 * 86_400_000, 'en');
    expect(out.toLowerCase()).toContain('year');
  });

  test('accepts a Date object (not just a timestamp)', () => {
    const out = formatTimeAgo(new Date(Date.now() - 5 * 60_000), 'en');
    expect(out.toLowerCase()).toContain('minute');
  });

  test('formats a future timestamp ("in X")', () => {
    const out = formatTimeAgo(Date.now() + 5 * 60_000, 'en');
    expect(typeof out).toBe('string');
    expect(out.length).toBeGreaterThan(0);
  });
});

describe('formatTimeAgo — plain-language fallback (RelativeTimeFormat unavailable)', () => {
  let OriginalRTF: typeof Intl.RelativeTimeFormat;

  beforeEach(() => {
    OriginalRTF = Intl.RelativeTimeFormat;
    // Simulate an ICU build without RelativeTimeFormat data by making the
    // constructor throw — formatTimeAgo wraps it in try/catch → rtf = null.
    (Intl as unknown as { RelativeTimeFormat: unknown }).RelativeTimeFormat = class {
      constructor() {
        throw new Error('RelativeTimeFormat not supported');
      }
    };
  });

  afterEach(() => {
    (Intl as unknown as { RelativeTimeFormat: unknown }).RelativeTimeFormat = OriginalRTF;
  });

  test('falls back to "Ns" for under a minute', () => {
    expect(formatTimeAgo(Date.now() - 10_000, 'en')).toBe('10s');
  });

  test('falls back to "Nm" for under an hour', () => {
    expect(formatTimeAgo(Date.now() - 5 * 60_000, 'en')).toBe('5m');
  });

  test('falls back to "Nh" for under a day', () => {
    expect(formatTimeAgo(Date.now() - 3 * 3_600_000, 'en')).toBe('3h');
  });

  test('falls back to "Nd" for a day or more', () => {
    expect(formatTimeAgo(Date.now() - 5 * 86_400_000, 'en')).toBe('5d');
  });
});

// ── localeToLegacyLang ───────────────────────────────────────────────────

describe('localeToLegacyLang', () => {
  test('maps "ar" to "ar"', () => {
    expect(localeToLegacyLang('ar')).toBe('ar');
  });

  test('collapses every other locale to "en"', () => {
    const others: Locale[] = ['en', 'fr', 'tr', 'es', 'de', 'pt', 'hi', 'zh'];
    for (const loc of others) {
      expect(localeToLegacyLang(loc)).toBe('en');
    }
  });
});

// ── setStoredLocale — localStorage write failure ────────────────────────

describe('setStoredLocale — localStorage.setItem throws', () => {
  test('still updates <html> lang/dir and dispatches the event (non-fatal)', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new Error('quota exceeded'); },
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    });
    const doc = { documentElement: { lang: '', dir: '' } };
    vi.stubGlobal('document', doc);

    expect(() => setStoredLocale('fr')).not.toThrow();
    expect(doc.documentElement.lang).toBe('fr');
    expect(doc.documentElement.dir).toBe('ltr');
    expect(dispatchedEvents).toHaveLength(1);
    expect(dispatchedEvents[0].detail).toBe('fr');
  });
});

// ── useLocale (React hook) ──────────────────────────────────────────────

describe('useLocale', () => {
  test('initializes from getStoredLocale() and exposes dir/t/formatters', () => {
    store.set('lang', 'fr');
    const { result, unmount } = renderHook(() => useLocale());
    expect(result.current.locale).toBe('fr');
    expect(result.current.dir).toBe('ltr');
    expect(typeof result.current.t).toBe('function');
    expect(typeof result.current.formatNumber).toBe('function');
    expect(typeof result.current.formatCurrency).toBe('function');
    expect(typeof result.current.formatDate).toBe('function');
    expect(typeof result.current.formatTimeAgo).toBe('function');
    unmount();
  });

  test('setLocale() persists + updates the hook state via the dispatched event', () => {
    const { result, unmount } = renderHook(() => useLocale());
    expect(result.current.locale).toBe('ar');

    act(() => {
      result.current.setLocale('tr');
    });

    expect(result.current.locale).toBe('tr');
    expect(result.current.dir).toBe('ltr');
    unmount();
  });

  test('re-renders when a locale-change event with a detail fires from elsewhere', () => {
    const { result, unmount } = renderHook(() => useLocale());
    expect(result.current.locale).toBe('ar');

    act(() => {
      store.set('lang', 'es');
      for (const cb of listeners['teronk:locale-change'] || []) {
        cb(new FakeCustomEvent('teronk:locale-change', { detail: 'es' }) as unknown as Event);
      }
    });

    expect(result.current.locale).toBe('es');
    unmount();
  });

  test('falls back to getStoredLocale() when the event detail is empty', () => {
    const { result, unmount } = renderHook(() => useLocale());
    act(() => {
      store.set('lang', 'de');
      for (const cb of listeners['teronk:locale-change'] || []) {
        cb(new FakeCustomEvent('teronk:locale-change', { detail: undefined }) as unknown as Event);
      }
    });
    expect(result.current.locale).toBe('de');
    unmount();
  });

  test('bound t() reflects the current locale', () => {
    store.set('lang', 'en');
    const { result, unmount } = renderHook(() => useLocale());
    expect(result.current.t('app.name')).toBe('Teronk');
    unmount();
  });

  test('unmount cleans up the window event listener', () => {
    const { unmount } = renderHook(() => useLocale());
    expect(listeners['teronk:locale-change']?.length).toBe(1);
    unmount();
    expect(listeners['teronk:locale-change']?.length).toBe(0);
  });
});
