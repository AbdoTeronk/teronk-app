// ============================================================
//  V50 P1-4 — IP-Based Rate Limiting for Public Endpoints
// ============================================================
//
//  Implements sliding-window-log rate limiting using Firestore
//  with sharded counters to prevent hotspots on high-traffic
//  public endpoints (login, signup, search, etc.).
//
//  SECURITY PRINCIPLE: FAIL-CLOSE — REVIEWED (V70 R3)
//  If the rate limit check fails (Firestore error, timeout), the
//  request is BLOCKED. This is more secure than fail-open because:
//    - Legitimate users see a transient error (retryable)
//    - Attackers cannot bypass limits by causing contention
//
//  V70 R3 DESIGN REVIEW OUTCOME — BOUNDED DEGRADATION:
//  Pure fail-close had an availability flaw: a transient Firestore
//  outage took down login/search/payment initiation EVERYWHERE.
//  The reviewed policy keeps fail-close semantics but adds a bounded
//  in-memory fallback:
//    1. On Firestore failure the decision falls back to a per-instance
//       in-memory sliding window at HALF the configured budget.
//    2. After 3 consecutive failures a 30s circuit opens — Firestore is
//       not touched at all (no added latency, no hammering a sick DB)
//       and decisions come from memory only.
//    3. Any successful Firestore check resets the streak and closes
//       the circuit.
//  Security accounting: an attacker able to force Firestore errors
//  gains at most (limit/2)×instances during a full outage — bounded,
//  observable (Sentry alert once per episode), and strictly tighter
//  than fail-open (unlimited). Multi-instance semantics documented here:
//  the in-memory window is per Cloud Run instance by design.
//
//  PRIVACY: Raw IPs are NEVER stored. SHA-256 hashes (truncated
//  to 32 chars) are used as document IDs.
//
//  USAGE:
//    import { checkIpRateLimit, extractIpHash } from './rate-limit.js';
//
//    export const myPublicFunction = onCall(options, async (req) => {
//      const ipHash = extractIpHash(req);
//      await checkIpRateLimit(ipHash, 'myAction', 60_000, 100);
//      // ... function logic
//    });
// ============================================================

import { createHash } from 'node:crypto';
import { db, FieldValue, Sentry } from './config.js';
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { onSchedule } from 'firebase-functions/v2/scheduler';

// ─── Configuration Constants ───────────────────────────────────────────────

/** Number of request timestamps stored per shard document */
const SHARD_SIZE = 20;

/** Maximum number of shards per IP+action pair */
const MAX_SHARDS = 50;

/** TTL for shard documents in seconds (auto-purged by scheduled function) */
const SHARD_TTL_SECONDS = 3600; // 1 hour

/** Collection name for IP-based rate limit data */
const IP_RATE_LIMITS_COLLECTION = 'ip_rate_limits';

// ─── V70 R3: Bounded degradation (circuit breaker + memory fallback) ─────

/** In-memory sliding windows keyed by "<dim>:<id>:<action>" */
const memoryWindows = new Map<string, number[]>();

/** Hard cap on tracked keys — guards memory under adversarial cardinality */
const MEMORY_FALLBACK_MAX_ENTRIES = 50_000;

/** Degraded-mode budget divisor — half the configured limit per instance */
const FALLBACK_BUDGET_DIVISOR = 2;

/** Consecutive Firestore failures before the circuit opens */
const CIRCUIT_FAIL_THRESHOLD = 3;

/** How long the circuit stays open (memory-only) before probing Firestore */
const CIRCUIT_OPEN_MS = 30_000;

let firestoreFailStreak = 0;
let circuitOpenUntil = 0;
let lastCircuitAlertAt = 0;

function noteFirestoreSuccess(): void {
  firestoreFailStreak = 0;
  circuitOpenUntil = 0;
}

function noteFirestoreFailure(): void {
  firestoreFailStreak += 1;
  if (firestoreFailStreak >= CIRCUIT_FAIL_THRESHOLD) {
    circuitOpenUntil = Date.now() + CIRCUIT_OPEN_MS;
    // One Sentry alert per open episode — an outage must not flood Sentry
    // with one event per throttled request.
    if (Date.now() - lastCircuitAlertAt > CIRCUIT_OPEN_MS) {
      lastCircuitAlertAt = Date.now();
      Sentry.captureMessage(
        'Rate limiter: Firestore unreachable — serving decisions from bounded in-memory fallback (limit/2 per instance)',
        { level: 'warning', tags: { component: 'rate-limit', mode: 'degraded' } },
      );
    }
  }
}

