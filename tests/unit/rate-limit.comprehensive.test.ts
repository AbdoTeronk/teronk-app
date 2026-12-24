// ============================================================
//  Comprehensive Unit Tests for Rate Limiting System
//  functions/src/rate-limit.ts
// ============================================================
//
//  Tests cover:
//    • IP Hashing: header extraction, IPv6 stripping, privacy
//    • Sliding Window Algorithm: limits, expiration, sharding
//    • Combined IP + User rate limiting
//    • Edge Cases: empty strings, extreme values, concurrency
//
//  SECURITY CRITICAL: errors degrade BOUNDED (V70 R3) — decisions fall
//  back to a per-instance in-memory window at half budget, with a circuit
//  breaker + one Sentry alert per outage episode. Tests verify the fallback
//  never becomes fail-open and the memory ceiling is enforced.
// ============================================================

import { describe, expect, test, vi, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';

// ─── Mock Setup ──────────────────────────────────────────────────────────────

// Mock firebase-admin/firestore
// NOTE: vi.mock() factories below are hoisted to the top of the module by
// Vitest, so any variable they reference must be created via vi.hoisted()
// — plain `const` here would throw "Cannot access before initialization".
const {
  mockGet,
  mockSet,
  mockUpdate,
  mockDelete,
  mockWhere,
  mockLimit,
  mockDoc,
  mockCollection,
  mockBatchDelete,
  mockBatchCommit,
  mockDocRef,
  mockQuery,
  mockBatch,
  mockDb,
  mockFieldValue,
  mockSentryCaptureException,
  mockSentryCaptureMessage,
} = vi.hoisted(() => {
  const mockGet = vi.fn();
  const mockSet = vi.fn();
  const mockUpdate = vi.fn();
  const mockDelete = vi.fn();
  const mockWhere = vi.fn();
  const mockLimit = vi.fn();
  const mockDoc = vi.fn();
  const mockCollection = vi.fn();
  const mockBatchDelete = vi.fn();
  const mockBatchCommit = vi.fn();

  const mockDocRef = {
    get: mockGet,
    set: mockSet,
    update: mockUpdate,
    delete: mockDelete,
  };

  const mockQuery = {
    where: mockWhere,
    limit: mockLimit,
    get: mockGet,
    doc: mockDoc,
  };

  const mockBatch = {
    delete: mockBatchDelete,
    commit: mockBatchCommit,
  };

  const mockDb = {
    // NOTE: rate-limit.ts chains both db.collection(...).doc(id) (parent/
    // shard refs) AND db.collection(...).where(...).limit(...).get() (the
    // cleanup scan) — collection() must return something that supports both
    // shapes. Some describe blocks below override `collection()` to return
    // mockDb itself (to let their own transaction mock drive `get`), so
    // mockDb also carries doc/where/limit/get directly rather than relying
    // solely on mockQuery — otherwise those overrides broke every chained
    // call once set (and vi.restoreAllMocks() in afterEach then wiped even
    // the base mockReturnValue, breaking every later describe block too).
    collection: mockCollection,
    doc: mockDoc,
    where: mockWhere,
    limit: mockLimit,
    get: mockGet,
    runTransaction: vi.fn(),
    batch: () => mockBatch,
  };

  mockCollection.mockReturnValue(mockQuery);
  mockDoc.mockReturnValue(mockDocRef);
  mockWhere.mockReturnValue(mockQuery);
  mockLimit.mockReturnValue(mockQuery);

  // Mock FieldValue constants
  const mockFieldValue = {
    serverTimestamp: vi.fn(() => new Date()),
    increment: vi.fn((n: number) => n),
  };

  // Mock Sentry (V70 R3: the limiter also calls captureMessage for the
  // once-per-episode degraded-mode alert — see noteFirestoreFailure).
  const mockSentryCaptureException = vi.fn();
  const mockSentryCaptureMessage = vi.fn();

  return {
    mockGet,
    mockSet,
    mockUpdate,
    mockDelete,
    mockWhere,
    mockLimit,
    mockDoc,
    mockCollection,
    mockBatchDelete,
    mockBatchCommit,
    mockDocRef,
    mockQuery,
    mockBatch,
    mockDb,
    mockFieldValue,
    mockSentryCaptureException,
    mockSentryCaptureMessage,
  };
});

vi.mock('../../functions/src/config', () => ({
  db: mockDb,
  FieldValue: mockFieldValue,
  Sentry: {
    captureException: mockSentryCaptureException,
    captureMessage: mockSentryCaptureMessage,
  },
}));

// Mock firebase-functions modules
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    code: string;
    details?: unknown;
    constructor(code: string, message: string, details?: unknown) {
      super(message);
      this.name = 'HttpsError';
      this.code = code;
      this.details = details;
    }
  },
}));

