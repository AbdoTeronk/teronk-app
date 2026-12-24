// ============================================================
//  sitemap-rate-limit.ts — pure in-memory sliding-window limiter
// ============================================================
//  V70.2 (R8) — extracted from sitemap.ts so it can be unit-tested
//  without importing the Firebase Admin SDK (sitemap.ts initializes
//  Firestore via ../config.js, which cannot run under vitest). Zero
//  imports by design — this file must stay dependency-free.
//
//  Semantics (unchanged limits, fixed eviction):
//   - per-client-IP sliding window of 60s, max 120 requests/window.
//     Limits are GENEROUS — real crawlers fetch sitemaps a handful of
//     times per minute per IP, and the 1h CDN cache absorbs most traffic
//     before it reaches the function — so only scripted scrapers hit the
//     ceiling.
//   - self-contained in-memory state: a Firestore outage can never take
//     the SEO surface down with it.
//   - V70.2 R8 FIX (eviction): the extreme-cardinality path
//     (> SITEMAP_MAP_HARD_CAP distinct IPs) previously called
//     Map.clear(), which ALSO wiped the in-flight sliding windows of
//     every well-behaved client AND let the very abuser that filled the
//     map keep requesting freely right after (their budget reset too).
//     Now the map behaves as an LRU (recency refreshed on every hit via
//     delete+set — Map preserves insertion order) and eviction removes
//     only the LEAST-recently-active entries, gradually, down to 90% of
//     the hard cap. A client hammering the ceiling stays "recently used"
//     (its budget is never the thing eviction throws away).
// ============================================================

export const SITEMAP_WINDOW_MS = 60_000;
export const SITEMAP_MAX_PER_WINDOW = 120;
export const SITEMAP_MAP_HARD_CAP = 20_000; // O(n) guard against memory growth

/** Evict down to 90% of the cap so we don't re-evict on every request. */
export const SITEMAP_MAP_EVICTION_TARGET = Math.floor(SITEMAP_MAP_HARD_CAP * 0.9);

export interface SitemapRateLimiter {
  /** True when the request is allowed within the current window. */
  isAllowed(clientIp: string, now?: number): boolean;
  /** Current number of tracked client IPs (exposed for tests/metrics). */
  size(): number;
}

export function createSitemapRateLimiter(): SitemapRateLimiter {
  const hits = new Map<string, number[]>();
  let lastSweepAt = -Infinity;

  function isAllowed(clientIp: string, now: number = Date.now()): boolean {
    const windowStart = now - SITEMAP_WINDOW_MS;
    const existing = hits.get(clientIp) || [];
    const recent = existing.filter((t) => t > windowStart);
    if (recent.length >= SITEMAP_MAX_PER_WINDOW) {
      // Keep the pruned list even on reject, and refresh recency so a
      // client hammering the ceiling stays at the "most recent" end of
      // the LRU (its budget must survive eviction).
      hits.delete(clientIp);
      hits.set(clientIp, recent);
      return false;
    }
    recent.push(now);
    // Re-insert to refresh recency — JS Map preserves insertion order,
    // so delete+set turns the plain Map into an LRU for eviction below.
    hits.delete(clientIp);
    hits.set(clientIp, recent);

    // Drop fully-expired IPs once the map is half full so idle clients
    // don't leak slots. Because `hits` is maintained in LRU order (oldest
    // first), stop at the first active entry and throttle sweeps to O(1)
    // amortized even under bursty high-cardinality traffic.
    if (hits.size > SITEMAP_MAP_HARD_CAP / 2 && (now - lastSweepAt >= 1_000 || now < lastSweepAt)) {
      lastSweepAt = now;
      for (const [ip, times] of hits) {
        if (times.some((t) => t > windowStart)) break;
        hits.delete(ip);
      }
    }

    // V70.2 R8 FIX: extreme adversarial cardinality (> 20k distinct IPs
    // inside one window) — evict the LEAST-recently-active entries until
    // back at 90% of the cap instead of clearing every counter. The
    // current IP was just re-inserted at the tail, so it is never the
    // one evicted, and no client's accumulated window is lost wholesale.
    if (hits.size > SITEMAP_MAP_HARD_CAP) {
      while (hits.size > SITEMAP_MAP_EVICTION_TARGET) {
        const oldest = hits.keys().next().value;
        if (oldest === undefined) break;
        hits.delete(oldest);
      }
    }
    return true;
  }

  return {
    isAllowed,
    size: () => hits.size,
  };
}
