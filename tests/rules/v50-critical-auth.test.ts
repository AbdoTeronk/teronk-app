// ============================================================
//  tests/rules/v50-critical-auth.test.ts
// ============================================================
//
//  P0-3: Full Firebase Rules Test Suite — 100% Critical Auth Scenarios
//
//  This is the V50 production hardening comprehensive test suite that
//  validates ALL critical authorization paths in firestore.rules.
//  It consolidates and extends coverage from individual domain test
//  files to ensure no regression in security-critical paths.
//
//  Coverage Areas (55+ test cases):
//
//  1. USER SCENARIOS (12 tests)
//     - User can read/write their own profile
//     - User CANNOT write to another user's profile
//     - Unauthenticated user cannot access any user data
//     - User can update safe fields only
//     - User cannot modify protected fields (role, vendorVerified, riskScore)
//     - GDPR self-delete path validation
//
//  2. PRODUCT SCENARIOS (10 tests)
//     - Product creation is server-only
//     - Owner can update their own products
//     - User cannot update another user's products
//     - Protected fields are immutable by client
//     - Views counter is server-aggregated only
//     - Moderation status gating
//
//  3. VENDOR SCENARIOS (6 tests)
//     - Vendor can read their own products
//     - Vendor cannot modify another vendor's products
//     - Verified vendor badge is server-set only
//     - Vendor reputation fields are immutable
//
//  4. ADMIN SCENARIOS - CRITICAL (14 tests)
//     - Admin WITHOUT MFA cannot perform admin actions
//     - Admin WITH MFA can perform allowed actions
//     - Super_admin has all admin permissions
//     - Moderator can only triage content (not manage roles)
//     - Moderator cannot access payment config
//     - Regular user cannot elevate to admin via client write
//     - Revoked MFA blocks all admin actions
//
//  5. PAYMENT SCENARIOS (6 tests)
//     - Payment transactions are server-only writes
//     - Users cannot modify payment status
//     - Promotion requests are server-created
//     - Users cannot approve their own promotions
//     - Users can cancel pending promotions
//     - Payment locks are fully inaccessible
//
//  6. DATA INTEGRITY (8 tests)
//     - Client cannot write to views counter
//     - Client cannot write to reviewsCount, commentCount
//     - Client cannot modify riskScore, riskLevel
//     - Timestamps are server-generated only
//     - Engagement fields (likes) have strict validation
//
//  7. EDGE CASES (8 tests)
//     - Deleted users cannot be modified by client
//     - Hidden reviews are not readable by non-admin
//     - Hidden comments are not readable by non-admin
//     - Rate limit counters are immutable by client
//     - View shards are fully inaccessible
//     - Verified transactions are server-only create
//     - Assets registry is fully client-inaccessible
//     - Config/legal is fully client-inaccessible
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
  adminNoMfaDb,
  adminRecentMfaDb,
  revokedMfaDb,
  OWNER,
  STRANGER,
  ADMIN,
  MODERATOR,
  SUPER_ADMIN,
} from './_helpers';

setupTestEnv();

// ============================================================================
//  SECTION 1: USER SCENARIOS (12 tests)
// ============================================================================

describe('V50 User Scenarios — Profile Access Control', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Owner User',
        email: 'owner@test.com',
        phone: '0100000000',
        role: 'user',
        vendorVerified: false,
        createdAt: new Date(),
      });
      await db.doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        displayName: 'Stranger User',
        email: 'stranger@test.com',
        role: 'user',
        vendorVerified: false,
        createdAt: new Date(),
      });
    });
  });

  test('1.1: User CAN read their own profile', async () => {
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).get());
  });

  test('1.2: User CAN write/update their own profile (safe fields)', async () => {
    await assertSucceeds(
      ownerDb().doc(`users/${OWNER}`).update({ name: 'Updated Name' }),
    );
  });

  test('1.3: User CANNOT write to another user\'s profile (IDOR prevention)', async () => {
    await assertFails(
      strangerDb().doc(`users/${OWNER}`).update({ displayName: 'Hacked!' }),
    );
  });

  test('1.4: Unauthenticated user CANNOT read any user data', async () => {
    await assertFails(anonDb().doc(`users/${OWNER}`).get());
  });

  test('1.5: Unauthenticated user CANNOT write user data', async () => {
    await assertFails(
      anonDb().doc(`users/new-user`).set({ uid: 'new-user', displayName: 'Anon' }),
    );
  });

  test('1.6: User CAN create their own profile on signup', async () => {
    // V70 R3: the create rule requires isOwner(userId) — a caller can only
    // create the profile for THEIR OWN uid (the old payload used strangerDb()
    // against a foreign doc id, which is correctly denied). Clear this
    // describe's pre-seeded profile so the write below is a genuine CREATE
    // (fresh DB per test, then re-create as on signup).
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).delete();
    });
    await assertSucceeds(
      strangerDb().doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        name: 'New User',
      }),
    );
  });

  test('1.7: User CANNOT self-promote to admin on profile creation', async () => {
    const newUid = 'hacker-uid';
    await assertFails(
      strangerDb().doc(`users/${newUid}`).set({
        uid: newUid,
        displayName: 'Hacker',
        role: 'admin',
      }),
    );
  });

  test('1.8: User CANNOT self-promote to moderator on creation', async () => {
    const newUid = 'hacker-uid-2';
    await assertFails(
      strangerDb().doc(`users/${newUid}`).set({
        uid: newUid,
        displayName: 'Hacker',
        role: 'moderator',
      }),
    );
  });

  test('1.9: User CANNOT escalate role via update', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ role: 'admin' }),
    );
  });

  test('1.10: User CANNOT set vendorVerified on their profile', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ vendorVerified: true }),
    );
  });

  test('1.11: User CANNOT modify riskScore (server-maintained)', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).update({ riskScore: 10, riskLevel: 'low' });
    });
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ riskScore: 0, riskLevel: 'low' }),
    );
  });

  test('1.12: User CANNOT modify another user\'s riskScore', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).update({ riskScore: 50, riskLevel: 'medium' });
    });
    await assertFails(
      ownerDb().doc(`users/${STRANGER}`).update({ riskScore: 0 }),
    );
  });
});

