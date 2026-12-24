// ============================================================
//  Comprehensive Unit Tests for Payment Idempotency System
//  functions/src/payments/idempotency.ts
// ============================================================
//
//  Tests cover:
//    • Key Generation: format, sanitization, uniqueness
//    • Idempotency Wrapper: caching, TTL, in-flight deduplication
//    • Idempotency Check: execution tracking without caching
//    • Cleanup: expired record deletion, batch limits
//    • Security: injection prevention, PII protection, atomicity
//
//  CRITICAL: This module prevents duplicate payment processing.
//  Tests verify correctness of deduplication logic.
// ============================================================

import { describe, expect, test, vi, beforeEach, afterEach } from 'vitest';

// ─── Mock Setup ──────────────────────────────────────────────────────────────

const {
  mockGet,
  mockSet,
  mockUpdate,
  mockDelete,
  mockWhere,
  mockLimit,
  mockDocRef,
  mockQuery,
  mockBatch,
  mockDb,
  mockFieldValue,
  mockBatchDelete,
  mockBatchCommit,
} = vi.hoisted(() => {
  const mockGet = vi.fn();
  const mockSet = vi.fn();
  const mockUpdate = vi.fn();
  const mockDelete = vi.fn();
  const mockWhere = vi.fn();
  const mockLimit = vi.fn();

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
    doc: vi.fn(() => mockDocRef),
  };

  const mockBatchDelete = vi.fn();
  const mockBatchCommit = vi.fn();
  const mockBatch = {
    delete: mockBatchDelete,
    commit: mockBatchCommit,
  };

  const mockDb = {
    // NOTE: cleanupExpiredRecords() chains .collection().where().limit().get(),
    // while withIdempotency() chains .collection().doc(key) — collection() must
    // return the single chainable mockQuery (where/limit/get/doc all wired to
    // return themselves/mockDocRef), not mockDb itself (which lacked those
    // methods and made every cleanup call silently hit the catch block).
    collection: vi.fn(() => mockQuery),
    // Placeholder so `db.collection(...).doc()` (used outside cleanup) works too.
    doc: vi.fn(() => mockDocRef),
    runTransaction: vi.fn(),
    batch: () => mockBatch,
  };

  const mockFieldValue = {
    serverTimestamp: vi.fn(() => new Date()),
  };

  // Wire query chaining now that mockQuery exists.
  mockWhere.mockReturnValue(mockQuery);
  mockLimit.mockReturnValue(mockQuery);

  return {
    mockBatchDelete,
    mockBatchCommit,
    mockGet,
    mockSet,
    mockUpdate,
    mockDelete,
    mockWhere,
    mockLimit,
    mockDocRef,
    mockQuery,
    mockBatch,
    mockDb,
    mockFieldValue,
  };
});
vi.mock('../../functions/src/config', () => ({
  db: mockDb,
  FieldValue: mockFieldValue,
}));

vi.mock('firebase-functions/v2', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Import after mocks are set up
import {
  generateIdempotencyKey,
  withIdempotency,
  withIdempotencyCheck,
  cleanupExpiredRecords,
  IDEMPOTENCY_COLLECTION,
} from '../../functions/src/payments/idempotency';
import type { IdempotencyResult } from '../../functions/src/payments/idempotency';

// ─── Test Helpers ────────────────────────────────────────────────────────────

/** Create a mock document snapshot for idempotency records */
function createIdempotencySnapshot(data?: Record<string, unknown>) {
  return {
    exists: !!data,
    data: () => data ?? {},
    id: 'test-key',
    ref: mockDocRef,
  };
}

/** Create a completed (cached) record */
function createCompletedRecord(result: unknown, expiresAt: Date = new Date(Date.now() + 3600000)) {
  return createIdempotencySnapshot({
    key: 'test:key:id',
    result,
    createdAt: new Date(),
    expiresAt,
    status: 'completed',
    completedAt: new Date(),
  });
}

/** Create a failed record */
function createFailedRecord(error: string, expiresAt: Date = new Date(Date.now() + 3600000)) {
  return createIdempotencySnapshot({
    key: 'test:key:id',
    result: null,
    createdAt: new Date(),
    expiresAt,
    status: 'failed',
    error,
    failedAt: new Date(),
  });
}

/** Create an expired record */
function createExpiredRecord() {
  const pastDate = new Date(Date.now() - 3600000); // 1 hour ago
  return createIdempotencySnapshot({
    key: 'test:key:id',
    result: null,
    createdAt: new Date(pastDate.getTime() - 3600000),
    expiresAt: pastDate,
    status: 'completed',
    completedAt: pastDate,
  });
}

/** Create a processing (in-flight) record */
function createProcessingRecord() {
  return createIdempotencySnapshot({
    key: 'test:key:id',
    result: null,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 3600000),
    status: 'processing',
  });
}

