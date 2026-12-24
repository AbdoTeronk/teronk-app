// ============================================================
//  tests/unit/product-anonymization.test.ts
// ============================================================
//  V70.2 R9 — pure helpers for the GDPR seller-PII erasure
//  (functions/src/compliance/product-anonymization.ts). These helpers
//  decide WHICH fields are erased from product documents when an
//  account is deleted and HOW legacy documents are classified — a
//  wrong default here either leaks seller identity forever (too
//  permissive) or blocks legitimate deletions (too strict).
// ============================================================

import { describe, expect, it } from 'vitest';
import {
  buildSellerAnonymizationPatch,
  isActiveListing,
  DELETED_SELLER_PLACEHOLDER,
} from '../../functions/src/compliance/product-anonymization.js';

describe('buildSellerAnonymizationPatch (V70.2 R9 critical fix 1)', () => {
  const patch = buildSellerAnonymizationPatch();

  it('nulls the seller phone', () => {
    expect(patch.phone).toBeNull();
  });

  it('nulls the seller avatar', () => {
    expect(patch.farmerAvatar).toBeNull();
  });

  it('replaces the seller name with a NON-empty non-PII placeholder', () => {
    expect(patch.farmerName).toBe(DELETED_SELLER_PLACEHOLDER);
    expect(patch.farmerName.length).toBeGreaterThan(0);
    // The placeholder must not carry any identity: not an email, not a
    // phone-shaped string, not the literal word "null".
    expect(patch.farmerName).not.toMatch(/@|\d{4,}/);
    expect(patch.farmerName.toLowerCase()).not.toBe('null');
  });

  it('returns a FRESH object each call (no shared mutable state)', () => {
    const a = buildSellerAnonymizationPatch();
    const b = buildSellerAnonymizationPatch();
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
  });

  it('carries ONLY the three documented fields (no accidental extra writes)', () => {
    expect(Object.keys(patch).sort()).toEqual(['farmerAvatar', 'farmerName', 'phone']);
  });
});

describe('isActiveListing — legacy-doc defaults match the read rule', () => {
  // The read rule classifies missing fields as:
  //   moderationStatus ?? 'approved', hidden ?? false, isSold ?? false
  // The deletion guards MUST use the exact same defaults, or legacy
  // documents slip through (the original blind spot fixed in V70 R5).

  it('fully-populated visible listing is ACTIVE', () => {
    expect(isActiveListing({ isSold: false, hidden: false, moderationStatus: 'approved' })).toBe(true);
  });

  it('sold listing is NOT active', () => {
    expect(isActiveListing({ isSold: true, hidden: false, moderationStatus: 'approved' })).toBe(false);
  });

  it('hidden listing is NOT active', () => {
    expect(isActiveListing({ isSold: false, hidden: true, moderationStatus: 'approved' })).toBe(false);
  });

  it('pending / rejected listings are NOT active', () => {
    expect(isActiveListing({ isSold: false, hidden: false, moderationStatus: 'pending' })).toBe(false);
    expect(isActiveListing({ isSold: false, hidden: false, moderationStatus: 'rejected' })).toBe(false);
  });

  it('LEGACY doc missing ALL three fields counts as ACTIVE (read-rule default)', () => {
    expect(isActiveListing({})).toBe(true);
  });

  it('legacy doc missing ONLY moderationStatus but hidden:false is ACTIVE', () => {
    expect(isActiveListing({ isSold: false, hidden: false })).toBe(true);
  });

  it('hidden:false explicitly written stays ACTIVE', () => {
    expect(isActiveListing({ hidden: false })).toBe(true);
  });

  it('null-valued fields behave like missing fields', () => {
    expect(isActiveListing({ isSold: null, hidden: null, moderationStatus: null })).toBe(true);
  });

  it('never throws on unexpected field types', () => {
    expect(() => isActiveListing({ isSold: 'no', hidden: 'nope', moderationStatus: 42 })).not.toThrow();
    // moderationStatus typed as non-string falls back to the 'approved' default
    expect(isActiveListing({ isSold: 'no', hidden: 'nope', moderationStatus: 42 })).toBe(true);
  });
});

// ─── V70.2 R10 — author-identity patches (comments / reviews / Q&A) ─────────
import {
  DELETED_USER_PLACEHOLDER,
  buildCommentAnonymizationPatch,
  buildProductReviewAnonymizationPatch,
  buildQaAnonymizationPatch,
  buildVendorReviewAnonymizationPatch,
} from '../../functions/src/compliance/product-anonymization';

describe('R10 author anonymization patches', () => {
  it('comment patch overwrites BOTH denormalized identity fields (name, avatar)', () => {
    const p = buildCommentAnonymizationPatch();
    expect(p).toEqual({ name: DELETED_USER_PLACEHOLDER, avatar: null });
  });
  it('product review patch overwrites reviewerName AND reviewerAvatar', () => {
    expect(buildProductReviewAnonymizationPatch()).toEqual({
      reviewerName: DELETED_USER_PLACEHOLDER, reviewerAvatar: null,
    });
  });
  it('Q&A patch uses authorName/authorAvatar — the fields actually written (not askerName/answererName)', () => {
    const p = buildQaAnonymizationPatch();
    expect(Object.keys(p).sort()).toEqual(['authorAvatar', 'authorName']);
    expect(p).not.toHaveProperty('askerName');
    expect(p).not.toHaveProperty('answererName');
  });
  it('vendor review patch nulls name AND avatar', () => {
    expect(buildVendorReviewAnonymizationPatch()).toEqual({ reviewerName: null, reviewerAvatar: null });
  });
  it('placeholder carries no identity and is a non-empty displayable string', () => {
    expect(typeof DELETED_USER_PLACEHOLDER).toBe('string');
    expect(DELETED_USER_PLACEHOLDER.length).toBeGreaterThan(0);
  });
});