vi.mock('firebase-functions/v2', () => ({
  logger: {
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

// Import after mocks are set up
import { 
  extractIpHash, 
  checkIpRateLimit, 
  checkCombinedRateLimit,
  cleanupExpiredIpShards,
  getIpRateLimitStatus,
  resetIpRateLimit,
  __resetRateLimitStateForTests,
} from '../../functions/src/rate-limit';
import { HttpsError } from 'firebase-functions/v2/https';

// V70 R3: the limiter holds module-level degradation state (memory
// windows, failure streak, circuit breaker). Reset it before EVERY test
// so tests are fully isolated from each other's outage simulations.
beforeEach(() => {
  __resetRateLimitStateForTests();
});

// ─── Test Helpers ────────────────────────────────────────────────────────────

/** Create a mock request object with headers */
function createMockRequest(overrides: {
  forwardedFor?: string;
  realIp?: string;
  ip?: string;
  remoteAddress?: string;
} = {}) {
  return {
    rawRequest: {
      ip: overrides.ip,
      socket: {
        remoteAddress: overrides.remoteAddress,
      },
    },
    headers: {
      'x-forwarded-for': overrides.forwardedFor,
      'x-real-ip': overrides.realIp,
    },
  };
}

/** Create a mock document snapshot */
function createMockSnapshot(exists: boolean, data?: Record<string, unknown>) {
  return {
    exists,
    data: () => data ?? {},
    id: 'test-doc-id',
    ref: mockDocRef,
  };
}

// ─── IP Hashing Tests ────────────────────────────────────────────────────────

describe('extractIpHash - IP Hashing', () => {
  describe('X-Forwarded-For header extraction', () => {
    test('extracts first IP from X-Forwarded-For header', () => {
      const req = createMockRequest({ forwardedFor: '203.0.113.50, 198.51.100.23' });
      const hash = extractIpHash(req);
      
      // Should hash only the first IP (original client)
      const expectedHash = createHash('sha256')
        .update('203.0.113.50')
        .digest('hex')
        .slice(0, 32);
      expect(hash).toBe(expectedHash);
    });

    test('handles single IP in X-Forwarded-For', () => {
      const req = createMockRequest({ forwardedFor: '192.168.1.1' });
      const hash = extractIpHash(req);
      
      const expectedHash = createHash('sha256')
        .update('192.168.1.1')
        .digest('hex')
        .slice(0, 32);
      expect(hash).toBe(expectedHash);
    });

    test('trims whitespace from X-Forwarded-For', () => {
      const req = createMockRequest({ forwardedFor: '  10.0.0.1  ' });
      const hash = extractIpHash(req);
      
      const expectedHash = createHash('sha256')
        .update('10.0.0.1')
        .digest('hex')
        .slice(0, 32);
      expect(hash).toBe(expectedHash);
    });
  });

  describe('X-Real-IP header extraction', () => {
    test('extracts IP from X-Real-IP when no X-Forwarded-For', () => {
      const req = createMockRequest({ realIp: '172.16.0.1' });
      const hash = extractIpHash(req);
      
      const expectedHash = createHash('sha256')
        .update('172.16.0.1')
        .digest('hex')
        .slice(0, 32);
      expect(hash).toBe(expectedHash);
    });

    test('prefers X-Forwarded-Over over X-Real-IP', () => {
      const req = createMockRequest({
        forwardedFor: '203.0.113.50',
        realIp: '172.16.0.1',
      });
      const hash = extractIpHash(req);
      
      // Should use X-Forwarded-For (first priority)
      const expectedHash = createHash('sha256')
        .update('203.0.113.50')
        .digest('hex')
        .slice(0, 32);
      expect(hash).toBe(expectedHash);
    });
  });

  describe('Direct connection (socket.remoteAddress)', () => {
    test('extracts IP from socket.remoteAddress as fallback', () => {
      const req = createMockRequest({ remoteAddress: '127.0.0.1' });
      const hash = extractIpHash(req);
      
      const expectedHash = createHash('sha256')
        .update('127.0.0.1')
        .digest('hex')
        .slice(0, 32);
      expect(hash).toBe(expectedHash);
    });
  });

  describe('IPv6 prefix stripping', () => {
    test('strips ::ffff: prefix from IPv4-mapped IPv6 addresses', () => {
      const req = createMockRequest({ remoteAddress: '::ffff:127.0.0.1' });
      const hash = extractIpHash(req);
      
      // Should strip the ::ffff: prefix before hashing
      const expectedHash = createHash('sha256')
        .update('127.0.0.1')
        .digest('hex')
        .slice(0, 32);
      expect(hash).toBe(expectedHash);
    });

    test('strips ::ffff: from X-Forwarded-For', () => {
      const req = createMockRequest({ forwardedFor: '::ffff:192.168.1.1' });
      const hash = extractIpHash(req);
      
      const expectedHash = createHash('sha256')
        .update('192.168.1.1')
        .digest('hex')
        .slice(0, 32);
      expect(hash).toBe(expectedHash);
    });
  });

  describe('Unknown IP fallback', () => {
    test('returns hash of "unknown" when no IP available', () => {
      const req = createMockRequest({});
      const hash = extractIpHash(req);
      
      const expectedHash = createHash('sha256')
        .update('unknown')
        .digest('hex')
        .slice(0, 32);
      expect(hash).toBe(expectedHash);
    });

    test('handles empty headers gracefully', () => {
      const req = {
        rawRequest: { ip: undefined, socket: {} },
        headers: { 'x-forwarded-for': '', 'x-real-ip': '' },
      };
      const hash = extractIpHash(req);
      
      const expectedHash = createHash('sha256')
        .update('unknown')
        .digest('hex')
        .slice(0, 32);
      expect(hash).toBe(expectedHash);
    });
  });

  describe('IP hash consistency and privacy', () => {
    test('same IP always produces same hash (deterministic)', () => {
      const req1 = createMockRequest({ remoteAddress: '10.0.0.42' });
      const req2 = createMockRequest({ remoteAddress: '10.0.0.42' });
      
      expect(extractIpHash(req1)).toBe(extractIpHash(req2));
    });

    test('different IPs produce different hashes', () => {
      const req1 = createMockRequest({ remoteAddress: '10.0.0.1' });
      const req2 = createMockRequest({ remoteAddress: '10.0.0.2' });
      
      expect(extractIpHash(req1)).not.toBe(extractIpHash(req2));
    });

    test('hash is exactly 32 characters (truncated SHA-256)', () => {
      const req = createMockRequest({ remoteAddress: '1.2.3.4' });
      const hash = extractIpHash(req);
      
      expect(hash).toHaveLength(32);
      expect(hash).toMatch(/^[a-f0-9]{32}$/);
    });

    test('raw IP is never returned (privacy guarantee)', () => {
      const rawIp = '203.0.113.99';
      const req = createMockRequest({ remoteAddress: rawIp });
      const hash = extractIpHash(req);
      
      // Hash should not contain the raw IP
      expect(hash).not.toContain(rawIp);
      expect(hash).not.toContain('.');
    });
  });
});

// ─── Sliding Window Algorithm Tests ──────────────────────────────────────────

describe('checkIpRateLimit - Sliding Window Algorithm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    
    // Default: mock transaction to allow requests
    mockDb.runTransaction.mockImplementation(async (fn) => {
      return fn({
        get: async (ref: unknown) => {
          // By default, return non-existing doc (first request)
          return createMockSnapshot(false);
        },
        set: async (ref: unknown, data: unknown) => {},
        update: async (ref: unknown, data: unknown) => {},
      });
    });
    
    // Setup collection/doc chain
    mockCollection.mockReturnValue(mockDb);
    mockDoc.mockReturnValue(mockDocRef);
    mockWhere.mockReturnValue(mockQuery);
    mockLimit.mockReturnValue(mockQuery);
  });

  afterEach(() => {
    // NOTE: was `vi.restoreAllMocks()`, which — for plain vi.fn() mocks
    // (not vi.spyOn on a real object) — wipes their implementation entirely,
    // not just call history. That silently deleted the module-level
    // `mockCollection.mockReturnValue(...)` chain wiring after this block's
    // first test, breaking every describe() that runs afterward (they only
    // call `vi.clearAllMocks()`, which correctly preserves implementations).
    vi.clearAllMocks();
  });

  describe('Normal request within limits', () => {
    test('allows request when under limit', async () => {
      await expect(
        checkIpRateLimit('test_hash', 'login', 60000, 10)
      ).resolves.not.toThrow();
    });

    test('calls db.runTransaction exactly once', async () => {
      await checkIpRateLimit('test_hash', 'login', 60000, 10);
      
      expect(mockDb.runTransaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('Request at exact limit boundary', () => {
    test('allows request at maxRequests - 1', async () => {
      // Simulate having maxRequests - 1 existing entries
      let callCount = 0;
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async (ref: unknown) => {
            callCount++;
            // First call is parent doc (exists), subsequent are shards
            if (callCount === 1) {
              return createMockSnapshot(true, { shardCount: 1, activeShardIndex: 0 });
            }
            // Shard with maxRequests - 1 timestamps within window
            return createMockSnapshot(true, {
              index: 0,
              timestamps: Array(9).fill(Date.now()), // 9 existing requests
            });
          },
          set: async () => {},
          update: async () => {},
        });
      });

      // maxRequests=10, we have 9, should allow the 10th
      await expect(
        checkIpRateLimit('test_hash', 'login', 60000, 10)
      ).resolves.not.toThrow();
    });
  });

  describe('Request exceeding limit (should throw)', () => {
    test('throws HttpsError when limit exceeded', async () => {
      let callCount = 0;
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async (ref: unknown) => {
            callCount++;
            if (callCount === 1) {
              return createMockSnapshot(true, { shardCount: 1, activeShardIndex: 0 });
            }
            // Shard already has maxRequests timestamps
            return createMockSnapshot(true, {
              index: 0,
              timestamps: Array(10).fill(Date.now()),
            });
          },
          set: async () => {},
          update: async () => {},
        });
      });

      await expect(
        checkIpRateLimit('test_hash', 'login', 60000, 10)
      ).rejects.toThrow(HttpsError);
    });

    test('throws resource-exhausted code when limit exceeded', async () => {
      let callCount = 0;
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async (ref: unknown) => {
            callCount++;
            if (callCount === 1) {
              return createMockSnapshot(true, { shardCount: 1, activeShardIndex: 0 });
            }
            return createMockSnapshot(true, {
              index: 0,
              timestamps: Array(5).fill(Date.now()),
            });
          },
          set: async () => {},
          update: async () => {},
        });
      });

      try {
        await checkIpRateLimit('test_hash', 'login', 60000, 5);
        fail('Expected HttpsError');
      } catch (err) {
        expect(err).toBeInstanceOf(HttpsError);
        expect((err as HttpsError).code).toBe('resource-exhausted');
      }
    });

    test('includes retryAfterMs in error details', async () => {
      let callCount = 0;
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async (ref: unknown) => {
            callCount++;
            if (callCount === 1) {
              return createMockSnapshot(true, { shardCount: 1, activeShardIndex: 0 });
            }
            return createMockSnapshot(true, {
              index: 0,
              timestamps: Array(3).fill(Date.now()),
            });
          },
          set: async () => {},
          update: async () => {},
        });
      });

      try {
        await checkIpRateLimit('test_hash', 'login', 60000, 3);
        fail('Expected HttpsError');
      } catch (err) {
        expect(err).toBeInstanceOf(HttpsError);
        // retryAfterMs should be windowMs / maxRequests = 60000 / 3 = 20000
        expect((err as HttpsError).details).toHaveProperty('retryAfterMs', 20000);
      }
    });
  });

  describe('Window expiration (old requests don\'t count)', () => {
    test('expired timestamps are filtered out', async () => {
      const now = Date.now();
      const windowMs = 60000; // 1 minute window
      const expiredTimestamp = now - windowMs - 1000; // 1 second outside window

      let callCount = 0;
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async (ref: unknown) => {
            callCount++;
            if (callCount === 1) {
              return createMockSnapshot(true, { shardCount: 1, activeShardIndex: 0 });
            }
            // All timestamps are expired
            return createMockSnapshot(true, {
              index: 0,
              timestamps: Array(10).fill(expiredTimestamp),
            });
          },
          set: async () => {},
          update: async () => {},
        });
      });

      // Even though there are 10 timestamps, all are expired, so request should be allowed
      await expect(
        checkIpRateLimit('test_hash', 'login', windowMs, 5)
      ).resolves.not.toThrow();
    });
  });

  describe('Shard creation and rotation', () => {
    test('creates initial shard on first request', async () => {
      let setCalls: unknown[] = [];
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async () => createMockSnapshot(false),
          set: async (ref: unknown, data: unknown) => {
            setCalls.push(data);
          },
          update: async () => {},
        });
      });

      await checkIpRateLimit('test_hash', 'action', 60000, 100);

      // Should have created both parent and shard documents
      expect(setCalls.length).toBeGreaterThanOrEqual(2);
    });

    test('rotates to new shard when current is full', async () => {
      let callCount = 0;
      const now = Date.now();
      
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async (ref: unknown) => {
            callCount++;
            if (callCount === 1) {
              // Parent exists with 1 shard
              return createMockSnapshot(true, { shardCount: 1, activeShardIndex: 0 });
            }
            // Current shard is full (20 = SHARD_SIZE)
            return createMockSnapshot(true, {
              index: 0,
              timestamps: Array(20).fill(now), // Full shard
            });
          },
          set: mockSet,
          // NOTE: was a local no-op arrow function, disconnected from the
          // `mockUpdate` spy this test asserts on below — the assertion
          // always passed/failed independent of whether tx.update() was
          // actually called. Wire it to the real spy so the assertion
          // means something.
          update: mockUpdate,
        });
      });

      await checkIpRateLimit('test_hash', 'action', 60000, 100);

      // Should have updated activeShardIndex in parent
      expect(mockUpdate).toHaveBeenCalled();
    });
  });

  describe('Multiple shards for high traffic', () => {
    test('handles multiple shards correctly', async () => {
      let callCount = 0;
      const now = Date.now();
      
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async (ref: unknown) => {
            callCount++;
            if (callCount === 1) {
              // Parent has 3 shards
              return createMockSnapshot(true, { shardCount: 3, activeShardIndex: 2 });
            }
            // Each shard has some timestamps
            const shardIndex = Math.floor((callCount - 2) / 2);
            if (shardIndex < 3) {
              return createMockSnapshot(true, {
                index: shardIndex,
                timestamps: Array(15).fill(now),
              });
            }
            return createMockSnapshot(false);
          },
          set: async () => {},
          update: async () => {},
        });
      });

      // With 3 shards * 15 = 45 requests, but limit is 50, should pass
      await expect(
        checkIpRateLimit('test_hash', 'action', 60000, 50)
      ).resolves.not.toThrow();
    });
  });

  describe('Bounded degradation on Firestore errors (V70 R3 policy)', () => {
    test('serves the request from the bounded memory fallback when Firestore throws', async () => {
      // V70 R3: a Firestore outage no longer hard-blocks the request. The
      // limiter records the failure and decides from the per-instance
      // in-memory window at HALF budget (here: max(1, floor(10/2)) = 5).
      mockDb.runTransaction.mockRejectedValue(new Error('Firestore unavailable'));

      await expect(
        checkIpRateLimit('test_hash', 'login', 60000, 10)
      ).resolves.not.toThrow();
    });

    test('blocks once the bounded memory fallback budget is exhausted', async () => {
      mockDb.runTransaction.mockRejectedValue(new Error('Firestore unavailable'));

      // Budget = max(1, floor(10/2)) = 5 requests per window — after that
      // the request is blocked (bounded ceiling, never fail-open).
      for (let i = 0; i < 5; i++) {
        await expect(
          checkIpRateLimit('test_hash', 'login', 60000, 10)
        ).resolves.not.toThrow();
      }
      await expect(
        checkIpRateLimit('test_hash', 'login', 60000, 10)
      ).rejects.toThrow(HttpsError);
    });

    test('degrades safely even for unexpected error types', async () => {
      // Any non-HttpsError (TypeError included) takes the same bounded
      // fallback path — the memory budget is the attacker ceiling.
      mockDb.runTransaction.mockRejectedValue(new TypeError('Cannot read property'));

      await expect(
        checkIpRateLimit('test_hash', 'login', 60000, 10)
      ).resolves.not.toThrow();
    });

    test('raises a single Sentry degraded-mode alert per episode (captureMessage)', async () => {
      mockDb.runTransaction.mockRejectedValue(new Error('Network timeout'));

      // 8 sequential requests during the outage: the first 5 are served
      // from the memory budget, the rest are blocked. The Sentry alert
      // (captureMessage) fires ONCE when the circuit opens (3 consecutive
      // failures) — an outage must not flood Sentry per-request.
      for (let i = 0; i < 8; i++) {
        await checkIpRateLimit('alert_hash', 'login', 60000, 10).catch(() => undefined);
      }

      expect(mockSentryCaptureMessage).toHaveBeenCalledTimes(1);
    });
  });
});

