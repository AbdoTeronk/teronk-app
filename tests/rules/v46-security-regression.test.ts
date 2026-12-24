// ============================================================
//  tests/rules/v46-security-regression.test.ts
// ============================================================
//
//  V46 Security regression tests — 20 test cases covering every
//  V46 security and privacy fix. These tests verify that the
//  firestore.rules correctly enforce the new constraints introduced
//  in V46 (hidden-content read gating, community Q&A auth, payment
//  state machine write-lock, protected-field expansion, RBAC
//  permission boundaries, and data-access isolation).
//
//  Test cases:
//   1.  User CANNOT read hidden comments via direct Firestore query
//   2.  User CANNOT read hidden product reviews via direct Firestore query
//   3.  User CANNOT read hidden vendor reviews via direct Firestore query
//   4.  Anonymous users CANNOT read community_questions
//   5.  Anonymous users CANNOT read community answers
//   6.  User CANNOT create a product with client-controlled fields
//   7.  User CANNOT change ownerId on their product
//   8.  User CANNOT promote their own product (isFeatured/isPromoted)
//   9.  User CANNOT set server timestamps (updatedAt) on products
//  10. Moderator CANNOT approve promotions (only admin+ can)
//  11. Moderator CANNOT manage admins (only super_admin can)
//  12. User CANNOT write to rate_limits collection
//  13. User CANNOT write to assets collection
//  14. User CANNOT write to payment_transaction_locks
//  15. User CANNOT read another user's notifications
//  16. User CANNOT modify another user's profile
//  17. User CANNOT set their own role
//  18. User CANNOT set mfaEnrolledAt directly
//  19. User CANNOT set riskScore directly
//  20. Payment state machine: client writes to payment_transactions blocked
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  strangerDb,
  anonDb,
  adminMfaDb,
  OWNER,
  STRANGER,
  ADMIN,
  MODERATOR,
} from './_helpers';

setupTestEnv();

// ─── 1–3: Hidden content read gating (V46 P0) ─────────────────────────
//
//  V46 changed the read rules on comments, product reviews, and vendor
//  reviews. Previously `allow read: if true` let ANYONE query hidden
//  docs (hidden:true) via the Firestore client SDK. Now hidden docs are
//  only visible to: (a) the author, (b) admins with MFA.

describe('V46 regression — hidden content is NOT readable by regular users', () => {
  const productId = 'v46-hidden-prod';
  const commentId = 'hidden-c-1';
  const reviewId = 'hidden-r-1';
  const vendorReviewId = 'hidden-vr-1';

  beforeEach(async () => {
    await seed(async (db) => {
      // Parent product (approved so collection match is reachable)
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER, title: 'Hidden-test product', moderationStatus: 'approved',
      });
      // Hidden comment
      await db.doc(`products/${productId}/comments/${commentId}`).set({
        uid: OWNER, text: 'This was hidden by a moderator', hidden: true, createdAt: new Date(),
      });
      // Hidden product review
      await db.doc(`products/${productId}/reviews/${reviewId}`).set({
        productId, reviewerId: OWNER, rating: 1, comment: 'Hidden review', hidden: true, createdAt: new Date(),
      });
      // Hidden vendor review
      await db.doc(`vendor_reviews/${vendorReviewId}`).set({
        vendorId: OWNER, reviewerId: OWNER, rating: 1, comment: 'Hidden vendor review', hidden: true, createdAt: new Date(),
      });
    });
  });

  // Test 1: User CANNOT read hidden comments via direct Firestore query
  test('a stranger CANNOT read a hidden comment (V46)', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}/comments/${commentId}`).get(),
    );
  });

  // Test 1b: The author CAN read their own hidden comment
  test('the author CAN read their own hidden comment (V46)', async () => {
    await assertSucceeds(
      ownerDb().doc(`products/${productId}/comments/${commentId}`).get(),
    );
  });

  // Test 2: User CANNOT read hidden product reviews
  test('a stranger CANNOT read a hidden product review (V46)', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}/reviews/${reviewId}`).get(),
    );
  });

  // Test 2b: The reviewer CAN read their own hidden review
  test('the reviewer CAN read their own hidden product review (V46)', async () => {
    await assertSucceeds(
      ownerDb().doc(`products/${productId}/reviews/${reviewId}`).get(),
    );
  });

  // Test 3: User CANNOT read hidden vendor reviews
  test('a stranger CANNOT read a hidden vendor review (V46)', async () => {
    await assertFails(
      strangerDb().doc(`vendor_reviews/${vendorReviewId}`).get(),
    );
  });

  // Test 3b: The reviewer CAN read their own hidden vendor review
  test('the reviewer CAN read their own hidden vendor review (V46)', async () => {
    await assertSucceeds(
      ownerDb().doc(`vendor_reviews/${vendorReviewId}`).get(),
    );
  });

  // Test 1c: Admin with MFA CAN read hidden content (moderation triage)
  test('admin WITH MFA CAN read a hidden comment (V46)', async () => {
    await seed(async (db) => { await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' }); });
    await assertSucceeds(
      adminMfaDb('admin').doc(`products/${productId}/comments/${commentId}`).get(),
    );
  });
});

