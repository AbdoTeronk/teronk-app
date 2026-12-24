// ============================================================
//  tests/rules/reviews.test.ts
// ============================================================
//
//  Coverage: /products/{id}/reviews/{reviewId} subcollection +
//  /vendor_reviews/{reviewId} collection + /verified_transactions.
//
//  Reviews are gated by verified-transaction eligibility (a buyer
//  who first contacted the seller through in-app chat). FREE_TIER_MODE:
//  createProductReview / createVendorReview are unreachable on Spark, so
//  creation is a direct client write gated by the rules — including the
//  V70 email_verified gate (verified buyers only) — and stay immutable +
//  soft-hidden by moderators.
//
//  Test cases (10):
//   - product review public read
//   - product review client-create denied
//   - product review update denied (immutable)
//   - product review admin-delete (hide_product_review perm + MFA)
//   - vendor review self-review denied
//   - vendor review server-only create
//   - vendor review rating-out-of-range denied
//   - vendor review immutable
//   - verified_transactions buyer-read (own)
//   - verified_transactions seller-read (own product)
//   - verified_transactions stranger-read denied
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  strangerDb,
  adminMfaDb,
  // V70: the email_verified-gate tests below simulate a signed-up-but-
  // unverified account via this helper (token WITHOUT a truthy
  // email_verified claim — the exact thing /reviews and /vendor_reviews
  // create rules check).
  unverifiedStrangerDb,
  OWNER,
  STRANGER,
} from './_helpers';

setupTestEnv();

describe('/products/{id}/reviews/{reviewId} — verified-transaction gated', () => {
  const productId = 'prod-reviews';
  const reviewId = 'r-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER, title: 'Tomatoes', moderationStatus: 'approved',
      });
      await db.doc(`products/${productId}/reviews/${reviewId}`).set({
        productId, reviewerId: STRANGER, rating: 5, comment: 'great!', hidden: false,
        createdAt: new Date(),
      });
    });
  });

  test('any signed-in user CAN read a product review', async () => {
    await assertSucceeds(strangerDb().doc(`products/${productId}/reviews/${reviewId}`).get());
  });

  test('a client CANNOT create a review directly (must go through createProductReview)', async () => {
    await assertFails(
      strangerDb().collection(`products/${productId}/reviews`).add({
        productId, reviewerId: STRANGER, rating: 5, comment: 'forged', hidden: false,
      }),
    );
  });

  test('a client CANNOT update a review (immutable; hide-by-admin-only)', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}/reviews/${reviewId}`).update({ rating: 1 }),
    );
  });

  test('the reviewer CANNOT delete their own review (only admin can hide via Cloud Function)', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}/reviews/${reviewId}`).delete(),
    );
  });

  test('admin WITH MFA + hide_product_review perm CAN hard-delete a review', async () => {
    await assertSucceeds(
      adminMfaDb('admin').doc(`products/${productId}/reviews/${reviewId}`).delete(),
    );
  });
});

describe('/vendor_reviews — self-review & score manipulation', () => {
  test('a user cannot review themselves', async () => {
    await assertFails(
      strangerDb().collection('vendor_reviews').add({
        vendorId: STRANGER, reviewerId: STRANGER, rating: 5, comment: 'great!',
      }),
    );
  });

  test('vendor review creation rejects missing required reviewer metadata', async () => {
    await assertFails(
      strangerDb().doc(`vendor_reviews/${OWNER}_${STRANGER}`).set({
        vendorId: OWNER, reviewerId: STRANGER, rating: 5, comment: 'great!',
      }),
    );
  });

  test('rating out of 1-5 range is rejected', async () => {
    await assertFails(
      strangerDb().collection('vendor_reviews').add({
        vendorId: OWNER, reviewerId: STRANGER, rating: 6, comment: 'great!',
      }),
    );
  });

  test('rating below 1 is rejected', async () => {
    await assertFails(
      strangerDb().collection('vendor_reviews').add({
        vendorId: OWNER, reviewerId: STRANGER, rating: 0, comment: 'bad',
      }),
    );
  });

  test('reviews are immutable — no update allowed even by the author', async () => {
    let reviewId = '';
    await seed(async (db) => {
      const ref = await db.collection('vendor_reviews').add({
        vendorId: OWNER, reviewerId: STRANGER, rating: 3, comment: 'ok',
      });
      reviewId = ref.id;
    });
    await assertFails(
      strangerDb().doc(`vendor_reviews/${reviewId}`).update({ rating: 5 }),
    );
  });
});

describe('/verified_transactions — review-eligibility records', () => {
  const txId = 'tx-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`verified_transactions/${txId}`).set({
        buyerId: STRANGER, productOwnerId: OWNER, productId: 'p1',
        status: 'active', initiatedAt: new Date(),
      });
    });
  });

  test('the buyer CAN read their own verified-transaction record', async () => {
    await assertSucceeds(strangerDb().doc(`verified_transactions/${txId}`).get());
  });

  test('the product owner (seller) CAN read the transaction record', async () => {
    await assertSucceeds(ownerDb().doc(`verified_transactions/${txId}`).get());
  });

  test('a third party CANNOT read someone else\'s verified-transaction', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
      // Re-seed as a different buyer+seller pair so STRANGER isn't party.
      await db.doc(`verified_transactions/${txId}`).set({
        buyerId: 'other-buyer', productOwnerId: 'other-seller', productId: 'p1',
        status: 'active', initiatedAt: new Date(),
      });
    });
    await assertFails(strangerDb().doc(`verified_transactions/${txId}`).get());
  });

  test('a client CANNOT create a verified-transaction directly', async () => {
    await assertFails(
      strangerDb().doc('verified_transactions/forged').set({
        buyerId: STRANGER, productOwnerId: OWNER, productId: 'p1', status: 'active',
      }),
    );
  });
});

// V70: email_verified gate on both FREE_TIER_MODE direct-write create paths
// (see the "email_verified" condition on /reviews and /vendor_reviews).
describe('email_verified gate on review creation (V70)', () => {
  const productId = 'prod-reviews-ev';
  const reviewId = `${productId}_${STRANGER}`;

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, title: 'Tomatoes', moderationStatus: 'approved' });
      await db.doc(`verified_transactions/${reviewId}`).set({
        buyerId: STRANGER, productOwnerId: OWNER, productId, status: 'initiated', initiatedAt: new Date(),
      });
    });
  });

  const validReview = {
    reviewerId: STRANGER, productId, rating: 5, comment: 'great!', hidden: false,
    transactionId: reviewId, createdAt: new Date(),
  };

  test('a verified buyer CAN create a product review', async () => {
    await assertSucceeds(strangerDb().doc(`products/${productId}/reviews/${reviewId}`).set(validReview));
  });

  test('an unverified buyer CANNOT create a product review', async () => {
    await assertFails(unverifiedStrangerDb().doc(`products/${productId}/reviews/${reviewId}`).set(validReview));
  });

  const vendorReviewId = `${OWNER}_${STRANGER}`;
  const validVendorReview = {
    vendorId: OWNER, reviewerId: STRANGER, reviewerName: 'Buyer', reviewerAvatar: null,
    rating: 5, comment: 'great seller!', hidden: false, createdAt: new Date(),
  };

  test('a verified user CAN create a vendor review', async () => {
    await assertSucceeds(strangerDb().doc(`vendor_reviews/${vendorReviewId}`).set(validVendorReview));
  });

  test('an unverified user CANNOT create a vendor review', async () => {
    await assertFails(unverifiedStrangerDb().doc(`vendor_reviews/${vendorReviewId}`).set(validVendorReview));
  });
});
