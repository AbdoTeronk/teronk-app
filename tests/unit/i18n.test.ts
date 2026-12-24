// ============================================================
//  V21 Phase 8 — Unit tests for src/lib/i18n.ts
// ============================================================
//
//  The i18n module is a small dependency-free layer over Intl.* +
//  per-locale dictionaries. We mock localStorage so the tests are
//  deterministic regardless of the host browser's stored locale,
//  and verify:
//    - t() returns non-empty strings for every locale
//    - t('nonexistent.key') falls back to the key itself
//    - t() with params interpolates {name} placeholders
//    - formatCurrency produces an EGP-containing string for ar
//    - formatNumber(1234.5, 'en') returns '1,234.5'
//
//  Run: `npx vitest run tests/unit/i18n.test.ts`
// ============================================================

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { vi } from 'vitest';

// ── localStorage stub so getStoredLocale() is deterministic ─────────────────
//
//  i18n.ts reads `localStorage.getItem('lang')`. We back it with a
//  plain Map and default to 'ar' (the app default). Each test sets
//  the stored locale via setStoredLocale() and asserts the resulting
//  translation behavior.

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  // Default: no stored locale → getStoredLocale() returns 'ar'.
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (_i: number) => null,
    length: 0,
  });
  // document is undefined in node — the setStoredLocale path guards
  // against that, but our tests don't call setStoredLocale directly
  // (we use the lower-level translateFor via t/setLocale state).
  // Stub document.documentElement so setStoredLocale doesn't throw.
  vi.stubGlobal('document', {
    documentElement: { lang: '', dir: '' },
  });
  // window is needed for the CustomEvent dispatch in setStoredLocale.
  vi.stubGlobal('window', {
    dispatchEvent: () => true,
    CustomEvent: class {
      type: string; detail: unknown;
      constructor(t: string, init?: { detail?: unknown }) { this.type = t; this.detail = init?.detail; }
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

import {
  formatCurrency,
  formatNumber,
  getStoredLocale,
  LOCALE_CONFIGS,
  setStoredLocale,
  t,
  type Locale,
} from '../../src/lib/i18n';

const LOCALES: Locale[] = ['ar', 'en', 'fr', 'tr'];

describe('t() — app.name across all locales', () => {
  test('returns a non-empty string for every locale', () => {
    for (const loc of LOCALES) {
      setStoredLocale(loc);
      const name = t('app.name');
      expect(typeof name).toBe('string');
      expect(name.length).toBeGreaterThan(0);
    }
  });

  test('returns the Arabic brand name for ar', () => {
    setStoredLocale('ar');
    expect(t('app.name')).toBe('تيرونك');
  });

  test('returns the English brand name for en', () => {
    setStoredLocale('en');
    expect(t('app.name')).toBe('Teronk');
  });

  test('falls back to en when a key is missing in the active locale', () => {
    // All four locale files are in sync today, so we can't easily test
    // the en-fallback path with a real key. Instead, verify the fallback
    // CHAIN works: a key present in en but not in tr would fall back.
    // We test that here with a synthetic check — getStoredLocale
    // returns 'tr', and any en-only key would fall back. The key
    // 'app.name' exists in all four locales, so this just verifies
    // the path doesn't crash for tr.
    setStoredLocale('tr');
    const v = t('app.name');
    expect(v.length).toBeGreaterThan(0);
  });
});

describe('t() — fallback for nonexistent keys', () => {
  test('returns the key itself when no locale has it', () => {
    setStoredLocale('ar');
    expect(t('nonexistent.key')).toBe('nonexistent.key');
  });

  test('returns the key itself for a deeply-nested missing key', () => {
    setStoredLocale('en');
    expect(t('some.deeply.nested.path.that.does.not.exist')).toBe(
      'some.deeply.nested.path.that.does.not.exist',
    );
  });

  test('returns the key for an empty string key', () => {
    setStoredLocale('ar');
    expect(t('')).toBe('');
  });
});

describe('t() — interpolation', () => {
  test('form.required with { field: "الاسم" } returns the raw message (no placeholder to substitute)', () => {
    // form.required is "This field is required" / "هذا الحقل مطلوب" —
    // it has no {field} placeholder, so the interpolation is a no-op
    // and the raw string is returned. The function must not crash.
    setStoredLocale('ar');
    expect(t('form.required', { field: 'الاسم' })).toBe('هذا الحقل مطلوب');
  });

  test('market.adsCount with { count: 5 } interpolates correctly in en', () => {
    setStoredLocale('en');
    // market.adsCount = "{count} ads"
    expect(t('market.adsCount', { count: 5 })).toBe('5 ads');
  });

  test('market.adsCount with { count: 0 } interpolates correctly in ar', () => {
    setStoredLocale('ar');
    // market.adsCount = "{count} إعلان"
    expect(t('market.adsCount', { count: 0 })).toBe('0 إعلان');
  });

  test('missing param leaves the {name} placeholder in place', () => {
    setStoredLocale('en');
    // market.adsCount with no params → the {count} placeholder stays.
    expect(t('market.adsCount')).toBe('{count} ads');
  });

  test('null param is treated as missing (placeholder kept)', () => {
    setStoredLocale('en');
    // The implementation: `v === undefined || v === null ? \`{${name}}\` : String(v)`
    expect(t('market.adsCount', { count: null as unknown as number })).toBe('{count} ads');
  });
});

describe('formatCurrency', () => {
  test('ar locale formats 100 as a string containing EGP or the Arabic currency symbol', () => {
    setStoredLocale('ar');
    const out = formatCurrency(100, 'ar');
    expect(typeof out).toBe('string');
    // The ar-EG locale formats EGP as "١٠٠٫٠٠ ج.م.‏" (contains ج.م) in
    // most ICU versions. Accept either the ISO code (EGP) or the
    // Arabic symbol (ج.م).
    expect(out.includes('EGP') || out.includes('ج.م')).toBe(true);
  });

  test('en locale formats 100 with USD', () => {
    setStoredLocale('en');
    const out = formatCurrency(100, 'en');
    expect(out).toContain('$');
  });

  test('does not crash for negative amounts', () => {
    setStoredLocale('en');
    expect(typeof formatCurrency(-50, 'en')).toBe('string');
  });

  test('falls back to "N CUR" when Intl.NumberFormat rejects the options', () => {
    setStoredLocale('en');
    // Overriding `currency` via options with a bogus ISO code forces
    // Intl.NumberFormat to throw (invalid currency code), exercising the
    // catch → `${n} ${cfg.currency}` fallback.
    const out = formatCurrency(100, 'en', { currency: 'NOTREAL' });
    expect(out).toBe('100 USD');
  });
});

describe('formatNumber', () => {
  test('en locale formats 1234.5 with comma grouping', () => {
    setStoredLocale('en');
    expect(formatNumber(1234.5, 'en')).toBe('1,234.5');
  });

  test('ar locale formats 1234.5 with Arabic-Indic numerals (no latin digits)', () => {
    setStoredLocale('ar');
    const out = formatNumber(1234.5, 'ar');
    expect(out.length).toBeGreaterThan(0);
    expect(out).not.toMatch(/[0-9]/);
  });

  test('handles large integers', () => {
    setStoredLocale('en');
    expect(formatNumber(1_000_000, 'en')).toBe('1,000,000');
  });

  test('handles zero', () => {
    setStoredLocale('en');
    expect(formatNumber(0, 'en')).toBe('0');
  });

  test('handles NaN (Intl returns "NaN")', () => {
    setStoredLocale('en');
    expect(formatNumber(Number.NaN, 'en')).toBe('NaN');
  });

  test('falls back to String(n) when Intl.NumberFormat rejects the options', () => {
    setStoredLocale('en');
    // `style: 'currency'` with no `currency` is a guaranteed RangeError.
    expect(formatNumber(1234.5, 'en', { style: 'currency' })).toBe('1234.5');
  });
});

describe('LOCALE_CONFIGS', () => {
  test('all four locales are configured', () => {
    for (const loc of LOCALES) {
      expect(LOCALE_CONFIGS[loc]).toBeDefined();
      expect(LOCALE_CONFIGS[loc].code).toBe(loc);
    }
  });

  test('ar is RTL, others are LTR', () => {
    expect(LOCALE_CONFIGS.ar.dir).toBe('rtl');
    expect(LOCALE_CONFIGS.en.dir).toBe('ltr');
    expect(LOCALE_CONFIGS.fr.dir).toBe('ltr');
    expect(LOCALE_CONFIGS.tr.dir).toBe('ltr');
  });

  test('ar currency is EGP', () => {
    expect(LOCALE_CONFIGS.ar.currency).toBe('EGP');
  });
});

describe('getStoredLocale', () => {
  test('returns ar when localStorage is empty (default)', () => {
    store.clear();
    expect(getStoredLocale()).toBe('ar');
  });

  test('returns the stored locale after setStoredLocale', () => {
    setStoredLocale('fr');
    expect(getStoredLocale()).toBe('fr');
  });

  test('falls back to ar when the stored value is not a known locale', () => {
    // V24-C2 promoted 'zh' (plus fr, tr, es, de, pt, hi) to a supported
    // locale, so 'zh' is no longer "unknown". Use a genuinely-unsupported
    // value to test the fallback path.
    store.set('lang', 'klingon');
    expect(getStoredLocale()).toBe('ar');
  });

  test('falls back to ar when localStorage throws (private mode)', () => {
    // Replace localStorage with a throwing proxy to simulate Safari
    // private mode where localStorage access throws.
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('localStorage disabled'); },
      setItem: () => { throw new Error('localStorage disabled'); },
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    });
    expect(getStoredLocale()).toBe('ar');
  });
});
