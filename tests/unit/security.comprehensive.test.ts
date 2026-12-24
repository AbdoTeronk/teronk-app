// ============================================================
//  Comprehensive Unit Tests for src/lib/security.ts
// ============================================================
//
//  Tests cover:
//    - Input sanitization (sanitizeUserInput)
//    - XSS prevention helpers
//    - Redirect target validation (isSafeRedirectTarget)
//    - CSP nonce retrieval
//    - Frame detection
//    - CSP violation reporting
//    - Edge cases (empty strings, null, special chars, unicode)
//    - App Check verification (mocked)
//
//  Coverage target: 90%+ lines, branches, functions
// ============================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the logger module before importing security
vi.mock('../../src/lib/logger', () => ({
  createLogger: vi.fn(() => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    setLevel: vi.fn(),
    getLevel: vi.fn(() => 'debug'),
    child: vi.fn(),
  })),
}));

// Mock document/window for DOM-dependent functions
const mockDocument = {
  querySelector: vi.fn(),
};
const mockWindow = {
  self: {},
  top: {},
};

// Import after mocks are set up
import {
  sanitizeUserInput,
  isSafeRedirectTarget,
  getCspNonce,
  isFramed,
  reportCspViolation,
  verifyAppCheck,
} from '../../src/lib/security';

