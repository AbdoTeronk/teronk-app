// ============================================================
//  Unit Tests: Locale / Currency Helpers (pure functions only)
//  functions covered: src/lib/locale.ts
// ============================================================
//
//  locale.ts mixes pure lookup/arithmetic helpers (detectLanguage,
//  detectCurrency, convertPrice, formatPrice, freshnessLabel,
//  localizeProduct) with network+localStorage-dependent FX-fetching
//  functions (fetchLiveRates, getRatesWithFreshness, fetchRatesMerged).
//
//  This file intentionally covers ONLY the pure, deterministic half —
//  added to close a real coverage gap (this file previously had 0%
//  statement coverage). The FX-fetching functions still need
//  integration-style tests (fetch + localStorage mocking) which are
//  out of scope here to avoid unverified assumptions about their
//  exact caching/TTL behavior.
// ============================================================

import { describe, expect, test } from 'vitest';
import {
  detectLanguage,
  detectCurrency,
  convertPrice,
  formatPrice,
  freshnessLabel,
  localizeProduct,
  CURRENCY_INFO,
  FALLBACK_RATES,
  type RatesWithFreshness,
} from '../../src/lib/locale';
import type { Product } from '../../src/types';

describe('detectLanguage', () => {
  test('returns "ar" for Arabic-speaking country codes', () => {
    expect(detectLanguage('EG')).toBe('ar');
    expect(detectLanguage('SA')).toBe('ar');
    expect(detectLanguage('MA')).toBe('ar');
  });

  test('returns "en" for non-Arabic country codes', () => {
    expect(detectLanguage('US')).toBe('en');
    expect(detectLanguage('FR')).toBe('en');
    expect(detectLanguage('NG')).toBe('en');
  });

  test('returns "en" for an unknown/empty country code', () => {
    expect(detectLanguage('')).toBe('en');
    expect(detectLanguage('ZZ')).toBe('en');
  });
});

describe('detectCurrency', () => {
  test('returns the mapped currency for a known country code', () => {
    expect(detectCurrency('EG')).toBe('EGP');
    expect(detectCurrency('US')).toBe('USD');
    expect(detectCurrency('FR')).toBe('EUR');
  });

  test('falls back to USD for an unknown country code', () => {
    expect(detectCurrency('ZZ')).toBe('USD');
    expect(detectCurrency('')).toBe('USD');
  });
});

describe('CURRENCY_INFO', () => {
  test('every currency referenced by COUNTRY_CURRENCY-style lookups has ar/en symbols + decimals', () => {
    expect(CURRENCY_INFO.USD).toEqual({ ar: '$', en: '$', decimals: 2 });
    expect(CURRENCY_INFO.KWD.decimals).toBe(3); // Kuwaiti dinar uses 3 decimal places
    expect(CURRENCY_INFO.JPY.decimals).toBe(0); // Yen has no minor unit
  });
});

describe('convertPrice', () => {
  const rates = { USD: 1, EGP: 48.5, EUR: 0.92 };

  test('converts using rate ratios (rates are "1 USD = X currency")', () => {
    // 100 EGP -> USD: (100 / 48.5) * 1
    expect(convertPrice(100, 'EGP', 'USD', rates)).toBeCloseTo(100 / 48.5, 6);
  });

  test('round-trips to the same amount for the same currency', () => {
    expect(convertPrice(250, 'USD', 'USD', rates)).toBeCloseTo(250, 6);
  });

  test('treats an unknown currency in the rate map as rate=1', () => {
    expect(convertPrice(50, 'ZZZ', 'USD', rates)).toBeCloseTo(50, 6);
    expect(convertPrice(50, 'USD', 'ZZZ', rates)).toBeCloseTo(50, 6);
  });

  test('converts EGP to EUR via the USD-relative rates', () => {
    // (100 / 48.5) * 0.92
    expect(convertPrice(100, 'EGP', 'EUR', rates)).toBeCloseTo((100 / 48.5) * 0.92, 6);
  });
});

describe('formatPrice', () => {
  test('places the Arabic currency symbol after the number for lang="ar"', () => {
    const result = formatPrice(100, 'EGP', 'ar');
    expect(result.endsWith(CURRENCY_INFO.EGP.ar)).toBe(true);
  });

  test('places the English currency symbol before the number for lang="en"', () => {
    const result = formatPrice(100, 'USD', 'en');
    expect(result.startsWith(CURRENCY_INFO.USD.en)).toBe(true);
  });

  test('falls back to "$" for an unrecognized currency code', () => {
    const result = formatPrice(10, 'ZZZ', 'en');
    expect(result.startsWith('$')).toBe(true);
  });

  test('respects zero-decimal currencies (e.g. JPY) — no fractional digits', () => {
    const result = formatPrice(1500.75, 'JPY', 'en');
    expect(result).not.toContain('.');
  });
});