function isCircuitOpen(): boolean {
  return Date.now() < circuitOpenUntil;
}

/**
 * V70 R5 FIX — Evict the LEAST-RECENTLY-ACTIVE fallback keys down to
 * `targetSize` instead of wiping the whole map.
 *
 * The previous behavior (`memoryWindows.clear()` when the map exceeded
 * MEMORY_FALLBACK_MAX_ENTRIES) had a security flaw: an attacker who could
 * mint 50k distinct identities (spoofed IPs / user ids) within one window
 * could FLUSH the fallback map at will — resetting every other attacker's
 * AND every legitimate user's degraded-mode budget back to zero right
 * before bursting. Wiping ALL keys also reset the counts of currently
 * active, rate-limited abusers.
 *
 * LRU eviction keeps the memory bound (the invariant the old code was
 * protecting) without resetting active keys: the entries with the OLDEST
 * most-recent-hit timestamps are dropped first — they are the least
 * likely to be part of an ongoing attack or an active user's window.
 * Sorting cost is O(n log n) over at most MEMORY_FALLBACK_MAX_ENTRIES
 * entries and only runs when the map actually overflows.
 */
function evictLeastRecentlyActiveFallbackKeys(targetSize: number): void {
  if (memoryWindows.size <= targetSize) return;
  const entries: Array<{ key: string; lastHit: number }> = [];
  for (const [key, times] of memoryWindows) {
    // `times` is append-only with monotonically increasing timestamps,
    // so the LAST element is the most recent hit for this key.
    const last = times.length > 0 ? times[times.length - 1] : undefined;
    entries.push({ key, lastHit: typeof last === 'number' ? last : 0 });
  }
  entries.sort((a, b) => a.lastHit - b.lastHit);
  const toEvict = memoryWindows.size - targetSize;
  for (let i = 0; i < toEvict && i < entries.length; i++) {
    const entry = entries[i];
    if (entry) memoryWindows.delete(entry.key);
  }
}

/**
 * In-memory sliding-window decision used ONLY when Firestore is
 * unreachable. Budget is the configured limit divided by
 * FALLBACK_BUDGET_DIVISOR (stricter, compensating the per-instance
 * semantics of in-memory counting).
 */
function memoryRateCheck(key: string, windowMs: number, maxRequests: number): boolean {
  const now = Date.now();
  const windowStart = now - windowMs;
  const budget = Math.max(1, Math.floor(maxRequests / FALLBACK_BUDGET_DIVISOR));
  const hits = (memoryWindows.get(key) || []).filter((t) => t > windowStart);
  if (hits.length >= budget) {
    memoryWindows.set(key, hits); // keep pruned
    return false;
  }
  hits.push(now);
  memoryWindows.set(key, hits);
  // Opportunistic eviction of fully-expired keys.
  if (memoryWindows.size > MEMORY_FALLBACK_MAX_ENTRIES / 2) {
    for (const [k, times] of memoryWindows) {
      if (!times.some((t) => t > windowStart)) memoryWindows.delete(k);
    }
  }
  if (memoryWindows.size > MEMORY_FALLBACK_MAX_ENTRIES) {
    // V70 R5 FIX — was `memoryWindows.clear()`: an adversarial-IP flood
    // could flush the entire fallback limiter (including ACTIVE keys)
    // once the cap was hit, then burst with a fresh budget. Evict the
    // least-recently-active 25% instead; active keys keep their counts
    // and the memory bound still holds.
    evictLeastRecentlyActiveFallbackKeys(
      Math.floor(MEMORY_FALLBACK_MAX_ENTRIES * 0.75),
    );
  }
  return true;
}

/**
 * V70 R3 — TEST-ONLY hook. Resets the module-level degradation state
 * (in-memory windows, failure streak, circuit breaker). Unit tests import
 * this to isolate each test from the singleton state; production code
 * never calls it.
 */
export function __resetRateLimitStateForTests(): void {
  memoryWindows.clear();
  firestoreFailStreak = 0;
  circuitOpenUntil = 0;
  lastCircuitAlertAt = 0;
}