// ─── Combined Rate Limiting Tests ────────────────────────────────────────────

describe('checkCombinedRateLimit - Combined IP + User Limits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Both limits checked', () => {
    test('passes when both IP and user limits allow', async () => {
      // Both checkIpRateLimit and checkUserRateLimit go through the same
      // db.runTransaction — simulate a transaction where no prior record
      // exists yet (same "first request" shape used by the standalone
      // checkIpRateLimit success tests above), so both concurrent checks
      // inside checkCombinedRateLimit's Promise.allSettled resolve cleanly.
      // NOTE: previously this test tried `vi.spyOn(globalThis,
      // 'checkIpRateLimit')` — checkIpRateLimit is a named module export,
      // not a global, so that spy silently attached to nothing — and
      // `mockDb.runTransaction.mockResolvedValue(undefined)` skipped
      // invoking the transaction callback entirely, which made the real
      // code crash on `result.allowed` of an undefined result. Neither
      // mock ever exercised the real allow path.
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async () => createMockSnapshot(false),
          set: async () => {},
          update: async () => {},
        });
      });

      await expect(
        checkCombinedRateLimit('ip_hash', 'user_123', 'action', 60000, 10, 3600000, 5)
      ).resolves.not.toThrow();
    });
  });

  describe('IP limit exceeded blocks request', () => {
    test('throws when IP limit exceeded regardless of user limit', async () => {
      // The function uses Promise.allSettled, so we need to make it fail
      // by making the underlying transaction fail for IP check
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async () => {
            // Return existing data that exceeds limit
            return createMockSnapshot(true, { 
              shardCount: 1, 
              activeShardIndex: 0,
              index: 0,
              timestamps: Array(100).fill(Date.now()),
            });
          },
          set: async () => {},
          update: async () => {},
        });
      });

      await expect(
        checkCombinedRateLimit('ip_hash', 'user_123', 'action', 60000, 5, 3600000, 100)
      ).rejects.toThrow(HttpsError);
    });
  });

  describe('Both limits must pass', () => {
    test('degrades to bounded memory fallback when the backing store is down', async () => {
      // V70 R3: a total Firestore outage no longer blocks both dimensions —
      // each check falls back to its per-instance memory window (budget =
      // limit/2), keeping legitimate traffic alive with a bounded ceiling.
      mockDb.runTransaction.mockRejectedValue(new Error('Service unavailable'));

      await expect(
        checkCombinedRateLimit('ip_hash', 'user_123', 'action', 60000, 10, 3600000, 10)
      ).resolves.not.toThrow();
    });
  });
});

