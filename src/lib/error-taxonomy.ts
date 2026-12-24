/**
 * TERONK V57 — Unified Error Taxonomy
 * 
 * All application errors MUST use these standardized codes.
 * This enables:
 * - Consistent error handling across client/functions
 * - Safe error display to users (no internal details)
 * - Structured logging for Sentry
 * - i18n-friendly error messages
 * 
 * SECURITY RULES:
 * - NEVER include: database details, stack traces, secrets, provider internals
 * - ALWAYS include: user-safe message, code, actionable next step
 */

// ── Error Code Enumeration ──────────────────────────────────────────────────
//
//  Organized by domain for discoverability. Each code maps to:
//    - A canonical HTTP status code (via getStatusCode)
//    - A Firebase HttpsError code (via toHttpsErrorCode)
//    - An i18n message key (via getI18nKey)
//    - A retryable flag (via isRetryable)

export enum ErrorCode {
  // ── Authentication Errors ──────────────────────────────
  /** User is not signed in / session invalid */
  UNAUTHENTICATED = 'UNAUTHENTICATED',
  /** Session token has expired */
  SESSION_EXPIRED = 'SESSION_EXPIRED',
  /** MFA enrollment required before proceeding */
  MFA_REQUIRED = 'MFA_REQUIRED',
  /** Recent MFA verification required for sensitive action */
  MFA_RECENT_REQUIRED = 'MFA_RECENT_REQUIRED',
  /** Email/password combination incorrect */
  INVALID_CREDENTIALS = 'INVALID_CREDENTIALS',
  /** Account has been disabled by admin */
  ACCOUNT_DISABLED = 'ACCOUNT_DISABLED',
  /** Account has been permanently deleted */
  ACCOUNT_DELETED = 'ACCOUNT_DELETED',
  
  // ── Authorization Errors ───────────────────────────────
  /** User lacks permission for this action */
  PERMISSION_DENIED = 'PERMISSION_DENIED',
  /** User's role is insufficient */
  INSUFFICIENT_ROLE = 'INSUFFICIENT_ROLE',
  /** User does not own this resource */
  NOT_RESOURCE_OWNER = 'NOT_RESOURCE_OWNER',
  /** Account temporarily suspended */
  SUSPENDED_ACCOUNT = 'SUSPENDED_ACCOUNT',
  
  // ── Input Validation Errors ────────────────────────────
  /** Generic validation failure */
  INVALID_ARGUMENT = 'INVALID_ARGUMENT',
  /** Required field missing */
  MISSING_REQUIRED_FIELD = 'MISSING_REQUIRED_FIELD',
  /** Format does not match expected pattern */
  INVALID_FORMAT = 'INVALID_FORMAT',
  /** Value exceeds maximum length */
  TOO_LONG = 'TOO_LONG',
  /** Value below minimum length */
  TOO_SHORT = 'TOO_SHORT',
  /** Invalid email format */
  INVALID_EMAIL = 'INVALID_EMAIL',
  /** Invalid phone number format */
  INVALID_PHONE = 'INVALID_PHONE',
  
  // ── Resource Errors ────────────────────────────────────
  /** Requested resource not found */
  NOT_FOUND = 'NOT_FOUND',
  /** Resource already exists (duplicate) */
  ALREADY_EXISTS = 'ALREADY_EXISTS',
  /** Resource quota exhausted */
  RESOURCE_EXHAUSTED = 'RESOURCE_EXHAUSTED',
  /** Concurrent modification conflict */
  CONFLICT = 'CONFLICT',
  /** Resource state is stale (optimistic lock failure) */
  STALE_STATE = 'STALE_STATE',
  
  // ── Rate Limiting Errors ───────────────────────────────
  /** Rate limit exceeded for this action */
  RATE_LIMITED = 'RATE_LIMITED',
  /** Too many requests in time window */
  TOO_MANY_REQUESTS = 'TOO_MANY_REQUESTS',
  /** Temporarily blocked due to suspicious activity */
  TEMPORARILY_BLOCKED = 'TEMPORARILY_BLOCKED',
  