// ─── Types ─────────────────────────────────────────────────────────────────

interface _ShardData {
  /** Monotonically increasing shard index */
  index: number;
  /** Array of request timestamps (epoch ms) */
  timestamps: number[];
  /** Document creation time (for TTL) */
  createdAt: FieldValue;
  /** Last update time */
  updatedAt: FieldValue;
}

interface RateLimitResult {
  /** Whether the request is allowed */
  allowed: boolean;
  /** Current count within the window */
  currentCount: number;
  /** Maximum allowed in window */
  maxRequests: number;
  /** Window start time (ms) for the current check */
  windowStart: number;
  /** Number of shards accessed during check */
  shardsAccessed: number;
}

// ─── IP Extraction & Hashing ────────────────────────────────────────────────

/**
 * Extract and hash the client IP address from a Cloud Function request.
 * 
 * Prefers `req.rawRequest.ip` (set by the Firebase/Cloud Run proxy
 * after parsing the trusted X-Forwarded-For chain). Falls back to
 * X-Forwarded-Only only if req.rawRequest.ip is unavailable.
 * 
 * The IP is hashed with SHA-256 and truncated to 32 characters.
 * Raw IPs are NEVER logged or stored.
 * 
 * @param req - Cloud Function CallableRequest object
 * @returns Truncated SHA-256 hash of the client IP
 */
export function extractIpHash(req: { rawRequest: { ip?: string; socket?: { remoteAddress?: string } }; headers?: Record<string, string> }): string {
  const sha256 = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);

  // Prefer req.rawRequest.ip — set by the Cloud Run proxy which
  // already parses X-Forwarded-For and picks the trusted client IP.
  const ip = req.rawRequest?.ip || '';
  if (ip) {
    const cleaned = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
    return sha256(cleaned);
  }

  // Fallback to X-Forwarded-For only if req.ip is unavailable
  const forwardedFor = (req.headers as Record<string, string | undefined>)?.['x-forwarded-for'];
  const firstIp = forwardedFor?.split(',')[0]?.trim() || '';
  const fallback = firstIp || req.headers?.['x-real-ip']?.trim() || req.rawRequest?.socket?.remoteAddress || 'unknown';
  const cleaned = fallback.startsWith('::ffff:') ? fallback.slice(7) : fallback;
  return sha256(cleaned);
}

/**
 * Create a deterministic document ID for an IP+action pair.
 * Used for the parent document that tracks shard metadata.
 */
function getDocId(ipHash: string, action: string): string {
  return `${ipHash}_${action}`;
}

/**
 * Create a shard document ID.
 */
function getShardId(docId: string, shardIndex: number): string {
  return `${docId}_shard_${shardIndex}`;
}

// ─── Sliding Window Log Algorithm ──────────────────────────────────────────

/**
 * Check IP-based rate limit using a sliding window log algorithm.
 * 
 * ## Algorithm Overview
 * 
 * Unlike fixed windows (which allow bursts at boundaries), the sliding
 * window log tracks individual request timestamps within a rolling
 * window. This provides smooth, accurate rate limiting.
 * 
 * ## Sharding Strategy
 * 
 * To prevent Firestore hotspotting on high-traffic IPs/actions,
 * request timestamps are distributed across multiple shard documents:
 * 
 * ```
 * ip_rate_limits/
 *   └── {ipHash}_{action}/          (parent doc - metadata only)
 *       ├── {docId}_shard_0         (timestamps 0-19)
 *       ├── {docId}_shard_1         (timestamps 20-39)
 *       └── ...
 * ```
 * 
 * Each shard holds up to SHARD_SIZE (20) timestamps. When a shard
 * fills up, new requests go to the next shard. Expired timestamps
 * are pruned during reads to keep documents small.
 * 
 * @param ipHash - Hashed IP address from extractIpHash()
 * @param action - Action identifier (e.g., 'login', 'signup', 'search')
 * @param windowMs - Time window in milliseconds (e.g., 60_000 for 1 minute)
 * @param maxRequests - Maximum allowed requests within the window
 * @throws HttpsError('resource-exhausted') if limit exceeded or check fails
 * 
 * @example
 * ```ts
 * // Allow 10 login attempts per minute per IP
 * await checkIpRateLimit(ipHash, 'login', 60_000, 10);
 * 
 * // Allow 3 signups per hour per IP
 * await checkIpRateLimit(ipHash, 'signup', 3_600_000, 3);
 * ```
 */