// ─── Edge Cases ─────────────────────────────────────────────────────────────

describe('Edge Cases', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.runTransaction.mockImplementation(async (fn) => {
      return fn({
        get: async () => createMockSnapshot(false),
        set: async () => {},
        update: async () => {},
      });
    });
  });

  describe('Empty action string', () => {
    test('handles empty action string without crashing', async () => {
      await expect(
        checkIpRateLimit('hash', '', 60000, 10)
      ).resolves.not.toThrow();
    });
  });

  describe('Very short window (1ms)', () => {
    test('works with 1ms window', async () => {
      await expect(
        checkIpRateLimit('hash', 'action', 1, 1000)
      ).resolves.not.toThrow();
    });
  });

  describe('Very long window (24 hours)', () => {
    test('works with 24 hour window', async () => {
      const twentyFourHours = 24 * 60 * 60 * 1000;
      await expect(
        checkIpRateLimit('hash', 'action', twentyFourHours, 1000)
      ).resolves.not.toThrow();
    });
  });

  describe('Max requests = 1 (strictest)', () => {
    test('allows first request with maxRequests=1', async () => {
      await expect(
        checkIpRateLimit('hash', 'action', 60000, 1)
      ).resolves.not.toThrow();
    });

    test('blocks second request with maxRequests=1', async () => {
      let callCount = 0;
      mockDb.runTransaction.mockImplementation(async (fn) => {
        return fn({
          get: async (ref: unknown) => {
            callCount++;
            if (callCount === 1) {
              return createMockSnapshot(true, { shardCount: 1, activeShardIndex: 0 });
            }
            // One timestamp exists, which equals maxRequests
            return createMockSnapshot(true, {
              index: 0,
              timestamps: [Date.now()],
            });
          },
          set: async () => {},
          update: async () => {},
        });
      });

      await expect(
        checkIpRateLimit('hash', 'action', 60000, 1)
      ).rejects.toThrow(HttpsError);
    });
  });

  describe('Concurrent requests simulation', () => {
    test('handles multiple concurrent requests', async () => {
      // All requests should go through since they're under the limit
      const promises = Array(5).fill(null).map(() =>
        checkIpRateLimit('hash', 'action', 60000, 10)
      );

      const results = await Promise.allSettled(promises);
      const failures = results.filter(r => r.status === 'rejected');
      
      // All should pass (under limit)
      expect(failures.length).toBe(0);
    });
  });
});

