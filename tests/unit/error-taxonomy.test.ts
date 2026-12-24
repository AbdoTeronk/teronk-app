// ============================================================
//  Unit Tests for src/lib/error-taxonomy.ts
// ============================================================
//  Closes a real coverage gap: this module was at 0%. It is pure
//  TypeScript (enum + mapping tables + a class extending Error) with
//  no Firebase/DOM dependency, so it's fully unit-testable.
// ============================================================

import { describe, it, expect } from 'vitest';
import {
  ErrorCode,
  TeronkError,
  getStatusCode,
  isRetryable,
  toHttpsErrorCode,
  getI18nKey,
  createError,
  authError,
  authzError,
  validationError,
  notFoundError,
  conflictError,
  rateLimitError,
  internalError,
  isTeronkError,
  hasErrorCode,
} from '../../src/lib/error-taxonomy';

describe('error-taxonomy', () => {
  describe('getStatusCode', () => {
    it('maps known auth codes to 401', () => {
      expect(getStatusCode(ErrorCode.UNAUTHENTICATED)).toBe(401);
      expect(getStatusCode(ErrorCode.SESSION_EXPIRED)).toBe(401);
      expect(getStatusCode(ErrorCode.INVALID_CREDENTIALS)).toBe(401);
    });

    it('maps known authz codes to 403', () => {
      expect(getStatusCode(ErrorCode.MFA_REQUIRED)).toBe(403);
      expect(getStatusCode(ErrorCode.PERMISSION_DENIED)).toBe(403);
      expect(getStatusCode(ErrorCode.SUSPENDED_ACCOUNT)).toBe(403);
    });

    it('maps validation codes to 400', () => {
      expect(getStatusCode(ErrorCode.INVALID_ARGUMENT)).toBe(400);
      expect(getStatusCode(ErrorCode.INVALID_EMAIL)).toBe(400);
    });

    it('maps not found to 404 and conflicts to 409', () => {
      expect(getStatusCode(ErrorCode.NOT_FOUND)).toBe(404);
      expect(getStatusCode(ErrorCode.ALREADY_EXISTS)).toBe(409);
      expect(getStatusCode(ErrorCode.IDEMPOTENCY_CONFLICT)).toBe(409);
    });

    it('maps rate limit codes to 429', () => {
      expect(getStatusCode(ErrorCode.RATE_LIMITED)).toBe(429);
      expect(getStatusCode(ErrorCode.TOO_MANY_REQUESTS)).toBe(429);
    });

    it('maps payment codes appropriately', () => {
      expect(getStatusCode(ErrorCode.PAYMENT_FAILED)).toBe(402);
      expect(getStatusCode(ErrorCode.PAYMENT_EXPIRED)).toBe(410);
      expect(getStatusCode(ErrorCode.WEBHOOK_VERIFICATION_FAILED)).toBe(401);
    });

    it('maps external service codes to 502', () => {
      expect(getStatusCode(ErrorCode.STRIPE_ERROR)).toBe(502);
      expect(getStatusCode(ErrorCode.PAYMOB_ERROR)).toBe(502);
      expect(getStatusCode(ErrorCode.CLOUDINARY_UPLOAD_FAILED)).toBe(502);
    });

    it('maps system errors to their 5xx codes', () => {
      expect(getStatusCode(ErrorCode.INTERNAL_ERROR)).toBe(500);
      expect(getStatusCode(ErrorCode.SERVICE_UNAVAILABLE)).toBe(503);
      expect(getStatusCode(ErrorCode.TIMEOUT)).toBe(504);
    });

    it('falls back to 500 for a code with no explicit mapping', () => {
      expect(getStatusCode(ErrorCode.RESOURCE_EXHAUSTED)).toBe(500);
    });
  });

  describe('isRetryable', () => {
    it('marks transient/external errors as retryable', () => {
      expect(isRetryable(ErrorCode.SERVICE_UNAVAILABLE)).toBe(true);
      expect(isRetryable(ErrorCode.TIMEOUT)).toBe(true);
      expect(isRetryable(ErrorCode.NETWORK_ERROR)).toBe(true);
      expect(isRetryable(ErrorCode.STRIPE_ERROR)).toBe(true);
      expect(isRetryable(ErrorCode.RATE_LIMITED)).toBe(true);
    });

    it('marks permanent/client errors as not retryable', () => {
      expect(isRetryable(ErrorCode.UNAUTHENTICATED)).toBe(false);
      expect(isRetryable(ErrorCode.INVALID_ARGUMENT)).toBe(false);
      expect(isRetryable(ErrorCode.NOT_FOUND)).toBe(false);
      expect(isRetryable(ErrorCode.PERMISSION_DENIED)).toBe(false);
    });
  });

  describe('toHttpsErrorCode', () => {
    it('maps to standard Firebase HttpsError code strings', () => {
      expect(toHttpsErrorCode(ErrorCode.UNAUTHENTICATED)).toBe('unauthenticated');
      expect(toHttpsErrorCode(ErrorCode.PERMISSION_DENIED)).toBe('permission-denied');
      expect(toHttpsErrorCode(ErrorCode.INVALID_ARGUMENT)).toBe('invalid-argument');
      expect(toHttpsErrorCode(ErrorCode.NOT_FOUND)).toBe('not-found');
      expect(toHttpsErrorCode(ErrorCode.ALREADY_EXISTS)).toBe('already-exists');
      expect(toHttpsErrorCode(ErrorCode.RATE_LIMITED)).toBe('resource-exhausted');
      expect(toHttpsErrorCode(ErrorCode.TIMEOUT)).toBe('deadline-exceeded');
      expect(toHttpsErrorCode(ErrorCode.SERVICE_UNAVAILABLE)).toBe('unavailable');
      expect(toHttpsErrorCode(ErrorCode.ABORTED)).toBe('aborted');
    });

    it('falls back to internal for an unmapped code', () => {
      expect(toHttpsErrorCode(ErrorCode.RESOURCE_EXHAUSTED)).toBe('internal');
    });
  });

  describe('getI18nKey', () => {
    it('maps known codes to their i18n key', () => {
      expect(getI18nKey(ErrorCode.UNAUTHENTICATED)).toBe('errors.unauthenticated');
      expect(getI18nKey(ErrorCode.MFA_REQUIRED)).toBe('errors.mfaRequired');
      expect(getI18nKey(ErrorCode.NOT_FOUND)).toBe('errors.notFound');
    });

    it('falls back to errors.unknown for an unmapped code', () => {
      // Every current ErrorCode enum member has a mapping except this
      // helper's own fallback path — force it via a cast to simulate
      // an unrecognized future code reaching this function.
      expect(getI18nKey('SOME_FUTURE_CODE' as ErrorCode)).toBe('errors.unknown');
    });
  });

  describe('TeronkError', () => {
    it('auto-derives statusCode and retryable when not provided', () => {
      const err = new TeronkError({ code: ErrorCode.NOT_FOUND, message: 'missing' });
      expect(err).toBeInstanceOf(Error);
      expect(err.name).toBe('TeronkError');
      expect(err.code).toBe(ErrorCode.NOT_FOUND);
      expect(err.statusCode).toBe(404);
      expect(err.retryable).toBe(false);
      expect(err.message).toBe('missing');
    });

    it('respects explicit statusCode/retryable overrides', () => {
      const err = new TeronkError({
        code: ErrorCode.INTERNAL_ERROR,
        message: 'oops',
        statusCode: 599,
        retryable: true,
      });
      expect(err.statusCode).toBe(599);
      expect(err.retryable).toBe(true);
    });

    it('carries details, cause, and correlationId', () => {
      const cause = new Error('root cause');
      const err = new TeronkError({
        code: ErrorCode.PAYMENT_FAILED,
        message: 'card declined',
        details: { orderId: 'o1' },
        cause,
        correlationId: 'corr-1',
        userMessage: 'Your card was declined',
      });
      expect(err.details).toEqual({ orderId: 'o1' });
      expect(err.cause).toBe(cause);
      expect(err.correlationId).toBe('corr-1');
      expect(err.userMessage).toBe('Your card was declined');
    });

    it('toJSON returns only client-safe fields, preferring userMessage', () => {
      const err = new TeronkError({
        code: ErrorCode.INTERNAL_ERROR,
        message: 'raw internal detail',
        userMessage: 'Something went wrong',
        details: { secretKey: 'should-not-leak' },
      });
      const json = err.toJSON();
      expect(json).toEqual({
        code: ErrorCode.INTERNAL_ERROR,
        message: 'Something went wrong',
        statusCode: 500,
        retryable: true,
      });
      expect(JSON.stringify(json)).not.toContain('secretKey');
    });

    it('toJSON falls back to message when no userMessage is set', () => {
      const err = new TeronkError({ code: ErrorCode.NOT_FOUND, message: 'x not found' });
      expect(err.toJSON().message).toBe('x not found');
    });

    it('toLogObject includes full internal detail for server logging', () => {
      const cause = new Error('db timeout');
      const err = new TeronkError({
        code: ErrorCode.INTERNAL_ERROR,
        message: 'internal',
        details: { a: 1 },
        cause,
        correlationId: 'corr-2',
      });
      const log = err.toLogObject();
      expect(log.name).toBe('TeronkError');
      expect(log.code).toBe(ErrorCode.INTERNAL_ERROR);
      expect(log.details).toEqual({ a: 1 });
      expect(log.correlationId).toBe('corr-2');
      expect(log.cause).toBe('db timeout');
    });

    it('toLogObject passes through a non-Error cause as-is', () => {
      const err = new TeronkError({
        code: ErrorCode.INTERNAL_ERROR,
        message: 'internal',
        cause: 'raw string cause',
      });
      expect(err.toLogObject().cause).toBe('raw string cause');
    });
  });

  describe('createError', () => {
    it('produces a TeronkError with auto-mapped statusCode/retryable', () => {
      const err = createError({ code: ErrorCode.RATE_LIMITED, message: 'slow down' });
      expect(err).toBeInstanceOf(TeronkError);
      expect(err.statusCode).toBe(429);
      expect(err.retryable).toBe(true);
    });
  });

  describe('convenience factories', () => {
    it('authError builds an auth-coded TeronkError', () => {
      const err = authError(ErrorCode.INVALID_CREDENTIALS, 'bad login');
      expect(err.code).toBe(ErrorCode.INVALID_CREDENTIALS);
      expect(err.statusCode).toBe(401);
    });

    it('authzError builds an authorization-coded TeronkError', () => {
      const err = authzError(ErrorCode.PERMISSION_DENIED, 'no access');
      expect(err.code).toBe(ErrorCode.PERMISSION_DENIED);
      expect(err.statusCode).toBe(403);
    });

    it('validationError builds a validation-coded TeronkError', () => {
      const err = validationError(ErrorCode.INVALID_EMAIL, 'bad email');
      expect(err.code).toBe(ErrorCode.INVALID_EMAIL);
      expect(err.statusCode).toBe(400);
    });

    it('notFoundError builds a NOT_FOUND error with a resource-based message', () => {
      const err = notFoundError('Product');
      expect(err.code).toBe(ErrorCode.NOT_FOUND);
      expect(err.message).toBe('Product not found');
    });

    it('conflictError builds a CONFLICT-coded TeronkError', () => {
      const err = conflictError('duplicate entry');
      expect(err.code).toBe(ErrorCode.CONFLICT);
      expect(err.statusCode).toBe(409);
    });

    it('rateLimitError includes retryAfterSeconds in details when given', () => {
      const err = rateLimitError(30);
      expect(err.code).toBe(ErrorCode.RATE_LIMITED);
      expect(err.details).toEqual({ retryAfterSeconds: 30 });
    });

    it('rateLimitError omits details when retryAfterSeconds is not given', () => {
      const err = rateLimitError();
      expect(err.details).toBeUndefined();
    });

    it('internalError uses a default message and safe userMessage', () => {
      const err = internalError();
      expect(err.code).toBe(ErrorCode.INTERNAL_ERROR);
      expect(err.message).toBe('An unexpected error occurred');
      expect(err.userMessage).toBe('An unexpected error occurred. Please try again.');
    });

    it('internalError accepts a custom message', () => {
      const err = internalError('db connection lost');
      expect(err.message).toBe('db connection lost');
    });
  });

  describe('isTeronkError / hasErrorCode', () => {
    it('recognizes a real TeronkError instance', () => {
      const err = notFoundError('X');
      expect(isTeronkError(err)).toBe(true);
    });

    it('recognizes a plain object shaped like a TeronkError', () => {
      const shaped = { code: ErrorCode.NOT_FOUND, message: 'x' };
      expect(isTeronkError(shaped)).toBe(true);
    });

    it('rejects a plain object with an unknown code string', () => {
      expect(isTeronkError({ code: 'NOT_A_REAL_CODE', message: 'x' })).toBe(false);
    });

    it('rejects primitives, null, and Error instances without a code', () => {
      expect(isTeronkError(null)).toBe(false);
      expect(isTeronkError(undefined)).toBe(false);
      expect(isTeronkError('plain string')).toBe(false);
      expect(isTeronkError(new Error('plain'))).toBe(false);
    });

    it('hasErrorCode matches the exact code only', () => {
      const err = notFoundError('X');
      expect(hasErrorCode(err, ErrorCode.NOT_FOUND)).toBe(true);
      expect(hasErrorCode(err, ErrorCode.CONFLICT)).toBe(false);
      expect(hasErrorCode(new Error('nope'), ErrorCode.NOT_FOUND)).toBe(false);
    });
  });
});
