// ============================================================
//  V50 P1-5 — Payment Idempotency System
// ============================================================
//
//  Implements idempotency guarantees for all payment operations.
//  Prevents duplicate processing from:
//    - Network retries (client re-sends request)
//    - Webhook retries (Stripe/Paymob redelivery)
//    - Concurrent invocations (race conditions)
//
//  Architecture:
//    - Firestore-backed idempotency store (payment_idempotency)
//    - Atomic transaction-based claim pattern
//    - Configurable TTL (default 48 hours)
//    - In-flight deduplication for concurrent requests
//
//  Idempotency key format: {operation}:{provider}:{id}
//  Examples:
//    "create:stripe:pi_123456"
//    "webhook:paymob:txn_789012"
//    "refund:stripe:pi_123456"
//    "activate:internal:promo_abc"
//
// ══════════════════════════════════════════════════════════════════
//  ⚠️ CRITICAL: External API Calls Outside Transaction Pattern
// ══════════════════════════════════════════════════════════════════
//
//  Firestore transactions have a 60-second timeout and are designed
//  for quick, atomic operations (reads + writes). NEVER call external
//  APIs (Stripe, Paymob, etc.) inside a transaction callback because:
//
//    1. External API calls can exceed the 60-second transaction limit
//    2. Network issues can cause transactions to hang indefinitely
//    3. Long-held transactions cause Firestore contention/aborted errors
//    4. Retries of failed transactions will re-execute the API call
//
//  ✅ CORRECT PATTERN for Stripe/Paymob API calls:
//
//    // Step 1: Claim the idempotency key (transaction only)
//    const { claimed } = await claimIdempotencyKey(`webhook:stripe:${eventId}`);
//    if (!claimed) throw new HttpsError('already-exists', 'Duplicate webhook');
//
//    // Step 2: Call external API OUTSIDE the transaction
//    const result = await stripe.paymentIntents.confirm(paymentIntentId);
//
//    // Step 3: Save result to idempotency record (separate write)
//    await saveIdempotencyResult(`webhook:stripe:${eventId}`, result);
//
//  ✅ SAFE USE of withIdempotency():
//    - Quick validations (Firestore reads, business rule checks)
//    - Local computations (amount calculations, status transitions)
//    - Multiple Firestore writes that must be atomic
//
//  ❌ UNSAFE USE of withIdempotency():
//    - stripe.paymentIntents.create() or any Stripe SDK call
//    - paymob API calls or HTTP requests to external services
//    - Any I/O operation that may take >5 seconds
//
//  See: withIdempotencyCheck() for operations without result caching,
//       claimIdempotencyKey() / saveIdempotencyResult() for split pattern
// ============================================================

import { logger } from 'firebase-functions/v2';
import type { Transaction } from 'firebase-admin/firestore';
import { db, FieldValue } from '../config.js';
import {
  IdempotencyRecord,
  IdempotencyStatus,
  IDEMPOTENCY_TTL_MS,
} from './types.js';

// ─── Firestore Collection Name ──────────────────────────────────────────────

/** Collection where idempotency records are stored. */
export const IDEMPOTENCY_COLLECTION = 'payment_idempotency';

// ─── In-flight Request Tracking ─────────────────────────────────────────────
//
//  For concurrent requests with the same key that arrive within the same
//  function invocation window (before Firestore write propagates), we track
//  in-flight promises to avoid double execution.
//

interface InFlightEntry {
  promise: Promise<unknown>;
  createdAt: number;
}

const inFlightMap = new Map<string, InFlightEntry>();

/** Clean up entries older than 5 minutes (stale promises). */
function cleanupInFlight(): void {
  const now = Date.now();
  const MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes
  for (const [key, entry] of inFlightMap.entries()) {
    if (now - entry.createdAt > MAX_AGE_MS) {
      inFlightMap.delete(key);
    }
  }
}

// ─── Core Idempotency Wrapper ───────────────────────────────────────────────

/**
 * Result of an idempotent operation.
 */
export interface IdempotencyResult<T> {
  /** The operation result (cached or freshly computed). */
  data: T;
  /** Whether this was a cache hit (true) or fresh computation (false). */
  cached: boolean;
  /** The idempotency key used. */
  key: string;
}