// ─── 4–5: Community Q&A requires authentication (V46 P0) ──────────────
//
//  V46 changed `allow read: if true` to `allow read: if signedIn()`.
//  Unauthenticated scanners can no longer query the full Q&A corpus.

describe('V46 regression — community Q&A requires authentication', () => {
  const questionId = 'cq-1';
  const answerId = 'cq-1-a-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`community_questions/${questionId}`).set({
        authorId: OWNER, title: 'How to grow tomatoes?', body: 'Detailed question', category: 'farming', answersCount: 1, createdAt: new Date(),
      });
      await db.doc(`community_questions/${questionId}/answers/${answerId}`).set({
        authorId: STRANGER, body: 'Use good soil!', createdAt: new Date(),
      });
    });
  });

  // Test 4: Anonymous users CANNOT read community_questions
  test('anonymous users CANNOT read community_questions (V46)', async () => {
    await assertFails(anonDb().doc(`community_questions/${questionId}`).get());
  });

  // Test 5: Anonymous users CANNOT read community answers
  test('anonymous users CANNOT read community answers (V46)', async () => {
    await assertFails(
      anonDb().doc(`community_questions/${questionId}/answers/${answerId}`).get(),
    );
  });

  // Positive: signed-in users CAN read
  test('signed-in users CAN read community_questions (V46)', async () => {
    await assertSucceeds(strangerDb().doc(`community_questions/${questionId}`).get());
  });

  test('signed-in users CAN read community answers (V46)', async () => {
    await assertSucceeds(
      strangerDb().doc(`community_questions/${questionId}/answers/${answerId}`).get(),
    );
  });
});

// ─── 6–9: Product field protections (V46) ─────────────────────────────

describe('V46 regression — product field protections', () => {
  const productId = 'v46-field-prod';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER, title: 'Field-test', price: 100,
        isFeatured: false, isPromoted: false, views: 0, likes: 0, likedBy: [],
        moderationStatus: 'approved',
      });
    });
  });

  // Test 6: User CANNOT create a product with client-controlled fields
  test('user CANNOT create a product with rating, views, or other server fields (V46)', async () => {
    await assertFails(
      strangerDb().collection('products').add({
        ownerId: STRANGER, title: 'Fake', price: 10, rating: 5.0, views: 9999,
        isFeatured: false, isPromoted: false, likes: 0, likedBy: [],
      }),
    );
  });

  // Test 7: User CANNOT change ownerId on their product
  test('owner CANNOT change ownerId on their product (V46)', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ ownerId: STRANGER }),
    );
  });

  // Test 8: User CANNOT promote their own product
  test('owner CANNOT set isFeatured on their product (V46)', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ isFeatured: true }),
    );
  });

  test('owner CANNOT set isPromoted on their product (V46)', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ isPromoted: true }),
    );
  });

  // Test 9: User CANNOT set server timestamps (updatedAt) on products
  test('owner CANNOT set updatedAt on their product (V46 — protected field)', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ updatedAt: new Date() }),
    );
  });

  // Also verify other protected fields are blocked
  test('owner CANNOT set views on their product (V46 — protected field)', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ views: 99999 }),
    );
  });

  // V70 test fix: the seeded product is ALREADY moderationStatus:'approved',
  // and diff().affectedKeys() only reports keys whose VALUE changes — a
  // same-value write is an empty-diff no-op that never trips
  // touchesProtectedFields(). Use a real value change so the ONLY violated
  // constraint is moderationStatus being a protected field.
  test('owner CANNOT set moderationStatus on their product (V46 — protected field)', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ moderationStatus: 'rejected' }),
    );
  });
});

// ─── 10: Moderator permission boundaries (V46) ────────────────────────

