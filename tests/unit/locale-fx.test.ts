// ============================================================
//  Unit tests for src/lib/locale.ts — FX fetch + cache half
// ============================================================
//
//  Complements tests/unit/locale.test.ts (which covers the pure
//  currency/formatting helpers). This file covers the network +
//  localStorage-dependent functions: fetchLiveRates,
//  getRatesWithFreshness (all 4 fallback tiers), and fetchRatesMerged.
//
//  We stub `globalThis.fetch` and a minimal `globalThis.localStorage`
//  (Node has no global localStorage; it does have native fetch, which
//  we override per-test via vi.stubGlobal for determinism).
//
//  Run: `npx vitest run tests/unit/locale-fx.test.ts`
// ============================================================

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  fetchLiveRates,
  getRatesWithFreshness,
  fetchRatesMerged,
  FALLBACK_RATES,
} from '../../src/lib/locale';

// ── Minimal localStorage stub (Map-backed, string-only contract) ──────────
class StubStorage {
  private store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  clear(): void {
    this.store.clear();
  }
}

let storage: StubStorage;

function mockFetchOnce(response: { ok: boolean; status?: number; json?: () => Promise<unknown> }) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
}

const VALID_PAYLOAD = { rates: { EGP: 48.5, EUR: 0.92 } };

beforeEach(() => {
  storage = new StubStorage();
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ── fetchLiveRates ──────────────────────────────────────────────────────

describe('fetchLiveRates', () => {
  test('returns USD:1 merged with the API rates on success', async () => {
    mockFetchOnce({ ok: true, json: async () => VALID_PAYLOAD });
    const rates = await fetchLiveRates();
    expect(rates).toEqual({ USD: 1, EGP: 48.5, EUR: 0.92 });
  });

  test('throws when the HTTP response is not ok', async () => {
    mockFetchOnce({ ok: false, status: 503 });
    await expect(fetchLiveRates()).rejects.toThrow('Frankfurter HTTP 503');
  });

  test('throws when the payload has no rates object', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ base: 'USD' }) });
    await expect(fetchLiveRates()).rejects.toThrow('malformed payload');
  });

  test('throws when the payload rates is null', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ rates: null }) });
    await expect(fetchLiveRates()).rejects.toThrow('malformed payload');
  });

  test('throws when a rate value is not a finite positive number', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ rates: { EGP: -5 } }) });
    await expect(fetchLiveRates()).rejects.toThrow('invalid rate for EGP');
  });

  test('throws when a rate value is non-numeric', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ rates: { EGP: 'lots' } }) });
    await expect(fetchLiveRates()).rejects.toThrow('invalid rate for EGP');
  });

  test('re-throws when fetch itself rejects (network down)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    await expect(fetchLiveRates()).rejects.toThrow('network down');
  });

  test('re-throws a non-Error rejection value too (logs without an Error object)', async () => {
    // Exercises the `err instanceof Error ? err : undefined` ternary's
    // false branch — some environments reject fetch with a plain string
    // or DOMException-like object rather than a real Error.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue('offline'));
    await expect(fetchLiveRates()).rejects.toBe('offline');
  });
});

// ── getRatesWithFreshness ───────────────────────────────────────────────