describe('V50 User Scenarios — GDPR Self-Delete Path', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Owner User',
        email: 'owner@test.com',
        phone: '0100000000',
        photoURL: 'http://example.com/photo.jpg',
        role: 'user',
        vendorVerified: true,
        mfaEnrolledAt: new Date(),
        vendorBusinessName: 'Biz Name',
        vendorLocation: 'Cairo',
      });
    });
  });

  test('1.13: User CAN anonymize their account via GDPR delete path', async () => {
    // The self-delete must set exactly the right fields
    await assertSucceeds(
      ownerDb().doc(`users/${OWNER}`).update({
        deletedAt: new Date(),
        displayName: null,
        phone: null,
        photoURL: null,
        vendorVerified: false,
        role: null,
        adminRole: null,
        mfaEnrolledAt: null,
        vendorBusinessName: null,
        vendorLocation: null,
        // V70 R5: the rule now REQUIRES the canonical PII fields to be
        // null after self-delete (get(..., null) == null). This mirrors
        // the real client payload in src/lib/firebase/account-deletion.ts.
        name: null,
        email: null,
        avatar: null,
        governorate: null,
      }),
    );
  });

  test('1.14: User CANNOT partial-delete (must clear all required fields)', async () => {
    // V70 R3: the RULES-BUG-CANDIDATE was fixed — `deletedAt` (and the
    // other soft-delete markers) are now in touchesProtectedUserFields(),
    // so the ORDINARY owner self-update branch can no longer stamp
    // deletedAt on its own. The GDPR nulling is only reachable through the
    // isSelfDelete() branch, which enforces the full field set (1.13).
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({
        deletedAt: new Date(),
      }),
    );
  });

  test('1.15: User CANNOT set role to anything other than null on delete', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({
        deletedAt: new Date(),
        displayName: null,
        phone: null,
        photoURL: null,
        vendorVerified: false,
        role: 'admin', // Should be null!
        adminRole: null,
        mfaEnrolledAt: null,
      }),
    );
  });
});

// ============================================================================
//  SECTION 2: PRODUCT SCENARIOS (10 tests)
// ============================================================================

