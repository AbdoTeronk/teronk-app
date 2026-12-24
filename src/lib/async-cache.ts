// ============================================================
//  async-cache — in-flight sharing + TTL cache + negative caching
// ============================================================
//
//  Why this exists
//  ───────────────
//  Several services promised "one request no matter how many components ask"
//  but only cached FINISHED SUCCESSES. Consequences seen in a real session:
//
//    • N components mounting in the same tick (e.g. 9 product cards for one
//      seller, doubled again by React StrictMode in dev) each missed the
//      cache — the first result had not arrived yet — and each fired its own
//      request.
//    • A failing request (missing index, permission error, offline) was never
//      remembered, so it was re-fired on every remount and logged every time.
//
//  This helper fixes both: concurrent callers for the same key share ONE
//  in-flight promise, successes are cached for `ttlMs`, and failures are
//  cached for `errorTtlMs` (resolving to a caller-supplied fallback) so a
//  broken backend is not hammered.
//
//  The returned promise NEVER rejects — a failure resolves to `fallback`
//  and is reported once through `onError`. Callers that need to distinguish
//  failure from success should not use this helper.
//
//  Memory is bounded by `maxEntries` (oldest-loaded entry evicted first).
// ============================================================

export interface AsyncKeyedCacheOptions<T> {
  /** How long a successful value is served from memory (ms). */
  ttlMs: number;
  /** How long a FAILED load is remembered (ms). 0 = do not remember failures. */
  errorTtlMs?: number;
  /**
   * Value every caller receives when the load fails. A function is always
   * treated as a factory `(key, error) => value`.
   */
  fallback: T | ((key: string, error: unknown) => T);
  /** Called ONCE per failed load (not once per waiting caller). Must not throw. */
  onError?: (error: unknown, key: string) => void;
  /** Upper bound on cached keys. Default 500. */
  maxEntries?: number;
  /** Clock injection for tests. Default Date.now. */
  now?: () => number;
}

export interface AsyncKeyedCache<T> {
  get(key: string): Promise<T>;
  /** Forget one key. A load already in flight still answers its own callers but is NOT cached. */
  invalidate(key: string): void;
  clear(): void;
  size(): number;
}

interface Entry<T> {
  promise: Promise<T>;
  /** Infinity while the load is still in flight. */
  expiresAt: number;
}

export function createAsyncKeyedCache<T>(
  loader: (key: string) => Promise<T>,
  options: AsyncKeyedCacheOptions<T>,
): AsyncKeyedCache<T> {
  const { ttlMs, errorTtlMs = 0, fallback, onError, maxEntries = 500, now = Date.now } = options;
  const store = new Map<string, Entry<T>>();

  const resolveFallback = (key: string, error: unknown): T =>
    typeof fallback === 'function' ? (fallback as (k: string, e: unknown) => T)(key, error) : fallback;

  function get(key: string): Promise<T> {
    const hit = store.get(key);
    if (hit && hit.expiresAt > now()) return hit.promise;

    const entry: Entry<T> = { promise: undefined as unknown as Promise<T>, expiresAt: Number.POSITIVE_INFINITY };
    // `async () => loader(key)` also converts a synchronous throw into a rejection.
    entry.promise = (async () => loader(key))().then(
      (value) => {
        // Only cache if this entry is still the current one (not invalidated/replaced meanwhile).
        if (store.get(key) === entry) entry.expiresAt = now() + ttlMs;
        return value;
      },
      (error: unknown) => {
        try { onError?.(error, key); } catch { /* a reporter must never break the caller */ }
        if (store.get(key) === entry) {
          if (errorTtlMs > 0) entry.expiresAt = now() + errorTtlMs;
          else store.delete(key);
        }
        return resolveFallback(key, error);
      },
    );

    store.delete(key); // re-insert so Map order reflects load recency
    store.set(key, entry);
    while (store.size > maxEntries) {
      const oldest = store.keys().next().value;
      if (oldest === undefined) break;
      store.delete(oldest);
    }
    return entry.promise;
  }

  return {
    get,
    invalidate: (key) => { store.delete(key); },
    clear: () => { store.clear(); },
    size: () => store.size,
  };
}
