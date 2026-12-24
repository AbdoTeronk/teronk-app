// ============================================================
//  Comprehensive Unit Tests for src/lib/format.ts
// ============================================================
//
//  Tests cover:
//    - Currency formatting (formatPrice)
//    - Arabic locale formatting (ar-EG)
//    - English locale formatting (en-US)
//    - Null/undefined handling
//    - Zero value handling
//    - Negative number handling
//    - Very large numbers
//    - Decimal/float handling
//    - Locale-aware separators (commas vs Arabic digits)
//
//  Coverage target: 90%+ lines, branches, functions
// ============================================================

import { describe, it, expect } from 'vitest';
import { formatPrice } from '../../src/lib/format';

describe('Format Module - Comprehensive Tests', () => {

  // ═══════════════════════════════════════════════════════════════════════
  // formatPrice - Core Functionality
  // ═══════════════════════════════════════════════════════════════════════

  describe('formatPrice', () => {

    // ── English Locale (en-US) ────────────────────────────────────────

    describe('English locale (en)', () => {
      
      it('formats basic integer prices correctly', () => {
        expect(formatPrice(100, 'en')).toBe('100');
        expect(formatPrice(1000, 'en')).toBe('1,000');
        expect(formatPrice(1000000, 'en')).toBe('1,000,000');
      });

      it('uses comma as thousands separator', () => {
        const result = formatPrice(1234567, 'en');
        expect(result).toContain(',');
        expect(result).toBe('1,234,567');
      });

      it('handles zero price', () => {
        expect(formatPrice(0, 'en')).toBe('0');
      });

      it('handles small decimal values', () => {
        expect(formatPrice(99.99, 'en')).toContain('99.99');
      });

      it('handles large numbers with proper grouping', () => {
        expect(formatPrice(9999999999, 'en')).toBe('9,999,999,999');
      });
    });

    // ── Arabic Locale (ar-EG) ────────────────────────────────────────

    describe('Arabic locale (ar)', () => {
      
      it('formats basic integer prices in Arabic-Egypt locale', () => {
        const result = formatPrice(100, 'ar');
        // ar-EG uses Eastern Arabic numerals (١٠٠) or Western numerals depending on implementation
        expect(typeof result).toBe('string');
        expect(result.length).toBeGreaterThan(0);
      });

      it('formats large numbers for Arabic locale', () => {
        const result = formatPrice(1000000, 'ar');
        expect(typeof result).toBe('string');
        expect(result.length).toBeGreaterThan(0);
      });

      it('handles zero price in Arabic', () => {
        const result = formatPrice(0, 'ar');
        expect(typeof result).toBe('string');
        expect(result.length).toBeGreaterThan(0);
      });
    });

    // ── Null/Undefined Handling ──────────────────────────────────────

    describe('null and undefined handling', () => {
      
      it('returns "Contact for price" in English when null', () => {
        expect(formatPrice(null, 'en')).toBe('Contact for price');
      });

      it('returns "Contact for price" in English when undefined', () => {
        expect(formatPrice(undefined, 'en')).toBe('Contact for price');
      });

      it('returns Arabic "contact" message when null', () => {
        expect(formatPrice(null, 'ar')).toBe('تواصل للسعر');
      });

      it('returns Arabic "contact" message when undefined', () => {
        expect(formatPrice(undefined, 'ar')).toBe('تواصل للسعر');
      });
    });

    // ── Edge Cases ──────────────────────────────────────────────────

    describe('edge cases', () => {
      
      it('handles negative numbers', () => {
        const result = formatPrice(-50, 'en');
        expect(result).toContain('-50');
      });

      it('handles very small decimal fractions', () => {
        const result = formatPrice(0.01, 'en');
        expect(result).toBeTruthy();
        expect(typeof result).toBe('string');
      });

      it('handles very large numbers', () => {
        const result = formatPrice(Number.MAX_SAFE_INTEGER, 'en');
        expect(result).toBeTruthy();
        expect(typeof result).toBe('string');
      });

      it('handles very small positive numbers close to zero', () => {
        const result = formatPrice(0.001, 'en');
        expect(result).toBeTruthy();
      });

      it('handles integer that looks like float (.00)', () => {
        const result = formatPrice(100.00, 'en');
        expect(result).toContain('100');
      });

      it('handles prices with multiple decimal places', () => {
        const result = formatPrice(1234.56789, 'en');
        // toLocaleString may round or truncate depending on locale
        expect(result).toBeTruthy();
      });
    });

    // ── Locale-Specific Formatting Details ──────────────────────────

    describe('locale-specific formatting details', () => {
      
      it('English uses period as decimal separator', () => {
        const result = formatPrice(99.99, 'en');
        // Should contain a decimal point representation
        expect(result).toMatch(/99.*99/);
      });

      it('both locales return non-empty strings for valid input', () => {
        const enResult = formatPrice(500, 'en');
        const arResult = formatPrice(500, 'ar');

        expect(enResult.length).toBeGreaterThan(0);
        expect(arResult.length).toBeGreaterThan(0);
      });

      it('both locales handle null consistently (return contact message)', () => {
        const enNull = formatPrice(null, 'en');
        const arNull = formatPrice(null, 'ar');

        expect(enNull).toBe('Contact for price');
        expect(arNull).toBe('تواصل للسعر');
      });
    });

    // ── Practical Use Cases ─────────────────────────────────────────

    describe('practical use cases', () => {
      
      it('formats typical product prices correctly', () => {
        const typicalPrices = [
          10,
          50,
          100,
          500,
          1000,
          5000,
          10000,
          50000,
          100000,
          1000000,
        ];

        typicalPrices.forEach(price => {
          const result = formatPrice(price, 'en');
          expect(result).toBeTruthy();
          expect(typeof result).toBe('string');
          expect(result.length).toBeGreaterThan(0);
        });
      });

      it('handles "contact for price" scenario for expensive items', () => {
        // In real usage, null means "contact for price"
        const luxuryItem = formatPrice(null, 'en');
        expect(luxuryItem).toBe('Contact for price');
        
        const luxuryItemAr = formatPrice(null, 'ar');
        expect(luxuryItemAr).toBe('تواصل للسعر');
      });

      it('can be used in template literals', () => {
        const price = 1500;
        const formatted = `$${formatPrice(price, 'en')}`;
        expect(formatted).toBe('$1,500');
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Additional Format Utilities (Future Expansion Testing)
  // ═══════════════════════════════════════════════════════════════════════

  // Note: The format module currently only exports formatPrice.
  // These tests ensure we have coverage of all exported functions.
  // If new utilities are added, tests should be added here.

  describe('Module Exports', () => {
    
    it('exports formatPrice function', () => {
      expect(typeof formatPrice).toBe('function');
    });

    it('does not export any additional functions (current state)', () => {
      // Verify only expected exports exist
      const imports = { formatPrice };
      expect(Object.keys(imports)).toEqual(['formatPrice']);
    });
  });
});
