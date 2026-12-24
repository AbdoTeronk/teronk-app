// ============================================================
//  Regression test — market prices: one Firestore read, not one per caller
// ============================================================
//
//  Observed: two identical "Fetched and cached market prices" log lines in
//  the same millisecond. Two causes:
//    1. fetchMarketPricesCached() only cached FINISHED results — two callers
//       in the same tick both missed and both read Firestore.
//    2. MarketplaceView called the UNCACHED fetchMarketPrices() directly even
//       though the cache's own comment says Header + MarketplaceView are the
//       two callers it exists to de-duplicate.
//
//  Run: `npx vitest run tests/unit/price-service-cache.test.ts`
// ============================================================

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const getDoc = vi.fn();
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({ path: 'market_prices/latest' })),
  getDoc: (...args: unknown[]) => getDoc(...args),
}));
vi.mock('../../src/lib/firebase', () => ({ getDb: () => ({ fake: 'db' }) }));

const rawPrices = ['طماطم', 'بطاطس', 'بصل', 'خيار', 'فلفل', 'باذنجان'].map((crop, i) => ({
  crop, min: 5 + i, max: 9 + i, avg: 7 + i, change: 0,
}));
const snapshot = () => ({
  exists: () => true,
  data: () => ({ prices: rawPrices, updatedAt: { toMillis: () => Date.now() } }),
});

type PriceMod = typeof import('../../src/lib/price-service');
let mod: PriceMod;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-29T14:00:00Z'));
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  vi.resetModules();
  getDoc.mockReset();
  getDoc.mockResolvedValue(snapshot());
  mod = await import('../../src/lib/price-service');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchMarketPricesCached', () => {
  test('concurrent callers (Header + MarketplaceView, or StrictMode double effect) → ONE Firestore read', async () => {
    const [a, b, c] = await Promise.all([
      mod.fetchMarketPricesCached(), mod.fetchMarketPricesCached(), mod.fetchMarketPricesCached(),
    ]);
    expect(getDoc).toHaveBeenCalledTimes(1);
    expect(a.prices).toHaveLength(6);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  test('served from memory for 5 minutes, then refreshed', async () => {
    await mod.fetchMarketPricesCached();
    vi.advanceTimersByTime(5 * 60 * 1000 - 1);
    await mod.fetchMarketPricesCached();
    expect(getDoc).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2);
    await mod.fetchMarketPricesCached();
    expect(getDoc).toHaveBeenCalledTimes(2);
  });

  test('invalidateMarketPriceCache() forces a refetch', async () => {
    await mod.fetchMarketPricesCached();
    mod.invalidateMarketPriceCache();
    await mod.fetchMarketPricesCached();
    expect(getDoc).toHaveBeenCalledTimes(2);
  });



  test('Firestore data without a valid timestamp is never marked live', async () => {
    getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ prices: rawPrices }),
    });
    const res = await mod.fetchMarketPricesCached();
    expect(res.live).toBe(false);
    expect(res.stale).toBe(true);
  });

  test('storage being blocked does not break market price loading', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('storage blocked'); },
      setItem: () => { throw new Error('storage blocked'); },
    });
    const res = await mod.fetchMarketPricesCached();
    expect(res.prices).toHaveLength(6);
    expect(res.live).toBe(true);
  });

  test('invalid Firestore price payload is rejected and never cached as live data', async () => {
    getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ prices: [{ crop: 'طماطم', min: 10, max: 5, avg: 7 }], updatedAt: { toMillis: () => Date.now() } }),
    });
    const res = await mod.fetchMarketPricesCached();
    expect(res.live).toBe(false);
    expect(res.stale).toBe(true);
    expect(res.prices.length).toBeGreaterThan(0);
  });

  test('Firestore failure still degrades to cached/default prices (feature keeps working)', async () => {
    getDoc.mockRejectedValue(new Error('offline'));
    const res = await mod.fetchMarketPricesCached();
    expect(res.live).toBe(false);
    expect(res.stale).toBe(true);
    expect(res.prices.length).toBeGreaterThan(0);
  });
});

describe('MarketplaceView uses the de-duplicating fetch', () => {
  test('imports fetchMarketPricesCached, not the raw fetchMarketPrices', () => {
    const src = readFileSync(resolve(__dirname, '../../src/components/MarketplaceView.tsx'), 'utf8');
    expect(src).toMatch(/fetchMarketPricesCached/);
    expect(src).not.toMatch(/import\s*\{[^}]*\bfetchMarketPrices\b(?!Cached)[^}]*\}\s*from\s*'\.\.\/lib\/price-service'/);
  });
});