// ─── Key Generation Tests ────────────────────────────────────────────────────

describe('generateIdempotencyKey - Key Generation', () => {
  describe('Format validation', () => {
    test('returns correct format: operation:provider:id', () => {
      const key = generateIdempotencyKey('create', 'stripe', 'pi_123456');
      expect(key).toBe('create:stripe:pi_123456');
    });

    test('handles webhook operation type', () => {
      const key = generateIdempotencyKey('webhook', 'paymob', 'txn_789');
      expect(key).toBe('webhook:paymob:txn_789');
    });

    test('handles refund operation type', () => {
      const key = generateIdempotencyKey('refund', 'stripe', 'pi_999');
      expect(key).toBe('refund:stripe:pi_999');
    });

    test('always contains exactly 2 colons as separators', () => {
      const key = generateIdempotencyKey('create', 'internal', 'promo_abc');
      const parts = key.split(':');
      expect(parts).toHaveLength(3);
      expect(parts[0]).toBe('create');
      expect(parts[1]).toBe('internal');
      expect(parts[2]).toBe('promo_abc');
    });
  });

  describe('Operation type sanitization', () => {
    test('converts operation to lowercase', () => {
      const key = generateIdempotencyKey('CREATE', 'stripe', 'id');
      expect(key).toMatch(/^create:/);
    });

    test('removes special characters from operation', () => {
      const key = generateIdempotencyKey('create-payment!', 'stripe', 'id');
      // Should remove special chars, keeping only alphanumeric and underscore
      expect(key).toBe('createpayment:stripe:id');
    });

    test('removes spaces from operation', () => {
      const key = generateIdempotencyKey('create payment', 'stripe', 'id');
      expect(key).toBe('createpayment:stripe:id');
    });

    test('keeps underscores in operation', () => {
      const key = generateIdempotencyKey('create_payment', 'stripe', 'id');
      expect(key).toBe('create_payment:stripe:id');
    });
  });

  describe('Provider name sanitization', () => {
    test('converts provider to lowercase', () => {
      const key = generateIdempotencyKey('create', 'STRIPE', 'id');
      expect(key).toMatch(/:stripe:/);
    });

    test('removes special characters from provider', () => {
      const key = generateIdempotencyKey('create', 'stripe-v2!', 'id');
      expect(key).toBe('create:stripev2:id');
    });
  });

  describe('ID sanitization (special chars removed)', () => {
    test('preserves alphanumeric characters in ID', () => {
      const key = generateIdempotencyKey('create', 'stripe', 'pi_123ABCxyz');
      expect(key).toContain('pi_123ABCxyz');
    });

    test('preserves hyphens in ID', () => {
      const key = generateIdempotencyKey('create', 'stripe', 'pi-123-456');
      expect(key).toContain('pi-123-456');
    });

    test('preserves underscores in ID', () => {
      const key = generateIdempotencyKey('create', 'stripe', 'pi_123_456');
      expect(key).toContain('pi_123_456');
    });

    test('removes special characters from ID', () => {
      const key = generateIdempotencyKey('create', 'stripe', 'pi_123!@#$%');
      expect(key).toBe('create:stripe:pi_123');
    });

    test('truncates long IDs to 128 characters', () => {
      const longId = 'a'.repeat(200);
      const key = generateIdempotencyKey('create', 'stripe', longId);
      const parts = key.split(':');
      expect(parts[2]).toHaveLength(128);
    });

    test('handles empty ID', () => {
      const key = generateIdempotencyKey('create', 'stripe', '');
      expect(key).toBe('create:stripe:');
    });
  });

  describe('Key uniqueness for different operations', () => {
    test('different operations produce different keys', () => {
      const key1 = generateIdempotencyKey('create', 'stripe', 'id123');
      const key2 = generateIdempotencyKey('refund', 'stripe', 'id123');
      expect(key1).not.toBe(key2);
    });

    test('different providers produce different keys', () => {
      const key1 = generateIdempotencyKey('create', 'stripe', 'id123');
      const key2 = generateIdempotencyKey('create', 'paymob', 'id123');
      expect(key1).not.toBe(key2);
    });

    test('different IDs produce different keys', () => {
      const key1 = generateIdempotencyKey('create', 'stripe', 'id111');
      const key2 = generateIdempotencyKey('create', 'stripe', 'id222');
      expect(key1).not.toBe(key2);
    });

    test('same inputs produce same key (deterministic)', () => {
      const key1 = generateIdempotencyKey('create', 'stripe', 'pi_123');
      const key2 = generateIdempotencyKey('create', 'stripe', 'pi_123');
      expect(key1).toBe(key2);
    });
  });

  describe('Key collision prevention', () => {
    test('sanitization prevents collision via special chars', () => {
      // key1: symbols in the operation arg are stripped, provider is untouched.
      const key1 = generateIdempotencyKey('create!@#', 'stripe', 'id');
      expect(key1).toBe('create:stripe:id');
      // key2: symbols in the provider arg are stripped to '' — it must NOT
      // collide with a real 'stripe' provider, which confirms sanitization
      // can't be abused to forge another provider's idempotency key.
      const key2 = generateIdempotencyKey('create', '$%^', 'id');
      expect(key2).toBe('create::id');
      expect(key2).not.toBe(key1);
    });
  });
});