export async function checkIpRateLimit(
  ipHash: string,
  action: string,
  windowMs: number,
  maxRequests: number,
): Promise<void> {
  const docId = getDocId(ipHash, action);
  const now = Date.now();
  const windowStart = now - windowMs;

  // V70 R3: circuit open → decide from memory without touching Firestore
  // (no added latency while the DB is sick; every miss here is a hard
  // transaction against an unreachable backend otherwise).
  if (isCircuitOpen()) {
    if (memoryRateCheck(`ip:${ipHash}:${action}`, windowMs, maxRequests)) return;
    logger.warn('IP rate limit exceeded (DEGRADED MODE — memory fallback)', {
      action, ipHash: ipHash.slice(0, 8) + '...', windowMs,
    });
    throw new HttpsError('resource-exhausted', 'تم تجاوز الحد المسموح من الطلبات. حاول مرة أخرى لاحقًا.');
  }

  try {
    const result = await performSlidingWindowCheck(docId, now, windowStart, maxRequests);
    noteFirestoreSuccess();
    
    if (!result.allowed) {
      logger.warn('IP rate limit exceeded', {
        action,
        ipHash: ipHash.slice(0, 8) + '...', // Log truncated hash only
        currentCount: result.currentCount,
        maxRequests,
        windowMs,
        shardsAccessed: result.shardsAccessed,
      });
      
      throw new HttpsError(
        'resource-exhausted',
        'تم تجاوز الحد المسموح من الطلبات. حاول مرة أخرى لاحقًا.',
        { retryAfterMs: Math.ceil(windowMs / maxRequests) },
      );
    }
    
    // Log high utilization (but not at debug level for every request)
    if (result.currentCount > maxRequests * 0.8) {
      logger.info('IP rate limit high utilization', {
        action,
        utilization: result.currentCount / maxRequests,
      });
    }
    
  } catch (err) {
    // If it's already an HttpsError (limit exceeded), re-throw
    if (err instanceof HttpsError) {
      throw err;
    }

    // ── V70 R3: bounded degradation replaces hard FAIL-CLOSE ──────────
    // Firestore itself failed (timeout/permission/outage). Record the
    // failure, then decide from the bounded in-memory fallback at HALF
    // budget. Only if the memory budget is ALSO exhausted does the
    // request get blocked — availability is preserved for legitimate
    // traffic while the attacker's ceiling stays tightly bounded.
    noteFirestoreFailure();
    if (memoryRateCheck(`ip:${ipHash}:${action}`, windowMs, maxRequests)) {
      logger.warn('IP rate limit check failed — served by in-memory fallback (DEGRADED)', {
        action,
        ipHash: ipHash.slice(0, 8) + '...',
        error: err instanceof Error ? err.message : String(err),
        failStreak: firestoreFailStreak,
      });
      return;
    }
    logger.error('IP rate limit: Firestore down AND memory budget exhausted (DEGRADED) — blocking', {
      action,
      ipHash: ipHash.slice(0, 8) + '...',
    });
    throw new HttpsError(
      'resource-exhausted',
      'تم تجاوز الحد المسموح من الطلبات. حاول مرة أخرى لاحقًا.',
    );
  }
}

/**
 * Perform the actual sliding window check with sharding.
 * This is separated for testability.
 */
