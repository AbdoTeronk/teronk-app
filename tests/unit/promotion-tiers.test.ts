// ============================================================
//  V59 — Unit tests for src/lib/promotion-tiers.ts
// ============================================================
//
//  Pins the tier-ranking/feature-gating logic that fixes the bug
//  where every paid promotion package (200 EGP basic → 10,000 EGP
//  vip) was rendered identically. Run:
//  `npx vitest run tests/unit/promotion-tiers.test.ts`
// ============================================================

import { describe, expect, test } from 'vitest';
import {
  PROMOTION_TIER_RANK,
  promotionTierRank,
  showsFeaturedBadge,
  showsHomepageProminence,
  comparePromotionTier,
} from '../../src/lib/promotion-tiers';

describe('promotionTierRank', () => {
  test('ranks tiers in ascending price order', () => {
    expect(promotionTierRank('basic')).toBe(1);
    expect(promotionTierRank('premium')).toBe(2);
    expect(promotionTierRank('golden')).toBe(3);
    expect(promotionTierRank('vip')).toBe(4);
  });

  test('vip outranks every other tier', () => {
    expect(PROMOTION_TIER_RANK.vip).toBeGreaterThan(PROMOTION_TIER_RANK.golden);
    expect(PROMOTION_TIER_RANK.golden).toBeGreaterThan(PROMOTION_TIER_RANK.premium);
    expect(PROMOTION_TIER_RANK.premium).toBeGreaterThan(PROMOTION_TIER_RANK.basic);
  });

  test('returns 0 for null/undefined/unknown tier', () => {
    expect(promotionTierRank(null)).toBe(0);
    expect(promotionTierRank(undefined)).toBe(0);
    expect(promotionTierRank('not-a-real-tier')).toBe(0);
  });
});

describe('showsFeaturedBadge', () => {
  test('basic does NOT show the badge (only promises a ranking boost)', () => {
    expect(showsFeaturedBadge('basic')).toBe(false);
  });

  test('premium, golden, and vip all show the badge', () => {
    expect(showsFeaturedBadge('premium')).toBe(true);
    expect(showsFeaturedBadge('golden')).toBe(true);
    expect(showsFeaturedBadge('vip')).toBe(true);
  });

  test('no/unknown package does not show the badge', () => {
    expect(showsFeaturedBadge(null)).toBe(false);
    expect(showsFeaturedBadge(undefined)).toBe(false);
  });
});

describe('showsHomepageProminence', () => {
  test('only golden and vip get homepage-prominent (gold crown) treatment', () => {
    expect(showsHomepageProminence('golden')).toBe(true);
    expect(showsHomepageProminence('vip')).toBe(true);
  });

  test('basic and premium do NOT get homepage-prominent treatment', () => {
    expect(showsHomepageProminence('basic')).toBe(false);
    expect(showsHomepageProminence('premium')).toBe(false);
  });
});

describe('comparePromotionTier', () => {
  test('sorts higher tiers before lower tiers', () => {
    const items = [
      { promotedPackage: 'basic' },
      { promotedPackage: 'vip' },
      { promotedPackage: 'golden' },
      { promotedPackage: 'premium' },
    ];
    const sorted = items.sort(comparePromotionTier).map(i => i.promotedPackage);
    expect(sorted).toEqual(['vip', 'golden', 'premium', 'basic']);
  });

  test('treats missing/unknown packages as lowest priority', () => {
    const items = [
      { promotedPackage: null },
      { promotedPackage: 'basic' },
    ];
    const sorted = items.sort(comparePromotionTier).map(i => i.promotedPackage);
    expect(sorted).toEqual(['basic', null]);
  });
});
