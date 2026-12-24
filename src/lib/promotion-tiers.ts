// ============================================================
//  Promotion tier ranking (V59)
// ============================================================
//
// BUG FIX: every promoted package (basic 200 EGP → vip 10,000 EGP) was
// being treated identically everywhere in the UI — same "isFeatured"
// boolean, same badge, same gold VIP-crown treatment, same position.
// A basic-package buyer's listing looked visually indistinguishable
// from a vip-package buyer's, and there was no ranking difference
// between them at all. This file is the single source of truth for
// what each paid tier actually promises (see AD_PACKAGES in
// src/mocks/seed-data.ts for the Arabic/English copy shown to buyers
// at purchase time) so every place that displays or sorts promoted
// products can honor it consistently.

export type PromotionTier = 'basic' | 'premium' | 'golden' | 'vip';

// Higher number = higher priority. Used to sort promoted products
// against each other (a vip listing now genuinely outranks a golden
// one, which outranks premium, which outranks basic) — previously all
// four were an unordered array in whatever order Firestore returned.
export const PROMOTION_TIER_RANK: Record<PromotionTier, number> = {
  basic: 1,
  premium: 2,
  golden: 3,
  vip: 4,
};

export function promotionTierRank(tier: string | null | undefined): number {
  if (tier && tier in PROMOTION_TIER_RANK) return PROMOTION_TIER_RANK[tier as PromotionTier];
  return 0; // isFeatured somehow true with no/unknown package — treat as lowest, not highest
}

// Per AD_PACKAGES' own feature copy: the "منتج مميز" badge is
// explicitly listed as a premium-and-up feature ("كل مميزات الباقة
// الأساسية" + the badge, for premium) — basic's only promised feature
// is the ranking boost itself. Showing the badge on a basic listing
// gave it a feature it wasn't paid for.
export function showsFeaturedBadge(tier: string | null | undefined): boolean {
  return promotionTierRank(tier) >= PROMOTION_TIER_RANK.premium;
}

// Per AD_PACKAGES: "ظهور بارز في الصفحة الرئيسية" (prominent homepage
// placement) is specifically a golden/vip feature — premium only
// promises a badge + being ranked above regular listings, not the
// homepage-prominent gold-crown treatment.
export function showsHomepageProminence(tier: string | null | undefined): boolean {
  return promotionTierRank(tier) >= PROMOTION_TIER_RANK.golden;
}

/** Sort comparator: higher tier first. (No secondary time-based tiebreak —
 * `promotedAt` is written server-side by the promotion-approval flow but
 * isn't currently part of the client Product type; ties keep their
 * existing relative order, which is an acceptable minor imprecision next
 * to the actual bug this fixes — no tier ordering at all.) */
export function comparePromotionTier(
  a: { promotedPackage?: string | null },
  b: { promotedPackage?: string | null },
): number {
  return promotionTierRank(b.promotedPackage) - promotionTierRank(a.promotedPackage);
}

/**
 * Spark (free tier) has no scheduled expiry job, so the UI itself treats a
 * promotion as over once `promotedUntil` has passed. A missing `promotedUntil`
 * (legacy data) is treated as still active.
 */
export function isPromotionActive(p: { isFeatured?: boolean; promotedUntil?: unknown }, now: number = Date.now()): boolean {
  if (!p.isFeatured) return false;
  const u = p.promotedUntil as { toMillis?: () => number; seconds?: number } | Date | number | null | undefined;
  if (u == null) return true;
  let ms: number;
  if (typeof u === 'number') ms = u;
  else if (u instanceof Date) ms = u.getTime();
  else if (typeof u.toMillis === 'function') ms = u.toMillis();
  else if (typeof u.seconds === 'number') ms = u.seconds * 1000;
  else return true;
  return ms > now;
}
