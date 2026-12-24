// ============================================================
//  V21 Phase 34 — Client-side typed error classes
// ============================================================
//
//  Mirrors the server-side `functions/src/shared/errors.ts` hierarchy
//  but for the CLIENT. The client receives an `HttpsError` from a
//  callable (or a generic Error from a Firestore SDK call), and needs
//  to:
//    1. Map it to a typed `ExpectedError` subclass so the UI can branch
//       on the error category (e.g. show a "Sign in" CTA for
//       UnauthorizedError vs. a generic toast for InternalError).
//    2. Produce a localized user-facing message via `toUserMessage(err,
//       locale)` — the Arabic / English / French / Turkish translations
//       live in src/locales/* (V21 Phase 20).
//
//  Why a separate client-side hierarchy (not import from
//  functions/src/shared/errors.ts)?
//    - The client bundle can't import `firebase-functions/v2/https`
//      (server-only module). The shared server errors extend Error,
//      not HttpsError, but the `toHttpsError` mapper imports
//      HttpsError — which would bloat the client bundle.
//    - The client needs `parseHttpsError(error)` (server → client) +
//      `toUserMessage(error, locale)` (client → string), which the
//      server module has no equivalent of.
//    - The client doesn't need RateLimitError's `retryAfterMs` (the
//      server doesn't send it today; we treat rate-limit errors as a
//      generic "try again shortly" message).
// ============================================================

// ── Typed error hierarchy ──────────────────────────────────────────────────
//
//  Each subclass sets `name` so `error instanceof X` works AND so
//  Sentry can group by `name`. The message field is the developer-
//  facing English string (for debugging); the user-facing message is
//  produced by `toUserMessage(error, locale)`.

export class ExpectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpectedError';
  }
}

