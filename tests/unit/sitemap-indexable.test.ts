// ============================================================
//  tests/unit/sitemap-indexable.test.ts
// ============================================================
//  V70.2 R10 — the sitemap must never advertise a product whose own
//  page refuses to render (hidden / banned / sold / not approved).
//  The predicate is applied in code so legacy docs that lack the
//  `hidden` field (equality filters skip those) stay correct whether
//  or not the visibility backfill has run yet.
// ============================================================
import { describe, expect, it } from 'vitest';
import { isIndexableProduct } from '../../functions/src/seo/indexable';

describe('isIndexableProduct', () => {
  it('accepts a normal approved, visible, unsold product', () => {
    expect(isIndexableProduct({ moderationStatus: 'approved', hidden: false, isSold: false })).toBe(true);
  });
  it('accepts a legacy doc missing hidden/moderationStatus (defaults: visible, approved)', () => {
    expect(isIndexableProduct({ isSold: false })).toBe(true);
    expect(isIndexableProduct({})).toBe(true);
  });
  it('rejects hidden products (moderator / owner hide / GDPR sweep)', () => {
    expect(isIndexableProduct({ moderationStatus: 'approved', hidden: true })).toBe(false);
  });
  it('rejects banned, sold, pending and rejected products', () => {
    expect(isIndexableProduct({ banned: true })).toBe(false);
    expect(isIndexableProduct({ isSold: true })).toBe(false);
    expect(isIndexableProduct({ moderationStatus: 'pending' })).toBe(false);
    expect(isIndexableProduct({ moderationStatus: 'rejected' })).toBe(false);
  });
  it('treats a non-string moderationStatus as the approved default (same as the rules)', () => {
    expect(isIndexableProduct({ moderationStatus: 42 as unknown as string })).toBe(true);
  });
});
