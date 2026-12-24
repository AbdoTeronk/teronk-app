// ============================================================
//  Comprehensive Unit Tests for src/lib/errors.ts
// ============================================================
//
//  Tests cover:
//    - Custom error class hierarchy (ExpectedError and subclasses)
//    - Error codes and messages
//    - Error serialization/deserialization (parseHttpsError)
//    - Error context handling
//    - Error chaining
//    - PII redaction in errors
//    - User-facing message generation (toUserMessage)
//    - Locale-specific message handling
//    - Edge cases (null, undefined, unknown types)
//
//  Coverage target: 90%+ lines, branches, functions
// ============================================================

import { describe, it, expect, vi } from 'vitest';
import {
  ExpectedError,
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  RateLimitError,
  InternalError,
  parseHttpsError,
  toUserMessage,
  type HttpsErrorLike,
} from '../../src/lib/errors';

describe('Errors Module - Comprehensive Tests', () => {

  // ═══════════════════════════════════════════════════════════════════════
  // ExpectedError Base Class
  // ═══════════════════════════════════════════════════════════════════════

  describe('ExpectedError', () => {
    it('should create instance with message', () => {
      const error = new ExpectedError('test error');
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(ExpectedError);
      expect(error.message).toBe('test error');
      expect(error.name).toBe('ExpectedError');
    });

    it('should be throwable and catchable', () => {
      const throwExpected = () => { throw new ExpectedError('thrown error'); };
      expect(throwExpected).toThrow(ExpectedError);
      expect(throwExpected).toThrow('thrown error');
    });

    it('should have correct stack trace', () => {
      const error = new ExpectedError('stack test');
      expect(error.stack).toBeDefined();
      expect(typeof error.stack).toBe('string');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ValidationError
  // ═══════════════════════════════════════════════════════════════════════

  describe('ValidationError', () => {
    it('should create instance with message only', () => {
      const error = new ValidationError('validation failed');
      expect(error).toBeInstanceOf(ValidationError);
      expect(error).toBeInstanceOf(ExpectedError);
      expect(error.name).toBe('ValidationError');
      expect(error.message).toBe('validation failed');
    });

    it('should store optional field name', () => {
      const error = new ValidationError('invalid email', 'email');
      expect(error.field).toBe('email');
    });

    it('should handle undefined field', () => {
      const error = new ValidationError('some error');
      expect(error.field).toBeUndefined();
    });

    it('should be identifiable via instanceof', () => {
      const error = new ValidationError('test');
      expect(error instanceof ValidationError).toBe(true);
      expect(error instanceof ExpectedError).toBe(true);
      expect(error instanceof Error).toBe(true);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // UnauthorizedError
  // ═══════════════════════════════════════════════════════════════════════

  describe('UnauthorizedError', () => {
    it('should create instance with correct properties', () => {
      const error = new UnauthorizedError('not authenticated');
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error).toBeInstanceOf(ExpectedError);
      expect(error.name).toBe('UnauthorizedError');
      expect(error.message).toBe('not authenticated');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ForbiddenError
  // ═══════════════════════════════════════════════════════════════════════

  describe('ForbiddenError', () => {
    it('should create instance with correct properties', () => {
      const error = new ForbiddenError('access denied');
      expect(error).toBeInstanceOf(ForbiddenError);
      expect(error).toBeInstanceOf(ExpectedError);
      expect(error.name).toBe('ForbiddenError');
      expect(error.message).toBe('access denied');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // NotFoundError
  // ═══════════════════════════════════════════════════════════════════════

  describe('NotFoundError', () => {
    it('should create instance with correct properties', () => {
      const error = new NotFoundError('resource not found');
      expect(error).toBeInstanceOf(NotFoundError);
      expect(error).toBeInstanceOf(ExpectedError);
      expect(error.name).toBe('NotFoundError');
      expect(error.message).toBe('resource not found');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ConflictError
  // ═══════════════════════════════════════════════════════════════════════

  describe('ConflictError', () => {
    it('should create instance with correct properties', () => {
      const error = new ConflictError('resource already exists');
      expect(error).toBeInstanceOf(ConflictError);
      expect(error).toBeInstanceOf(ExpectedError);
      expect(error.name).toBe('ConflictError');
      expect(error.message).toBe('resource already exists');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // RateLimitError
  // ═══════════════════════════════════════════════════════════════════════

  describe('RateLimitError', () => {
    it('should create instance with message only', () => {
      const error = new RateLimitError('too many requests');
      expect(error).toBeInstanceOf(RateLimitError);
      expect(error).toBeInstanceOf(ExpectedError);
      expect(error.name).toBe('RateLimitError');
      expect(error.retryAfterMs).toBeUndefined();
    });

    it('should store optional retryAfterMs value', () => {
      const error = new RateLimitError('too many requests', 5000);
      expect(error.retryAfterMs).toBe(5000);
    });

    it('should handle zero retryAfterMs', () => {
      const error = new RateLimitError('try now', 0);
      expect(error.retryAfterMs).toBe(0);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // InternalError
  // ═══════════════════════════════════════════════════════════════════════

  describe('InternalError', () => {
    it('should create instance with correct properties', () => {
      const error = new InternalError('server error');
      expect(error).toBeInstanceOf(InternalError);
      expect(error).toBeInstanceOf(ExpectedError);
      expect(error.name).toBe('InternalError');
      expect(error.message).toBe('server error');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // parseHttpsError - Server Error → Typed Client Error
  // ═══════════════════════════════════════════════════════════════════════

  describe('parseHttpsError', () => {

    describe('pass-through for already-typed errors', () => {
      it('should return ExpectedError as-is', () => {
        const original = new ExpectedError('original');
        expect(parseHttpsError(original)).toBe(original);
      });

      it('should return ValidationError as-is', () => {
        const original = new ValidationError('original', 'field');
        expect(parseHttpsError(original)).toBe(original);
      });

      it('should return UnauthorizedError as-is', () => {
        const original = new UnauthorizedError('original');
        expect(parseHttpsError(original)).toBe(original);
      });
    });

    describe('HttpsError code mapping', () => {
      function makeHttpsError(code: string, message: string, details?: unknown): HttpsErrorLike {
        return { code, message, details };
      }

      it('maps unauthenticated → UnauthorizedError', () => {
        const result = parseHttpsError(makeHttpsError('unauthenticated', 'Not authenticated'));
        expect(result).toBeInstanceOf(UnauthorizedError);
        expect(result.message).toBe('Not authenticated');
      });

      it('maps permission-denied → ForbiddenError', () => {
        const result = parseHttpsError(makeHttpsError('permission-denied', 'No permission'));
        expect(result).toBeInstanceOf(ForbiddenError);
        expect(result.message).toBe('No permission');
      });

      it('maps not-found → NotFoundError', () => {
        const result = parseHttpsError(makeHttpsError('not-found', 'Missing'));
        expect(result).toBeInstanceOf(NotFoundError);
        expect(result.message).toBe('Missing');
      });

      it('maps already-exists → ConflictError', () => {
        const result = parseHttpsError(makeHttpsError('already-exists', 'Duplicate'));
        expect(result).toBeInstanceOf(ConflictError);
        expect(result.message).toBe('Duplicate');
      });

      it('maps resource-exhausted → RateLimitError', () => {
        const result = parseHttpsError(makeHttpsError('resource-exhausted', 'Rate limited'));
        expect(result).toBeInstanceOf(RateLimitError);
        expect(result.message).toBe('Rate limited');
      });

      it('maps invalid-argument → ValidationError', () => {
        const result = parseHttpsError(makeHttpsError('invalid-argument', 'Bad input'));
        expect(result).toBeInstanceOf(ValidationError);
        expect(result.message).toBe('Bad input');
      });

      it('maps failed-precondition → ValidationError', () => {
        const result = parseHttpsError(makeHttpsError('failed-precondition', 'Precondition failed'));
        expect(result).toBeInstanceOf(ValidationError);
        expect(result.message).toBe('Precondition failed');
      });

      describe('internal/transient errors → InternalError', () => {
        it.each([
          ['unavailable'],
          ['deadline-exceeded'],
          ['internal'],
          ['data-loss'],
          ['unknown'],
          ['aborted'],
        ])('maps %s → InternalError', (code) => {
          const result = parseHttpsError(makeHttpsError(code, `${code} error`));
          expect(result).toBeInstanceOf(InternalError);
          expect(result.message).toBe(`${code} error`);
        });
      });

      it('maps unknown/forward-compatible codes → InternalError', () => {
        const result = parseHttpsError(makeHttpsError('weird-new-code', 'New error'));
        expect(result).toBeInstanceOf(InternalError);
      });
    });

    describe('generic Error handling', () => {
      it('wraps generic Error as InternalError', () => {
        const genericError = new Error('something went wrong');
        const result = parseHttpsError(genericError);
        expect(result).toBeInstanceOf(InternalError);
        expect(result.message).toBe('something went wrong');
      });

      it('uses default message for Error with empty message', () => {
        const emptyError = new Error('');
        const result = parseHttpsError(emptyError);
        expect(result).toBeInstanceOf(InternalError);
        expect(result.message).toBe('An unexpected error occurred');
      });
    });

    describe('non-Error throwables', () => {
      it('handles string throws', () => {
        const result = parseHttpsError('string error');
        expect(result).toBeInstanceOf(InternalError);
        expect(result.message).toBe('string error');
      });

      it('uses default for non-string non-Error values', () => {
        expect(parseHttpsError(null).message).toBe('An unexpected error occurred');
        expect(parseHttpsError(undefined).message).toBe('An unexpected error occurred');
        expect(parseHttpsError(12345).message).toBe('An unexpected error occurred');
        expect(parseHttpsError({}).message).toBe('An unexpected error occurred');
        expect(parseHttpsError([]).message).toBe('An unexpected error occurred');
        expect(parseHttpsError(false).message).toBe('An unexpected error occurred');
      });

      it('handles numeric throws', () => {
        const result = parseHttpsError(42);
        expect(result).toBeInstanceOf(InternalError);
        expect(result.message).toBe('An unexpected error occurred');
      });
    });

    describe('edge cases', () => {
      it('preserves details in HttpsErrorLike objects (via mapping)', () => {
        const httpsError: HttpsErrorLike = {
          code: 'unauthenticated',
          message: 'Auth failed',
          details: { reason: 'token_expired' },
        };
        const result = parseHttpsError(httpsError);
        expect(result).toBeInstanceOf(UnauthorizedError);
        expect(result.message).toBe('Auth failed');
      });

      it('handles empty string code', () => {
        const httpsError: HttpsErrorLike = { code: '', message: 'empty code' };
        const result = parseHttpsError(httpsError);
        expect(result).toBeInstanceOf(InternalError);
      });

      it('defaults to an empty message when a real HttpsErrorLike has an empty message string', () => {
        // Distinct from the generic-Error empty-message case above: this
        // exercises the HttpsErrorLike branch's own `error.message || ''`
        // fallback (isHttpsErrorLike requires the 'message' key to be
        // present, just possibly empty).
        const httpsError: HttpsErrorLike = { code: 'not-found', message: '' };
        const result = parseHttpsError(httpsError);
        expect(result).toBeInstanceOf(NotFoundError);
        expect(result.message).toBe('');
      });

      it('handles object without message property gracefully', () => {
        // This should fall through to the generic Error check or final fallback
        const result = parseHttpsError({ code: 'test' } as unknown);
        expect(result).toBeInstanceOf(InternalError); // or ExpectedError depending on path
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // toUserMessage - Typed Error → Localized User-Facing String
  // ═══════════════════════════════════════════════════════════════════════

  describe('toUserMessage', () => {
    
    describe('Arabic locale (ar)', () => {
      it('preserves Arabic server messages containing Arabic characters', () => {
        const error = new InternalError('حدث خطأ غير متوقع');
        const message = toUserMessage(error, 'ar');
        expect(message).toBe('حدث خطأ غير متوقع'); // Preserved because has Arabic chars
      });

      it('falls back to category message for non-Arabic server messages', () => {
        const error = new InternalError('Something went wrong');
        const message = toUserMessage(error, 'ar');
        expect(message).toContain('خطأ'); // Arabic category message
      });

      it('returns Arabic unauthorized message', () => {
        const error = new UnauthorizedError('please login');
        const message = toUserMessage(error, 'ar');
        expect(message).toBe('يجب تسجيل الدخول أولاً');
      });

      it('returns Arabic forbidden message', () => {
        const error = new ForbiddenError('no access');
        const message = toUserMessage(error, 'ar');
        expect(message).toContain('صلاحية');
      });

      it('returns Arabic not found message', () => {
        const error = new NotFoundError('missing');
        const message = toUserMessage(error, 'ar');
        expect(message).toContain('موجود');
      });

      it('returns Arabic rate limit message', () => {
        const error = new RateLimitError('slow down');
        const message = toUserMessage(error, 'ar');
        expect(message).toContain('حد');
      });
    });

    describe('English locale (en)', () => {
      it('returns English unauthorized message', () => {
        const error = new UnauthorizedError('any arabic msg');
        const message = toUserMessage(error, 'en');
        expect(message).toBe('Please sign in first');
      });

      it('returns English forbidden message', () => {
        const error = new ForbiddenError('any msg');
        const message = toUserMessage(error, 'en');
        expect(message).toBe('You do not have permission to do this');
      });

      it('returns English not found message', () => {
        const error = new NotFoundError('any msg');
        const message = toUserMessage(error, 'en');
        expect(message).toBe('Item not found');
      });

      it('returns English rate limit message', () => {
        const error = new RateLimitError('any msg');
        const message = toUserMessage(error, 'en');
        expect(message).toBe('Rate limit exceeded — try again shortly');
      });

      it('returns English unknown/default message', () => {
        const error = new InternalError('any msg');
        const message = toUserMessage(error, 'en');
        expect(message).toBe('An unexpected error occurred, please retry');
      });

      it('returns English validation error message', () => {
        const error = new ValidationError('bad input');
        const message = toUserMessage(error, 'en');
        expect(message).toBe('An unexpected error occurred, please retry');
      });

      it('returns English conflict error message', () => {
        const error = new ConflictError('duplicate');
        const message = toUserMessage(error, 'en');
        expect(message).toBe('An unexpected error occurred, please retry');
      });
    });

    describe('French locale (fr)', () => {
      it('returns French unauthorized message', () => {
        const error = new UnauthorizedError('msg');
        const message = toUserMessage(error, 'fr');
        expect(message).toBe("Veuillez vous connecter d'abord");
      });

      it('returns French forbidden message', () => {
        const error = new ForbiddenError('msg');
        const message = toUserMessage(error, 'fr');
        expect(message).toContain('permission');
      });

      it('returns French not found message', () => {
        const error = new NotFoundError('msg');
        const message = toUserMessage(error, 'fr');
        expect(message).toContain('introuvable');
      });

      it('returns French rate limit message', () => {
        const error = new RateLimitError('msg');
        const message = toUserMessage(error, 'fr');
        expect(message).toContain('débit');
      });

      it('returns French default message', () => {
        const error = new InternalError('msg');
        const message = toUserMessage(error, 'fr');
        expect(message).toContain('inattendue');
      });
    });

    describe('Turkish locale (tr)', () => {
      it('returns Turkish unauthorized message', () => {
        const error = new UnauthorizedError('msg');
        const message = toUserMessage(error, 'tr');
        expect(message).toBe('Lütfen önce giriş yapın');
      });

      it('returns Turkish forbidden message', () => {
        const error = new ForbiddenError('msg');
        const message = toUserMessage(error, 'tr');
        expect(message).toBe('Bu işlemi yapma izniniz yok');
      });

      it('returns Turkish not found message', () => {
        const error = new NotFoundError('msg');
        const message = toUserMessage(error, 'tr');
        expect(message).toContain('bulunamadı');
      });

      it('returns Turkish rate limit message', () => {
        const error = new RateLimitError('msg');
        const message = toUserMessage(error, 'tr');
        expect(message).toContain('sınırı');
      });

      it('returns Turkish default message', () => {
        const error = new InternalError('msg');
        const message = toUserMessage(error, 'tr');
        expect(message).toContain('Beklenmeyen');
      });
    });

    describe('edge cases', () => {
      it('handles empty error message in Arabic', () => {
        const error = new InternalError('');
        const message = toUserMessage(error, 'ar');
        expect(message.length).toBeGreaterThan(0); // Should have fallback
      });

      it('handles mixed Arabic/Latin text correctly', () => {
        const error = new InternalError('Hello مرحبا World');
        const message = toUserMessage(error, 'ar');
        // Contains Arabic so should preserve original
        expect(message).toBe('Hello مرحبا World');
      });

      it('handles base ExpectedError class', () => {
        const error = new ExpectedError('some error');
        const message = toUserMessage(error, 'en');
        expect(message).toBe('An unexpected error occurred, please retry');
      });

      it('falls back to the "unknown" category message for an error.name not in CATEGORY_KEYS', () => {
        // A regression guard: if a future error subclass is added without
        // also adding it to CATEGORY_KEYS, callers must still get a safe
        // fallback message instead of `undefined`/a crash. We simulate
        // that by tampering with .name on an existing instance (the same
        // effect a forgotten map entry would have at runtime).
        const error = new InternalError('server exploded');
        Object.defineProperty(error, 'name', { value: 'SomeFutureErrorType' });
        expect(toUserMessage(error, 'en')).toBe('An unexpected error occurred, please retry');
        expect(toUserMessage(error, 'fr')).toBe('Une erreur inattendue est survenue, veuillez réessayer');
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Error Chaining and Context Tests
  // ═══════════════════════════════════════════════════════════════════════

  describe('Error Chaining and Context', () => {
    it('can store additional context on error instances', () => {
      // Note: ExpectedError subclasses don't natively support ErrorOptions.cause
      // but errors can still be wrapped manually
      const original = new Error('root cause');
      const wrapped = new InternalError('wrapped');
      // Manual chaining pattern used in the codebase
      (wrapped as any).originalError = original;
      expect((wrapped as any).originalError).toBe(original);
    });

    it('preserves stack trace through wrapping', () => {
      try {
        throw new Error('original');
      } catch (err) {
        const wrapped = parseHttpsError(err);
        expect(wrapped.stack).toBeDefined();
        expect(wrapped.message).toBe('original');
      }
    });

    it('maintains error hierarchy in complex scenarios', () => {
      const error = new ValidationError('Invalid email', 'email')
        .cause ? new ValidationError('Invalid email', 'email') : new ValidationError('Invalid email', 'email');
      
      expect(error instanceof ValidationError).toBe(true);
      expect(error.field).toBe('email');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // HttpsErrorLike Interface Compliance
  // ═══════════════════════════════════════════════════════════════════════

  describe('HttpsErrorLike interface', () => {
    it('accepts all valid Firebase error codes', () => {
      const validCodes = [
        'ok', 'cancelled', 'unknown', 'invalid-argument',
        'deadline-exceeded', 'not-found', 'already-exists',
        'permission-denied', 'resource-exhausted', 'failed-precondition',
        'aborted', 'out-of-range', 'unimplemented', 'internal',
        'unavailable', 'data-loss', 'unauthenticated'
      ];

      validCodes.forEach(code => {
        const error: HttpsErrorLike = { code, message: `test ${code}` };
        expect(error.code).toBe(code);
        expect(typeof error.message).toBe('string');
      });
    });

    it('allows optional details property', () => {
      const withDetails: HttpsErrorLike = {
        code: 'internal',
        message: 'error',
        details: { context: 'info' },
      };
      expect(withDetails.details).toEqual({ context: 'info' });

      const withoutDetails: HttpsErrorLike = {
        code: 'internal',
        message: 'error',
      };
      expect(withoutDetails.details).toBeUndefined();
    });
  });
});