/**
 * Execute a function with idempotency guarantees.
 *
 * If an idempotency record exists for `key` and is not expired,
 * returns the cached result. Otherwise:
 *   1. Atomically claims the key (prevents race conditions)
 *   2. Executes the provided function
 *   3. Stores the result
 *   4. Returns the result
 *
 * @param key     Unique idempotency key.
 * @param fn      The function to execute (if not cached).
 * @param options Optional configuration.
 * @returns The function's return value (cached or fresh).
 *
 * @example
 * ```ts
 * const result = await withIdempotency(
 *   `create:stripe:${paymentIntentId}`,
 *   () => createPaymentIntent(params),
 *   { ttlMs: 24 * 60 * 60 * 1000 } // 24 hour TTL
 * );
 * ```
 */
export async function withIdempotency<T>(
  key: string,
  fn: () => Promise<T>,
  options?: {
    /** Time-to-live for cached results (default: 48 hours). */
    ttlMs?: number;
    /** Custom metadata to store with the record. */
    metadata?: Record<string, unknown>;
  },
): Promise<IdempotencyResult<T>> {
  const ttlMs = options?.ttlMs ?? IDEMPOTENCY_TTL_MS;
  const ref = db.collection(IDEMPOTENCY_COLLECTION).doc(key);

  // Check for in-flight request with same key
  cleanupInFlight();
  const existingInFlight = inFlightMap.get(key);
  if (existingInFlight) {
    logger.info('withIdempotency: waiting for in-flight request', { key });
    try {
      const { value: data } = await existingInFlight.promise as { value: T; cached: boolean };
      return { data, cached: true, key };
    } catch (err) {
      // In-flight failed — retry
      inFlightMap.delete(key);
      logger.warn('withIdempotency: in-flight request failed, retrying', { key, err });
    }
  }

  // Use atomic transaction to claim + execute.
  // NOTE: the transaction returns { value, cached } so the caller can tell
  // a genuine cache hit apart from a fresh computation — previously this
  // wrapper unconditionally returned `cached: false`, even when the value
  // came straight from a completed record (see withIdempotency tests).
  const inFlightPromise = db.runTransaction(async (txn: Transaction): Promise<{ value: T; cached: boolean }> => {
    // Step 1: Read existing record
    const snap = await txn.get(ref);

    if (snap.exists) {
      const record = snap.data() as IdempotencyRecord & { _createdAt?: unknown; _expiresAt?: unknown };
      
      // Check expiration
      const expiresAt = record.expiresAt instanceof Date 
        ? record.expiresAt 
        : new Date(record._expiresAt as number);
      
      if (Date.now() < expiresAt.getTime()) {
        // Valid cached record — return it
        if (record.status === 'completed') {
          return { value: record.result as T, cached: true };
        }
        if (record.status === 'failed') {
          throw new Error(record.error ?? 'Cached operation failed');
        }
        // Status is 'processing' — might be stale, continue to execute
        logger.info('withIdempotency: found stale processing record, re-executing', { key });
      }
      // Expired — fall through to re-execute
    }

    // Step 2: Claim the key (write processing status)
    const now = new Date();
    txn.set(ref, {
      key,
      result: null,
      createdAt: now,
      expiresAt: new Date(now.getTime() + ttlMs),
      status: 'processing',
      ...(options?.metadata ?? {}),
    }, { merge: true });

    // Step 3: Execute the function
    try {
      const result = await fn();

      // Step 4: Store successful result
      txn.set(ref, {
        status: 'completed',
        result,
        completedAt: FieldValue.serverTimestamp(),
      }, { merge: true });

      return { value: result, cached: false };
    } catch (err) {
      // Store failure (so we don't retry known failures)
      const errorMsg = err instanceof Error ? err.message : String(err);
      txn.set(ref, {
        status: 'failed',
        error: errorMsg.slice(0, 1000), // Truncate very long errors
        failedAt: FieldValue.serverTimestamp(),
      }, { merge: true });

      throw err; // Re-throw to caller
    }
  });

  // Track in-flight before awaiting
  inFlightMap.set(key, { promise: inFlightPromise, createdAt: Date.now() });

  try {
    const { value: data, cached } = await inFlightPromise;
    return { data, cached, key };
  } finally {
    inFlightMap.delete(key);
  }
}