describe('getRatesWithFreshness', () => {
  test('tier 1: returns live rates and writes both cache + last-known-good', async () => {
    mockFetchOnce({ ok: true, json: async () => VALID_PAYLOAD });
    const result = await getRatesWithFreshness();

    expect(result.source).toBe('live');
    expect(result.isStale).toBe(false);
    expect(result.ageMs).toBe(0);
    expect(result.rates).toEqual({ USD: 1, EGP: 48.5, EUR: 0.92 });
    expect(JSON.parse(storage.getItem('teronk_fx_cache_v2')!).rates).toEqual(result.rates);
    expect(JSON.parse(storage.getItem('teronk_fx_last_known_good_v2')!).rates).toEqual(result.rates);
  });

  test('tier 2: falls back to a within-TTL cache when the live fetch fails', async () => {
    const fetchedAt = Date.now() - 60_000; // 1 minute ago, well within the 6h TTL
    storage.setItem('teronk_fx_cache_v2', JSON.stringify({
      rates: { USD: 1, EGP: 49 }, fetchedAt, source: 'live',
    }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    const result = await getRatesWithFreshness();
    expect(result.source).toBe('cached');
    expect(result.isStale).toBe(false);
    expect(result.rates).toEqual({ USD: 1, EGP: 49 });
    expect(result.ageMs).toBeGreaterThanOrEqual(60_000 - 100);
  });

  test('tier 3: falls back to last-known-good when the cache has expired past TTL', async () => {
    const expiredFetchedAt = Date.now() - 7 * 60 * 60 * 1000; // 7h ago, past the 6h TTL
    storage.setItem('teronk_fx_cache_v2', JSON.stringify({
      rates: { USD: 1, EGP: 49 }, fetchedAt: expiredFetchedAt, source: 'live',
    }));
    storage.setItem('teronk_fx_last_known_good_v2', JSON.stringify({
      rates: { USD: 1, EGP: 47.9 }, fetchedAt: expiredFetchedAt, source: 'live',
    }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    const result = await getRatesWithFreshness();
    expect(result.source).toBe('last-known-good');
    expect(result.isStale).toBe(true);
    expect(result.rates).toEqual({ USD: 1, EGP: 47.9 });
  });

  test('tier 3 (promoted): uses the expired cache itself as last-known-good when no separate LKG entry exists', async () => {
    const expiredFetchedAt = Date.now() - 8 * 60 * 60 * 1000;
    storage.setItem('teronk_fx_cache_v2', JSON.stringify({
      rates: { USD: 1, EGP: 50 }, fetchedAt: expiredFetchedAt, source: 'live',
    }));
    // No teronk_fx_last_known_good_v2 entry at all.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    const result = await getRatesWithFreshness();
    expect(result.source).toBe('last-known-good');
    expect(result.rates).toEqual({ USD: 1, EGP: 50 });
  });

  test('tier 4: hard fallback to FALLBACK_RATES when live fetch fails and there is no cache at all', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const result = await getRatesWithFreshness();

    expect(result.source).toBe('fallback');
    expect(result.fetchedAt).toBeNull();
    expect(result.ageMs).toBeNull();
    expect(result.isStale).toBe(true);
    expect(result.rates).toBe(FALLBACK_RATES);
  });

  test('readCache: corrupt JSON in localStorage is treated as no cache (fails closed)', async () => {
    storage.setItem('teronk_fx_cache_v2', '{not valid json');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const result = await getRatesWithFreshness();
    expect(result.source).toBe('fallback');
  });

  test('readCache: a payload missing fetchedAt/rates is treated as no cache', async () => {
    storage.setItem('teronk_fx_cache_v2', JSON.stringify({ notRates: true }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const result = await getRatesWithFreshness();
    expect(result.source).toBe('fallback');
  });

  test('writeCache failure (e.g. quota exceeded) does not prevent returning live rates', async () => {
    storage.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    mockFetchOnce({ ok: true, json: async () => VALID_PAYLOAD });
    const result = await getRatesWithFreshness();
    expect(result.source).toBe('live');
    expect(result.rates).toEqual({ USD: 1, EGP: 48.5, EUR: 0.92 });
  });
});

// ── fetchRatesMerged ─────────────────────────────────────────────────────

describe('fetchRatesMerged', () => {
  test('overlays live rates on top of FALLBACK_RATES, keeping fallback entries the API omitted', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ rates: { EGP: 49.9 } } ) });
    const merged = await fetchRatesMerged();

    // Overridden by the live fetch:
    expect(merged.EGP).toBe(49.9);
    // Not returned by the (mocked) live fetch, so falls back to the
    // hardcoded table — proves the spread order is fallback-then-live.
    expect(merged.JPY).toBe(FALLBACK_RATES.JPY);
  });

  test('falls back entirely to FALLBACK_RATES when the live fetch fails and there is no cache', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const merged = await fetchRatesMerged();
    expect(merged).toEqual(FALLBACK_RATES);
  });
});