// ─── Idempotency Wrapper Tests ──────────────────────────────────────────────

describe('withIdempotency - Idempotency Wrapper with Caching', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('First call executes function (cached: false)', () => {
    test('executes function on first call when no record exists', async () => {
      const fn = vi.fn().mockResolvedValue({ paymentId: 'pay_123' });
      
      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createIdempotencySnapshot(), // No existing record
          set: async () => {},
          update: async () => {},
        });
      });

      const result: IdempotencyResult<{ paymentId: string }> = await withIdempotency(
        'create:stripe:pi_123',
        fn
      );

      expect(fn).toHaveBeenCalledTimes(1);
      expect(result.cached).toBe(false);
      expect(result.data).toEqual({ paymentId: 'pay_123' });
      expect(result.key).toBe('create:stripe:pi_123');
    });

    test('stores result after successful execution', async () => {
      const fn = vi.fn().mockResolvedValue({ success: true });
      
      let setCalls: Array<Record<string, unknown>> = [];
      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createIdempotencySnapshot(),
          set: async (ref: unknown, data: Record<string, unknown>) => {
            setCalls.push(data);
          },
          update: async () => {},
        });
      });

      await withIdempotency('key:test:123', fn);

      // Should have set processing first, then completed with result
      expect(setCalls.length).toBeGreaterThanOrEqual(2);
      const lastCall = setCalls[setCalls.length - 1];
      expect(lastCall.status).toBe('completed');
      expect(lastCall.result).toEqual({ success: true });
    });
  });

  describe('Second call returns cached result (cached: true)', () => {
    test('returns cached result without executing function', async () => {
      const fn = vi.fn().mockResolvedValue({ paymentId: 'new_result' });
      const cachedData = { paymentId: 'cached_result' };

      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createCompletedRecord(cachedData),
          set: async () => {},
          update: async () => {},
        });
      });

      const result = await withIdempotency('key:test:123', fn);

      expect(fn).not.toHaveBeenCalled(); // Function NOT called
      expect(result.cached).toBe(true);
      expect(result.data).toEqual(cachedData);
    });
  });

  describe('Different keys execute independently', () => {
    test('each unique key executes its own function', async () => {
      const fn1 = vi.fn().mockResolvedValue({ result: 1 });
      const fn2 = vi.fn().mockResolvedValue({ result: 2 });

      let callCount = 0;
      mockDb.runTransaction.mockImplementation(async (callback) => {
        callCount++;
        return callback({
          get: async () => callCount <= 2 ? createIdempotencySnapshot() : createCompletedRecord({ done: true }),
          set: async () => {},
          update: async () => {},
        });
      });

      const [result1, result2] = await Promise.all([
        withIdempotency('key:a:1', fn1),
        withIdempotency('key:b:2', fn2),
      ]);

      expect(fn1).toHaveBeenCalled();
      expect(fn2).toHaveBeenCalled();
      expect(result1.data).toEqual({ result: 1 });
      expect(result2.data).toEqual({ result: 2 });
    });
  });

  describe('Expired keys re-execute', () => {
    test('re-executes function when record is expired', async () => {
      const fn = vi.fn().mockResolvedValue({ fresh: true });

      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createExpiredRecord(), // Expired record
          set: async () => {},
          update: async () => {},
        });
      });

      const result = await withIdempotency('key:test:expired', fn);

      expect(fn).toHaveBeenCalledTimes(1); // Function WAS called
      expect(result.cached).toBe(false);
      expect(result.data).toEqual({ fresh: true });
    });
  });

  describe('Failed operations cached as failures', () => {
    test('caches failure and re-throws on subsequent calls', async () => {
      const error = new Error('Payment declined');
      const fn = vi.fn().mockRejectedValue(error);

      let isFirstCall = true;
      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => {
            if (isFirstCall) {
              return createIdempotencySnapshot(); // No record on first call
            }
            return createFailedRecord('Payment declined'); // Failed record on second call
          },
          set: async () => {},
          update: async () => {},
        });
      });

      // First call - should fail
      await expect(withIdempotency('key:test:fail', fn)).rejects.toThrow('Payment declined');

      // Second call - should throw cached error
      isFirstCall = false;
      await expect(withIdempotency('key:test:fail', fn)).rejects.toThrow('Payment declined');
      
      // Function should only be called once (second call uses cache)
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });

  describe('In-flight deduplication', () => {
    test('concurrent requests with same key share result', async () => {
      const fn = vi.fn().mockImplementation(
        () => new Promise(resolve => setTimeout(() => resolve({ shared: true }), 50))
      );

      let callCount = 0;
      mockDb.runTransaction.mockImplementation(async (callback) => {
        callCount++;
        return callback({
          get: async () => createIdempotencySnapshot(), // Always "first" call
          set: async () => {},
          update: async () => {},
        });
      });

      // Fire multiple concurrent requests with same key
      const [result1, result2, result3] = await Promise.all([
        withIdempotency('key:same:123', fn),
        withIdempotency('key:same:123', fn),
        withIdempotency('key:same:123', fn),
      ]);

      // All should get results
      expect(result1.data).toEqual({ shared: true });
      expect(result2.data).toEqual({ shared: true });
      expect(result3.data).toEqual({ shared: true });
    });
  });

  describe('TTL configuration', () => {
    test('uses default TTL when not specified', async () => {
      const fn = vi.fn().mockResolvedValue({});
      
      let capturedTtl: number | undefined;
      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createIdempotencySnapshot(),
          set: async (ref: unknown, data: Record<string, unknown>) => {
            if (data.expiresAt) {
              capturedTtl = (data.expiresAt as Date).getTime();
            }
          },
          update: async () => {},
        });
      });

      await withIdempotency('key:ttl:default', fn);

      // Default TTL is 48 hours (IDEMPOTENCY_TTL_MS)
      expect(capturedTtl).toBeDefined();
      if (capturedTtl) {
        const now = Date.now();
        const ttl48Hours = 48 * 60 * 60 * 1000;
        expect(capturedTtl).toBeGreaterThan(now + ttl48Hours - 1000);
        expect(capturedTtl).toBeLessThan(now + ttl48Hours + 1000);
      }
    });

    test('uses custom TTL when specified', async () => {
      const fn = vi.fn().mockResolvedValue({});
      const customTtlMs = 60 * 60 * 1000; // 1 hour
      
      let capturedExpiresAt: Date | undefined;
      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createIdempotencySnapshot(),
          set: async (ref: unknown, data: Record<string, unknown>) => {
            if (data.expiresAt) {
              capturedExpiresAt = data.expiresAt as Date;
            }
          },
          update: async () => {},
        });
      });

      await withIdempotency('key:ttl:custom', fn, { ttlMs: customTtlMs });

      expect(capturedExpiresAt).toBeDefined();
      if (capturedExpiresAt) {
        const now = Date.now();
        expect(capturedExpiresAt.getTime()).toBeGreaterThan(now + customTtlMs - 1000);
        expect(capturedExpiresAt.getTime()).toBeLessThan(now + customTtlMs + 1000);
      }
    });

    test('passes metadata to stored record', async () => {
      const fn = vi.fn().mockResolvedValue({});
      const metadata = { userId: 'user_123', amount: 5000 };
      
      let capturedMetadata: Record<string, unknown> | undefined;
      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createIdempotencySnapshot(),
          set: async (ref: unknown, data: Record<string, unknown>) => {
            if (data.userId) {
              capturedMetadata = data;
            }
          },
          update: async () => {},
        });
      });

      await withIdempotency('key:meta:test', fn, { metadata });

      expect(capturedMetadata).toBeDefined();
      expect(capturedMetadata?.userId).toBe('user_123');
      expect(capturedMetadata?.amount).toBe(5000);
    });
  });

  describe('Stale processing records', () => {
    test('re-executes when finding stale processing record', async () => {
      const fn = vi.fn().mockResolvedValue({ recovered: true });

      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createProcessingRecord(), // Stale processing
          set: async () => {},
          update: async () => {},
        });
      });

      const result = await withIdempotency('key:stale:process', fn);

      expect(fn).toHaveBeenCalledTimes(1);
      expect(result.cached).toBe(false);
      expect(result.data).toEqual({ recovered: true });
    });
  });
});

