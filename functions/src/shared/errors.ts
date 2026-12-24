// ============================================================
//  V21 Phase 32 — Typed error classes for Cloud Functions
// ============================================================
//
//  Today, functions/src/index.ts throws `HttpsError` directly with an
//  Arabic message string. This works but has two gaps:
//
//    1. The error CODE (invalid-argument, permission-denied, etc.)
//       is decided at every throw site, so the same logical error
//       (e.g. "user not found") might be thrown as `not-found` in
//       one callable and `invalid-argument` in another.
//    2. The Arabic message is also decided at every throw site, so
//       a user sees different wording for the same error from
//       different callables.
//
//  This module introduces a typed error hierarchy that:
//    - Names each logical error class (ValidationError,
//      UnauthorizedError, ForbiddenError, NotFoundError,
//      ConflictError, RateLimitError, InternalError).
//    - Carries an optional `field` for ValidationError (so the
//      client can highlight the offending form field) and an
//      optional `retryAfterMs` for RateLimitError (so the client
//      can show a "try again in X seconds" countdown).
//    - Maps each typed error to a canonical HttpsError code via
//      `toHttpsError(error)` — a single mapping function that
//      callables can adopt incrementally.
//
//  IMPORTANT: index.ts is NOT modified (V21-BACKEND owns it). This
//  module is the reference; the MIGRATION_GUIDE documents how to
//  adopt it callably-by-callably.
// ============================================================

import { HttpsError } from 'firebase-functions/v2/https';

// ── Base class ─────────────────────────────────────────────────────────────
//
//  All typed errors extend this. `name` is set per-subclass so
//  `error instanceof ExpectedError` works (and Sentry can group by
//  `name`). `cause` is forwarded to Error so the original stack is
//  preserved when wrapping.
export class ExpectedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ExpectedError';
  }
}

// ── ValidationError ────────────────────────────────────────────────────────
//
//  Input validation failure (wrong type, out of range, regex mismatch,
//  missing required field, etc.). Maps to HttpsError 'invalid-argument'.
//  `field` is the offending input field name — the client can use it to
//  highlight the form input.
export class ValidationError extends ExpectedError {
  constructor(message: string, public readonly field?: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

// ── UnauthorizedError ──────────────────────────────────────────────────────
//
//  The caller is not signed in (no `req.auth`). Maps to
//  HttpsError 'unauthenticated'. Distinct from ForbiddenError
//  (which means "signed in but not allowed").
export class UnauthorizedError extends ExpectedError {
  constructor(message: string) {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

// ── ForbiddenError ─────────────────────────────────────────────────────────
//
//  The caller is signed in but lacks the permission / role / MFA factor
//  required for the action. Maps to HttpsError 'permission-denied'.
export class ForbiddenError extends ExpectedError {
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

// ── NotFoundError ──────────────────────────────────────────────────────────
//
//  The referenced resource (product, comment, review, transaction, etc.)
//  does not exist. Maps to HttpsError 'not-found'.
export class NotFoundError extends ExpectedError {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

// ── ConflictError ──────────────────────────────────────────────────────────
//
//  The request conflicts with the current state of the resource (e.g.
//  a duplicate review, a verified transaction already consumed, a
//  product already in pending moderation). Maps to HttpsError
//  'already-exists'.
export class ConflictError extends ExpectedError {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

// ── RateLimitError ─────────────────────────────────────────────────────────
//
//  The caller has exceeded the per-window rate cap for this action.
//  Maps to HttpsError 'resource-exhausted'. `retryAfterMs` is the
//  number of milliseconds until the next call will succeed — the
//  client can use it for a countdown UI.
export class RateLimitError extends ExpectedError {
  constructor(message: string, public readonly retryAfterMs?: number) {
    super(message);
    this.name = 'RateLimitError';
  }
}

// ── InternalError ──────────────────────────────────────────────────────────
//
//  An unexpected server-side failure (Firestore unreachable, Auth API
//  5xx, an exception we don't recognize). Maps to HttpsError
//  'internal'. The user-facing message should be generic ("internal
//  error"); the specific cause goes to Sentry via `cause`.
export class InternalError extends ExpectedError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'InternalError';
  }
}

// ── toHttpsError — typed error → HttpsError mapper ─────────────────────────
//
//  The single mapping function. Callables wrap their logic in a
//  try/catch:
//
//    try {
//      ... do work ...
//    } catch (err) {
//      throw toHttpsError(err);
//    }
//
//  This:
//    - Maps each typed error to its canonical HttpsError code.
//    - Passes through HttpsError instances thrown by validation
//      helpers (so a callable that mixes the two patterns doesn't
//      double-wrap).
//    - Wraps unrecognized errors as InternalError → 'internal', so
//      a bug in the callable surfaces as a generic 500 (not a stack
//      trace leaked to the client).
//
//  The `details` field on HttpsError is left undefined — Sentry
//  captures the full stack server-side; the client only needs the
//  user-facing message.
export function toHttpsError(error: unknown): HttpsError {
  // Already an HttpsError — pass through (validation helpers throw
  // these directly today).
  if (error instanceof HttpsError) return error;

  if (error instanceof ValidationError) {
    return new HttpsError('invalid-argument', error.message);
  }
  if (error instanceof UnauthorizedError) {
    return new HttpsError('unauthenticated', error.message);
  }
  if (error instanceof ForbiddenError) {
    return new HttpsError('permission-denied', error.message);
  }
  if (error instanceof NotFoundError) {
    return new HttpsError('not-found', error.message);
  }
  if (error instanceof ConflictError) {
    return new HttpsError('already-exists', error.message);
  }
  if (error instanceof RateLimitError) {
    return new HttpsError('resource-exhausted', error.message);
  }
  if (error instanceof InternalError) {
    return new HttpsError('internal', error.message);
  }

  // Unknown error — wrap as InternalError. Don't leak the original
  // message (could contain PII or implementation details) — use a
  // generic Arabic string the client already has a translation for.
  return new HttpsError('internal', 'حدث خطأ غير متوقع، حاول مرة أخرى');
}