// ─── Cleanup Function Tests ─────────────────────────────────────────────────

describe('cleanupExpiredIpShards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('returns 0 when no expired documents', async () => {
    mockGet.mockResolvedValue({ empty: true, docs: [] });
    
    const deleted = await cleanupExpiredIpShards();
    
    expect(deleted).toBe(0);
  });

  test('deletes expired shard documents', async () => {
    const mockDocs = [
      { id: 'hash_action_shard_0', ref: mockDocRef, data: () => ({}) },
      { id: 'hash_action_shard_1', ref: mockDocRef, data: () => ({}) },
    ];
    
    mockGet.mockResolvedValueOnce({ empty: false, docs: mockDocs })
                .mockResolvedValueOnce({ empty: true, docs: [] }); // No remaining shards
    
    const deleted = await cleanupExpiredIpShards();
    
    expect(deleted).toBeGreaterThan(0);
    // Real behavior with this mock setup: 2 shard deletes (doc.ref.delete()
    // for each of the 2 mocked shard docs) + 1 parent delete, because the
    // "remaining shards" follow-up query is mocked to return empty, so
    // cleanupExpiredIpShards() also deletes the now-empty parent doc.
    // (Previously asserted exactly 2, which doesn't match the mock's own
    // "empty: true" setup for the remaining-shards check.)
    expect(mockDelete).toHaveBeenCalledTimes(3); // 2 shards + empty parent
  });

  test('respects batchSize parameter', async () => {
    const manyDocs = Array(100).fill(null).map((_, i) => ({
      id: `hash_action_shard_${i}`,
      ref: mockDocRef,
      data: () => ({}),
    }));
    
    mockGet.mockResolvedValueOnce({ empty: false, docs: manyDocs })
                .mockResolvedValue({ empty: true, docs: [] });
    
    await cleanupExpiredIpShards(50); // Small batch size
    
    // The real chain is `.collection(...).where(...).limit(batchSize).get()`
    // — batchSize is passed to `.limit()`, not `.get()` (which takes no
    // arguments), so the assertion needs to check mockLimit, not mockGet.
    expect(mockLimit).toHaveBeenCalledWith(50);
  });
});