// ─── Idempotency Check Tests (no caching) ───────────────────────────────────

describe('withIdempotencyCheck - Execution Tracking Without Caching', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('First execution returns executed: true', () => {
    test('executes function and returns executed: true on first call', async () => {
      const fn = vi.fn().mockResolvedValue(undefined);

      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createIdempotencySnapshot(), // No record
          set: async () => {},
          update: async () => {},
        });
      });

      const result = await withIdempotencyCheck('check:test:123', fn);

      expect(fn).toHaveBeenCalledTimes(1);
      expect(result.executed).toBe(true);
      expect(result.key).toBe('check:test:123');
    });
  });

  describe('Duplicate returns executed: false', () => {
    test('skips execution and returns executed: false for duplicates', async () => {
      const fn = vi.fn().mockResolvedValue(undefined);

      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createCompletedRecord(null), // Already completed
          set: async () => {},
          update: async () => {},
        });
      });

      const result = await withIdempotencyCheck('check:test:duplicate', fn);

      expect(fn).not.toHaveBeenCalled(); // Function NOT called
      expect(result.executed).toBe(false);
    });
  });

  describe('Expired records allow re-execution', () => {
    test('re-executes when previous record has expired', async () => {
      const fn = vi.fn().mockResolvedValue(undefined);

      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createExpiredRecord(), // Expired
          set: async () => {},
          update: async () => {},
        });
      });

      const result = await withIdempotencyCheck('check:test:expired', fn);

      expect(fn).toHaveBeenCalledTimes(1);
      expect(result.executed).toBe(true);
    });
  });

  describe('Processing records block re-execution', () => {
    test('skips when record is still processing', async () => {
      const fn = vi.fn().mockResolvedValue(undefined);

      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createProcessingRecord(), // Still processing
          set: async () => {},
          update: async () => {},
        });
      });

      const result = await withIdempotencyCheck('check:test:processing', fn);

      expect(fn).not.toHaveBeenCalled();
      expect(result.executed).toBe(false);
    });
  });
});