describe('V50 Product Scenarios — CRUD & Ownership', () => {
  const productId = 'prod-v50-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER,
        title: 'Fresh Tomatoes',
        description: 'Organic tomatoes from local farm',
        price: 50,
        currency: 'EGP',
        isFeatured: false,
        isPromoted: false,
        views: 100,
        likes: 5,
        likedBy: [STRANGER],
        comments: [],
        commentCount: 3,
        reviewsCount: 2,
        moderationStatus: 'approved',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });
  });

  test('2.1: Product creation is SERVER-ONLY (client always denied)', async () => {
    await assertFails(
      strangerDb().collection('products').add({
        ownerId: STRANGER,
        title: 'Fake Product',
        price: 10,
        isFeatured: false,
        isPromoted: false,
        views: 0,
        likes: 0,
        likedBy: [],
      }),
    );
  });

  test('2.2: Owner CAN update their own product (safe fields)', async () => {
    await assertSucceeds(
      ownerDb().doc(`products/${productId}`).update({
        title: 'Updated Tomatoes',
        description: 'Even better tomatoes',
      }),
    );
  });

  test('2.3: Owner CANNOT update protected fields (views, reviewsCount, etc.)', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ views: 999999 }),
    );
  });

  test('2.4: Stranger CANNOT update another user\'s product', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}`).update({ title: 'Hacked!' }),
    );
  });

  test('2.5: Stranger CANNOT reassign ownerId (theft prevention)', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ ownerId: STRANGER }),
    );
  });

  test('2.6: Owner CANNOT self-promote to featured', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ isFeatured: true }),
    );
  });

  test('2.7: Owner CAN delete their own product', async () => {
    await assertSucceeds(ownerDb().doc(`products/${productId}`).delete());
  });

  test('2.8: Stranger CANNOT delete another user\'s product', async () => {
    await assertFails(strangerDb().doc(`products/${productId}`).delete());
  });

  test('2.9: Views counter is immutable by anyone (server-aggregated)', async () => {
    await assertFails(adminMfaDb('admin').doc(`products/${productId}`).update({ views: 0 }));
  });

  test('2.10: commentCount is immutable by clients', async () => {
    await assertFails(ownerDb().doc(`products/${productId}`).update({ commentCount: 999 }));
  });
});

describe('V50 Product Scenarios — Moderation Gating', () => {
  const pendingId = 'prod-pending-v50';
  const rejectedId = 'prod-rejected-v50';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`products/${pendingId}`).set({
        ownerId: OWNER,
        title: 'Pending Product',
        moderationStatus: 'pending',
      });
      await db.doc(`products/${rejectedId}`).set({
        ownerId: OWNER,
        title: 'Rejected Product',
        moderationStatus: 'rejected',
      });
    });
  });

  test('2.11: Stranger CANNOT read pending product (moderation queue hidden)', async () => {
    await assertFails(strangerDb().doc(`products/${pendingId}`).get());
  });

  test('2.12: Owner CAN read their own pending product', async () => {
    await assertSucceeds(ownerDb().doc(`products/${pendingId}`).get());
  });

  test('2.13: Admin WITH MFA CAN read pending product', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`products/${pendingId}`).get());
  });

  test('2.14: Admin WITHOUT MFA CANNOT read pending product', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`products/${pendingId}`).get());
  });

  test('2.15: Stranger CANNOT read rejected product', async () => {
    await assertFails(strangerDb().doc(`products/${rejectedId}`).get());
  });
});

// ============================================================================
//  SECTION 3: VENDOR SCENARIOS (6 tests)
// ============================================================================

describe('V50 Vendor Scenarios — Reputation & Verification', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Vendor Owner',
        role: 'user',
        vendorVerified: true,
        vendorRating: 4.5,
        vendorReviewsCount: 100,
        vendorBusinessName: 'Farm Fresh',
        vendorLocation: 'Giza',
      });
      await db.doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        displayName: 'Other User',
        role: 'user',
        vendorVerified: false,
        vendorRating: 0,
        vendorReviewsCount: 0,
      });
    });
  });

  test('3.1: Vendor CAN read their own profile with reputation data', async () => {
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).get());
  });

  test('3.2: Vendor CANNOT self-set vendorVerified badge', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({ vendorVerified: false });
    });
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).update({ vendorVerified: true }),
    );
  });

  test('3.3: Vendor CANNOT inflate their own rating', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ vendorRating: 5.0 }),
    );
  });

  test('3.4: Vendor CANNOT inflate review count', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ vendorReviewsCount: 99999 }),
    );
  });

  test('3.5: Another user CANNOT modify vendor\'s reputation', async () => {
    await assertFails(
      strangerDb().doc(`users/${OWNER}`).update({ vendorRating: 1.0 }),
    );
  });

  test('3.6: Vendor CANNOT modify another vendor\'s verification status', async () => {
    await assertFails(
      ownerDb().doc(`users/${STRANGER}`).update({ vendorVerified: true }),
    );
  });
});

// ============================================================================
//  SECTION 4: ADMIN SCENARIOS - CRITICAL (14 tests)
// ============================================================================

describe('V50 Admin Scenarios — MFA Enforcement (CRITICAL)', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user', displayName: 'Target User' });
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
    });
  });

  test('4.1: Admin WITHOUT MFA CANNOT read user PII', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  test('4.2: Admin WITH MFA CAN read user PII', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  test('4.3: Admin WITHOUT MFA CANNOT delete products', async () => {
    const prodId = 'prod-admin-test';
    await seed(async (db) => {
      await db.doc(`products/${prodId}`).set({ ownerId: OWNER, title: 'Test' });
    });
    await assertFails(adminNoMfaDb('admin').doc(`products/${prodId}`).delete());
  });

  test('4.4: Admin WITH MFA CAN delete products', async () => {
    const prodId = 'prod-admin-test-2';
    await seed(async (db) => {
      await db.doc(`products/${prodId}`).set({ ownerId: OWNER, title: 'Test' });
    });
    await assertSucceeds(adminMfaDb('admin').doc(`products/${prodId}`).delete());
  });

  test('4.5: Moderator WITHOUT MFA CANNOT read user PII', async () => {
    await assertFails(adminNoMfaDb('moderator').doc(`users/${OWNER}`).get());
  });

  test('4.6: Moderator WITH MFA CAN read user PII (for triage)', async () => {
    await assertSucceeds(adminMfaDb('moderator').doc(`users/${OWNER}`).get());
  });

  test('4.7: Super_admin WITHOUT MFA CANNOT read user PII', async () => {
    await assertFails(adminNoMfaDb('super_admin').doc(`users/${OWNER}`).get());
  });

  test('4.8: Super_admin WITH MFA CAN read user PII', async () => {
    await assertSucceeds(adminMfaDb('super_admin').doc(`users/${OWNER}`).get());
  });
});

describe('V50 Admin Scenarios — Permission Boundaries', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`config/paymentSettings`).set({ vodafoneCashNumber: '010123456789' });
    });
  });

  test('4.9: Moderator CANNOT manage payment config (manage_payment_config required)', async () => {
    await assertFails(
      adminMfaDb('moderator').doc('config/paymentSettings').update({ vodafoneCashNumber: '0000000000' }),
    );
  });

  test('4.10: Regular Admin CANNOT manage payment config (super_admin only)', async () => {
    await assertFails(
      adminMfaDb('admin').doc('config/paymentSettings').update({ vodafoneCashNumber: '0000000000' }),
    );
  });

  test('4.11: Super_admin WITH MFA CAN manage payment config', async () => {
    // The /config write rule ends in recentMfaAuth() (V54 5-minute auth_time
    // window): adminRecentMfaDb stamps a fresh iat/auth_time on the mock
    // token, exactly like a real Firebase ID token (adminMfaDb's token
    // defaults auth_time to 0, which recentMfaAuth rejects).
    await assertSucceeds(
      adminRecentMfaDb('super_admin').doc('config/paymentSettings').update({ vodafoneCashNumber: '099999999999' }),
    );
  });

  test('4.12: Regular user CANNOT elevate to admin via direct write', async () => {
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).update({ role: 'admin' }),
    );
  });

  test('4.13: Admin WITHOUT MFA CANNOT manage roles (manage_admins requires MFA)', async () => {
    await assertFails(
      adminNoMfaDb('super_admin').doc(`users/${OWNER}`).update({ role: 'moderator' }),
    );
  });

  test('4.14: Revoked MFA admin CANNOT perform any admin action', async () => {
    await assertFails(revokedMfaDb('admin').doc(`users/${OWNER}`).get());
    await assertFails(revokedMfaDb('admin').doc(`products/prod-x`).delete());
  });
});

describe('V50 Admin Scenarios — Role-Specific Permissions', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`reports/report-1`).set({
        reporterId: OWNER,
        reason: 'spam',
        targetProductId: 'prod-1',
        status: 'open',
      });
    });
  });

  test('4.15: Moderator WITH MFA CAN read reports (review_report perm)', async () => {
    await assertSucceeds(adminMfaDb('moderator').doc('reports/report-1').get());
  });

  test('4.16: Moderator WITHOUT MFA CANNOT read reports', async () => {
    await assertFails(adminNoMfaDb('moderator').doc('reports/report-1').get());
  });

  test('4.17: Moderator CANNOT manage transport providers (no manage_transport perm)', async () => {
    await assertFails(
      adminMfaDb('moderator').collection('transport_providers').add({
        name: 'Rogue Transport',
        phone: '0100000000',
      }),
    );
  });

  test('4.18: Admin WITH MFA CAN manage transport providers', async () => {
    await assertSucceeds(
      adminMfaDb('admin').collection('transport_providers').add({
        name: 'Valid Transport',
        phone: '0111111111',
      }),
    );
  });
});

// ============================================================================
//  SECTION 5: PAYMENT SCENARIOS (6 tests)
// ============================================================================

describe('V50 Payment Scenarios — Transaction Security', () => {
  const txId = 'pi_v50_test_001';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`payment_transactions/${txId}`).set({
        uid: OWNER,
        amount: 10000,
        currency: 'EGP',
        status: 'succeeded',
        paymentMethod: 'vodafone_cash',
        transactionId: 'voda-tx-v50-1',
        createdAt: new Date(),
      });
    });
  });

  test('5.1: Transaction owner CAN read their own payment record', async () => {
    await assertSucceeds(ownerDb().doc(`payment_transactions/${txId}`).get());
  });

  test('5.2: Stranger CANNOT read another user\'s payment record', async () => {
    await assertFails(strangerDb().doc(`payment_transactions/${txId}`).get());
  });

  test('5.3: Client CANNOT create payment transactions (server-only ledger)', async () => {
    await assertFails(
      strangerDb().doc('payment_transactions/forged-tx').set({
        uid: STRANGER,
        amount: 1,
        currency: 'EGP',
        status: 'succeeded',
      }),
    );
  });

  test('5.4: Client CANNOT modify payment status (webhook-only)', async () => {
    await assertFails(
      ownerDb().doc(`payment_transactions/${txId}`).update({ status: 'refunded' }),
    );
  });

  test('5.5: Admin WITH MFA CAN read payment records (dispute resolution)', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`payment_transactions/${txId}`).get());
  });

  test('5.6: Admin WITHOUT MFA CANNOT read payment records', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`payment_transactions/${txId}`).get());
  });
});

describe('V50 Payment Scenarios — Promotion Requests', () => {
  const promoId = 'promo-v50-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`promotion_requests/${promoId}`).set({
        uid: OWNER,
        productId: 'prod-1',
        packageId: 'vip',
        amount: 10000,
        paymentMethod: 'vodafone_cash',
        transactionId: 'tx-v50-sensitive',
        status: 'pending',
      });
    });
  });

  test('5.7: Client CANNOT create promotion requests directly', async () => {
    await assertFails(
      strangerDb().collection('promotion_requests').add({
        uid: STRANGER,
        productId: 'prod-2',
        packageId: 'basic',
        amount: 5000,
        status: 'pending',
      }),
    );
  });

  test('5.8: User CANNOT approve their own promotion', async () => {
    await assertFails(
      ownerDb().doc(`promotion_requests/${promoId}`).update({ status: 'approved' }),
    );
  });

  test('5.9: User CANNOT cancel their own pending promotion request via client SDK', async () => {
    await assertFails(
      ownerDb().doc(`promotion_requests/${promoId}`).update({ status: 'cancelled' }),
    );
  });

  test('5.10: User CANNOT cancel already-approved promotion', async () => {
    await seed(async (db) => {
      await db.doc(`promotion_requests/${promoId}`).update({ status: 'approved' });
    });
    await assertFails(
      ownerDb().doc(`promotion_requests/${promoId}`).update({ status: 'cancelled' }),
    );
  });

  test('5.11: Stranger CANNOT read another user\'s promotion request', async () => {
    await assertFails(strangerDb().doc(`promotion_requests/${promoId}`).get());
  });

  test('5.12: Payment transaction locks are fully inaccessible', async () => {
    await seed(async (db) => {
      await db.doc('payment_transaction_locks/lock-v50').set({
        paymentMethod: 'vodafone_cash',
        transactionId: 'tx-1',
        createdAt: new Date(),
      });
    });
    await assertFails(strangerDb().doc('payment_transaction_locks/lock-v50').get());
    await assertFails(adminMfaDb('admin').doc('payment_transaction_locks/lock-v50').get());
  });
});

// ============================================================================
//  SECTION 6: DATA INTEGRITY (8 tests)
// ============================================================================

describe('V50 Data Integrity — Server-Maintained Fields', () => {
  const productId = 'prod-integrity-v50';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER,
        title: 'Integrity Test Product',
        price: 100,
        views: 500,
        likes: 50,
        likedBy: [STRANGER],
        commentCount: 25,
        reviewsCount: 10,
        moderationStatus: 'approved',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });
  });

  test('6.1: Client CANNOT write to views counter (server-aggregated)', async () => {
    await assertFails(ownerDb().doc(`products/${productId}`).update({ views: 0 }));
  });

  test('6.2: Client CANNOT write to reviewsCount', async () => {
    await assertFails(ownerDb().doc(`products/${productId}`).update({ reviewsCount: 99999 }));
  });

  test('6.3: Client CANNOT write to commentCount', async () => {
    await assertFails(ownerDb().doc(`products/${productId}`).update({ commentCount: 99999 }));
  });

  test('6.4: Client CANNOT modify createdAt timestamp', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ createdAt: new Date('2020-01-01') }),
    );
  });

  test('6.5: Client CANNOT modify updatedAt timestamp', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ updatedAt: new Date('2020-01-01') }),
    );
  });

  test('6.6: Client CANNOT modify moderationStatus', async () => {
    // V70 R3: assert a REAL transition (approved → rejected). Writing the
    // SAME value is a no-op diff (affectedKeys() omits unchanged keys), which
    // would sail through the protection list without exercising it.
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ moderationStatus: 'rejected' }),
    );
    // The only client path that may ever touch moderationStatus is the
    // FREE_TIER_MODE moderator branch (delete_product + the four moderation
    // fields, approved/rejected only) — the owner is never on it.
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ moderationStatus: 'pending' }),
    );
  });

  test('6.7: Even admin CANNOT modify views via client SDK', async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
    });
    await assertFails(adminMfaDb('admin').doc(`products/${productId}`).update({ views: 0 }));
  });

  test('6.8: Client CANNOT modify farmerRating (server-aggregated)', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).update({ farmerRating: 4.5 });
    });
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ farmerRating: 5.0 }),
    );
  });
});

describe('V50 Data Integrity — User Risk Score Protection', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        role: 'user',
        riskScore: 25,
        riskLevel: 'medium',
        riskScoredAt: new Date(),
      });
    });
  });

  test('6.9: User CANNOT modify their own riskScore', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ riskScore: 0 }));
  });

  test('6.10: User CANNOT modify their own riskLevel', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ riskLevel: 'low' }));
  });

  test('6.11: Another user CANNOT modify target\'s risk score', async () => {
    await assertFails(strangerDb().doc(`users/${OWNER}`).update({ riskScore: 100 }));
  });
});

describe('V50 Data Integrity — Engagement Fields Validation', () => {
  const productId = 'prod-engagement-v50';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER,
        title: 'Engagement Test',
        likes: 1,
        likedBy: [STRANGER],
      });
    });
  });

  test('6.12: User CAN like a product (well-formed engagement)', async () => {
    // V70 R3: the engagement branch only accepts a WELL-FORMED toggle — the
    // LIKING uid must be the one added/removed and likes must move by
    // exactly ±1 together with likedBy. The seeded likedBy is [STRANGER], so
    // the well-formed like here is OWNER adding themselves (a stranger
    // re-like would be a no-op toggle and denied — see edge #29).
    await assertSucceeds(
      ownerDb().doc(`products/${productId}`).update({
        likes: 2,
        likedBy: [STRANGER, OWNER],
      }),
    );
  });

  test('6.13: User CANNOT fake likes without adding their UID', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}`).update({
        likes: 999,
        likedBy: [STRANGER],
      }),
    );
  });

  test('6.14: User CANNOT inject paid fields during like operation', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}`).update({
        likes: 2,
        likedBy: [STRANGER, OWNER],
        isFeatured: true,
      }),
    );
  });
});

// ============================================================================
//  SECTION 7: EDGE CASES (8+ tests)
// ============================================================================

describe('V50 Edge Cases — Hidden Content Visibility', () => {
  const reviewId = 'hidden-review-v50';
  const commentId = 'hidden-comment-v50';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/prod-hidden/reviews/${reviewId}`).set({
        productId: 'prod-hidden',
        reviewerId: STRANGER,
        rating: 1,
        comment: 'Spam review',
        hidden: true, // Hidden by moderator
        hiddenBy: MODERATOR,
        hiddenAt: new Date(),
      });
      await db.doc(`products/prod-hidden/comments/${commentId}`).set({
        uid: STRANGER,
        body: 'Spam comment',
        hidden: true,
        hiddenBy: MODERATOR,
        hiddenAt: new Date(),
      });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
    });
  });

  test('7.1: Hidden product review is NOT readable by public', async () => {
    await assertFails(
      ownerDb().doc(`products/prod-hidden/reviews/${reviewId}`).get(),
    );
  });

  test('7.2: Hidden product review IS readable by reviewer (own content)', async () => {
    await assertSucceeds(
      strangerDb().doc(`products/prod-hidden/reviews/${reviewId}`).get(),
    );
  });

  test('7.3: Hidden product review IS readable by admin with MFA', async () => {
    await assertSucceeds(
      adminMfaDb('admin').doc(`products/prod-hidden/reviews/${reviewId}`).get(),
    );
  });

  test('7.4: Hidden comment is NOT readable by public', async () => {
    await assertFails(
      ownerDb().doc(`products/prod-hidden/comments/${commentId}`).get(),
    );
  });

  test('7.5: Hidden comment IS readable by author', async () => {
    await assertSucceeds(
      strangerDb().doc(`products/prod-hidden/comments/${commentId}`).get(),
    );
  });

  test('7.6: Hidden comment IS readable by moderator with MFA', async () => {
    await assertSucceeds(
      adminMfaDb('moderator').doc(`products/prod-hidden/comments/${commentId}`).get(),
    );
  });
});

