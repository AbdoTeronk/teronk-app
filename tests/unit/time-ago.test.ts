// ============================================================
//  V21 Phase 8 — Unit tests for src/utils/timeAgo.ts
// ============================================================
//
//  timeAgo is a pure function: (ts, rtl) → humanized relative string.
//  The "now" reference is `Date.now()` inside the helper, so tests
//  freeze the clock with vi.useFakeTimers + vi.setSystemTime to get
//  deterministic output across the "just now / minutes / hours /
//  days" buckets.
//
//  Run: `npx vitest run tests/unit/time-ago.test.ts`
// ============================================================

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { vi } from 'vitest';
import { timeAgo } from '../../src/lib/time-ago';

// Reference "now" — 2025-01-15T12:00:00Z. Picked mid-month so day
// boundaries don't collide with month rollover arithmetic.
const NOW_MS = Date.UTC(2025, 0, 15, 12, 0, 0);
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('timeAgo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('English (rtl=false)', () => {
    test('"just now" for < 1 minute ago', () => {
      expect(timeAgo(NOW_MS - 30 * 1000, false)).toBe('now');
      expect(timeAgo(NOW_MS - 1 * 1000, false)).toBe('now');
    });

    test('"now" for the exact current timestamp', () => {
      expect(timeAgo(NOW_MS, false)).toBe('now');
    });

    test('minutes ago', () => {
      expect(timeAgo(NOW_MS - 1 * MIN, false)).toBe('1m ago');
      expect(timeAgo(NOW_MS - 5 * MIN, false)).toBe('5m ago');
      expect(timeAgo(NOW_MS - 59 * MIN, false)).toBe('59m ago');
    });

    test('hours ago', () => {
      expect(timeAgo(NOW_MS - 1 * HOUR, false)).toBe('1h ago');
      expect(timeAgo(NOW_MS - 3 * HOUR, false)).toBe('3h ago');
      expect(timeAgo(NOW_MS - 23 * HOUR, false)).toBe('23h ago');
    });

    test('days ago', () => {
      expect(timeAgo(NOW_MS - 1 * DAY, false)).toBe('1d ago');
      expect(timeAgo(NOW_MS - 7 * DAY, false)).toBe('7d ago');
      expect(timeAgo(NOW_MS - 365 * DAY, false)).toBe('365d ago');
    });

    test('boundary: exactly 60 minutes rolls over to 1 hour', () => {
      expect(timeAgo(NOW_MS - 60 * MIN, false)).toBe('1h ago');
    });

    test('boundary: exactly 24 hours rolls over to 1 day', () => {
      expect(timeAgo(NOW_MS - 24 * HOUR, false)).toBe('1d ago');
    });
  });

  describe('Arabic (rtl=true)', () => {
    test('"الآن" for < 1 minute ago', () => {
      expect(timeAgo(NOW_MS - 30 * 1000, true)).toBe('الآن');
    });

    test('minutes ago (Arabic)', () => {
      expect(timeAgo(NOW_MS - 5 * MIN, true)).toBe('منذ 5 د');
      expect(timeAgo(NOW_MS - 59 * MIN, true)).toBe('منذ 59 د');
    });

    test('hours ago (Arabic)', () => {
      expect(timeAgo(NOW_MS - 3 * HOUR, true)).toBe('منذ 3 س');
    });

    test('days ago (Arabic)', () => {
      expect(timeAgo(NOW_MS - 7 * DAY, true)).toBe('منذ 7 يوم');
    });
  });

  describe('edge cases', () => {
    test('returns "" for falsy timestamp (0)', () => {
      expect(timeAgo(0, false)).toBe('');
      expect(timeAgo(0, true)).toBe('');
    });

    test('returns "" for NaN timestamp', () => {
      // V38: the helper now has a `if (!ts) return '';` guard at the top.
      // Number.NaN is falsy → the guard fires and returns '' immediately.
      // This is the desirable behavior (no "NaNd ago" leak in the UI).
      expect(timeAgo(Number.NaN, false)).toBe('');
      expect(timeAgo(Number.NaN, true)).toBe('');
    });

    test('future timestamp returns "now" (mins < 1 path) for very-near future', () => {
      // 30 seconds in the future → mins = floor(-30000/60000) = -1.
      // -1 < 1 → "now". This is a known quirk: the helper doesn't have
      // a dedicated "in the future" branch, it just treats near-future
      // as "now". Pinning this so a future "future" branch is visible.
      expect(timeAgo(NOW_MS + 30 * 1000, false)).toBe('now');
    });

    test('future timestamp > 1 minute also returns "now" (mins < 1 catches all negatives)', () => {
      // 5 minutes in the future → mins = floor(-5 * 60000 / 60000) = -5.
      // -5 < 1 → the first branch fires and returns 'now'. The helper
      // has no dedicated "in the future" branch — *any* future timestamp
      // collapses to 'now' because any negative mins is < 1.
      // The helper is never called with future timestamps in the UI
      // (timestamps come from Firestore serverTimestamp which is <= now).
      const out = timeAgo(NOW_MS + 5 * MIN, false);
      expect(out).toBe('now');
    });

    test('handles a 1-year-old timestamp (days count, no year unit)', () => {
      // timeAgo only has day/hour/minute granularity — a year shows
      // as 365 days.
      expect(timeAgo(NOW_MS - 365 * DAY, false)).toBe('365d ago');
    });
  });
});