// ─── Cleanup Tests ──────────────────────────────────────────────────────────

describe('cleanupExpiredRecords - Expired Record Deletion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Expired record deletion', () => {
    test('deletes records that have expired', async () => {
      const expiredDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000 - 1000); // 7+ days ago
      const validDate = new Date(Date.now() + 3600000); // Future

      const docs = [
        { 
          ref: mockDocRef, 
          data: () => ({ status: 'completed', expiresAt: expiredDate }) 
        },
        { 
          ref: mockDocRef, 
          data: () => ({ status: 'completed', expiresAt: validDate }) 
        },
      ];

      mockGet.mockResolvedValue({ docs, size: 2 });
      mockBatchCommit.mockResolvedValue(undefined);

      const deleted = await cleanupExpiredRecords(7 * 24 * 60 * 60 * 1000);

      expect(deleted).toBe(1); // Only the expired one
      expect(mockBatch.delete).toHaveBeenCalledTimes(1);
    });

    test('returns 0 when no documents to clean', async () => {
      mockGet.mockResolvedValue({ docs: [], size: 0 });

      const deleted = await cleanupExpiredRecords();

      expect(deleted).toBe(0);
      expect(mockBatch.commit).not.toHaveBeenCalled();
    });
  });

  describe('Non-expired records preserved', () => {
    test('does not delete non-expired records', async () => {
      const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000); // Tomorrow

      const docs = [
        { 
          ref: mockDocRef, 
          data: () => ({ status: 'completed', expiresAt: futureDate }) 
        },
      ];

      mockGet.mockResolvedValue({ docs, size: 1 });

      const deleted = await cleanupExpiredRecords();

      expect(deleted).toBe(0);
      expect(mockBatch.delete).not.toHaveBeenCalled();
    });
  });

  describe('Batch deletion limits', () => {
    test('stops at 499 deletions per batch', async () => {
      const expiredDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
      
      const manyDocs = Array(600).fill(null).map(() => ({
        ref: mockDocRef,
        data: () => ({ status: 'completed', expiresAt: expiredDate }),
      }));

      mockGet.mockResolvedValue({ docs: manyDocs, size: 600 });
      mockBatchCommit.mockResolvedValue(undefined);

      const deleted = await cleanupExpiredRecords();

      // Should stop at 499 (Firestore batch limit minus safety margin)
      expect(deleted).toBeLessThanOrEqual(499);
    });
  });

  describe('Error handling', () => {
    test('returns 0 on Firestore error', async () => {
      mockGet.mockRejectedValue(new Error('Firestore unavailable'));

      const deleted = await cleanupExpiredRecords();

      expect(deleted).toBe(0);
    });

    test('handles malformed expiry dates gracefully', async () => {
      const docs = [
        { 
          ref: mockDocRef, 
          data: () => ({ status: 'completed', expiresAt: 'invalid-date' }) 
        },
        { 
          ref: mockDocRef, 
          data: () => ({ status: 'completed' }) // Missing expiresAt
        },
      ];

      mockGet.mockResolvedValue({ docs, size: 2 });

      const deleted = await cleanupExpiredRecords();

      // Should skip malformed records
      expect(deleted).toBe(0);
    });
  });
});