describe('V46 regression — moderator CANNOT approve promotions', () => {
  const productId = 'v46-mod-promo';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER, title: 'Mod-promo-test', price: 50,
        isFeatured: false, isPromoted: false, views: 0, likes: 0, likedBy: [],
        moderationStatus: 'approved',
      });
    });
  });

  // Test 10: Moderator CANNOT approve promotions (review_promotion is admin+ only)
  test('moderator CANNOT set isFeatured (review_promotion is admin+ only) (V46)', async () => {
    await assertFails(
      adminMfaDb('moderator').doc(`products/${productId}`).update({ isFeatured: true }),
    );
  });

  test('moderator CANNOT set isPromoted (review_promotion is admin+ only) (V46)', async () => {
    await assertFails(
      adminMfaDb('moderator').doc(`products/${productId}`).update({ isPromoted: true }),
    );
  });

  // Positive: admin WITH MFA CAN approve promotions
  test('admin WITH MFA CAN set isFeatured (V46)', async () => {
    await seed(async (db) => { await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' }); });
    await assertSucceeds(
      adminMfaDb('admin').doc(`products/${productId}`).update({ isFeatured: true }),
    );
  });
});

// ─── 11: Moderator CANNOT manage admins (V46) ─────────────────────────

describe('V46 regression — moderator CANNOT manage admins', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
    });
  });

  // Test 11: Moderator CANNOT manage admins (manage_admins is super_admin only)
  test('moderator CANNOT promote a user to admin (V46)', async () => {
    await assertFails(
      adminMfaDb('moderator').doc(`users/${OWNER}`).update({ role: 'admin' }),
    );
  });

  test('moderator CANNOT demote a user (V46)', async () => {
    await assertFails(
      adminMfaDb('moderator').doc(`users/${OWNER}`).update({ role: 'user' }),
    );
  });
});

// ─── 12–14: Write-locked collections (V46) ─────────────────────────────

describe('V46 regression — write-locked collections', () => {
  // Test 12: User CANNOT write to rate_limits
  test('user CANNOT write to rate_limits collection (V46)', async () => {
    await assertFails(
      strangerDb().doc('rate_limits/some-uid').set({ count: 0, windowStart: new Date() }),
    );
  });

  test('user CANNOT update rate_limits (V46)', async () => {
    await seed(async (db) => {
      await db.doc('rate_limits/some-uid').set({ count: 5, windowStart: new Date() });
    });
    await assertFails(
      strangerDb().doc('rate_limits/some-uid').update({ count: 0 }),
    );
  });

  // Test 13: User CANNOT write to assets
  test('user CANNOT create in assets collection (V46)', async () => {
    await assertFails(
      strangerDb().collection('assets').add({
        publicId: 'test/asset', url: 'https://example.com/fake.jpg', status: 'active',
      }),
    );
  });

  test('user CANNOT read assets collection (V46)', async () => {
    await seed(async (db) => {
      await db.doc('assets/asset-1').set({
        publicId: 'test/asset', url: 'https://example.com/fake.jpg', status: 'active',
      });
    });
    await assertFails(strangerDb().doc('assets/asset-1').get());
  });

  // Test 14: User CANNOT write to payment_transaction_locks
  test('user CANNOT write to payment_transaction_locks (V46)', async () => {
    await assertFails(
      strangerDb().doc('payment_transaction_locks/lock-1').set({
        lockedAt: new Date(), lockedBy: STRANGER,
      }),
    );
  });

  test('user CANNOT read payment_transaction_locks (V46)', async () => {
    await seed(async (db) => {
      await db.doc('payment_transaction_locks/lock-1').set({
        lockedAt: new Date(), lockedBy: STRANGER,
      });
    });
    await assertFails(strangerDb().doc('payment_transaction_locks/lock-1').get());
  });
});

// ─── 15: Notification access isolation (V46) ──────────────────────────

describe('V46 regression — notification access isolation', () => {
  const notifId = 'notif-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`notifications/${notifId}`).set({
        uid: OWNER, title: 'Your product was approved', read: false, createdAt: new Date(),
      });
    });
  });

  // Test 15: User CANNOT read another user's notifications
  test('a stranger CANNOT read another user\'s notification (V46)', async () => {
    await assertFails(strangerDb().doc(`notifications/${notifId}`).get());
  });

  // Positive: the owner CAN read their own notification
  test('the notification owner CAN read their own notification (V46)', async () => {
    await assertSucceeds(ownerDb().doc(`notifications/${notifId}`).get());
  });
});

// ─── 16–19: User profile protection (V46) ──────────────────────────────

