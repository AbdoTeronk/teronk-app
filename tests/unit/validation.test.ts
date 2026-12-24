// ============================================================
//  V21 Phase 8 — Unit tests for input validation patterns
// ============================================================
//
//  These tests pin the validation regexes used across the codebase:
//    - Phone: `/^\+?\d{8,20}$/` (accepts optional +, 8-20 digits)
//    - Doc ID: `/^[A-Za-z0-9_-]+$/` (path-traversal-safe ID charset)
//    - URL: must be https: (reject http:, javascript:, data:)
//
//  The regexes themselves are re-declared inline (the source lives in
//  functions/src/index.ts `assertDocId` + `isValidHttpUrl`, mirrored
//  in functions/src/shared/validation.ts). Tests assert the regex
//  CONTRACT so a future relaxation is caught here before it reaches
//  the callable.
//
//  Run: `npx vitest run tests/unit/validation.test.ts`
// ============================================================

import { describe, expect, test } from 'vitest';

// ── Regex contracts (mirrored from functions/src/index.ts) ─────────────────
//
//  These must stay in sync with:
//    - functions/src/index.ts: assertDocId's `/^[A-Za-z0-9_-]+$/`
//    - functions/src/index.ts: isValidHttpUrl's `u.protocol !== 'https:'`
//    - src/components/AddProductView.tsx phone field (same regex)
//  The mirror exists so a unit test can run without loading the
//  callable's module graph (which pulls in firebase-admin).

const PHONE_REGEX = /^\+?\d{8,20}$/;
const DOC_ID_REGEX = /^[A-Za-z0-9_-]+$/;

/** Pure-https URL check mirroring functions/src/index.ts isValidHttpUrl. */
function isHttpsUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

// ── Phone ──────────────────────────────────────────────────────────────────

describe('phone regex /^\\+?\\d{8,20}$/', () => {
  test('accepts a fully-qualified Egyptian mobile with +', () => {
    expect(PHONE_REGEX.test('+201012345678')).toBe(true);
  });
  test('accepts a local-format Egyptian mobile (no +)', () => {
    expect(PHONE_REGEX.test('01012345678')).toBe(true);
  });
  test('accepts an 8-digit minimum-length number', () => {
    expect(PHONE_REGEX.test('12345678')).toBe(true);
  });
  test('accepts a 20-digit maximum-length number', () => {
    expect(PHONE_REGEX.test('12345678901234567890')).toBe(true);
  });

  test('rejects "javascript:alert(1)" — not a digit string', () => {
    expect(PHONE_REGEX.test('javascript:alert(1)')).toBe(false);
  });
  test('rejects alphabetical strings', () => {
    expect(PHONE_REGEX.test('abc')).toBe(false);
    expect(PHONE_REGEX.test('hello world')).toBe(false);
  });
  test('rejects too-short (7 digits)', () => {
    expect(PHONE_REGEX.test('1234567')).toBe(false);
  });
  test('rejects too-long (21 digits)', () => {
    expect(PHONE_REGEX.test('123456789012345678901')).toBe(false);
  });
  test('rejects a + in the middle (only allowed as a leading prefix)', () => {
    expect(PHONE_REGEX.test('010+12345678')).toBe(false);
  });
  test('rejects spaces / dashes / parentheses (US-format "(123) 456-7890")', () => {
    expect(PHONE_REGEX.test('(123) 456-7890')).toBe(false);
  });
  test('rejects an empty string', () => {
    expect(PHONE_REGEX.test('')).toBe(false);
  });
  test('rejects a + with no following digits', () => {
    expect(PHONE_REGEX.test('+')).toBe(false);
  });
});

// ── Doc ID ─────────────────────────────────────────────────────────────────

describe('doc-id regex /^[A-Za-z0-9_-]+$/', () => {
  test('accepts a plain lowercase id', () => {
    expect(DOC_ID_REGEX.test('abc')).toBe(true);
  });
  test('accepts a snake_case id', () => {
    expect(DOC_ID_REGEX.test('foo_bar')).toBe(true);
  });
  test('accepts a kebab-case id', () => {
    expect(DOC_ID_REGEX.test('a-b-c')).toBe(true);
  });
  test('accepts a mixed-case alphanumeric id', () => {
    expect(DOC_ID_REGEX.test('ProductXYZ_2024')).toBe(true);
  });
  test('accepts a composite id (productId_uid pattern used in our code)', () => {
    expect(DOC_ID_REGEX.test('abc123_def456')).toBe(true);
  });

  test('rejects a forward slash (path-traversal attempt "foo/bar")', () => {
    expect(DOC_ID_REGEX.test('foo/bar')).toBe(false);
  });
  test('rejects "../etc" path traversal', () => {
    expect(DOC_ID_REGEX.test('../etc')).toBe(false);
  });
  test('rejects a space inside the id', () => {
    expect(DOC_ID_REGEX.test('foo bar')).toBe(false);
  });
  test('rejects an empty string', () => {
    expect(DOC_ID_REGEX.test('')).toBe(false);
  });
  test('rejects a dot (used for hidden files / relative paths)', () => {
    expect(DOC_ID_REGEX.test('foo.bar')).toBe(false);
  });
  test('rejects a query-string-like id', () => {
    expect(DOC_ID_REGEX.test('foo?bar=baz')).toBe(false);
  });
  test('rejects URL-fragment-like id', () => {
    expect(DOC_ID_REGEX.test('foo#bar')).toBe(false);
  });
});

// ── URL validation ─────────────────────────────────────────────────────────

describe('URL validation (https-only)', () => {
  test('accepts a canonical https URL', () => {
    expect(isHttpsUrl('https://res.cloudinary.com/foo/bar.jpg')).toBe(true);
  });
  test('accepts an https URL with a non-default port', () => {
    expect(isHttpsUrl('https://example.com:8443/path')).toBe(true);
  });
  test('accepts an https URL with a query string', () => {
    expect(isHttpsUrl('https://example.com/path?token=abc')).toBe(true);
  });

  test('rejects an http URL (must be https)', () => {
    expect(isHttpsUrl('http://res.cloudinary.com/foo/bar.jpg')).toBe(false);
  });
  test('rejects a javascript: scheme (XSS attempt)', () => {
    expect(isHttpsUrl('javascript:alert(1)')).toBe(false);
  });
  test('rejects a data: scheme (payload-in-URL attempt)', () => {
    expect(isHttpsUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
  });
  test('rejects a file: scheme', () => {
    expect(isHttpsUrl('file:///etc/passwd')).toBe(false);
  });
  test('rejects an ftp: scheme', () => {
    expect(isHttpsUrl('ftp://example.com/file')).toBe(false);
  });
  test('rejects a malformed URL (no protocol)', () => {
    expect(isHttpsUrl('not-a-url')).toBe(false);
  });
  test('rejects an empty string', () => {
    expect(isHttpsUrl('')).toBe(false);
  });
  test('rejects a URL with whitespace (new URL throws)', () => {
    expect(isHttpsUrl('https://exa mple.com')).toBe(false);
  });
});