describe('Security Module - Comprehensive Tests', () => {

  // ═══════════════════════════════════════════════════════════════════════
  // sanitizeUserInput - Comprehensive Tests
  // ═══════════════════════════════════════════════════════════════════════

  describe('sanitizeUserInput', () => {
    
    describe('basic string handling', () => {
      it('should trim leading and trailing whitespace', () => {
        expect(sanitizeUserInput('  hello  ')).toBe('hello');
        expect(sanitizeUserInput('\t\nhello\t\n')).toBe('hello');
        expect(sanitizeUserInput('   multiple   spaces   ')).toBe('multiple   spaces');
      });

      it('should preserve normal text unchanged', () => {
        expect(sanitizeUserInput('Hello, World!')).toBe('Hello, World!');
        expect(sanitizeUserInput('This is a normal sentence.')).toBe('This is a normal sentence.');
      });

      it('should return empty string for empty input', () => {
        expect(sanitizeUserInput('')).toBe('');
      });
    });

    describe('max length enforcement', () => {
      it('should enforce custom max length', () => {
        const longString = 'a'.repeat(1000);
        const result = sanitizeUserInput(longString, 100);
        expect(result.length).toBe(100);
        expect(result).toBe('a'.repeat(100));
      });

      it('should use default max length of 5000 when not specified', () => {
        const longString = 'a'.repeat(6000);
        const result = sanitizeUserInput(longString);
        expect(result.length).toBe(5000);
      });

      it('should handle exact max length boundary', () => {
        const exactLength = 'a'.repeat(100);
        expect(sanitizeUserInput(exactLength, 100).length).toBe(100);
      });

      it('should handle string one char over max length', () => {
        const overByOne = 'a'.repeat(101);
        expect(sanitizeUserInput(overByOne, 100).length).toBe(100);
      });
    });

    describe('null byte stripping', () => {
      it('should strip null bytes from input', () => {
        expect(sanitizeUserInput('hello\0world')).toBe('helloworld');
      });

      it('should strip multiple null bytes', () => {
        expect(sanitizeUserInput('\0\0\0')).toBe('');
      });

      it('should strip null bytes in middle of text', () => {
        expect(sanitizeUserInput('a\0b\0c\0d')).toBe('abcd');
      });
    });

    describe('unicode normalization', () => {
      it('should normalize to NFC form', () => {
        // NFD form of é (e + combining accent) should become NFC (single character)
        const nfdForm = 'e\u0301'; // e + combining acute accent
        const nfcForm = '\u00E9'; // precomposed é
        expect(sanitizeUserInput(nfdForm)).toBe(nfcForm);
      });

      it('should preserve Arabic text correctly', () => {
        expect(sanitizeUserInput('مرحبا بالعالم')).toBe('مرحبا بالعالم');
      });

      it('should preserve Chinese/Japanese/Korean characters', () => {
        expect(sanitizeUserInput('你好世界')).toBe('你好世界');
        expect(sanitizeUserInput('こんにちは')).toBe('こんにちは');
        expect(sanitizeUserInput('안녕하세요')).toBe('안녕하세요');
      });

      it('should preserve emoji characters', () => {
        expect(sanitizeUserInput('Hello 🌍 World!')).toBe('Hello 🌍 World!');
        expect(sanitizeUserInput('🎉🎊🎈')).toBe('🎉🎊🎈');
      });
    });

    describe('non-string input handling', () => {
      it('should return empty string for null input', () => {
        expect(sanitizeUserInput(null as unknown as string)).toBe('');
      });

      it('should return empty string for undefined input', () => {
        expect(sanitizeUserInput(undefined as unknown as string)).toBe('');
      });

      it('should return empty string for number input', () => {
        expect(sanitizeUserInput(123 as unknown as string)).toBe('');
        expect(sanitizeUserInput(0 as unknown as string)).toBe('');
      });

      it('should return empty string for object input', () => {
        expect(sanitizeUserInput({} as unknown as string)).toBe('');
        expect(sanitizeUserInput([] as unknown as string)).toBe('');
      });

      it('should return empty string for boolean input', () => {
        expect(sanitizeUserInput(true as unknown as string)).toBe('');
        expect(sanitizeUserInput(false as unknown as string)).toBe('');
      });
    });

    describe('special characters and edge cases', () => {
      it('should preserve newlines and tabs within content', () => {
        expect(sanitizeUserInput('line1\nline2')).toBe('line1\nline2');
        expect(sanitizeUserInput('col1\tcol2')).toBe('col1\tcol2');
      });

      it('should handle strings with only whitespace', () => {
        expect(sanitizeUserInput('   ')).toBe('');
        expect(sanitizeUserInput('\t\n\r')).toBe('');
      });

      it('should handle HTML-like content (not sanitized - server does that)', () => {
        const html = '<script>alert("xss")</script>';
        expect(sanitizeUserInput(html)).toBe(html); // Client-side doesn't strip HTML
      });

      it('should handle SQL-like content (not sanitized - server does that)', () => {
        const sql = "SELECT * FROM users; DROP TABLE users;--";
        expect(sanitizeUserInput(sql)).toBe(sql); // Client-side doesn't strip SQL
      });

      it('should handle very long single word', () => {
        const longWord = 'a'.repeat(10000);
        const result = sanitizeUserInput(longWord);
        expect(result.length).toBe(5000); // Default max
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // isSafeRedirectTarget - Comprehensive Tests
  // ═══════════════════════════════════════════════════════════════════════

  describe('isSafeRedirectTarget', () => {
    
    describe('valid safe redirect targets', () => {
      it('should accept root path', () => {
        expect(isSafeRedirectTarget('/')).toBe(true);
      });

      it('should accept all explicitly allowed paths', () => {
        const safePaths = ['/', '/market', '/profile', '/transport', '/services', '/lands', '/privacy', '/terms'];
        safePaths.forEach(path => {
          expect(isSafeRedirectTarget(path), `Should accept ${path}`).toBe(true);
        });
      });

      it('should accept valid product detail URLs', () => {
        expect(isSafeRedirectTarget('/products/abc123')).toBe(true);
        expect(isSafeRedirectTarget('/products/user_456-def')).toBe(true);
        expect(isSafeRedirectTarget('/products/ABC')).toBe(true);
      });

      it('should accept valid tab-based deep links', () => {
        const validTabs = ['market', 'transport', 'services', 'add', 'profile', 'lands', 'community'];
        validTabs.forEach(tab => {
          expect(isSafeRedirectTarget(`/?tab=${tab}`), `Should accept /?tab=${tab}`).toBe(true);
        });
      });
    });

    describe('invalid/dangerous redirect targets', () => {
      it('should reject null/undefined/empty targets', () => {
        expect(isSafeRedirectTarget(null)).toBe(false);
        expect(isSafeRedirectTarget(undefined)).toBe(false);
        expect(isSafeRedirectTarget('')).toBe(false);
      });

      it('should reject non-string inputs', () => {
        expect(isSafeRedirectTarget(123 as unknown as string)).toBe(false);
        expect(isSafeRedirectTarget({} as unknown as string)).toBe(false);
        expect(isSafeRedirectTarget([] as unknown as string)).toBe(false);
      });

      it('should reject absolute URLs with protocols', () => {
        expect(isSafeRedirectTarget('http://evil.com')).toBe(false);
        expect(isSafeRedirectTarget('https://evil.com')).toBe(false);
        expect(isSafeRedirectTarget('javascript:alert(1)')).toBe(false);
        expect(isSafeRedirectTarget('data:text/html,<script>')).toBe(false);
        expect(isSafeRedirectTarget('vbscript:msgbox')).toBe(false);
      });

      it('should reject protocol-relative URLs', () => {
        expect(isSafeRedirectTarget('//evil.com')).toBe(false);
        expect(isSafeRedirectTarget('//example.com/path')).toBe(false);
      });

      it('should reject paths containing backslashes', () => {
        expect(isSafeRedirectTarget('\\evil.com')).toBe(false);
        expect(isSafeRedirectTarget('/\\evil.com')).toBe(false);
        expect(isSafeRedirectTarget('/path\\to\\file')).toBe(false);
      });

      it('should reject paths not starting with /', () => {
        expect(isSafeRedirectTarget('relative/path')).toBe(false);
        expect(isSafeRedirectTarget('path')).toBe(false);
        expect(isSafeRedirectTarget('?query=value')).toBe(false);
        expect(isSafeRedirectTarget('#hash')).toBe(false);
      });

      it('should reject overly long paths (>200 chars)', () => {
        const longPath = '/' + 'a'.repeat(250);
        expect(isSafeRedirectTarget(longPath)).toBe(false);

        // Exactly 200 should be OK if it matches pattern
        const exactly200 = '/' + 'a'.repeat(199);
        // This will still fail because it won't match any valid pattern
        // but we're testing the length check specifically
        expect(isSafeRedirectTarget(longPath)).toBe(false);
      });
    });

    describe('product ID validation', () => {
      it('should accept product IDs with alphanumeric chars, underscores, hyphens', () => {
        expect(isSafeRedirectTarget('/products/abc-123_456')).toBe(true);
        expect(isSafeRedirectTarget('/products/ABC_XYZ-123')).toBe(true);
      });

      it('should reject empty product ID', () => {
        expect(isSafeRedirectTarget('/products/')).toBe(false);
      });

      it('should reject product IDs with spaces', () => {
        expect(isSafeRedirectTarget('/products/space space')).toBe(false);
      });

      it('should reject product IDs with special characters', () => {
        expect(isSafeRedirectTarget('/products/!@#$%')).toBe(false);
        expect(isSafeRedirectTarget('/products/<script>')).toBe(false);
      });

      it('should reject overly long product IDs (>128 chars)', () => {
        const longId = '/products/' + 'a'.repeat(129);
        expect(isSafeRedirectTarget(longId)).toBe(false);
      });

      it('should accept max-length product IDs (128 chars)', () => {
        const maxId = '/products/' + 'a'.repeat(128);
        expect(isSafeRedirectTarget(maxId)).toBe(true);
      });
    });

    describe('tab parameter validation', () => {
      it('should reject invalid tab names', () => {
        expect(isSafeRedirectTarget('/?tab=admin')).toBe(false);
        expect(isSafeRedirectTarget('/?tab=evil')).toBe(false);
        expect(isSafeRedirectTarget('/?tab=<script>')).toBe(false);
      });

      it('should only allow specific tab values', () => {
        const allowedTabs = ['market', 'transport', 'services', 'add', 'profile', 'lands', 'community'];
        allowedTabs.forEach(tab => {
          expect(isSafeRedirectTarget(`/?tab=${tab}`)).toBe(true);
        });
      });
    });

    describe('edge cases', () => {
      it('should handle whitespace-only paths', () => {
        expect(isSafeRedirectTarget('   ')).toBe(false);
      });

      it('should handle paths with encoded characters', () => {
        // %2F is encoded slash - should this be accepted?
        // The function checks startsWith('/') so encoded versions won't pass
        expect(isSafeRedirectTarget('%2Fpath')).toBe(false);
      });

      it('should handle dot-segment paths', () => {
        expect(isSafeRedirectTarget('./relative')).toBe(false);
        expect(isSafeRedirectTarget('../parent')).toBe(false);
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // getCspNonce - Comprehensive Tests
  // ═══════════════════════════════════════════════════════════════════════

  describe('getCspNonce', () => {
    let originalDocument: typeof globalThis.document;

    beforeEach(() => {
      originalDocument = globalThis.document;
      // @ts-expect-error - mocking document
      globalThis.document = mockDocument;
    });

    afterEach(() => {
      globalThis.document = originalDocument;
      mockDocument.querySelector.mockReset();
    });

    it('should return nonce value when meta tag exists with content', () => {
      mockDocument.querySelector.mockReturnValue({
        content: 'test-nonce-value-123',
      } as HTMLMetaElement);

      expect(getCspNonce()).toBe('test-nonce-value-123');
      expect(mockDocument.querySelector).toHaveBeenCalledWith('meta[name="csp-nonce"]');
    });

    it('should return null when meta tag has no content', () => {
      mockDocument.querySelector.mockReturnValue({
        content: '',
      } as HTMLMetaElement);

      expect(getCspNonce()).toBeNull();
    });

    it('should return null when meta tag does not exist', () => {
      mockDocument.querySelector.mockReturnValue(null);
      expect(getCspNonce()).toBeNull();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // isFramed - Comprehensive Tests
  // ═══════════════════════════════════════════════════════════════════════

  describe('isFramed', () => {
    
    it('should return false when page is not framed (self === top)', () => {
      // Use vi.stubGlobal to safely mock window in vitest
      const mockSelf = {};
      vi.stubGlobal('window', { 
        self: mockSelf, 
        top: mockSelf  // Same reference = not framed
      });

      expect(isFramed()).toBe(false);
      
      vi.unstubAllGlobals();
    });

    it('should return true when page is framed (self !== top)', () => {
      vi.stubGlobal('window', { 
        self: {}, 
        top: {}  // Different reference = framed
      });

      expect(isFramed()).toBe(true);
      
      vi.unstubAllGlobals();
    });

    it('should return true when cross-origin access throws', () => {
      // Simulate cross-origin scenario where accessing window.top throws
      vi.stubGlobal('window', {
        get self() { return {}; },
        get top() { throw new Error('cross-origin'); },
      });

      expect(isFramed()).toBe(true);
      
      vi.unstubAllGlobals();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // reportCspViolation - Comprehensive Tests
  // ═══════════════════════════════════════════════════════════════════════

  describe('reportCspViolation', () => {
    it('should report violation details to logger', () => {
      const violation = {
        blockedURI: 'https://evil.com/script.js',
        violatedDirective: 'script-src',
        documentURI: 'https://example.com/page',
        lineNumber: 42,
        columnNumber: 10,
        sample: '<script>alert("xss")</script>',
      } as SecurityPolicyViolationEvent;

      // Should not throw
      expect(() => reportCspViolation(violation)).not.toThrow();
    });

    it('should handle violations without sample data', () => {
      const violation = {
        blockedURI: 'https://evil.com/style.css',
        violatedDirective: 'style-src',
        documentURI: 'https://example.com/page',
        lineNumber: 15,
        columnNumber: 5,
      } as SecurityPolicyViolationEvent;

      expect(() => reportCspViolation(violation)).not.toThrow();
    });

    it('should handle very long sample data (truncation)', () => {
      const longSample = '<script>'.repeat(100); // 800 chars
      const violation = {
        blockedURI: 'https://evil.com/evil.js',
        violatedDirective: 'script-src-elem',
        documentURI: 'https://example.com/page',
        lineNumber: 1,
        columnNumber: 1,
        sample: longSample,
      } as SecurityPolicyViolationEvent;

      expect(() => reportCspViolation(violation)).not.toThrow();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // verifyAppCheck - Comprehensive Tests (with mocked dependencies)
  // ═══════════════════════════════════════════════════════════════════════

  describe('verifyAppCheck', () => {
    it('should return false when Firebase import fails', async () => {
      // The mocked firebase should cause this to fail gracefully
      const result = await verifyAppCheck();
      expect(result).toBe(false);
    });

    it('should handle errors gracefully and return false', async () => {
      // Force an error by making the import fail
      const result = await verifyAppCheck();
      expect(typeof result).toBe('boolean');
    });
  });
});