describe('V46 regression — user profile protections', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER, displayName: 'Owner User', role: 'user',
        phone: '+201000000000', vendorVerified: false,
      });
      await db.doc(`users/${STRANGER}`).set({
        uid: STRANGER, displayName: 'Stranger User', role: 'user',
        phone: '+201111111111', vendorVerified: false,
      });
    });
  });

  // Test 16: User CANNOT modify another user's profile
  test('a stranger CANNOT modify another user\'s profile (V46)', async () => {
    await assertFails(
      strangerDb().doc(`users/${OWNER}`).update({ displayName: 'Hacked!' }),
    );
  });

  // Test 17: User CANNOT set their own role
  test('user CANNOT set their own role to admin (V46)', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ role: 'admin' }),
    );
  });

  test('user CANNOT set their own role to moderator (V46)', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ role: 'moderator' }),
    );
  });

  test('user CANNOT set their own role to super_admin (V46)', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ role: 'super_admin' }),
    );
  });

  // Test 18: User CANNOT set mfaEnrolledAt directly
  test('user CANNOT set mfaEnrolledAt directly (V46 — protected field)', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ mfaEnrolledAt: new Date() }),
    );
  });

  // Test 19: User CANNOT set riskScore directly
  test('user CANNOT set riskScore directly (V46 — protected field)', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ riskScore: 0 }),
    );
  });

  test('user CANNOT set riskLevel directly (V46 — protected field)', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ riskLevel: 'low' }),
    );
  });
});

// ─── 20: Payment state machine — client writes blocked (V46 P0 #10) ────
//
//  The payment state machine (pending→succeeded, pending→failed,
//  succeeded→refunded) is enforced SERVER-SIDE by the
//  validatePaymentTransition function in functions/src/payments/ledger.ts.
//  The Firestore rules provide defense-in-depth: `allow write: if false`
//  means NO client can directly write to payment_transactions at all.
//  Invalid transitions (e.g. failed→succeeded) are therefore impossible
//  via the client SDK — they can only occur via a Cloud Function bug,
//  which the server-side state machine catches.

describe('V46 regression — payment_transactions is client-write-locked', () => {
  const txId = 'pi_test_v46';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/${txId}`).set({
        uid: OWNER, paymentIntentId: txId, amount: 500, currency: 'egp',
        productId: 'p1', packageId: 'pkg-1', status: 'pending', provider: 'stripe',
        createdAt: new Date(), updatedAt: new Date(),
      });
    });
  });

  // Test 20a: No client can create a payment transaction
  test('user CANNOT create a payment_transaction directly (V46)', async () => {
    await assertFails(
      strangerDb().collection('payment_transactions').add({
        uid: STRANGER, paymentIntentId: 'pi_fake', amount: 500, currency: 'egp',
        productId: 'p1', packageId: 'pkg-1', status: 'pending', provider: 'stripe',
        createdAt: new Date(), updatedAt: new Date(),
      }),
    );
  });

  // Test 20b: No client can update status (blocks invalid transitions)
  test('user CANNOT update payment_transaction status — failed→succeeded blocked (V46)', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/${txId}`).set({
        uid: OWNER, paymentIntentId: txId, amount: 500, currency: 'egp',
        productId: 'p1', packageId: 'pkg-1', status: 'failed', provider: 'stripe',
        createdAt: new Date(), updatedAt: new Date(),
      });
    });
    // Even if a client tried to flip failed→succeeded, the rule blocks ALL writes
    await assertFails(
      strangerDb().doc(`payment_transactions/${txId}`).update({ status: 'succeeded' }),
    );
  });

  // Test 20c: No client can flip succeeded→failed (the most dangerous invalid transition)
  test('user CANNOT update payment_transaction status — succeeded→failed blocked (V46)', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/${txId}`).set({
        uid: OWNER, paymentIntentId: txId, amount: 500, currency: 'egp',
        productId: 'p1', packageId: 'pkg-1', status: 'succeeded', provider: 'stripe',
        createdAt: new Date(), updatedAt: new Date(),
      });
    });
    await assertFails(
      ownerDb().doc(`payment_transactions/${txId}`).update({ status: 'failed' }),
    );
  });

  // Test 20d: No client can flip refunded→anything
  test('user CANNOT update payment_transaction status — refunded→succeeded blocked (V46)', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/${txId}`).set({
        uid: OWNER, paymentIntentId: txId, amount: 500, currency: 'egp',
        productId: 'p1', packageId: 'pkg-1', status: 'refunded', provider: 'stripe',
        createdAt: new Date(), updatedAt: new Date(),
      });
    });
    await assertFails(
      ownerDb().doc(`payment_transactions/${txId}`).update({ status: 'succeeded' }),
    );
  });

  // Positive: the owner CAN read their own transaction
  test('owner CAN read their own payment_transaction (V46)', async () => {
    await assertSucceeds(ownerDb().doc(`payment_transactions/${txId}`).get());
  });

  // Negative: a stranger CANNOT read another user's transaction
  test('stranger CANNOT read another user\'s payment_transaction (V46)', async () => {
    await assertFails(strangerDb().doc(`payment_transactions/${txId}`).get());
  });
});