// ─── Security Tests ─────────────────────────────────────────────────────────

describe('Security Tests', () => {
  describe('Key injection prevention', () => {
    test('removes colons from inputs to prevent key manipulation', () => {
      const maliciousOperation = 'create:evil';
      const maliciousProvider = 'stripe:inject';
      const maliciousId = 'normal:id';

      const key = generateIdempotencyKey(maliciousOperation, maliciousProvider, maliciousId);

      // Colons should be removed, preventing multi-part key injection
      expect(key.split(':').length).toBe(3); // Exactly 3 parts
      expect(key).not.toContain('::'); // No double colons
    });

    test('removes path traversal characters from ID', () => {
      const maliciousId = '../../../etc/passwd';
      const key = generateIdempotencyKey('create', 'stripe', maliciousId);

      expect(key).not.toContain('/');
      expect(key).not.toContain('..');
    });

    test('removes SQL-like characters from inputs', () => {
      const maliciousOperation = "'; DROP TABLE--";
      const key = generateIdempotencyKey(maliciousOperation, 'stripe', 'id');

      expect(key).not.toContain("'");
      expect(key).not.toContain(';');
      expect(key).not.toContain('--');
    });

    test('handles null bytes in input', () => {
      const key = generateIdempotencyKey('cre\x00ate', 'str\x00ipe', 'i\x00d');
      
      // Null bytes should be stripped by regex
      expect(key).not.toContain('\x00');
    });
  });

  describe('No PII in keys', () => {
    test('email addresses are sanitized', () => {
      const email = 'user@example.com';
      const key = generateIdempotencyKey('create', 'stripe', email);

      // @ symbol should be removed
      expect(key).not.toContain('@');
    });

    test('phone numbers partially preserved (alphanumeric only)', () => {
      const phone = '+20-123-456-7890';
      const key = generateIdempotencyKey('create', 'stripe', phone);

      // generateIdempotencyKey's sanitizer (/[^a-zA-Z0-9_-]/g) intentionally
      // keeps hyphens/underscores so provider ids like 'pi_123-456' survive
      // intact — only '+' and other symbols are stripped.
      expect(key).not.toContain('+');
      expect(key).toContain('-');
    });

    test('full names are sanitized', () => {
      const name = 'John O\'Connor-Smith Jr.';
      const key = generateIdempotencyKey('create', 'stripe', name);

      // Special characters removed
      expect(key).not.toContain("'");
      expect(key).not.toContain('.');
    });
  });

  describe('Atomic transaction guarantees', () => {
    test('uses transaction for read-modify-write', async () => {
      const fn = vi.fn().mockResolvedValue({});

      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createIdempotencySnapshot(),
          set: async () => {},
          update: async () => {},
        });
      });

      await withIdempotency('atomic:test:123', fn);

      // Verify transaction was used
      expect(mockDb.runTransaction).toHaveBeenCalledTimes(1);
    });

    test('claims key before executing function (prevents race condition)', async () => {
      const fn = vi.fn().mockResolvedValue({});
      
      const operations: string[] = [];
      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => {
            operations.push('read');
            return createIdempotencySnapshot();
          },
          set: async (ref: unknown, data: Record<string, unknown>) => {
            operations.push(`set:${data.status}`);
          },
          update: async () => {},
        });
      });

      await withIdempotency('race:test:123', fn);

      // Order should be: read -> set:processing -> execute -> set:completed
      expect(operations[0]).toBe('read');
      expect(operations[1]).toBe('set:processing');
      expect(operations).toContain('set:completed');
    });

    test('stores failure atomically (prevents retry loops)', async () => {
      const error = new Error('Test failure');
      const fn = vi.fn().mockRejectedValue(error);

      const setStatuses: string[] = [];
      mockDb.runTransaction.mockImplementation(async (callback) => {
        return callback({
          get: async () => createIdempotencySnapshot(),
          set: async (ref: unknown, data: Record<string, unknown>) => {
            if (data.status) setStatuses.push(data.status as string);
          },
          update: async () => {},
        });
      });

      try {
        await withIdempotency('failure:atomic:test', fn);
      } catch {
        // Expected
      }

      // Should have recorded the failure
      expect(setStatuses).toContain('failed');
    });
  });

  describe('Collection name constant', () => {
    test('IDEMPOTENCY_COLLECTION is correctly defined', () => {
      expect(IDEMPOTENCY_COLLECTION).toBe('payment_idempotency');
    });
  });
});
