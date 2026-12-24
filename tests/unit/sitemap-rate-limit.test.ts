// ============================================================
//  tests/unit/sitemap-rate-limit.test.ts
// ============================================================
//  V70.2 (R8) — covers functions/src/seo/sitemap-rate-limit.ts, the
//  in-memory sliding-window limiter protecting /sitemap.xml.
//
//  Regression being pinned: the extreme-cardinality path used to call
//  Map.clear(), wiping EVERY client's accumulated rate budget at once
//  (including well-behaved crawlers and the abuser's own budget). The
//  LRU gradual-eviction implementation must never lose the budget of a
//  recently-active client.
//
//  The module is dependency-free by design, so no Admin-SDK mocking is
//  needed — explicit `now` timestamps drive the clock deterministically.
// ============================================================

import { describe, it, expect } from 'vitest';
import {
  createSitemapRateLimiter,
  SITEMAP_WINDOW_MS,
  SITEMAP_MAX_PER_WINDOW,
  SITEMAP_MAP_HARD_CAP,
  SITEMAP_MAP_EVICTION_TARGET,
} from '../../functions/src/seo/sitemap-rate-limit';

const BASE = 1_700_000_000_000;

describe('sitemap-rate-limit — sliding window', () => {
  it('allows up to SITEMAP_MAX_PER_WINDOW requests per window, then rejects', () => {
    const limiter = createSitemapRateLimiter();
    for (let i = 0; i < SITEMAP_MAX_PER_WINDOW; i++) {
      expect(limiter.isAllowed('crawler-1', BASE + i)).toBe(true);
    }
    expect(limiter.isAllowed('crawler-1', BASE + SITEMAP_MAX_PER_WINDOW)).toBe(false);
    expect(limiter.isAllowed('crawler-1', BASE + SITEMAP_MAX_PER_WINDOW + 1)).toBe(false);
  });

  it('is per-client (one IP hammering never throttles another IP)', () => {
    const limiter = createSitemapRateLimiter();
    for (let i = 0; i < SITEMAP_MAX_PER_WINDOW; i++) {
      limiter.isAllowed('busy-ip', BASE + i);
    }
    expect(limiter.isAllowed('busy-ip', BASE)).toBe(false);
    expect(limiter.isAllowed('innocent-ip', BASE + 5)).toBe(true);
  });

  it('the window slides: hits expire after SITEMAP_WINDOW_MS', () => {
    const limiter = createSitemapRateLimiter();
    for (let i = 0; i < SITEMAP_MAX_PER_WINDOW; i++) {
      expect(limiter.isAllowed('crawler-2', BASE + i)).toBe(true);
    }
    expect(limiter.isAllowed('crawler-2', BASE + SITEMAP_MAX_PER_WINDOW)).toBe(false);
    // One full window later, the whole burst has fallen out of the window.
    expect(limiter.isAllowed('crawler-2', BASE + SITEMAP_WINDOW_MS + 1)).toBe(true);
  });

  it('rejected requests keep the pruned window (budget never lost on reject)', () => {
    const limiter = createSitemapRateLimiter();
    for (let i = 0; i < SITEMAP_MAX_PER_WINDOW; i++) {
      limiter.isAllowed('crawler-3', BASE + i);
    }
    expect(limiter.isAllowed('crawler-3', BASE + SITEMAP_MAX_PER_WINDOW)).toBe(false);
    // The original burst is still stored (pruned, not wiped): just before
    // the burst starts sliding out, all 120 hits are still inside the
    // window (t > windowStart), so the request is rejected again — the
    // accumulated budget was never lost on reject.
    expect(limiter.isAllowed('crawler-3', BASE + SITEMAP_WINDOW_MS - 1)).toBe(false);
    // Once the whole burst has slid out of the window, requests flow again.
    expect(limiter.isAllowed('crawler-3', BASE + SITEMAP_WINDOW_MS + SITEMAP_MAX_PER_WINDOW)).toBe(true);
  });
});

describe('sitemap-rate-limit — hard-cap eviction (V70.2 R8 regression)', () => {
  it('never grows past SITEMAP_MAP_HARD_CAP under adversarial cardinality', () => {
    const limiter = createSitemapRateLimiter();
    const adversarialCount = SITEMAP_MAP_HARD_CAP + 500;
    for (let i = 0; i < adversarialCount; i++) {
      limiter.isAllowed(`rot-${i}`, BASE);
    }
    // One eviction pass fires at the moment the cap is crossed; inserts
    // after that pass accumulate again, so the stable size sits between
    // the eviction target and the hard cap — never above the cap.
    expect(limiter.size()).toBeLessThanOrEqual(SITEMAP_MAP_HARD_CAP);
    expect(limiter.size()).toBeGreaterThanOrEqual(SITEMAP_MAP_EVICTION_TARGET);
  });

  it('a client active around the eviction event keeps its full budget (old clear() lost it)', () => {
    const limiter = createSitemapRateLimiter();
    // 10k rotator IPs arrive first (below the half-cap expired pass).
    for (let i = 0; i < 10_000; i++) {
      limiter.isAllowed(`rot-${i}`, BASE);
    }
    // googlebot builds a real 100-hit window right after.
    for (let i = 0; i < 100; i++) {
      expect(limiter.isAllowed('googlebot', BASE + 1)).toBe(true);
    }
    // The adversarial rotator then pushes the map past the hard cap,
    // triggering eviction. LRU order at that point: rot-0..9999 (oldest,
    // front) → googlebot → rot-10000+ (tail), so eviction consumes only
    // the front slice and googlebot MUST survive.
    for (let i = 10_000; i < SITEMAP_MAP_HARD_CAP + 500; i++) {
      limiter.isAllowed(`rot-${i}`, BASE + 2);
    }
    // googlebot's 100 accumulated requests must still be tracked: after
    // 20 more allowed hits it reaches the 120 ceiling, and the 121st in
    // the SAME window MUST be rejected. (With the old Map.clear() the
    // whole window was wiped and the 121st would have been allowed.)
    for (let i = 0; i < 20; i++) {
      expect(limiter.isAllowed('googlebot', BASE + 3)).toBe(true);
    }
    expect(limiter.isAllowed('googlebot', BASE + 4)).toBe(false);
  });

  it('eviction targets the least-recently-active entries, not the current client', () => {
    const limiter = createSitemapRateLimiter();
    // Fill past the cap; the FINAL ip (inserted last) is the most recent.
    for (let i = 0; i < SITEMAP_MAP_HARD_CAP + 10; i++) {
      limiter.isAllowed(`ip-${i}`, BASE);
    }
    expect(limiter.size()).toBeLessThanOrEqual(SITEMAP_MAP_HARD_CAP);
    // The most recent IP must still be tracked with its pre-eviction hit —
    // topping it up to the 120 ceiling in the SAME window proves its
    // history survived (the 121st request is rejected).
    for (let i = 1; i < SITEMAP_MAX_PER_WINDOW; i++) {
      expect(limiter.isAllowed(`ip-${SITEMAP_MAP_HARD_CAP + 9}`, BASE + 1)).toBe(true);
    }
    expect(limiter.isAllowed(`ip-${SITEMAP_MAP_HARD_CAP + 9}`, BASE + 1)).toBe(false);
  });
});