describe('freshnessLabel', () => {
  const base: RatesWithFreshness = {
    rates: FALLBACK_RATES,
    source: 'live',
    fetchedAt: Date.now(),
    ttlMs: 6 * 60 * 60 * 1000,
    ageMs: 0,
    isStale: false,
  };

  test('shows the fallback message when source is "fallback"', () => {
    const label = freshnessLabel({ ...base, source: 'fallback', fetchedAt: null }, 'en');
    expect(label).toBe('Fallback rates — check your connection');
  });

  test('shows the fallback message (Arabic) when source is "fallback"', () => {
    const label = freshnessLabel({ ...base, source: 'fallback', fetchedAt: null }, 'ar');
    expect(label).toBe('أسعار احتياطية — تحقق من اتصالك بالإنترنت');
  });

  test('shows the stale message when source is "last-known-good"', () => {
    const label = freshnessLabel({ ...base, source: 'last-known-good' }, 'en');
    expect(label).toBe('Stale rates — last sync failed');
  });

  test('shows the stale message (Arabic) when source is "last-known-good"', () => {
    const label = freshnessLabel({ ...base, source: 'last-known-good' }, 'ar');
    expect(label).toBe('أسعار قديمة — آخر تحديث فشل');
  });

  test('shows minutes ago (Arabic) for age between 1 and 59 minutes', () => {
    const label = freshnessLabel({ ...base, source: 'live', ageMs: 10 * 60_000 }, 'ar');
    expect(label).toBe('آخر تحديث: منذ 10 دقيقة');
  });

  test('shows hours ago (Arabic) for age between 1 and 23 hours', () => {
    const label = freshnessLabel({ ...base, source: 'live', ageMs: 3 * 3_600_000 }, 'ar');
    expect(label).toBe('آخر تحديث: منذ 3 ساعة');
  });

  test('shows days ago (Arabic) for age of 24+ hours', () => {
    const label = freshnessLabel({ ...base, source: 'live', ageMs: 2 * 86_400_000 }, 'ar');
    expect(label).toBe('آخر تحديث: منذ 2 يوم');
  });

  test('shows "just now" for a fresh live fetch (age < 1 min)', () => {
    const label = freshnessLabel({ ...base, source: 'live', ageMs: 5_000 }, 'en');
    expect(label).toBe('Last updated: just now');
  });

  test('shows "just now" (Arabic) for a fresh live fetch (age < 1 min)', () => {
    const label = freshnessLabel({ ...base, source: 'live', ageMs: 5_000 }, 'ar');
    expect(label).toBe('آخر تحديث: الآن');
  });

  test('clamps a negative age (clock skew) to "just now" instead of a negative minute count', () => {
    const label = freshnessLabel({ ...base, source: 'live', ageMs: -5_000 }, 'en');
    expect(label).toBe('Last updated: just now');
  });

  test('treats a missing ageMs as 0 (just now) when source is "live"', () => {
    const label = freshnessLabel({ ...base, source: 'live', ageMs: null }, 'en');
    expect(label).toBe('Last updated: just now');
  });

  test('shows minutes ago for age between 1 and 59 minutes', () => {
    const label = freshnessLabel({ ...base, source: 'live', ageMs: 10 * 60_000 }, 'en');
    expect(label).toBe('Last updated: 10 min ago');
  });

  test('shows hours ago for age between 1 and 23 hours', () => {
    const label = freshnessLabel({ ...base, source: 'live', ageMs: 3 * 3_600_000 }, 'en');
    expect(label).toBe('Last updated: 3h ago');
  });

  test('shows days ago for age of 24+ hours', () => {
    const label = freshnessLabel({ ...base, source: 'live', ageMs: 2 * 86_400_000 }, 'en');
    expect(label).toBe('Last updated: 2d ago');
  });
});

describe('localizeProduct', () => {
  function makeProduct(overrides: Partial<Product> = {}): Product {
    return {
      price: 100,
      currency: 'USD',
      unit: 'كيلو / وحدة',
      unitEn: 'kg / unit',
      ...overrides,
    } as Product;
  }

  test('returns the product unchanged when target currency matches current currency', () => {
    const product = makeProduct({ currency: 'USD' });
    expect(localizeProduct(product, 'USD', { USD: 1 })).toBe(product);
  });

  test('returns the product unchanged (but with the new currency code) when price is null ("price on request")', () => {
    const product = makeProduct({ price: null, currency: 'USD' });
    const result = localizeProduct(product, 'EGP', { USD: 1, EGP: 48.5 });
    expect(result.price).toBeNull();
    expect(result.currency).toBe('EGP');
  });

  test('returns the product unchanged when target currency is empty', () => {
    const product = makeProduct({ currency: 'USD' });
    expect(localizeProduct(product, '', { USD: 1 })).toBe(product);
  });

  test('converts price and swaps currency + unit label', () => {
    const product = makeProduct({ price: 100, currency: 'USD', unit: 'كيلو / وحدة', unitEn: 'kg / unit' });
    const result = localizeProduct(product, 'EGP', { USD: 1, EGP: 48.5 });
    expect(result.currency).toBe('EGP');
    // 100 USD -> EGP: (100 / 1) * 48.5 = 4850
    expect(result.price).toBe(4850);
    expect(result.unit).toContain(CURRENCY_INFO.EGP.ar);
    expect(result.unitEn).toContain(CURRENCY_INFO.EGP.en);
  });

  test('rounds converted prices under 100 to 2 decimal places', () => {
    const product = makeProduct({ price: 1, currency: 'USD', unit: 'كيلو', unitEn: 'kg' });
    const result = localizeProduct(product, 'EGP', { USD: 1, EGP: 48.567 });
    expect(result.price).toBe(Math.round(48.567 * 100) / 100);
  });

  test('rounds converted prices >= 100 to the nearest whole number', () => {
    const product = makeProduct({ price: 3, currency: 'USD', unit: 'كيلو', unitEn: 'kg' });
    const result = localizeProduct(product, 'EGP', { USD: 1, EGP: 48.567 });
    expect(Number.isInteger(result.price)).toBe(true);
  });

  test('falls back to DEFAULT_CURRENCY_INFO for an unrecognized target currency code', () => {
    const product = makeProduct({ price: 10, currency: 'USD', unit: 'كيلو / وحدة', unitEn: 'kg / unit' });
    const result = localizeProduct(product, 'ZZZ', { USD: 1, ZZZ: 2 });
    expect(result.currency).toBe('ZZZ');
    expect(result.unit).toContain('$'); // DEFAULT_CURRENCY_INFO.ar === '$'
    expect(result.unitEn).toContain('$'); // DEFAULT_CURRENCY_INFO.en === '$'
  });
});