describe('V50 Edge Cases — Server-Only Collections', () => {
  test('7.7: Rate limit counters are immutable by client', async () => {
    await seed(async (db) => {
      await db.doc(`rate_limits/${OWNER}`).set({ createProduct: { count: 5 } });
    });
    await assertFails(ownerDb().doc(`rate_limits/${OWNER}`).get());
    await assertFails(ownerDb().doc(`rate_limits/${OWNER}`).set({ createProduct: { count: 0 } }));
  });

  test('7.8: Rate limits are immutable even for admin with MFA', async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`rate_limits/${OWNER}`).set({ createProduct: { count: 5 } });
    });
    await assertFails(adminMfaDb('admin').doc(`rate_limits/${OWNER}`).get());
  });

  test('7.9: View shards are fully inaccessible', async () => {
    await seed(async (db) => {
      await db.doc(`products/prod-shards/view_shards/shard-1`).set({ count: 100 });
    });
    await assertFails(ownerDb().doc(`products/prod-shards/view_shards/shard-1`).get());
    await assertFails(strangerDb().doc(`products/prod-shards/view_shards/shard-1`).get());
  });

  test('7.10: Assets registry is fully client-inaccessible', async () => {
    await seed(async (db) => {
      await db.doc(`assets/asset-1`).set({
        type: 'image',
        publicId: 'test/image',
        ownerId: OWNER,
      });
    });
    await assertFails(ownerDb().doc(`assets/asset-1`).get());
    await assertFails(ownerDb().doc(`assets/asset-1`).set({ x: 1 }));
  });

  test('7.11: Config/legal is fully client-inaccessible (tax ID protection)', async () => {
    await seed(async (db) => {
      await db.doc('config/legal').set({
        companyName: 'Test Corp',
        taxId: 'TAX-123',
      });
    });
    await assertFails(anonDb().doc('config/legal').get());
    await assertFails(ownerDb().doc('config/legal').get());
    await assertFails(adminMfaDb('super_admin').doc('config/legal').get());
  });

  test('7.12: Verified transactions are server-only create', async () => {
    await assertFails(
      strangerDb().doc('verified_transactions/forged-tx').set({
        buyerId: STRANGER,
        productOwnerId: OWNER,
        productId: 'prod-1',
        status: 'active',
      }),
    );
  });

  test('7.13: Global quotas are fully inaccessible', async () => {
    await seed(async (db) => {
      await db.doc('global_quotas/daily_promotions').set({ count: 10, max: 50 });
    });
    await assertFails(strangerDb().doc('global_quotas/daily_promotions').get());
    await assertFails(adminMfaDb('admin').doc('global_quotas/daily_promotions').get());
  });

  test('7.14: Processed webhook events are fully inaccessible', async () => {
    await seed(async (db) => {
      await db.doc('processed_webhook_events/evt_123').set({
        id: 'evt_123',
        processedAt: new Date(),
      });
    });
    await assertFails(strangerDb().doc('processed_webhook_events/evt_123').get());
    await assertFails(adminMfaDb('super_admin').doc('processed_webhook_events/evt_123').get());
  });
});

