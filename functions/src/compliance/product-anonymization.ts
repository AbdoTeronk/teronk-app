// ============================================================
//  product-anonymization.ts — pure helpers for GDPR seller erasure
// ============================================================
//  V70.2 R9 (owner-review round, critical finding 1): account
//  deletion previously HID active listings but left SOLD products
//  untouched — and those product documents carry denormalized seller
//  identity (phone, farmerName, farmerAvatar) that stayed publicly
//  readable forever after the account was gone (the products read
//  rule serves approved listings to anonymous visitors).
//
//  Fix: on account deletion, the seller identity fields are stripped
//  from EVERY product the account owns (sold listings included — the
//  transaction record itself lives in verified_transactions and keeps
//  only opaque uids, which is the legally-retained part, GDPR
//  Art. 17(3)(b)).
//
//  This module is PURE (no firebase-functions / firebase-admin
//  imports) so the unit suite can test it without an emulator.
// ============================================================

/**
 * Non-PII placeholder written into `farmerName` on products whose
 * seller identity was erased. Kept as a displayable string (instead
 * of null) so product cards keep a sane seller line after erasure.
 */
export const DELETED_SELLER_PLACEHOLDER = 'بائع محذوف';

/**
 * The exact field patch applied to every owned product doc when the
 * owner deletes their account. Admin-SDK writes (Blaze server flow)
 * bypass firestore.rules, which is what allows `farmerName` /
 * `farmerAvatar` — both protected client-side — to be nulled here.
 * The Spark client path (src/lib/firebase/account-deletion.ts) can
 * NOT write the protected identity fields; it hides the listings
 * instead (see that module's docs for the documented divergence).
 */
export interface SellerAnonymizationPatch {
  phone: null;
  farmerName: string;
  farmerAvatar: null;
}

export function buildSellerAnonymizationPatch(): SellerAnonymizationPatch {
  return {
    phone: null,
    farmerName: DELETED_SELLER_PLACEHOLDER,
    farmerAvatar: null,
  };
}

/**
 * Classify a product document as an "active listing" for the deletion
 * guards. MUST use the same missing-field defaults the products read
 * rule applies, so legacy docs created before `hidden`/`isSold`/
 * `moderationStatus` existed are classified identically by the server
 * guard (gdpr.ts GUARD 2), the Spark client guard
 * (account-deletion.ts assertNoActiveListings) and the rules tests:
 *
 *   active = isSold !== true
 *         && hidden !== true
 *         && (moderationStatus ?? 'approved') == 'approved'
 *
 * (Firestore equality filters never match documents missing the
 * field — the original `where('isSold','==',false).where('hidden',
 * '==',false)` query silently ignored every legacy doc.)
 */
export function isActiveListing(
  data: Record<string, unknown>,
): boolean {
  const moderationStatus = typeof data.moderationStatus === 'string'
    ? data.moderationStatus
    : 'approved';
  return data.isSold !== true
    && data.hidden !== true
    && moderationStatus === 'approved';
}

/**
 * Non-PII display name written over a deleted author's comments,
 * reviews, questions and answers (V70.2 R10). A displayable string
 * (not null) so UI lists keep a sane author line after erasure.
 */
export const DELETED_USER_PLACEHOLDER = 'مستخدم محذوف';

/** Patch for products/{id}/comments/{id} authored by the deleted user. */
export function buildCommentAnonymizationPatch(): { name: string; avatar: null } {
  return { name: DELETED_USER_PLACEHOLDER, avatar: null };
}

/** Patch for products/{id}/reviews/{id} authored by the deleted user. */
export function buildProductReviewAnonymizationPatch(): { reviewerName: string; reviewerAvatar: null } {
  return { reviewerName: DELETED_USER_PLACEHOLDER, reviewerAvatar: null };
}

/**
 * Patch for community_questions/{id} and their `answers` subdocs.
 * Both are written with authorId/authorName/authorAvatar (client
 * fallback AND the Cloud Functions) — NOT askerId/answererId, which
 * is what the pre-R10 gdpr.ts queried (so it matched nothing).
 */
export function buildQaAnonymizationPatch(): { authorName: string; authorAvatar: null } {
  return { authorName: DELETED_USER_PLACEHOLDER, authorAvatar: null };
}

/** Patch for vendor_reviews/{id}: name AND avatar are PII. */
export function buildVendorReviewAnonymizationPatch(): { reviewerName: null; reviewerAvatar: null } {
  return { reviewerName: null, reviewerAvatar: null };
}