  // ── Payment Errors ─────────────────────────────────────
  /** Payment processing failed */
  PAYMENT_FAILED = 'PAYMENT_FAILED',
  /** Payment already completed for this order */
  PAYMENT_ALREADY_COMPLETED = 'PAYMENT_ALREADY_COMPLETED',
  /** Payment session expired */
  PAYMENT_EXPIRED = 'PAYMENT_EXPIRED',
  /** Payment amount invalid */
  INVALID_PAYMENT_AMOUNT = 'INVALID_PAYMENT_AMOUNT',
  /** Webhook signature verification failed */
  WEBHOOK_VERIFICATION_FAILED = 'WEBHOOK_VERIFICATION_FAILED',
  /** Idempotency key conflict */
  IDEMPOTENCY_CONFLICT = 'IDEMPOTENCY_CONFLICT',
  
  // ── External Service Errors ───────────────────────────
  /** Generic external service failure */
  EXTERNAL_SERVICE_ERROR = 'EXTERNAL_SERVICE_ERROR',
  /** Cloudinary upload/processing failed */
  CLOUDINARY_UPLOAD_FAILED = 'CLOUDINARY_UPLOAD_FAILED',
  /** Stripe API error */
  STRIPE_ERROR = 'STRIPE_ERROR',
  /** Paymob API error */
  PAYMOB_ERROR = 'PAYMOB_ERROR',
  /** Firebase service error */
  FIREBASE_ERROR = 'FIREBASE_ERROR',
  
  // ── System Errors ─────────────────────────────────────
  /** Unexpected internal error */
  INTERNAL_ERROR = 'INTERNAL_ERROR',
  /** Service temporarily unavailable */
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
  /** Operation timed out */
  TIMEOUT = 'TIMEOUT',
  /** Network connectivity error */
  NETWORK_ERROR = 'NETWORK_ERROR',
  /** Operation aborted by client/user */
  ABORTED = 'ABORTED',
}

// ── AppError Interface ──────────────────────────────────────────────────────
//
//  Standard shape for all application errors. Used by both client and server.
//  The `details` field is NEVER sent to clients — it's for logging only.

export interface AppError {
  code: ErrorCode;
  message: string;           // User-safe message (i18n key or text)
  userMessage?: string;      // Override for specific context
  details?: Record<string, unknown>; // Extra data for logging (NEVER sent to client)
  cause?: unknown;           // Original error for stack trace (matches native Error.cause, typed unknown)
  statusCode: number;        // HTTP status code
  retryable: boolean;        // Can client retry?
  correlationId?: string;    // Request tracing ID
}

// ── TeronkError Class ───────────────────────────────────────────────────────
//
//  The primary error class for all application errors. Implements AppError
//  and extends Error for compatibility with existing try/catch patterns.

export class TeronkError extends Error implements AppError {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;
  readonly correlationId?: string;
  readonly userMessage?: string;

  constructor(options: {
    code: ErrorCode;
    message: string;
    userMessage?: string;
    statusCode?: number;
    retryable?: boolean;
    details?: Record<string, unknown>;
    cause?: unknown;
    correlationId?: string;
  }) {
    super(options.message);
    this.name = 'TeronkError';
    this.code = options.code;
    this.message = options.message;
    this.userMessage = options.userMessage;
    this.statusCode = options.statusCode ?? getStatusCode(options.code);
    this.retryable = options.retryable ?? isRetryable(options.code);
    this.details = options.details;
    this.cause = options.cause;
    this.correlationId = options.correlationId;
    
    // Maintain proper stack trace in V8 environments
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, TeronkError);
    }
  }

  /** Convert to safe object for API responses (no internal details) */
  toJSON(): Pick<AppError, 'code' | 'message' | 'userMessage' | 'statusCode' | 'retryable'> {
    return {
      code: this.code,
      message: this.userMessage || this.message,
      statusCode: this.statusCode,
      retryable: this.retryable,
    };
  }

  /** Convert to plain object with all fields (for server-side logging) */
  toLogObject(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      userMessage: this.userMessage,
      statusCode: this.statusCode,
      retryable: this.retryable,
      correlationId: this.correlationId,
      details: this.details,
      cause: this.cause instanceof Error ? this.cause.message : this.cause,
    };
  }
}