describe('V50 Edge Cases — Deleted User Handling', () => {
  test('7.15: Deleted user document preserves deletion state', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Deleted User',
        deletedAt: new Date(), // Pre-seed as deleted
        role: null,
        phone: null,
        photoURL: null,
        vendorVerified: false,
      });
    });
    // Owner can still read their deleted profile
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).get());
    // But cannot "undelete" by setting role back
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ role: 'user', deletedAt: null }),
    );
  });
});

describe('V50 Edge Cases — Vendor Reviews Visibility', () => {
  const vendorReviewId = 'vendor-review-hidden-v50';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`vendor_reviews/${vendorReviewId}`).set({
        vendorId: OWNER,
        reviewerId: STRANGER,
        rating: 2,
        comment: 'Bad experience',
        hidden: true,
        hiddenBy: MODERATOR,
        hiddenAt: new Date(),
      });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
    });
  });

  test('7.16: Hidden vendor review is NOT readable by public', async () => {
    await assertFails(ownerDb().doc(`vendor_reviews/${vendorReviewId}`).get());
  });

  test('7.17: Hidden vendor review IS readable by reviewer', async () => {
    await assertSucceeds(strangerDb().doc(`vendor_reviews/${vendorReviewId}`).get());
  });

  test('7.18: Hidden vendor review IS readable by moderator with MFA', async () => {
    await assertSucceeds(adminMfaDb('moderator').doc(`vendor_reviews/${vendorReviewId}`).get());
  });
});