export class ValidationError extends ExpectedError {
  constructor(message: string, public readonly field?: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class UnauthorizedError extends ExpectedError {
  constructor(message: string) {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends ExpectedError {
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends ExpectedError {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends ExpectedError {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class RateLimitError extends ExpectedError {
  constructor(message: string, public readonly retryAfterMs?: number) {
    super(message);
    this.name = 'RateLimitError';
  }
}

export class InternalError extends ExpectedError {
  constructor(message: string) {
    super(message);
    this.name = 'InternalError';
  }
}

// ── Firebase HttpsError shape ───────────────────────────────────────────────
//
//  The `firebase/functions` SDK throws an `HttpsError` when a callable
//  fails. The shape (subset we care about) is:
//    { code: FunctionsErrorCode, message: string, details?: unknown }
//
//  We don't import the actual type (to avoid pulling the firebase
//  functions SDK into this module's import graph at type-check time —
//  this file is meant to be importable from any context, including
//  vitest unit tests). The structural interface below matches.
export interface HttpsErrorLike {
  code:
    | 'ok'
    | 'cancelled'
    | 'unknown'
    | 'invalid-argument'
    | 'deadline-exceeded'
    | 'not-found'
    | 'already-exists'
    | 'permission-denied'
    | 'resource-exhausted'
    | 'failed-precondition'
    | 'aborted'
    | 'out-of-range'
    | 'unimplemented'
    | 'internal'
    | 'unavailable'
    | 'data-loss'
    | 'unauthenticated'
    | string; // accept forward-compatible codes
  message: string;
  details?: unknown;
}

// ── parseHttpsError — server error → typed client error ────────────────────
//
//  Takes whatever a callable / Firestore SDK throws and returns the
//  matching ExpectedError subclass. The mapping is:
//
//    HttpsError code 'unauthenticated'      → UnauthorizedError
//    HttpsError code 'permission-denied'    → ForbiddenError
//    HttpsError code 'not-found'            → NotFoundError
//    HttpsError code 'already-exists'       → ConflictError
//    HttpsError code 'resource-exhausted'   → RateLimitError
//    HttpsError code 'invalid-argument'     → ValidationError
//    HttpsError code 'unavailable'          → InternalError (transient)
//    HttpsError code 'internal' / other     → InternalError
//    Generic Error (no .code)               → InternalError
//
//  The Arabic message from the server is preserved on the returned
//  error's `message` field — `toUserMessage` will use it as-is for
//  Arabic-locale users, and translate the error CATEGORY for other
//  locales (so an English-locale user sees "Network error — check
//  your connection" rather than the Arabic string the server sent).
export function parseHttpsError(error: unknown): ExpectedError {
  // Already an ExpectedError — pass through (so a try/catch that
  // re-wraps doesn't double-wrap).
  if (error instanceof ExpectedError) return error;

  if (isHttpsErrorLike(error)) {
    const code = error.code;
    const message = error.message || '';
    switch (code) {
      case 'unauthenticated':
        return new UnauthorizedError(message);
      case 'permission-denied':
        return new ForbiddenError(message);
      case 'not-found':
        return new NotFoundError(message);
      case 'already-exists':
        return new ConflictError(message);
      case 'resource-exhausted':
        return new RateLimitError(message);
      case 'invalid-argument':
      case 'failed-precondition':
        return new ValidationError(message);
      case 'unavailable':
      case 'deadline-exceeded':
      case 'internal':
      case 'data-loss':
      case 'unknown':
      case 'aborted':
        return new InternalError(message);
      default:
        // Forward-compatible: unknown codes are treated as InternalError.
        return new InternalError(message);
    }
  }

  // Generic Error — wrap as InternalError, preserving the message.
  if (error instanceof Error) {
    return new InternalError(error.message || 'An unexpected error occurred');
  }

  // Non-Error throw (string, number, undefined) — stringify defensively.
  return new InternalError(
    typeof error === 'string' ? error : 'An unexpected error occurred',
  );
}

function isHttpsErrorLike(error: unknown): error is HttpsErrorLike {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string' &&
    'message' in error
  );
}

// ── toUserMessage — typed error → localized user-facing string ─────────────
//
//  Maps an ExpectedError subclass to a localized message via the
//  i18n dictionary (src/locales/*). The Arabic-locale path preserves
//  the server's original Arabic message (the server is the source of
//  truth for the precise wording); other locales fall back to the
//  locale's `errors.*` translation for the error CATEGORY.
//
//  Usage in a React component:
//
//    import { useLocale } from '@/lib/i18n';
//    import { parseHttpsError, toUserMessage } from '@/lib/errors';
//
//    const { locale, t } = useLocale();
//    try {
//      await createProductRemote(input);
//    } catch (err) {
//      const typed = parseHttpsError(err);
//      showToast(t('errors.title') /* or directly: */, toUserMessage(typed, locale));
//    }
//
//  Note: this function takes the locale CODE ('ar' | 'en' | 'fr' | 'tr'),
//  not the `t` function — so it's callable from non-React contexts
//  (analytics, error reporting) too.
export function toUserMessage(
  error: ExpectedError,
  locale: 'ar' | 'en' | 'fr' | 'tr',
): string {
  // For Arabic, prefer the server's original message (it's already
  // Arabic + already user-facing). Fall back to the category message
  // only if the server sent an empty/English message.
  if (locale === 'ar') {
    if (error.message && /[\u0600-\u06FF]/.test(error.message)) {
      return error.message;
    }
    return categoryMessageAr(error);
  }

  // For other locales, use the locale's category translation.
  return categoryMessage(error, locale);
}

// ── Category → localized message ───────────────────────────────────────────
//
//  The dictionary keys (errors.unauthorized, errors.forbidden, etc.)
//  exist in all four locale files (verified at V21 Phase 20 commit).
//  If a future locale drops one, `t()` falls back to English, then to
//  the key itself — so a missing translation is visible but doesn't
//  crash.

const CATEGORY_KEYS: Record<string, string> = {
  ValidationError: 'errors.unknown',
  UnauthorizedError: 'errors.unauthorized',
  ForbiddenError: 'errors.forbidden',
  NotFoundError: 'errors.notFound',
  ConflictError: 'errors.unknown',
  RateLimitError: 'errors.rateLimit',
  InternalError: 'errors.unknown',
  ExpectedError: 'errors.unknown',
};

function categoryMessage(
  error: ExpectedError,
  locale: 'ar' | 'en' | 'fr' | 'tr',
): string {
  const key = CATEGORY_KEYS[error.name] || 'errors.unknown';
  return translateStatic(key, locale);
}

function categoryMessageAr(error: ExpectedError): string {
  return categoryMessage(error, 'ar');
}

// ── Minimal static translator ──────────────────────────────────────────────
//
//  We deliberately DON'T import `t()` from src/lib/i18n here — that
//  would create a circular import (i18n.ts → locales/*.ts → no
//  dependency on errors.ts, but a future change could flip that).
//  Instead, we duplicate the four `errors.*` strings the client-side
//  error layer needs. The set is small (6 keys × 4 locales = 24
//  strings) and changes very rarely.
//
//  The src/locales/*.ts files remain the source of truth; if a
//  translation drifts here, the e2e tests will catch it (the e2e
//  suite asserts the user-facing toast text against the locale files).
const STATIC_MESSAGES: Record<string, Record<'ar' | 'en' | 'fr' | 'tr', string>> = {
  'errors.unauthorized': {
    ar: 'يجب تسجيل الدخول أولاً',
    en: 'Please sign in first',
    fr: 'Veuillez vous connecter d\'abord',
    tr: 'Lütfen önce giriş yapın',
  },
  'errors.forbidden': {
    ar: 'لا تملك الصلاحية للقيام بهذا الإجراء',
    en: 'You do not have permission to do this',
    fr: 'Vous n\'avez pas la permission d\'effectuer cette action',
    tr: 'Bu işlemi yapma izniniz yok',
  },
  'errors.notFound': {
    ar: 'العنصر غير موجود',
    en: 'Item not found',
    fr: 'Élément introuvable',
    tr: 'Öğe bulunamadı',
  },
  'errors.rateLimit': {
    ar: 'تم تجاوز الحد المسموح، حاول مرة أخرى لاحقًا',
    en: 'Rate limit exceeded — try again shortly',
    fr: 'Limite de débit dépassée — réessayez bientôt',
    tr: 'Hız sınırı aşıldı — kısa bir süre sonra tekrar deneyin',
  },
  'errors.unknown': {
    ar: 'حدث خطأ غير متوقع، حاول مرة أخرى',
    en: 'An unexpected error occurred, please retry',
    fr: 'Une erreur inattendue est survenue, veuillez réessayer',
    tr: 'Beklenmeyen bir hata oluştu, lütfen tekrar deneyin',
  },
};

function translateStatic(key: string, locale: 'ar' | 'en' | 'fr' | 'tr'): string {
  const entry = STATIC_MESSAGES[key];
  // Every key ever passed in here (via CATEGORY_KEYS, including its
  // 'errors.unknown' fallback) has a matching STATIC_MESSAGES entry with
  // all 4 locales filled — verified by categoryMessage()'s own fallback
  // chain and the dictionary above. This branch is unreachable through the
  // public API today; it's kept as a defensive guard against a future key
  // being added to CATEGORY_KEYS without a matching dictionary entry, so a
  // future miss fails soft (returns the key) instead of throwing.
  /* v8 ignore next 2 */
  if (!entry) return key;
  // Same reasoning: every entry has all 4 locales populated today, so the
  // `entry.en || key` fallbacks are unreachable via the public API — kept
  // as a defensive guard against a future entry shipping with a hole.
  /* v8 ignore next */
  return entry[locale] || entry.en || key;
}