// ── Status Code Mapping ─────────────────────────────────────────────────────

/** Map ErrorCode to HTTP status code */
export function getStatusCode(code: ErrorCode): number {
  const map: Partial<Record<ErrorCode, number>> = {
    // Authentication → 401
    [ErrorCode.UNAUTHENTICATED]: 401,
    [ErrorCode.SESSION_EXPIRED]: 401,
    [ErrorCode.INVALID_CREDENTIALS]: 401,
    
    // Authorization → 403
    [ErrorCode.MFA_REQUIRED]: 403,
    [ErrorCode.MFA_RECENT_REQUIRED]: 403,
    [ErrorCode.PERMISSION_DENIED]: 403,
    [ErrorCode.INSUFFICIENT_ROLE]: 403,
    [ErrorCode.NOT_RESOURCE_OWNER]: 403,
    [ErrorCode.ACCOUNT_DISABLED]: 403,
    [ErrorCode.ACCOUNT_DELETED]: 403,
    [ErrorCode.SUSPENDED_ACCOUNT]: 403,
    
    // Validation → 400
    [ErrorCode.INVALID_ARGUMENT]: 400,
    [ErrorCode.MISSING_REQUIRED_FIELD]: 400,
    [ErrorCode.INVALID_FORMAT]: 400,
    [ErrorCode.TOO_LONG]: 400,
    [ErrorCode.TOO_SHORT]: 400,
    [ErrorCode.INVALID_EMAIL]: 400,
    [ErrorCode.INVALID_PHONE]: 400,
    [ErrorCode.INVALID_PAYMENT_AMOUNT]: 400,
    
    // Not Found → 404
    [ErrorCode.NOT_FOUND]: 404,
    
    // Conflict → 409
    [ErrorCode.ALREADY_EXISTS]: 409,
    [ErrorCode.CONFLICT]: 409,
    [ErrorCode.STALE_STATE]: 409,
    [ErrorCode.IDEMPOTENCY_CONFLICT]: 409,
    
    // Rate Limited → 429
    [ErrorCode.RATE_LIMITED]: 429,
    [ErrorCode.TOO_MANY_REQUESTS]: 429,
    [ErrorCode.TEMPORARILY_BLOCKED]: 429,
    
    // Payment Errors → 402 or 400/409
    [ErrorCode.PAYMENT_FAILED]: 402,
    [ErrorCode.PAYMENT_ALREADY_COMPLETED]: 409,
    [ErrorCode.PAYMENT_EXPIRED]: 410,
    [ErrorCode.WEBHOOK_VERIFICATION_FAILED]: 401,
    
    // External Services → 502/503
    [ErrorCode.EXTERNAL_SERVICE_ERROR]: 502,
    [ErrorCode.CLOUDINARY_UPLOAD_FAILED]: 502,
    [ErrorCode.STRIPE_ERROR]: 502,
    [ErrorCode.PAYMOB_ERROR]: 502,
    [ErrorCode.FIREBASE_ERROR]: 502,
    
    // System Errors → 5xx
    [ErrorCode.INTERNAL_ERROR]: 500,
    [ErrorCode.SERVICE_UNAVAILABLE]: 503,
    [ErrorCode.TIMEOUT]: 504,
    [ErrorCode.NETWORK_ERROR]: 503,
    [ErrorCode.ABORTED]: 499,
  };
  return map[code] ?? 500;
}

// ── Retryable Mapping ────────────────────────────────────────────────────────

/** Determine if an error is retryable by the client */
export function isRetryable(code: ErrorCode): boolean {
  const retryableCodes: Set<ErrorCode> = new Set([
    ErrorCode.SERVICE_UNAVAILABLE,
    ErrorCode.TIMEOUT,
    ErrorCode.NETWORK_ERROR,
    ErrorCode.EXTERNAL_SERVICE_ERROR,
    ErrorCode.CLOUDINARY_UPLOAD_FAILED,
    ErrorCode.STRIPE_ERROR,
    ErrorCode.PAYMOB_ERROR,
    ErrorCode.RATE_LIMITED,
    ErrorCode.TOO_MANY_REQUESTS,
    ErrorCode.INTERNAL_ERROR, // Sometimes transient
  ]);
  return retryableCodes.has(code);
}