describe('V50 Edge Cases — Community Q&A Access Control', () => {
  const questionId = 'q-v50-1';
  const answerId = 'a-v50-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`community_questions/${questionId}`).set({
        authorId: OWNER,
        title: 'How to grow tomatoes?',
        body: 'Looking for tips...',
        category: 'farming',
        answersCount: 1,
      });
      await db.doc(`community_questions/${questionId}/answers/${answerId}`).set({
        authorId: STRANGER,
        body: 'Use good soil!',
      });
    });
  });

  test('7.19: Unauthenticated users CANNOT read community questions', async () => {
    await assertFails(anonDb().doc(`community_questions/${questionId}`).get());
  });

  test('7.20: Authenticated users CAN read community questions', async () => {
    await assertSucceeds(strangerDb().doc(`community_questions/${questionId}`).get());
  });

  test('7.21: Question author CAN update their question (limited fields)', async () => {
    await assertSucceeds(
      ownerDb().doc(`community_questions/${questionId}`).update({ title: 'Updated Question' }),
    );
  });

  test('7.22: Non-author CANNOT update someone else\'s question', async () => {
    await assertFails(
      strangerDb().doc(`community_questions/${questionId}`).update({ title: 'Hacked!' }),
    );
  });

  test('7.23: Author CAN delete question with no answers', async () => {
    await seed(async (db) => {
      await db.doc(`community_questions/q-empty`).set({
        authorId: OWNER,
        title: 'Empty Q',
        answersCount: 0,
      });
    });
    await assertSucceeds(ownerDb().doc('community_questions/q-empty').delete());
  });

  test('7.24: Author CANNOT delete question with existing answers', async () => {
    await assertFails(ownerDb().doc(`community_questions/${questionId}`).delete());
  });

  test('7.25: Answer author CAN delete their answer', async () => {
    await assertSucceeds(
      strangerDb().doc(`community_questions/${questionId}/answers/${answerId}`).delete(),
    );
  });

  test('7.26: Non-author CANNOT delete someone else\'s answer', async () => {
    await assertFails(
      ownerDb().doc(`community_questions/${questionId}/answers/${answerId}`).delete(),
    );
  });
});

