// ============================================================
//  Unit tests for src/lib/url-safety.ts
// ============================================================
//
//  Tests:
//    • Accepts allowlisted media hosts (Cloudinary, Firebase Storage,
//      Google user content)
//    • Rejects javascript:, data:, http:, blob: URLs
//    • Rejects URLs longer than 2048 chars
//    • Rejects malformed URLs
//    • safeMediaUrl returns null for unsafe, string for safe
// ============================================================

import { describe, expect, test } from 'vitest';
import { isSafeMediaUrl, safeMediaUrl } from '../../src/lib/url-safety';

describe('isSafeMediaUrl', () => {
  describe('accepts allowlisted hosts', () => {
    test('accepts Cloudinary CDN URLs', () => {
      expect(isSafeMediaUrl('https://res.cloudinary.com/demo/image/upload/v123/sample.jpg')).toBe(true);
    });

    test('accepts Firebase Storage URLs', () => {
      expect(isSafeMediaUrl('https://firebasestorage.googleapis.com/v0/b/bucket/o/image.png')).toBe(true);
    });

    test('accepts Google user content (avatars)', () => {
      expect(isSafeMediaUrl('https://lh3.googleusercontent.com/photo=12345')).toBe(true);
    });

    test('accepts subdomains of allowlisted hosts', () => {
      expect(isSafeMediaUrl('https://my-bucket.firebasestorage.googleapis.com/image.png')).toBe(true);
    });
  });

  describe('rejects dangerous protocols', () => {
    test('rejects javascript: URLs', () => {
      expect(isSafeMediaUrl('javascript:alert(1)')).toBe(false);
    });

    test('rejects data: URLs', () => {
      expect(isSafeMediaUrl('data:image/png;base64,iVBOR...')).toBe(false);
    });

    test('rejects blob: URLs', () => {
      expect(isSafeMediaUrl('blob:https://teronk.com/abc-123')).toBe(false);
    });

    test('rejects http: URLs (must be https)', () => {
      expect(isSafeMediaUrl('http://res.cloudinary.com/demo/image/upload/sample.jpg')).toBe(false);
    });

    test('rejects file: URLs', () => {
      expect(isSafeMediaUrl('file:///etc/passwd')).toBe(false);
    });

    test('rejects about: URLs', () => {
      expect(isSafeMediaUrl('about:blank')).toBe(false);
    });
  });

  describe('rejects non-allowlisted hosts', () => {
    test('rejects arbitrary https URLs', () => {
      expect(isSafeMediaUrl('https://evil.com/image.jpg')).toBe(false);
    });

    test('rejects lookalike subdomains', () => {
      expect(isSafeMediaUrl('https://cloudinary.evil.com/image.jpg')).toBe(false);
    });

    test('rejects localhost', () => {
      expect(isSafeMediaUrl('https://localhost:3000/image.jpg')).toBe(false);
    });
  });

  describe('rejects malformed input', () => {
    test('rejects empty string', () => {
      expect(isSafeMediaUrl('')).toBe(false);
    });

    test('rejects non-string types', () => {
      expect(isSafeMediaUrl(null)).toBe(false);
      expect(isSafeMediaUrl(undefined)).toBe(false);
      expect(isSafeMediaUrl(123)).toBe(false);
      expect(isSafeMediaUrl({})).toBe(false);
      expect(isSafeMediaUrl([])).toBe(false);
    });

    test('rejects URLs longer than 2048 chars', () => {
      const longUrl = 'https://res.cloudinary.com/demo/image/upload/' + 'a'.repeat(2100);
      expect(isSafeMediaUrl(longUrl)).toBe(false);
    });

    test('rejects malformed URLs', () => {
      expect(isSafeMediaUrl('https://')).toBe(false);
      expect(isSafeMediaUrl('not a url')).toBe(false);
    });
  });

  describe('type narrowing', () => {
    test('returns true only for strings (type guard)', () => {
      const input: unknown = 'https://res.cloudinary.com/x.jpg';
      if (isSafeMediaUrl(input)) {
        // TypeScript should narrow input to string here
        expect(input.toUpperCase()).toBe('HTTPS://RES.CLOUDINARY.COM/X.JPG');
      } else {
        expect.fail('Should have been narrowed to string');
      }
    });
  });
});

describe('safeMediaUrl', () => {
  test('returns the URL for safe inputs', () => {
    const url = 'https://res.cloudinary.com/demo/image/upload/sample.jpg';
    expect(safeMediaUrl(url)).toBe(url);
  });

  test('returns null for unsafe inputs', () => {
    expect(safeMediaUrl('javascript:alert(1)')).toBeNull();
    expect(safeMediaUrl('https://evil.com/x.jpg')).toBeNull();
    expect(safeMediaUrl(null)).toBeNull();
    expect(safeMediaUrl(undefined)).toBeNull();
    expect(safeMediaUrl('')).toBeNull();
  });

  test('returns null for non-string types', () => {
    expect(safeMediaUrl(123)).toBeNull();
    expect(safeMediaUrl({})).toBeNull();
    expect(safeMediaUrl([])).toBeNull();
  });
});

describe('isSafeMediaUrl — new URL() throws despite regex match', () => {
  test('returns false when the regex matches but the URL constructor rejects the host (invalid punycode)', () => {
    // SAFE_URL_RE only checks the string shape (https:// + a dotted host);
    // it doesn't fully validate the authority. A string like this passes
    // the regex but is not a parseable URL (invalid punycode label), so
    // `new URL(u)` throws and the function must fail closed (return false)
    // via the try/catch rather than let the exception propagate.
    expect(isSafeMediaUrl('https://xn--a.co/image.jpg')).toBe(false);
  });
});