// ── Firebase HttpsError Code Mapping ─────────────────────────────────────────

/** Map ErrorCode to Firebase HttpsError code string */
export function toHttpsErrorCode(code: ErrorCode): string {
  const map: Partial<Record<ErrorCode, string>> = {
    [ErrorCode.UNAUTHENTICATED]: 'unauthenticated',
    [ErrorCode.SESSION_EXPIRED]: 'unauthenticated',
    [ErrorCode.INVALID_CREDENTIALS]: 'unauthenticated',
    [ErrorCode.MFA_REQUIRED]: 'permission-denied',
    [ErrorCode.MFA_RECENT_REQUIRED]: 'permission-denied',
    [ErrorCode.PERMISSION_DENIED]: 'permission-denied',
    [ErrorCode.INSUFFICIENT_ROLE]: 'permission-denied',
    [ErrorCode.NOT_RESOURCE_OWNER]: 'permission-denied',
    [ErrorCode.ACCOUNT_DISABLED]: 'permission-denied',
    [ErrorCode.ACCOUNT_DELETED]: 'permission-denied',
    [ErrorCode.SUSPENDED_ACCOUNT]: 'permission-denied',
    [ErrorCode.INVALID_ARGUMENT]: 'invalid-argument',
    [ErrorCode.MISSING_REQUIRED_FIELD]: 'invalid-argument',
    [ErrorCode.INVALID_FORMAT]: 'invalid-argument',
    [ErrorCode.TOO_LONG]: 'invalid-argument',
    [ErrorCode.TOO_SHORT]: 'invalid-argument',
    [ErrorCode.INVALID_EMAIL]: 'invalid-argument',
    [ErrorCode.INVALID_PHONE]: 'invalid-argument',
    [ErrorCode.INVALID_PAYMENT_AMOUNT]: 'invalid-argument',
    [ErrorCode.NOT_FOUND]: 'not-found',
    [ErrorCode.ALREADY_EXISTS]: 'already-exists',
    [ErrorCode.CONFLICT]: 'already-exists',
    [ErrorCode.STALE_STATE]: 'failed-precondition',
    [ErrorCode.IDEMPOTENCY_CONFLICT]: 'already-exists',
    [ErrorCode.RATE_LIMITED]: 'resource-exhausted',
    [ErrorCode.TOO_MANY_REQUESTS]: 'resource-exhausted',
    [ErrorCode.TEMPORARILY_BLOCKED]: 'resource-exhausted',
    [ErrorCode.PAYMENT_FAILED]: 'internal',
    [ErrorCode.PAYMENT_ALREADY_COMPLETED]: 'already-exists',
    [ErrorCode.PAYMENT_EXPIRED]: 'failed-precondition',
    [ErrorCode.WEBHOOK_VERIFICATION_FAILED]: 'unauthenticated',
    [ErrorCode.EXTERNAL_SERVICE_ERROR]: 'internal',
    [ErrorCode.CLOUDINARY_UPLOAD_FAILED]: 'internal',
    [ErrorCode.STRIPE_ERROR]: 'internal',
    [ErrorCode.PAYMOB_ERROR]: 'internal',
    [ErrorCode.FIREBASE_ERROR]: 'internal',
    [ErrorCode.INTERNAL_ERROR]: 'internal',
    [ErrorCode.SERVICE_UNAVAILABLE]: 'unavailable',
    [ErrorCode.TIMEOUT]: 'deadline-exceeded',
    [ErrorCode.NETWORK_ERROR]: 'unavailable',
    [ErrorCode.ABORTED]: 'aborted',
  };
  return map[code] ?? 'internal';
}

// ── i18n Key Mapping ─────────────────────────────────────────────────────────