// ─── Simplified Wrapper (no caching needed) ─────────────────────────────────

/**
 * Execute a function with idempotency checking but no result caching.
 *
 * Use this when the operation is already stored elsewhere (e.g., in
 * payment_transactions) and you only need to prevent duplicate execution.
 *
 * @param key  Unique idempotency key.
 * @param fn   The function to execute (if not already done).
 * @returns Whether the function was executed (false = skipped as duplicate).
 *
 * @example
 * ```ts
 * const executed = await withIdempotencyCheck(
 *   `webhook:stripe:${eventId}`,
 *   () => processWebhook(event)
 * );
 * ```
 */
export async function withIdempotencyCheck(
  key: string,
  fn: () => Promise<void>,
  options?: { ttlMs?: number },
): Promise<{ executed: boolean; key: string }> {
  const ttlMs = options?.ttlMs ?? IDEMPOTENCY_TTL_MS;
  const ref = db.collection(IDEMPOTENCY_COLLECTION).doc(key);

  return db.runTransaction(async (txn: Transaction) => {
    const snap = await txn.get(ref);

    if (snap.exists) {
      const record = snap.data() as { status?: IdempotencyStatus; expiresAt?: Date | {_seconds?: number; _nanoseconds?: number} };
      
      // Check if record exists and isn't expired
      let expiresAt: Date;
      if (record.expiresAt instanceof Date) {
        expiresAt = record.expiresAt;
      } else if (record.expiresAt && typeof record.expiresAt === 'object' && '_seconds' in record.expiresAt) {
        expiresAt = new Date((record.expiresAt._seconds ?? 0) * 1000);
      } else {
        // No expiry or unknown format — treat as valid
        return { executed: false, key };
      }

      if (Date.now() < expiresAt.getTime() && 
          (record.status === 'completed' || record.status === 'processing')) {
        return { executed: false, key }; // Already processed
      }
    }

    // Mark as processing then execute
    txn.set(ref, {
      key,
      status: 'processing',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + ttlMs),
    }, { merge: true });

    await fn();

    txn.set(ref, {
      status: 'completed',
      completedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    return { executed: true, key };
  });
}

// ─── Key Generation Helpers ─────────────────────────────────────────────────

/**
 * Generate a standardized idempotency key.
 *
 * @param operation  Operation type (create, webhook, refund, etc.)
 * @param provider   Payment provider (stripe, paymob, internal)
 * @param id         Unique identifier for this operation instance.
 * @returns Formatted idempotency key string.
 *
 * @example
 * ```ts
 * generateKey('create', 'stripe', 'pi_123');     // "create:stripe:pi_123"
 * generateKey('webhook', 'paymob', 'txn_456');   // "webhook:paymob:txn_456"
 * ```
 */
export function generateIdempotencyKey(
  operation: string,
  provider: string,
  id: string,
): string {
  // Sanitize inputs to prevent key collisions
  const safeOp = operation.toLowerCase().replace(/[^a-z0-9_]/g, '');
  const safeProvider = provider.toLowerCase().replace(/[^a-z0-9_]/g, '');
  const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  
  return `${safeOp}:${safeProvider}:${safeId}`;
}

// ─── Cleanup Utility ────────────────────────────────────────────────────────

/**
 * Delete expired idempotency records.
 *
 * Call this periodically (e.g., via a scheduled function) to prevent
 * unbounded collection growth. Records older than `maxAge` are deleted.
 *
 * @param maxAge  Maximum age of records to keep (default: 7 days).
 * @returns Number of deleted records.
 */
export async function cleanupExpiredRecords(maxAgeMs: number = 7 * 24 * 60 * 60 * 1000): Promise<number> {
  const cutoff = new Date(Date.now() - maxAgeMs);
  
  try {
    // Firestore doesn't support inequality queries on multiple fields,
    // so we query by our custom expiresAt field and filter in code.
    // For production, consider using a TTL policy on the collection.
    const snap = await db.collection(IDEMPOTENCY_COLLECTION)
      .where('status', '==', 'completed')
      .limit(500)
      .get();

    let deleted = 0;
    const batch = db.batch();
    
    for (const doc of snap.docs) {
      const data = doc.data();
      const expiresAt = data.expiresAt;
      
      let expiryTime: Date;
      if (expiresAt instanceof Date) {
        expiryTime = expiresAt;
      } else if (expiresAt && typeof expiresAt === 'object' && '_seconds' in expiresAt) {
        expiryTime = new Date((expiresAt._seconds ?? 0) * 1000);
      } else {
        continue;
      }

      if (expiryTime < cutoff) {
        batch.delete(doc.ref);
        deleted++;
        
        // Firestore batches max at 500 operations
        if (deleted >= 499) break;
      }
    }

    if (deleted > 0) {
      await batch.commit();
      logger.info(`cleanupExpiredRecords: deleted ${deleted} expired idempotency records`);
    }

    return deleted;
  } catch (err) {
    logger.error('cleanupExpiredRecords: cleanup failed', { err });
    return 0;
  }
}

// ─── Split Pattern: Claim → External API → Save ──────────────────────────────
//
//  CRITICAL: For external API calls (Stripe, Paymob, etc.), NEVER use
//  withIdempotency() or withIdempotencyCheck(). Those run fn() INSIDE a
//  Firestore transaction, which can:
//    - Exceed the 60-second transaction timeout
//    - Cause indefinite hangs on network issues
//    - Trigger retries that re-execute the API call
//    - Create Firestore contention under load
//
//  ✅ USE THESE INSTEAD for external APIs:
//
//    // Step 1: Atomically claim the key (transaction only)
//    const { claimed } = await claimIdempotencyKey(`create:stripe:${requestId}`);
//    if (!claimed) throw new HttpsError('already-exists', 'Duplicate request');
//
//    // Step 2: Call external API OUTSIDE the transaction
//    const result = await stripe.paymentIntents.create(params);
//
//    // Step 3: Save result (separate write — not in transaction)
//    await saveIdempotencyResult(`create:stripe:${requestId}`, result);
//

/**
 * Result of claiming an idempotency key.
 */
export interface IdempotencyClaimResult {
  /** Whether the key was successfully claimed (false = already exists). */
  claimed: boolean;
  /** The existing record (if any) — useful for returning cached results. */
  record: IdempotencyRecord | null;
}

/**
 * Atomically claim an idempotency key for external API operations.
 *
 * This function runs a MINIMAL transaction that only:
 *   1. Reads the existing record (if any)
 *   2. Writes a 'processing' status if the key is free
 *
 * It does NOT execute any business logic or external API calls.
 * Use this as Step 1 of the Claim → External API → Save pattern.
 *
 * @param key  Unique idempotency key (e.g., 'create:stripe:req_123')
 * @param options Optional configuration
 * @returns Claim result with whether it was claimed and existing record
 *
 * @example
 * ```ts
 * const { claimed, record } = await claimIdempotencyKey(
 *   `teronk_payment_${requestId}`,
 *   { ttlMs: 24 * 60 * 60 * 1000 }
 * );
 *
 * if (!claimed) {
 *   if (record?.status === 'completed') return record.result;
 *   throw new HttpsError('already-exists', 'Duplicate request');
 * }
 *
 * // Now safe to call external API outside transaction
 * const result = await stripe.paymentIntents.create(params);
 * await saveIdempotencyResult(`teronk_payment_${requestId}`, result);
 * ```
 */
export async function claimIdempotencyKey(
  key: string,
  options?: {
    /** Time-to-live for the processing claim (default: 48 hours). */
    ttlMs?: number;
    /** Custom metadata to store with the record. */
    metadata?: Record<string, unknown>;
  },
): Promise<IdempotencyClaimResult> {
  const ttlMs = options?.ttlMs ?? IDEMPOTENCY_TTL_MS;
  const ref = db.collection(IDEMPOTENCY_COLLECTION).doc(key);

  // Check for in-flight request with same key
  cleanupInFlight();
  const existingInFlight = inFlightMap.get(key);
  if (existingInFlight) {
    logger.info('claimIdempotencyKey: waiting for in-flight request', { key });
    try {
      const data = await existingInFlight.promise as IdempotencyRecord;
      return { claimed: false, record: data };
    } catch {
      // In-flight failed — can retry
      inFlightMap.delete(key);
      logger.warn('claimIdempotencyKey: in-flight request failed, can retry', { key });
    }
  }

  try {
    const result = await db.runTransaction(async (txn: Transaction) => {
      const snap = await txn.get(ref);

      if (snap.exists) {
        const record = snap.data() as IdempotencyRecord & { _createdAt?: unknown; _expiresAt?: unknown };
        
        // Check expiration
        const expiresAt = record.expiresAt instanceof Date 
          ? record.expiresAt 
          : new Date(record._expiresAt as number);
        
        if (Date.now() < expiresAt.getTime()) {
          // Valid record exists — cannot claim
          return { claimed: false as const, record };
        }
        // Expired — fall through to reclaim
      }

      // Claim the key with 'processing' status
      const now = new Date();
      txn.set(ref, {
        key,
        result: null,
        createdAt: now,
        expiresAt: new Date(now.getTime() + ttlMs),
        status: 'processing',
        ...(options?.metadata ?? {}),
      }, { merge: true });

      return { claimed: true as const, record: null };
    });

    return result;
  } catch (err) {
    logger.error('claimIdempotencyKey: transaction failed', { key, err });
    throw err;
  }
}

/**
 * Save the result of an external API operation to an idempotency record.
 *
 * This is Step 3 of the Claim → External API → Save pattern.
 * It's a simple document update (NOT a transaction) since we're just
 * writing the final result to an already-claimed key.
 *
 * @param key    The idempotency key (must have been claimed first).
 * @param result The result to cache.
 * @param error  If the operation failed, the error message to store.
 *
 * @example
 * ```ts
 * try {
 *   const result = await stripe.paymentIntents.create(params);
 *   await saveIdempotencyResult(`create:stripe:${requestId}`, result);
 * } catch (err) {
 *   await saveIdempotencyResult(`create:stripe:${requestId}`, undefined, err.message);
 *   throw err;
 * }
 * ```
 */
export async function saveIdempotencyResult(
  key: string,
  result?: unknown,
  error?: string,
): Promise<void> {
  const ref = db.collection(IDEMPOTENCY_COLLECTION).doc(key);

  try {
    if (error) {
      // Mark as failed
      await ref.set({
        status: 'failed',
        error: error.slice(0, 1000), // Truncate very long errors
        failedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    } else {
      // Mark as completed with result
      await ref.set({
        status: 'completed',
        result,
        completedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }

    logger.info('saveIdempotencyResult: result saved', { 
      key, 
      status: error ? 'failed' : 'completed' 
    });
  } catch (err) {
    logger.error('saveIdempotencyResult: failed to save result', { key, err });
    // Don't throw — the external API call succeeded, we just failed to cache
    // The reconcile sweep will catch this inconsistency
  }
}

/**
 * Mark an idempotency key as completed (for operations without return values).
 *
 * Use this with claimIdempotencyKey() for void operations like webhook processing:
 *
 * @example
 * ```ts
 * const { claimed } = await claimIdempotencyKey(`webhook:stripe:${eventId}`);
 * if (!claimed) return; // Already processed
 *
 * await processWebhookEvent(event);
 * await markIdempotencyComplete(`webhook:stripe:${eventId}`);
 * ```
 */
export async function markIdempotencyComplete(key: string): Promise<void> {
  await saveIdempotencyResult(key, { completed: true });
}

/**
 * Get the current status of an idempotency key (without claiming it).
 *
 * Useful for monitoring, debugging, or checking if a request was already processed.
 *
 * @param key The idempotency key to check
 * @returns The record if found and valid, null otherwise
 */
export async function getIdempotencyStatus(key: string): Promise<IdempotencyRecord | null> {
  const ref = db.collection(IDEMPOTENCY_COLLECTION).doc(key);

  try {
    const snap = await ref.get();
    if (!snap.exists) return null;

    const record = snap.data() as IdempotencyRecord & { _expiresAt?: unknown };
    
    // Check expiration
    const expiresAt = record.expiresAt instanceof Date 
      ? record.expiresAt 
      : new Date(record._expiresAt as number);
    
    if (Date.now() > expiresAt.getTime()) return null; // Expired

    return record as IdempotencyRecord;
  } catch (err) {
    logger.error('getIdempotencyStatus: failed to read', { key, err });
    return null;
  }
}