// ─── Status Query Tests ──────────────────────────────────────────────────────

describe('getIpRateLimitStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('returns null when no data exists', async () => {
    mockGet.mockResolvedValue({ exists: false });
    
    const status = await getIpRateLimitStatus('hash', 'action', 60000);
    
    expect(status).toBeNull();
  });

  test('returns current count when data exists', async () => {
    let callCount = 0;
    mockGet.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        // Parent doc
        return { exists: true, data: () => ({ shardCount: 1 }) };
      }
      // Shard doc
      return { 
        exists: true, 
        data: () => ({ timestamps: [Date.now(), Date.now() - 5000] }) 
      };
    });
    
    const status = await getIpRateLimitStatus('hash', 'action', 60000);
    
    expect(status).not.toBeNull();
    expect(status!.currentCount).toBe(2);
  });

  test('returns null on error (graceful degradation)', async () => {
    mockGet.mockRejectedValue(new Error('Firestore error'));
    
    const status = await getIpRateLimitStatus('hash', 'action', 60000);
    
    expect(status).toBeNull();
  });
});

// ─── Reset Function Tests ────────────────────────────────────────────────────

describe('resetIpRateLimit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('deletes all shards and parent document', async () => {
    const mockShardDocs = [
      { ref: mockDocRef },
      { ref: mockDocRef },
    ];
    
    mockGet.mockResolvedValue({ docs: mockShardDocs, size: 2 });
    mockBatchCommit.mockResolvedValue(undefined);
    
    await resetIpRateLimit('hash', 'action');
    
    expect(mockBatchDelete).toHaveBeenCalledTimes(3); // 2 shards + 1 parent
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
  });
});