/** Get i18n translation key for an error code */
export function getI18nKey(code: ErrorCode): string {
  const map: Partial<Record<ErrorCode, string>> = {
    [ErrorCode.UNAUTHENTICATED]: 'errors.unauthenticated',
    [ErrorCode.SESSION_EXPIRED]: 'errors.sessionExpired',
    [ErrorCode.MFA_REQUIRED]: 'errors.mfaRequired',
    [ErrorCode.MFA_RECENT_REQUIRED]: 'errors.mfaRecentRequired',
    [ErrorCode.INVALID_CREDENTIALS]: 'errors.invalidCredentials',
    [ErrorCode.ACCOUNT_DISABLED]: 'errors.accountDisabled',
    [ErrorCode.ACCOUNT_DELETED]: 'errors.accountDeleted',
    [ErrorCode.PERMISSION_DENIED]: 'errors.permissionDenied',
    [ErrorCode.INSUFFICIENT_ROLE]: 'errors.insufficientRole',
    [ErrorCode.NOT_RESOURCE_OWNER]: 'errors.notResourceOwner',
    [ErrorCode.SUSPENDED_ACCOUNT]: 'errors.suspendedAccount',
    [ErrorCode.INVALID_ARGUMENT]: 'errors.invalidArgument',
    [ErrorCode.MISSING_REQUIRED_FIELD]: 'errors.missingRequiredField',
    [ErrorCode.INVALID_FORMAT]: 'errors.invalidFormat',
    [ErrorCode.TOO_LONG]: 'errors.tooLong',
    [ErrorCode.TOO_SHORT]: 'errors.tooShort',
    [ErrorCode.INVALID_EMAIL]: 'errors.invalidEmail',
    [ErrorCode.INVALID_PHONE]: 'errors.invalidPhone',
    [ErrorCode.NOT_FOUND]: 'errors.notFound',
    [ErrorCode.ALREADY_EXISTS]: 'errors.alreadyExists',
    [ErrorCode.RESOURCE_EXHAUSTED]: 'errors.resourceExhausted',
    [ErrorCode.CONFLICT]: 'errors.conflict',
    [ErrorCode.STALE_STATE]: 'errors.staleState',
    [ErrorCode.RATE_LIMITED]: 'errors.rateLimited',
    [ErrorCode.TOO_MANY_REQUESTS]: 'errors.tooManyRequests',
    [ErrorCode.TEMPORARILY_BLOCKED]: 'errors.temporarilyBlocked',
    [ErrorCode.PAYMENT_FAILED]: 'errors.paymentFailed',
    [ErrorCode.PAYMENT_ALREADY_COMPLETED]: 'errors.paymentAlreadyCompleted',
    [ErrorCode.PAYMENT_EXPIRED]: 'errors.paymentExpired',
    [ErrorCode.INVALID_PAYMENT_AMOUNT]: 'errors.invalidPaymentAmount',
    [ErrorCode.WEBHOOK_VERIFICATION_FAILED]: 'errors.webhookVerificationFailed',
    [ErrorCode.IDEMPOTENCY_CONFLICT]: 'errors.idempotencyConflict',
    [ErrorCode.EXTERNAL_SERVICE_ERROR]: 'errors.externalServiceError',
    [ErrorCode.CLOUDINARY_UPLOAD_FAILED]: 'errors.cloudinaryUploadFailed',
    [ErrorCode.STRIPE_ERROR]: 'errors.stripeError',
    [ErrorCode.PAYMOB_ERROR]: 'errors.paymobError',
    [ErrorCode.FIREBASE_ERROR]: 'errors.firebaseError',
    [ErrorCode.INTERNAL_ERROR]: 'errors.internalError',
    [ErrorCode.SERVICE_UNAVAILABLE]: 'errors.serviceUnavailable',
    [ErrorCode.TIMEOUT]: 'errors.timeout',
    [ErrorCode.NETWORK_ERROR]: 'errors.networkError',
    [ErrorCode.ABORTED]: 'errors.aborted',
  };
  return map[code] ?? 'errors.unknown';
}