describe('V50 Edge Cases — Notification Access Control', () => {
  const notifId = 'notif-v50-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`notifications/${notifId}`).set({
        uid: OWNER,
        type: 'new_like',
        title: 'Someone liked your product',
        body: 'Product X received a like',
        read: false,
        createdAt: new Date(),
      });
    });
  });

  test('7.27: Notification recipient CAN read their notification', async () => {
    await assertSucceeds(ownerDb().doc(`notifications/${notifId}`).get());
  });

  test('7.28: Non-recipient CANNOT read someone else\'s notification', async () => {
    await assertFails(strangerDb().doc(`notifications/${notifId}`).get());
  });

  test('7.29: Recipient CAN mark notification as read', async () => {
    await assertSucceeds(
      ownerDb().doc(`notifications/${notifId}`).update({ read: true }),
    );
  });

  test('7.30: Recipient CANNOT modify other notification fields', async () => {
    await assertFails(
      ownerDb().doc(`notifications/${notifId}`).update({ title: 'Hacked!' }),
    );
  });

  test('7.31: Client CANNOT create notifications (server-only)', async () => {
    await assertFails(
      ownerDb().collection('notifications').add({
        uid: OWNER,
        type: 'fake',
        title: 'Fake notif',
      }),
    );
  });
});

describe('V50 Edge Cases — AI Usage & Captcha Logs', () => {
  test('7.32: AI usage logs are super_admin-only (read_audit_logs perm)', async () => {
    await seed(async (db) => {
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`ai_usage/usage-1`).set({
        uid: OWNER,
        category: 'product_description',
        promptTokens: 100,
        outputTokens: 200,
        cost: 0.001,
        ts: new Date(),
      });
    });
    // Super_admin with MFA can read
    await assertSucceeds(adminMfaDb('super_admin').doc('ai_usage/usage-1').get());
    // Regular admin cannot (no read_audit_logs perm)
    await assertFails(adminMfaDb('admin').doc('ai_usage/usage-1').get());
  });

  test('7.33: Client CANNOT write AI usage logs', async () => {
    await assertFails(
      strangerDb().doc('ai_usage/fake').set({
        uid: STRANGER,
        category: 'test',
        promptTokens: 0,
        outputTokens: 0,
        cost: 0,
        ts: new Date(),
      }),
    );
  });

  test('7.34: Captcha verifications are fully inaccessible', async () => {
    await seed(async (db) => {
      await db.doc('captcha_verifications/cap-1').set({
        token: 'test-token',
        success: true,
        ts: new Date(),
      });
    });
    await assertFails(strangerDb().doc('captcha_verifications/cap-1').get());
    await assertFails(adminMfaDb('admin').doc('captcha_verifications/cap-1').get());
  });

  test('7.35: MFA challenges are fully inaccessible', async () => {
    await seed(async (db) => {
      await db.doc('auth_mfa_challenges/challenge-1').set({
        uid: OWNER,
        sessionId: 'session-1',
      });
    });
    await assertFails(ownerDb().doc('auth_mfa_challenges/challenge-1').get());
    await assertFails(adminMfaDb('super_admin').doc('auth_mfa_challenges/challenge-1').get());
  });
});

