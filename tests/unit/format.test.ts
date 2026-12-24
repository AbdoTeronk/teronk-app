// ============================================================
//  V21 Phase 8 — Unit tests for src/lib/format.ts
// ============================================================
//
//  format.ts is intentionally minimal (only `formatPrice`); these
//  tests pin its current behavior so a future refactor doesn't
//  silently change the Arabic / English numeral output, the
//  null/undefined sentinel, or the locale fallback.
//
//  Run: `npx vitest run tests/unit/format.test.ts`
// ============================================================

import { describe, expect, test } from 'vitest';
import { formatPrice } from '../../src/lib/format';

describe('formatPrice', () => {
  describe('Arabic locale (lang="ar")', () => {
    test('formats an integer price using ar-EG numerals', () => {
      const out = formatPrice(1000, 'ar');
      // ar-EG produces Arabic-Indic digits "١٬٠٠٠". We don't pin the
      // exact digits (Node version differences in Intl may shift the
      // grouping separator) but assert it's non-empty + contains no
      // latin digits.
      expect(typeof out).toBe('string');
      expect(out.length).toBeGreaterThan(0);
      expect(out).not.toMatch(/[0-9]/);
    });

    test('formats a decimal price with a fractional part', () => {
      const out = formatPrice(12.5, 'ar');
      expect(out.length).toBeGreaterThan(0);
      // The decimal separator in ar-EG is "٫" (U+066B); accept either
      // that or a localized equivalent, but never a literal '.'.
      expect(out).not.toContain('.');
    });

    test('returns the Arabic "contact for price" sentinel for null', () => {
      expect(formatPrice(null, 'ar')).toBe('تواصل للسعر');
    });

    test('returns the Arabic "contact for price" sentinel for undefined', () => {
      expect(formatPrice(undefined, 'ar')).toBe('تواصل للسعر');
    });
  });

  describe('English locale (lang="en")', () => {
    test('formats an integer price using en-US grouping', () => {
      expect(formatPrice(1000, 'en')).toBe('1,000');
    });

    test('formats a large integer with thousands separators', () => {
      expect(formatPrice(1_000_000, 'en')).toBe('1,000,000');
    });

    test('formats a decimal price with a fractional part', () => {
      expect(formatPrice(12.5, 'en')).toBe('12.5');
    });

    test('formats zero', () => {
      expect(formatPrice(0, 'en')).toBe('0');
    });

    test('returns the English "Contact for price" sentinel for null', () => {
      expect(formatPrice(null, 'en')).toBe('Contact for price');
    });

    test('returns the English "Contact for price" sentinel for undefined', () => {
      expect(formatPrice(undefined, 'en')).toBe('Contact for price');
    });
  });

  describe('edge cases', () => {
    test('handles a small integer (1) in en', () => {
      expect(formatPrice(1, 'en')).toBe('1');
    });

    test('handles a fractional < 1 in en', () => {
      // 0.5 → "0.5"
      expect(formatPrice(0.5, 'en')).toBe('0.5');
    });

    test('does not crash on NaN (Intl formats it as "NaN")', () => {
      // Intl.NumberFormat formats NaN as the literal string "NaN".
      // This test pins that behavior — if a future change adds
      // explicit NaN handling, the test should be updated to assert
      // the new contract.
      expect(formatPrice(Number.NaN, 'en')).toBe('NaN');
    });

    test('formats a negative number (negative prices are a bug, but formatPrice must not crash)', () => {
      expect(formatPrice(-50, 'en')).toBe('-50');
    });
  });
});