async function performSlidingWindowCheck(
  docId: string,
  now: number,
  windowStart: number,
  maxRequests: number,
): Promise<RateLimitResult> {
  return await db.runTransaction(async (tx) => {
    const parentRef = db.collection(IP_RATE_LIMITS_COLLECTION).doc(docId);
    const parentSnap = await tx.get(parentRef);
    
    // Determine which shards exist and need to be checked
    let shardCount = 0;
    let activeShardIndex = 0;
    
    if (parentSnap.exists) {
      const parentData = parentSnap.data();
      shardCount = typeof parentData?.shardCount === 'number' ? parentData.shardCount : 0;
      activeShardIndex = typeof parentData?.activeShardIndex === 'number' ? parentData.activeShardIndex : 0;
    }
    
    // If no shards yet, initialize
    if (shardCount === 0) {
      shardCount = 1;
      activeShardIndex = 0;
      
      // Initialize parent document
      tx.set(parentRef, {
        shardCount,
        activeShardIndex,
        action: docId.split('_').slice(1).join('_'), // Extract action from docId
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    
    // Collect all valid (non-expired) timestamps from relevant shards
    const allTimestamps: number[] = [];
    const shardsToCheck = Math.min(shardCount, MAX_SHARDS);
    
    for (let i = 0; i < shardsToCheck; i++) {
      const shardRef = db.collection(IP_RATE_LIMITS_COLLECTION).doc(getShardId(docId, i));
      const shardSnap = await tx.get(shardRef);
      
      if (shardSnap.exists) {
        const data = shardSnap.data();
        const timestamps: number[] = Array.isArray(data?.timestamps) ? data.timestamps : [];
        
        // Filter to only include timestamps within the window
        const validTimestamps = timestamps.filter((t: number) => t > windowStart);
        allTimestamps.push(...validTimestamps);
      }
    }
    
    const currentCount = allTimestamps.length;
    
    // Check if limit exceeded
    if (currentCount >= maxRequests) {
      return {
        allowed: false,
        currentCount,
        maxRequests,
        windowStart,
        shardsAccessed: shardsToCheck,
      };
    }
    
    // Find or create a shard for this request's timestamp
    const targetShardRef = db.collection(IP_RATE_LIMITS_COLLECTION).doc(
      getShardId(docId, activeShardIndex)
    );
    const targetShardSnap = await tx.get(targetShardRef);
    
    let timestampsToUpdate: number[];
    
    if (targetShardSnap.exists) {
      const existingData = targetShardSnap.data();
      timestampsToUpdate = Array.isArray(existingData?.timestamps) 
        ? existingData.timestamps.filter((t: number) => t > windowStart)
        : [];
      
      // If shard is full after pruning expired entries, move to next
      if (timestampsToUpdate.length >= SHARD_SIZE) {
        const nextShardIndex = (activeShardIndex + 1) % MAX_SHARDS;
        
        // Update parent to point to new shard
        tx.update(parentRef, {
          activeShardIndex: nextShardIndex,
          shardCount: Math.max(shardCount, nextShardIndex + 1),
          updatedAt: FieldValue.serverTimestamp(),
        });
        
        // Use the new shard
        const newShardRef = db.collection(IP_RATE_LIMITS_COLLECTION).doc(
          getShardId(docId, nextShardIndex)
        );
        tx.set(newShardRef, {
          index: nextShardIndex,
          timestamps: [now],
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        // Add to existing shard
        timestampsToUpdate.push(now);
        tx.update(targetShardRef, {
          timestamps: timestampsToUpdate,
          updatedAt: FieldValue.serverTimestamp(),
        });
        
        // Update parent timestamp
        tx.update(parentRef, { updatedAt: FieldValue.serverTimestamp() });
      }
    } else {
      // Create new shard
      tx.set(targetShardRef, {
        index: activeShardIndex,
        timestamps: [now],
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      
      tx.update(parentRef, { updatedAt: FieldValue.serverTimestamp() });
    }
    
    return {
      allowed: true,
      currentCount: currentCount + 1,
      maxRequests,
      windowStart,
      shardsAccessed: shardsToCheck,
    };
  });
}

// ─── Combined IP + User Rate Limiting ──────────────────────────────────────

/**
 * Check both IP-based AND user-based rate limits for authenticated endpoints.
 * Both limits must pass for the request to proceed.
 * 
 * This provides defense-in-depth:
 * - User limit prevents abuse from compromised accounts
 * - IP limit prevents abuse even without authentication
 * - Combined: an attacker needs BOTH a valid account AND distributed IPs
 * 
 * @param ipHash - Hashed IP from extractIpHash()
 * @param uid - Authenticated user ID
 * @param action - Action identifier
 * @param ipWindowMs - IP rate limit window
 * @param ipMaxRequests - IP rate limit max
 * @param userWindowMs - User rate limit window (from RATE_WINDOWS)
 * @param userMaxRequests - User rate limit max (from RATE_WINDOWS)
 * 
 * @example
 * ```ts
 * // For a sensitive endpoint like password reset:
 * await checkCombinedRateLimit(
 *   ipHash,
 *   uid,
 *   'passwordReset',
 *   60_000, 5,   // 5/min per IP
 *   3_600_000, 3 // 3/hour per user
 * );
 * ```
 */
export async function checkCombinedRateLimit(
  ipHash: string,
  uid: string,
  action: string,
  ipWindowMs: number,
  ipMaxRequests: number,
  userWindowMs: number,
  userMaxRequests: number,
): Promise<void> {
  // Run both checks concurrently for efficiency
  const [ipCheck, userCheck] = await Promise.allSettled([
    checkIpRateLimit(ipHash, `ip_${action}`, ipWindowMs, ipMaxRequests),
    checkUserRateLimit(uid, action, userWindowMs, userMaxRequests),
  ]);
  
  // Handle failures (either one failing blocks the request)
  const failures: string[] = [];
  
  if (ipCheck.status === 'rejected') {
    const err = ipCheck.reason;
    if (err instanceof HttpsError && err.code === 'resource-exhausted') {
      failures.push('IP limit exceeded');
    } else {
      // Unexpected error - still block (fail-close)
      logger.error('Combined rate limit: IP check failed', { action, err });
      failures.push('IP check failed');
    }
  }
  
  if (userCheck.status === 'rejected') {
    const err = userCheck.reason;
    if (err instanceof HttpsError && err.code === 'resource-exhausted') {
      failures.push('User limit exceeded');
    } else {
      logger.error('Combined rate limit: user check failed', { action, err });
      failures.push('User check failed');
    }
  }
  
  if (failures.length > 0) {
    throw new HttpsError(
      'resource-exhausted',
      `تم تجاوز الحد المسموح: ${failures.join(', ')}`,
    );
  }
}

/**
 * User-based rate limit check with DYNAMIC window/max parameters.
 * 
 * V54 FIX: Now ACTUALLY uses the passed windowMs and maxRequests parameters
 * instead of relying solely on hardcoded RATE_WINDOWS entries. This allows:
 * - Custom rate limits per endpoint (e.g., stricter limits for payments/MFA)
 * - Combined IP+user limiting with different thresholds per dimension
 * - Runtime-configurable limits without modifying RATE_WINDOWS constant
 * 
 * Algorithm: Uses a custom collection 'user_rate_limits' with document ID
 * = `{uid}_{action}`. Each document stores timestamps in a sliding window
 * pattern similar to IP-based rate limiting but simpler (single-document).
 *
 * @param uid - Authenticated user ID
 * @param action - Action identifier (e.g., 'login', 'payment', 'mfaCheck')
 * @param windowMs - Time window in milliseconds (e.g., 60_000 for 1 minute)
 * @param maxRequests - Maximum allowed requests within the window
 * @throws HttpsError('resource-exhausted') if limit exceeded or check fails
 */
async function checkUserRateLimit(
  uid: string,
  action: string,
  windowMs: number,
  maxRequests: number,
): Promise<void> {
  const { db: firestoreDb, FieldValue } = await import('./config.js');
  
  const USER_RATE_LIMITS_COLLECTION = 'user_rate_limits';
  const docId = `${uid}_${action}`;
  const now = Date.now();
  const windowStart = now - windowMs;

  // V70 R3: circuit open → memory-only decision (mirrors checkIpRateLimit)
  if (isCircuitOpen()) {
    if (memoryRateCheck(`user:${uid}:${action}`, windowMs, maxRequests)) return;
    logger.warn('User rate limit exceeded (DEGRADED MODE — memory fallback)', {
      action, uid: uid.slice(0, 8) + '...', windowMs,
    });
    throw new HttpsError('resource-exhausted', 'تم تجاوز الحد المسموح من الطلبات. حاول مرة أخرى لاحقًا.');
  }

  try {
    await firestoreDb.runTransaction(async (tx) => {
      const ref = firestoreDb.collection(USER_RATE_LIMITS_COLLECTION).doc(docId);
      const snap = await tx.get(ref);
      
      if (snap.exists) {
        const data = snap.data();
        const timestamps: number[] = Array.isArray(data?.timestamps) ? data.timestamps : [];
        
        // Filter to only include timestamps within the window
        const validTimestamps = timestamps.filter((t: number) => t > windowStart);
        
        if (validTimestamps.length >= maxRequests) {
          // Limit exceeded - throw FAIL-CLOSE error
          logger.warn('User rate limit exceeded', {
            action,
            uid: uid.slice(0, 8) + '...', // Log truncated UID only
            currentCount: validTimestamps.length,
            maxRequests,
            windowMs,
          });
          
          throw new HttpsError(
            'resource-exhausted',
            'تم تجاوز الحد المسموح من الطلبات. حاول مرة أخرى لاحقًا.',
            { retryAfterMs: Math.ceil(windowMs / maxRequests) },
          );
        }
        
        // Add new timestamp and update
        validTimestamps.push(now);
        tx.update(ref, {
          timestamps: validTimestamps,
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        // First request - create document
        tx.set(ref, {
          uid,
          action,
          timestamps: [now],
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    });
    noteFirestoreSuccess();
  } catch (err) {
    // If it's already an HttpsError (limit exceeded), re-throw
    if (err instanceof HttpsError) {
      throw err;
    }

    // ── V70 R3: bounded degradation (same policy as the IP limiter) ──
    noteFirestoreFailure();
    if (memoryRateCheck(`user:${uid}:${action}`, windowMs, maxRequests)) {
      logger.warn('User rate limit check failed — served by in-memory fallback (DEGRADED)', {
        action,
        uid: uid.slice(0, 8) + '...',
        error: err instanceof Error ? err.message : String(err),
        failStreak: firestoreFailStreak,
      });
      return;
    }
    logger.error('User rate limit: Firestore down AND memory budget exhausted (DEGRADED) — blocking', {
      action,
      uid: uid.slice(0, 8) + '...',
    });
    throw new HttpsError(
      'resource-exhausted',
      'تم تجاوز الحد المسموح من الطلبات. حاول مرة أخرى لاحقًا.',
    );
  }
}

// ─── Cleanup Function ──────────────────────────────────────────────────────

/**
 * Clean up expired IP rate limit shard documents.
 * Should be called by a scheduled function (e.g., every hour).
 * 
 * Removes shard documents whose timestamps have all expired,
 * and removes parent documents that have no remaining shards.
 * 
 * @param batch_size - Number of documents to process per batch (default: 500)
 * @returns Number of documents deleted
 */
export async function cleanupExpiredIpShards(batchSize: number = 500): Promise<number> {
  const now = Date.now();
  const cutoff = now - (SHARD_TTL_SECONDS * 1000);
  let totalDeleted = 0;
  
  // Query for old shard documents
  // Note: Firestore doesn't support inequality filters on multiple fields,
  // so we query the collection and filter in code (or use a composite index)
  const snapshot = await db
    .collection(IP_RATE_LIMITS_COLLECTION)
    .where('createdAt', '<', new Date(cutoff))
    .limit(batchSize)
    .get();
  
  if (snapshot.empty) return 0;
  
  // Group by parent document to track empty parents
  const parentDocsToDelete = new Set<string>();
  
  for (const doc of snapshot.docs) {
    const id = doc.id;
    
    // Only delete shard documents (pattern: *_shard_N)
    if (/(_shard_\d+)$/.test(id)) {
      await doc.ref.delete();
      totalDeleted++;
      
      // Track the parent document
      const parentId = id.replace(/_shard_\d+$/, '');
      parentDocsToDelete.add(parentId);
    }
  }
  
  // Check if any parent documents now have no shards
  for (const parentId of parentDocsToDelete) {
    const remainingShards = await db
      .collection(IP_RATE_LIMITS_COLLECTION)
      .where('__name__', '>=', `${parentId}_shard_`)
      .where('__name__', '<', `${parentId}_shard_` + '\uf8ff')
      .limit(1)
      .get();
    
    if (remainingShards.empty) {
      // No shards remain, delete parent too
      await db.collection(IP_RATE_LIMITS_COLLECTION).doc(parentId).delete();
      totalDeleted++;
    }
  }
  
  return totalDeleted;
}

// ─── Utility Functions ─────────────────────────────────────────────────────

/**
 * Get current rate limit status for an IP+action pair (for monitoring/debugging).
 * Does NOT increment the counter - read-only operation.
 * 
 * @param ipHash - Hashed IP address
 * @param action - Action identifier
 * @param windowMs - Time window to check
 * @returns Current count and limit info, or null if no data exists
 */
export async function getIpRateLimitStatus(
  ipHash: string,
  action: string,
  windowMs: number,
): Promise<{ currentCount: number; maxRequests: number; windowStart: number; resetTime: number } | null> {
  const docId = getDocId(ipHash, action);
  const now = Date.now();
  const windowStart = now - windowMs;
  
  try {
    const parentRef = db.collection(IP_RATE_LIMITS_COLLECTION).doc(docId);
    const parentSnap = await parentRef.get();
    
    if (!parentSnap.exists) return null;
    
    const parentData = parentSnap.data();
    const shardCount = typeof parentData?.shardCount === 'number' ? parentData.shardCount : 0;
    
    let totalCount = 0;
    let oldestTimestamp = now;
    
    for (let i = 0; i < Math.min(shardCount, MAX_SHARDS); i++) {
      const shardSnap = await db.collection(IP_RATE_LIMITS_COLLECTION).doc(getShardId(docId, i)).get();
      
      if (shardSnap.exists) {
        const data = shardSnap.data();
        const timestamps: number[] = Array.isArray(data?.timestamps) ? data.timestamps : [];
        const validTimestamps = timestamps.filter((t: number) => t > windowStart);
        totalCount += validTimestamps.length;
        
        if (validTimestamps.length > 0) {
          const earliestInShard = validTimestamps[0];
          if (earliestInShard !== undefined && earliestInShard < oldestTimestamp) {
            oldestTimestamp = earliestInShard;
          }
        }
      }
    }
    
    return {
      currentCount: totalCount,
      maxRequests: 0, // Not known without calling context
      windowStart,
      resetTime: oldestTimestamp + windowMs,
    };
  } catch (err) {
    logger.error('Failed to get IP rate limit status', { ipHash: ipHash.slice(0, 8), action, err });
    return null;
  }
}

/**
 * Reset rate limit for a specific IP+action pair (admin/emergency use only).
 * Deletes all shard documents and the parent document.
 * 
 * WARNING: This should only be called by admin functions with proper authorization.
 * 
 * @param ipHash - Hashed IP address
 * @param action - Action identifier
 */
export async function resetIpRateLimit(ipHash: string, action: string): Promise<void> {
  const docId = getDocId(ipHash, action);
  
  // Delete all shard documents
  const shardsSnapshot = await db
    .collection(IP_RATE_LIMITS_COLLECTION)
    .where('__name__', '>=', `${docId}_shard_`)
    .where('__name__', '<', `${docId}_shard_` + '\uf8ff')
    .limit(MAX_SHARDS)
    .get();
  
  const batch = db.batch();
  shardsSnapshot.docs.forEach((doc) => batch.delete(doc.ref));
  
  // Delete parent document
  batch.delete(db.collection(IP_RATE_LIMITS_COLLECTION).doc(docId));
  
  await batch.commit();
  
  logger.info('IP rate limit reset', { 
    ipHash: ipHash.slice(0, 8) + '...', 
    action,
    shardsDeleted: shardsSnapshot.size,
  });
}

// ─── Scheduled Sweep ────────────────────────────────────────────────────────
//
// This was previously documented only as a code sample in this file's
// JSDoc (never actually deployed) — `cleanupExpiredIpShards()` existed
// and was fully implemented/tested, but nothing ever called it. That
// meant `ip_rate_limits` shard documents were never purged, contradicting
// the documented 1-hour SHARD_TTL_SECONDS and the 7-day `rate_limits`
// entry in RETENTION_POLICIES (functions/src/compliance/retention.ts) —
// an unbounded-growth / storage-cost bug, not a security hole (the data
// is ephemeral, no PII — see file header).
//
// Runs hourly and processes up to 500 expired shard docs per run (same
// batch-limit pattern as purgeExpiredSensitiveDocs). If more than 500
// are expired in a given hour, the next hourly run picks up the rest.
export const cleanupIpRateLimits = onSchedule('every 1 hours', async () => {
  try {
    const deleted = await cleanupExpiredIpShards();
    logger.info(`cleanupIpRateLimits: purged ${deleted} expired IP rate limit doc(s)`);
  } catch (err) {
    logger.error('cleanupIpRateLimits: sweep failed (non-fatal, will retry next hour)', { err });
    Sentry.captureException(err, { tags: { function: 'cleanupIpRateLimits' } });
  }
});