describe('V50 Edge Cases — Consent Records', () => {
  test('7.36: User CAN read their own consent records', async () => {
    await seed(async (db) => {
      await db.doc(`user_consents/${OWNER}`).set({
        privacyVersion: '1.0',
        privacyAction: 'accepted',
        privacyAt: new Date(),
        termsVersion: '1.0',
        termsAction: 'accepted',
        termsAt: new Date(),
      });
    });
    await assertSucceeds(ownerDb().doc(`user_consents/${OWNER}`).get());
  });

  test('7.37: User CANNOT read another user\'s consent records', async () => {
    await seed(async (db) => {
      await db.doc(`user_consents/${STRANGER}`).set({
        privacyVersion: '1.0',
        privacyAction: 'accepted',
        privacyAt: new Date(),
      });
    });
    await assertFails(ownerDb().doc(`user_consents/${STRANGER}`).get());
  });

  test('7.38: Admin CANNOT read user consent via client SDK', async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`user_consents/${OWNER}`).set({
        privacyVersion: '1.0',
        privacyAction: 'accepted',
        privacyAt: new Date(),
      });
    });
    await assertFails(adminMfaDb('admin').doc(`user_consents/${OWNER}`).get());
  });

  test('7.39: Client CANNOT write consent records', async () => {
    await assertFails(
      ownerDb().doc(`user_consents/${OWNER}`).set({
        privacyVersion: '2.0',
        privacyAction: 'accepted',
        privacyAt: new Date(),
      }),
    );
  });
});

describe('V50 Edge Cases — Push Tokens', () => {
  test('7.40: User CAN read their own push tokens', async () => {
    await seed(async (db) => {
      await db.doc(`push_tokens/${OWNER}`).set({
        tokens: ['fcm-token-1'],
        updatedAt: new Date(),
      });
    });
    await assertSucceeds(ownerDb().doc(`push_tokens/${OWNER}`).get());
  });

  test('7.41: User CANNOT read another user\'s push tokens', async () => {
    await seed(async (db) => {
      await db.doc(`push_tokens/${STRANGER}`).set({
        tokens: ['fcm-token-2'],
        updatedAt: new Date(),
      });
    });
    await assertFails(ownerDb().doc(`push_tokens/${STRANGER}`).get());
  });

  test('7.42: Client CANNOT write push tokens (server-only)', async () => {
    await assertFails(
      ownerDb().doc(`push_tokens/${OWNER}`).set({
        tokens: ['rogue-token'],
        updatedAt: new Date(),
      }),
    );
  });
});

describe('V50 Edge Cases — Vendor Verifications', () => {
  test('7.43: User CAN read their own vendor verification', async () => {
    await seed(async (db) => {
      await db.doc(`vendor_verifications/ver-1`).set({
        userId: OWNER,
        status: 'pending',
        idImageUrl: 'https://example.com/id.jpg',
        selfieUrl: 'https://example.com/selfie.jpg',
      });
    });
    await assertSucceeds(ownerDb().doc('vendor_verifications/ver-1').get());
  });

  test('7.44: User CANNOT read another user\'s vendor verification (PII)', async () => {
    await seed(async (db) => {
      await db.doc(`vendor_verifications/ver-2`).set({
        userId: STRANGER,
        status: 'approved',
        idImageUrl: 'https://example.com/id2.jpg',
      });
    });
    await assertFails(ownerDb().doc('vendor_verifications/ver-2').get());
  });

  test('7.45: Client CANNOT create vendor verification (server-only)', async () => {
    await assertFails(
      ownerDb().collection('vendor_verifications').add({
        userId: OWNER,
        status: 'pending',
        idImageUrl: 'https://example.com/id.jpg',
      }),
    );
  });

  test('7.46: Admin WITH MFA CAN read vendor verifications (for review)', async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`vendor_verifications/ver-3`).set({
        userId: STRANGER,
        status: 'pending',
      });
    });
    await assertSucceeds(adminMfaDb('admin').doc('vendor_verifications/ver-3').get());
  });
});
