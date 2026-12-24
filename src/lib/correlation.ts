/**
 * TERONK V57 — Correlation ID System
 * 
 * Provides request tracing from client → Function → Firestore → 
 * Stripe/Paymob → Sentry → Audit Log.
 * 
 * Usage:
 * import { getCorrelationId, withCorrelation } from './correlation';
 * 
 * // In Cloud Functions:
 * export const myFunction = onCall(async (req) => {
 *   const corrId = req.data?._correlationId || generateCorrelationId();
 *   // ... all operations include corrId ...
 * });
 * 
 * // On client:
 * import { withCorrelationData } from './correlation';
 * const result = await callFunction(withCorrelationData({ foo: 'bar' }));
 */

// ── Internal State ──────────────────────────────────────────────────────────

let _currentCorrelationId: string | null = null;

// ── Correlation ID Generation ───────────────────────────────────────────────

/**
 * Generate a new correlation ID (v4-like UUID format)
 * 
 * Format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
 * Uses lowercase hex characters for consistency.
 */
export function generateCorrelationId(): string {
  const chars = 'abcdef0123456789';
  const segments = [8, 4, 4, 4, 12];
  return segments.map(len => 
    Array.from({length: len}, () => chars[Math.floor(Math.random() * 16)]).join('')
  ).join('-');
}

/**
 * Generate a correlation ID with a custom prefix for easier log filtering.
 * 
 * @param prefix - Short identifier (e.g., 'pay', 'auth', 'media')
 * @returns Correlation ID with prefix (e.g., 'pay-a1b2c3d4-...')
 */
export function generatePrefixedCorrelationId(prefix: string): string {
  return `${prefix}-${generateCorrelationId()}`;
}

// ── Client-Side State Management ────────────────────────────────────────────

/** Get current correlation ID (generates one if not set) */
export function getCorrelationId(): string {
  if (!_currentCorrelationId) {
    _currentCorrelationId = generateCorrelationId();
  }
  return _currentCorrelationId;
}

/** Set correlation ID (e.g., from server response or parent context) */
export function setCorrelationId(id: string): void {
  if (typeof id === 'string' && id.length > 0) {
    _currentCorrelationId = id;
  }
}

/** Clear correlation ID (e.g., on logout or session end) */
export function clearCorrelationId(): void {
  _currentCorrelationId = null;
}

/** Check if a correlation ID is currently set */
export function hasCorrelationId(): boolean {
  return _currentCorrelationId !== null;
}

// ── Async Operation Wrapping ─────────────────────────────────────────────────

/**
 * Wrap an async operation with correlation ID attachment.
 * If the operation throws, the error will have the correlation ID attached.
 * 
 * @param operation - The async operation to execute
 * @param id - Optional correlation ID (uses current if not provided)
 * @returns The result of the operation
 */
export async function withCorrelation<T>(
  operation: () => Promise<T>,
  id?: string
): Promise<T> {
  const corrId = id || getCorrelationId();
  try {
    const result = await operation();
    return result;
  } catch (error) {
    // Re-throw with correlation attached
    attachCorrelationToError(error, corrId);
    throw error;
  }
}

/**
 * Wrap a synchronous operation with correlation ID attachment.
 * 
 * @param operation - The synchronous operation to execute
 * @param id - Optional correlation ID (uses current if not provided)
 * @returns The result of the operation
 */
export function withCorrelationSync<T>(
  operation: () => T,
  id?: string
): T {
  const corrId = id || getCorrelationId();
  try {
    return operation();
  } catch (error) {
    attachCorrelationToError(error, corrId);
    throw error;
  }
}

// ── Cloud Function Data Helpers ─────────────────────────────────────────────

/**
 * Add correlation ID to cloud function call data.
 * 
 * @param data - The data object to send to the callable
 * @returns New data object with _correlationId field added
 * 
 * @example
 * ```typescript
 * import { withCorrelationData } from '@/lib/correlation';
 * 
 * const result = await callMyFunction(withCorrelationData({
 *   productId: 'abc123',
 *   quantity: 2,
 * }));
 * ```
 */
export function withCorrelationData<T extends Record<string, unknown>>(
  data: T
): T & { _correlationId: string } {
  return {
    ...data,
    _correlationId: getCorrelationId(),
  };
}

/**
 * Extract correlation ID from cloud function request data.
 * Generates a new one if not present.
 * 
 * @param data - The request data from the callable
 * @returns The correlation ID (extracted or newly generated)
 * 
 * @example
 * ```typescript
 * export const myFunction = onCall(async (req) => {
 *   const { _correlationId, ...rest } = extractCorrelationId(req.data);
 *   logger.info('Processing request', { correlationId: _correlationId });
 *   // ... use rest for business logic ...
 * });
 * ```
 */
export function extractCorrelationId(
  data: Record<string, unknown> | undefined
): { _correlationId: string; data: Record<string, unknown> } {
  const corrId = data?._correlationId as string | undefined;
  
  // Remove _correlationId from data to avoid processing it as business data
  const { _correlationId: _, ...cleanData } = (data || {}) as Record<string, unknown>;
  
  return {
    _correlationId: corrId || generateCorrelationId(),
    data: cleanData,
  };
}

// ── Error Attachment ────────────────────────────────────────────────────────

/**
 * Attach correlation ID to an error object.
 * Works with Error instances and plain objects.
 */
function attachCorrelationToError(error: unknown, correlationId: string): void {
  if (error instanceof Error) {
    (error as Error & { correlationId?: string }).correlationId = correlationId;
  } else if (typeof error === 'object' && error !== null) {
    (error as Record<string, unknown>).correlationId = correlationId;
  }
}

/**
 * Extract correlation ID from an error (if attached).
 * 
 * @param error - The error to extract from
 * @returns The correlation ID or undefined if not present
 */
export function getErrorCorrelationId(error: unknown): string | undefined {
  if (error instanceof Error) {
    return (error as Error & { correlationId?: string }).correlationId;
  }
  if (typeof error === 'object' && error !== null) {
    return (error as Record<string, unknown>).correlationId as string | undefined;
  }
  return undefined;
}

// ── Logging Integration ─────────────────────────────────────────────────────

/**
 * Create a logging context object with correlation ID.
 * Use this to add correlation ID to all log entries.
 * 
 * @param extra - Additional context to include
 * @returns Context object ready for logging
 * 
 * @example
 * ```typescript
 * import { logContext } from '@/lib/correlation';
 * 
 * logger.info('Processing payment', logContext({ amount: 100 }));
 * // Logs: { correlationId: 'abc-123', amount: 100 }
 * ```
 */
export function logContext(
  extra?: Record<string, unknown>
): Record<string, unknown> {
  return {
    correlationId: getCorrelationId(),
    ...extra,
  };
}

// ── Session Lifecycle ───────────────────────────────────────────────────────

/**
 * Initialize correlation ID for a new session/user interaction.
 * Call this when the app loads or user logs in.
 */
export function initCorrelation(): string {
  _currentCorrelationId = generateCorrelationId();
  return _currentCorrelationId;
}

/**
 * Reset correlation ID (generates a new one).
 * Useful after completing a major operation or starting a new user flow.
 */
export function resetCorrelation(): string {
  return initCorrelation();
}
