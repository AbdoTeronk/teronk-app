// ============================================================
//  indexable.ts — pure "may this product appear in the sitemap?" rule
// ============================================================
//  V70.2 R10: the sitemap queries filter on isSold + moderationStatus
//  but NOT on `hidden` (moderator hide / owner hide / GDPR deletion
//  sweep). A hidden product's public page already refuses to render
//  (see ssr.ts: hidden/banned/sold/non-approved), yet its URL was
//  still submitted to search engines. This predicate mirrors the
//  ssr.ts gate exactly and is applied IN CODE (not as a
//  where('hidden','==',false) filter) on purpose: Firestore equality
//  filters never match documents missing the field, so a code-side
//  `hidden !== true` check stays correct for legacy docs whether or
//  not backfill-product-visibility.mjs has been run yet.
//
//  Pure (no firebase imports) so the unit suite can test it without
//  booting the Admin SDK.
// ============================================================

export function isIndexableProduct(data: Record<string, unknown>): boolean {
  const moderationStatus = typeof data.moderationStatus === 'string'
    ? data.moderationStatus
    : 'approved';
  return data.isSold !== true
    && data.hidden !== true
    && data.banned !== true
    && moderationStatus === 'approved';
}
