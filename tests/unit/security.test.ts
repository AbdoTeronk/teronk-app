// ============================================================
//  Unit tests for src/lib/security.ts
// ============================================================

import { describe, expect, test } from 'vitest';
import { sanitizeUserInput, isSafeRedirectTarget } from '../../src/lib/security';

describe('sanitizeUserInput', () => {
  test('trims leading/trailing whitespace', () => {
    expect(sanitizeUserInput('  hello  ')).toBe('hello');
  });

  test('enforces max length', () => {
    const long = 'a'.repeat(10000);
    expect(sanitizeUserInput(long, 100).length).toBe(100);
  });

  test('default max length is 5000', () => {
    const long = 'a'.repeat(6000);
    expect(sanitizeUserInput(long).length).toBe(5000);
  });

  test('strips null bytes', () => {
    expect(sanitizeUserInput('hello\0world')).toBe('helloworld');
  });

  test('normalizes unicode to NFC', () => {
    // NFD form of 'é' (decomposed) should become NFC (composed)
    const nfd = 'e\u0301';
    const nfc = '\u00e9';
    expect(sanitizeUserInput(nfd)).toBe(nfc);
  });

  test('returns empty string for non-string input', () => {
    expect(sanitizeUserInput(null as unknown as string)).toBe('');
    expect(sanitizeUserInput(undefined as unknown as string)).toBe('');
    expect(sanitizeUserInput(123 as unknown as string)).toBe('');
    expect(sanitizeUserInput({} as unknown as string)).toBe('');
  });

  test('preserves normal text unchanged', () => {
    expect(sanitizeUserInput('Hello, World!')).toBe('Hello, World!');
  });

  test('preserves Arabic text', () => {
    expect(sanitizeUserInput('مرحبا بالعالم')).toBe('مرحبا بالعالم');
  });

  test('preserves multiline text', () => {
    expect(sanitizeUserInput('line1\nline2')).toBe('line1\nline2');
  });
});

describe('isSafeRedirectTarget', () => {
  describe('accepts safe targets', () => {
    test.each([
      ['/'],
      ['/market'],
      ['/profile'],
      ['/transport'],
      ['/services'],
      ['/lands'],
      ['/privacy'],
      ['/terms'],
      ['/products/abc123'],
      ['/products/user_456'],
      ['/?tab=market'],
      ['/?tab=profile'],
      ['/?tab=community'],
    ])('accepts %s', (target) => {
      expect(isSafeRedirectTarget(target)).toBe(true);
    });
  });

  describe('rejects dangerous targets', () => {
    test.each([
      ['//evil.com'],
      ['http://evil.com'],
      ['https://evil.com'],
      ['javascript:alert(1)'],
      ['data:text/html,<script>'],
      ['\\evil.com'],
      ['/\\evil.com'],
      [''],
      [null],
      [undefined],
    ])('rejects %s', (target) => {
      expect(isSafeRedirectTarget(target)).toBe(false);
    });
  });

  test('rejects targets longer than 200 chars', () => {
    const long = '/' + 'a'.repeat(250);
    expect(isSafeRedirectTarget(long)).toBe(false);
  });

  test('rejects invalid product IDs', () => {
    expect(isSafeRedirectTarget('/products/')).toBe(false);
    expect(isSafeRedirectTarget('/products/space space')).toBe(false);
    expect(isSafeRedirectTarget('/products/!@#$%')).toBe(false);
  });

  test('rejects invalid tab names', () => {
    expect(isSafeRedirectTarget('/?tab=admin')).toBe(false);
    expect(isSafeRedirectTarget('/?tab=evil')).toBe(false);
  });
});