// ── Factory Function ─────────────────────────────────────────────────────────

/** Create a standardized TeronkError with auto-mapped status code and retryable flag */
export function createError(options: Omit<AppError, 'statusCode' | 'retryable'>): TeronkError {
  return new TeronkError({
    ...options,
    statusCode: getStatusCode(options.code),
    retryable: isRetryable(options.code),
  });
}

// ── Convenience Factory Functions ────────────────────────────────────────────

/** Create an authentication error */
export function authError(
  code: ErrorCode.UNAUTHENTICATED | ErrorCode.SESSION_EXPIRED | ErrorCode.INVALID_CREDENTIALS | 
        ErrorCode.ACCOUNT_DISABLED | ErrorCode.ACCOUNT_DELETED,
  message: string,
  options?: Partial<Omit<AppError, 'code' | 'message' | 'statusCode' | 'retryable'>>
): TeronkError {
  return createError({ code, message, ...options });
}

/** Create an authorization error */
export function authzError(
  code: ErrorCode.PERMISSION_DENIED | ErrorCode.INSUFFICIENT_ROLE | 
        ErrorCode.NOT_RESOURCE_OWNER | ErrorCode.SUSPENDED_ACCOUNT,
  message: string,
  options?: Partial<Omit<AppError, 'code' | 'message' | 'statusCode' | 'retryable'>>
): TeronkError {
  return createError({ code, message, ...options });
}

/** Create a validation error */
export function validationError(
  code: ErrorCode.INVALID_ARGUMENT | ErrorCode.MISSING_REQUIRED_FIELD | 
        ErrorCode.INVALID_FORMAT | ErrorCode.TOO_LONG | ErrorCode.TOO_SHORT |
        ErrorCode.INVALID_EMAIL | ErrorCode.INVALID_PHONE,
  message: string,
  options?: Partial<Omit<AppError, 'code' | 'message' | 'statusCode' | 'retryable'>>
): TeronkError {
  return createError({ code, message, ...options });
}

/** Create a not found error */
export function notFoundError(
  resource: string,
  options?: Partial<Omit<AppError, 'code' | 'message' | 'statusCode' | 'retryable'>>
): TeronkError {
  return createError({ 
    code: ErrorCode.NOT_FOUND, 
    message: `${resource} not found`,
    ...options 
  });
}

/** Create a conflict error */
export function conflictError(
  message: string,
  options?: Partial<Omit<AppError, 'code' | 'message' | 'statusCode' | 'retryable'>>
): TeronkError {
  return createError({ code: ErrorCode.CONFLICT, message, ...options });
}

/** Create a rate limit error */
export function rateLimitError(
  retryAfterSeconds?: number,
  options?: Partial<Omit<AppError, 'code' | 'message' | 'statusCode' | 'retryable'>>
): TeronkError {
  return createError({ 
    code: ErrorCode.RATE_LIMITED, 
    message: 'Rate limit exceeded. Please try again later.',
    details: retryAfterSeconds ? { retryAfterSeconds } : undefined,
    ...options 
  });
}

/** Create an internal error (for unexpected failures) */
export function internalError(
  message: string = 'An unexpected error occurred',
  options?: Partial<Omit<AppError, 'code' | 'message' | 'statusCode' | 'retryable'>>
): TeronkError {
  return createError({ 
    code: ErrorCode.INTERNAL_ERROR, 
    message,
    userMessage: 'An unexpected error occurred. Please try again.',
    ...options 
  });
}

// ── Type Guards ──────────────────────────────────────────────────────────────

/** Check if an error is a TeronkError */
export function isTeronkError(error: unknown): error is TeronkError {
  return error instanceof TeronkError || 
    (typeof error === 'object' && error !== null && 'code' in error && 
     typeof (error as { code: unknown }).code === 'string' && 
     Object.values(ErrorCode).includes((error as { code: string }).code as ErrorCode));
}

/** Check if an error has a specific error code */
export function hasErrorCode(error: unknown, code: ErrorCode): boolean {
  return isTeronkError(error) && (error as TeronkError).code === code;
}
