// ============================================================
//  Unit tests for src/lib/async-cache.ts
// ============================================================
//
//  createAsyncKeyedCache(): in-flight promise sharing + TTL cache +
//  negative (failure) caching + bounded size. Used by vendor-service and
//  price-service, whose comments promised "one request however many
//  components ask" but only cached *finished successes* — concurrent
//  callers (e.g. 9 product cards mounting together, doubled by StrictMode)
//  each fired their own request, and failures were retried on every mount.
//
//  Run: `npx vitest run tests/unit/async-cache.test.ts`
// ============================================================

import { describe, expect, test, vi } from 'vitest';
import { createAsyncKeyedCache } from '../../src/lib/async-cache';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('createAsyncKeyedCache', () => {
  test('concurrent callers for the same key share ONE in-flight load', async () => {
    const d = deferred<number>();
    const loader = vi.fn(() => d.promise);
    const cache = createAsyncKeyedCache<number>(loader, { ttlMs: 1000, fallback: -1 });

    const calls = Array.from({ length: 9 }, () => cache.get('vendor-a'));
    expect(loader).toHaveBeenCalledTimes(1);

    d.resolve(42);
    await expect(Promise.all(calls)).resolves.toEqual(Array(9).fill(42));
  });

  test('different keys load independently', async () => {
    const loader = vi.fn(async (k: string) => k.length);
    const cache = createAsyncKeyedCache<number>(loader, { ttlMs: 1000, fallback: 0 });
    await Promise.all([cache.get('a'), cache.get('bb'), cache.get('a')]);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test('a successful value is served from memory until ttl expires, then reloaded', async () => {
    let t = 0;
    const loader = vi.fn(async () => 'v');
    const cache = createAsyncKeyedCache<string>(loader, { ttlMs: 1000, fallback: '', now: () => t });

    await cache.get('k');
    t = 999;
    await cache.get('k');
    expect(loader).toHaveBeenCalledTimes(1);

    t = 1000;
    await cache.get('k');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test('failure resolves to the fallback, reports the error ONCE, and is negatively cached', async () => {
    let t = 0;
    const boom = new Error('failed-precondition');
    const loader = vi.fn(async () => { throw boom; });
    const onError = vi.fn();
    const cache = createAsyncKeyedCache<number>(loader, {
      ttlMs: 10_000, errorTtlMs: 60_000, fallback: 0, onError, now: () => t,
    });

    const first = await Promise.all(Array.from({ length: 9 }, () => cache.get('k')));
    expect(first).toEqual(Array(9).fill(0));
    expect(loader).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(boom, 'k');

    t = 59_999;
    await cache.get('k');
    expect(loader).toHaveBeenCalledTimes(1); // still negative-cached

    t = 60_000;
    await cache.get('k');
    expect(loader).toHaveBeenCalledTimes(2); // retried after the error ttl
  });

  test('errorTtlMs = 0: failures are not remembered (next call retries) but concurrent callers still share', async () => {
    const loader = vi.fn(async () => { throw new Error('x'); });
    const cache = createAsyncKeyedCache<number>(loader, { ttlMs: 1000, fallback: 0 });

    await Promise.all([cache.get('k'), cache.get('k')]);
    expect(loader).toHaveBeenCalledTimes(1);
    await cache.get('k');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test('fallback may be a function of (key, error)', async () => {
    const cache = createAsyncKeyedCache<string>(async () => { throw new Error('nope'); }, {
      ttlMs: 1000, fallback: (key, err) => `${key}:${(err as Error).message}`,
    });
    await expect(cache.get('abc')).resolves.toBe('abc:nope');
  });

  test('a loader that throws synchronously is handled like a rejection', async () => {
    const onError = vi.fn();
    const cache = createAsyncKeyedCache<number>(
      (() => { throw new Error('sync'); }) as unknown as (k: string) => Promise<number>,
      { ttlMs: 1000, fallback: 7, onError },
    );
    await expect(cache.get('k')).resolves.toBe(7);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  test('invalidate() during an in-flight load prevents the stale result from being cached', async () => {
    const first = deferred<string>();
    const loader = vi.fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(async () => 'fresh');
    const cache = createAsyncKeyedCache<string>(loader, { ttlMs: 60_000, fallback: '' });

    const inFlight = cache.get('k');
    cache.invalidate('k');            // e.g. the user just submitted a review
    first.resolve('stale');
    await expect(inFlight).resolves.toBe('stale'); // the old caller still gets its answer…

    await expect(cache.get('k')).resolves.toBe('fresh'); // …but nobody else is served it afterwards
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test('clear() drops everything', async () => {
    const loader = vi.fn(async () => 1);
    const cache = createAsyncKeyedCache<number>(loader, { ttlMs: 60_000, fallback: 0 });
    await cache.get('a');
    cache.clear();
    await cache.get('a');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test('size is bounded: the oldest entry is evicted beyond maxEntries', async () => {
    const loader = vi.fn(async (k: string) => k);
    const cache = createAsyncKeyedCache<string>(loader, { ttlMs: 60_000, fallback: '', maxEntries: 2 });
    await cache.get('a');
    await cache.get('b');
    await cache.get('c'); // evicts 'a'
    expect(cache.size()).toBe(2);
    await cache.get('a'); // must reload
    expect(loader).toHaveBeenCalledTimes(4);
  });
});
