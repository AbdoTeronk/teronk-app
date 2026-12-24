// ============================================================
//  Regression test — vendor rating aggregate must not storm Firestore
// ============================================================
//
//  Observed in a real dev session: 9 product cards (all from the same
//  seller) each fired their own `runAggregationQuery`, doubled by React
//  StrictMode = 18 identical requests, ALL failing with `400 / failed-
//  precondition` and re-fired on every remount because failures were never
//  remembered. The module comment promised a cache so "rendering many
//  product cards for the same seller doesn't fire a duplicate aggregate
//  query per card" — but only finished successes were cached.
//
//  Run: `npx vitest run tests/unit/vendor-rating-cache.test.ts`
// ============================================================

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const getAggregateFromServer = vi.fn();

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), doc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(),
  updateDoc: vi.fn(), writeBatch: vi.fn(), serverTimestamp: vi.fn(), query: vi.fn(),
  where: vi.fn(), orderBy: vi.fn(), limit: vi.fn(),
  getAggregateFromServer: (...args: unknown[]) => getAggregateFromServer(...args),
  count: vi.fn(() => ({ kind: 'count' })),
  average: vi.fn(() => ({ kind: 'average' })),
}));
vi.mock('../../src/lib/firebase', () => ({
  getDb: () => ({ fake: 'db' }),
  getAuthInstance: () => null,
}));

type VendorMod = typeof import('../../src/lib/vendor-service');
let mod: VendorMod;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-29T14:00:00Z'));
  vi.resetModules();
  getAggregateFromServer.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mod = await import('../../src/lib/vendor-service');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const ok = (average: number, count: number) => ({ data: () => ({ average, count }) });

describe('getVendorRatingSummary — request de-duplication', () => {
  test('9 cards for the SAME vendor mounting together → exactly ONE aggregate query', async () => {
    getAggregateFromServer.mockResolvedValue(ok(4.66, 3));
    const results = await Promise.all(Array.from({ length: 9 }, () => mod.getVendorRatingSummary('demo-seed')));
    expect(getAggregateFromServer).toHaveBeenCalledTimes(1);
    expect(results).toEqual(Array(9).fill({ average: 4.7, count: 3 }));
  });

  test('different vendors still get their own query', async () => {
    getAggregateFromServer.mockResolvedValue(ok(5, 1));
    await Promise.all([mod.getVendorRatingSummary('a'), mod.getVendorRatingSummary('b')]);
    expect(getAggregateFromServer).toHaveBeenCalledTimes(2);
  });

  test('success is cached for 5 minutes, then refreshed', async () => {
    getAggregateFromServer.mockResolvedValue(ok(4, 2));
    await mod.getVendorRatingSummary('v');
    vi.advanceTimersByTime(5 * 60 * 1000 - 1);
    await mod.getVendorRatingSummary('v');
    expect(getAggregateFromServer).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2);
    await mod.getVendorRatingSummary('v');
    expect(getAggregateFromServer).toHaveBeenCalledTimes(2);
  });
});

describe('getVendorRatingSummary — failures are not hammered', () => {
  const indexError = Object.assign(new Error('The query requires an index.'), { code: 'failed-precondition' });

  test('failure → zero summary for every caller, ONE query, ONE error log', async () => {
    getAggregateFromServer.mockRejectedValue(indexError);
    const results = await Promise.all(Array.from({ length: 9 }, () => mod.getVendorRatingSummary('demo-seed')));
    expect(results).toEqual(Array(9).fill({ average: 0, count: 0 }));
    expect(getAggregateFromServer).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  test('a remount right after a failure does NOT re-query; it retries after the backoff window', async () => {
    getAggregateFromServer.mockRejectedValue(indexError);
    await mod.getVendorRatingSummary('v');
    await mod.getVendorRatingSummary('v'); // e.g. StrictMode remount / navigating back to the list
    expect(getAggregateFromServer).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60 * 1000);
    getAggregateFromServer.mockResolvedValue(ok(4.5, 10)); // index finished building
    await expect(mod.getVendorRatingSummary('v')).resolves.toEqual({ average: 4.5, count: 10 });
    expect(getAggregateFromServer).toHaveBeenCalledTimes(2);
  });
});

describe('getVendorRatingSummary — existing behaviour preserved', () => {
  test('empty vendorId → zero summary without any query', async () => {
    await expect(mod.getVendorRatingSummary('')).resolves.toEqual({ average: 0, count: 0 });
    expect(getAggregateFromServer).not.toHaveBeenCalled();
  });

  test('invalidateVendorRatingCache forces a refetch (after a new review)', async () => {
    getAggregateFromServer.mockResolvedValue(ok(4, 2));
    await mod.getVendorRatingSummary('v');
    mod.invalidateVendorRatingCache('v');
    getAggregateFromServer.mockResolvedValue(ok(4.5, 3));
    await expect(mod.getVendorRatingSummary('v')).resolves.toEqual({ average: 4.5, count: 3 });
    expect(getAggregateFromServer).toHaveBeenCalledTimes(2);
  });
});
