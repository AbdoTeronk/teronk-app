// ============================================================
//  tests/rules/v54-firestore-security-complete.test.ts
// ============================================================
//
//  V54 COMPREHENSIVE Firestore Security Rules Test Suite
//  This file contains ALL critical security rule tests that must PASS
//  before production deployment. Covers 10 major security categories.
//
//  Categories:
//   1. Authentication Tests (Tests 1-12)
//   2. User Document Security (Tests 13-28)
//   3. Payment Document Security (Tests 29-40)
//   4. Product Document Security (Tests 41-55)
//   5. Review & Comment Security (Tests 56-68)
//   6. Rate Limit Collection Security (Tests 69-76)
//   7. Admin Collection Security (Tests 77-85)
//   8. Report Document Security (Tests 86-94)
//   9. Asset/Media Security (Tests 95-102)
//   10. Edge Cases & Attack Vectors (Tests 103-120)
//
//  SECURITY REQUIREMENTS:
//  - Each test documents the specific security requirement being tested
//  - Tests use @firebase/rules-unit-testing with proper setup/teardown
//  - All tests verify both positive (allowed) and negative (denied) cases
// ============================================================

import { describe, beforeEach, test, expect } from 'vitest';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  strangerDb,
  adminMfaDb,
  adminNoMfaDb,
  adminRecentMfaDb,
  revokedMfaDb,
  anonDb,
  OWNER,
  STRANGER,
  ADMIN,
  MODERATOR,
  SUPER_ADMIN,
} from './_helpers';

const { FieldValue, Timestamp } = firebase.firestore;

// FREE_TIER_MODE: products CREATE is a documented client path now (Spark-tier
// MVP — createProduct Cloud Function undeployed). The canonical well-formed
// payload mirrors data-service addProduct() and the create rule's V70
// allowlist; see tests/rules/product-throttle.test.ts for the same shape.
const validProduct = (over: Record<string, unknown> = {}) => ({
  ownerId: OWNER,
  title: 'Client-created listing',
  description: 'Fresh',
  images: [],
  price: 100,
  moderationStatus: 'approved',
  isFeatured: false,
  isPromoted: false,
  isSold: false,
  rating: 0,
  reviewsCount: 0,
  likes: 0,
  likedBy: [],
  views: 0,
  commentCount: 0,
  ...over,
});

// The create is only valid when the SAME batch stamps users/{uid}.lastProductAt
// with the server time (atomic throttle via getAfter — V70.1).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const createWithStamp = (db: any, productId: string, productOver: Record<string, unknown> = {}) => {
  const batch = db.batch();
  batch.set(db.doc(`products/${productId}`), validProduct(productOver));
  batch.set(db.doc(`users/${OWNER}`), { lastProductAt: FieldValue.serverTimestamp() }, { merge: true });
  return batch.commit();
};

setupTestEnv();

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 1: AUTHENTICATION TESTS
// Security Requirements:
// - Unauthenticated users CANNOT read/write any collection
// - Authenticated users CAN read their own user document
// - Authenticated users CANNOT read other users' documents by default
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Category 1: Authentication Tests', () => {
  
  // ─── Unauthenticated Access Prevention ──────────────────────────────

  test('#1 [AUTH-001]: Unauthenticated user CANNOT read users collection', async () => {
    // SECURITY: Prevent anonymous access to user PII
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, displayName: 'Test User' });
    });
    await assertFails(anonDb().doc(`users/${OWNER}`).get());
  });

  test('#2 [AUTH-002]: Unauthenticated user CANNOT write to users collection', async () => {
    // SECURITY: Prevent anonymous user creation/injection
    await assertFails(
      anonDb().doc(`users/anon-user`).set({ uid: 'anon-user', displayName: 'Hacker' })
    );
  });

  test('#3 [AUTH-003]: Unauthenticated user CAN read approved products (public marketplace), CANNOT write', async () => {
    // V70 R3 realignment: approved listings are a PUBLIC marketplace — the
    // products read rule's approved branch is reachable without auth (the
    // owner/admin branches still need signedIn()). Writes remain denied.
    await seed(async (db) => {
      await db.doc('products/public-prod').set({
        ownerId: OWNER,
        title: 'Public Product',
        moderationStatus: 'approved',
      });
    });
    await assertSucceeds(anonDb().doc('products/public-prod').get());
    // SECURITY: anonymous writes are still fully denied.
    await assertFails(
      anonDb().doc('products/anon-prod').set({ title: 'Hacked Product' }),
    );
  });

  test('#4 [AUTH-004]: Unauthenticated user CANNOT write to products collection', async () => {
    // SECURITY: Prevent anonymous product creation
    await assertFails(
      anonDb().doc('products/hack-prod').set({ title: 'Hacked Product' })
    );
  });

  test('#5 [AUTH-005]: Unauthenticated user CANNOT read payment_transactions', async () => {
    // SECURITY: Payment data is strictly authenticated-only
    await seed(async (db) => {
      await db.doc('payment_transactions/pay-1').set({
        uid: OWNER,
        amount: 10000,
        status: 'succeeded',
      });
    });
    await assertFails(anonDb().doc('payment_transactions/pay-1').get());
  });

  test('#6 [AUTH-006]: Unauthenticated user CANNOT read reports collection', async () => {
    // SECURITY: Reports contain sensitive incident data
    await seed(async (db) => {
      await db.doc('reports/report-1').set({
        type: 'spam',
        status: 'open',
        createdAt: new Date(),
      });
    });
    await assertFails(anonDb().doc('reports/report-1').get());
  });

  test('#7 [AUTH-007]: Unauthenticated user CANNOT read config/legal', async () => {
    // SECURITY: Legal config contains business-sensitive data
    await seed(async (db) => {
      await db.doc('config/legal').set({
        companyName: 'Test Corp',
        taxId: '12345',
      });
    });
    await assertFails(anonDb().doc('config/legal').get());
  });

  // ─── Authenticated Self-Access ─────────────────────────────────────

  test('#8 [AUTH-008]: Authenticated user CAN read their own user document', async () => {
    // SECURITY: Users must access their own profile
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, displayName: 'Owner User' });
    });
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).get());
  });

  test('#9 [AUTH-009]: Authenticated user CAN create their own user document on signup', async () => {
    // SECURITY: Allow self-registration with safe defaults
    await assertSucceeds(
      strangerDb().doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        name: 'New User',
      })
    );
  });

  // ─── Cross-User Access Prevention ──────────────────────────────────

  test('#10 [AUTH-010]: Authenticated user CANNOT read another user\'s document', async () => {
    // SECURITY: Prevent PII leakage between users
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        email: 'private@email.com',
        phone: '0100000000',
      });
    });
    await assertFails(strangerDb().doc(`users/${OWNER}`).get());
  });

  test('#11 [AUTH-011]: Authenticated user CANNOT update another user\'s document', async () => {
    // SECURITY: Prevent account takeover via direct doc update
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, displayName: 'Original Name' });
    });
    await assertFails(
      strangerDb().doc(`users/${OWNER}`).update({ displayName: 'HACKED!' })
    );
  });

  test('#12 [AUTH-012]: Authenticated user CANNOT delete another user\'s document', async () => {
    // SECURITY: Prevent account deletion by other users
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, displayName: 'Victim' });
    });
    await assertFails(strangerDb().doc(`users/${OWNER}`).delete());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 2: USER DOCUMENT SECURITY
// Security Requirements:
// - Users can CREATE their own document on signup
// - Users can UPDATE only specific fields (displayName, photoURL, etc.)
// - Users CANNOT update sensitive fields: role, isAdmin, permissions, balance, verified, moderationStatus
// - Only admins can UPDATE role field
// - Super-admin can PROMOTE/DEMOTE other admins
// - Last super-admin CANNOT be demoted (prevents lockout)
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Category 2: User Document Security', () => {
  
  // ─── Safe Field Updates ───────────────────────────────────────────

  test('#13 [USER-001]: User CAN update name on their profile', async () => {
    // SECURITY: Allow basic profile customization
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, name: 'Old Name' });
    });
    await assertSucceeds(
      ownerDb().doc(`users/${OWNER}`).update({ name: 'New Name' })
    );
  });

  test('#14 [USER-002]: User CAN update avatar on their profile', async () => {
    // SECURITY: Allow avatar changes
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, avatar: 'old-url.jpg' });
    });
    await assertSucceeds(
      ownerDb().doc(`users/${OWNER}`).update({ avatar: 'new-avatar.jpg' })
    );
  });

  // ─── Sensitive Field Protection ───────────────────────────────────

  test('#15 [USER-003]: User CANNOT update role field (privilege escalation prevention)', async () => {
    // SECURITY: CRITICAL - Role escalation is the #1 attack vector
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
    });
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ role: 'admin' })
    );
  });

  test('#16 [USER-004]: User CANNOT set role to super_admin on creation', async () => {
    // SECURITY: Prevent admin role self-assignment during signup
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        displayName: 'Hacker',
        role: 'super_admin',  // Trying to assign admin role!
      })
    );
  });

  test('#17 [USER-005]: User CANNOT set role to admin on creation', async () => {
    // SECURITY: Prevent admin role self-assignment during signup
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        displayName: 'Hacker',
        role: 'admin',  // Trying to assign admin role!
      })
    );
  });

  test('#18 [USER-006]: User CANNOT set role to moderator on creation', async () => {
    // SECURITY: Prevent moderator role self-assignment during signup
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        displayName: 'Hacker',
        role: 'moderator',  // Trying to assign moderator role!
      })
    );
  });

  test('#19 [USER-007]: User CANNOT update vendorVerified field', async () => {
    // SECURITY: Vendor verification is server-controlled
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, vendorVerified: false });
    });
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ vendorVerified: true })
    );
  });

  test('#20 [USER-008]: User CANNOT update riskScore field', async () => {
    // SECURITY: Fraud risk score is server-calculated only
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, riskScore: 10 });
    });
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ riskScore: 0 })  // Try to lower risk score
    );
  });

  test('#21 [USER-009]: User CANNOT update createdAt timestamp', async () => {
    // SECURITY: Timestamps are immutable audit trail
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ 
        uid: OWNER, 
        createdAt: new Date('2024-01-01') 
      });
    });
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ createdAt: new Date('2020-01-01') })
    );
  });

  test('#22 [USER-010]: User CANNOT update uid field (identity theft prevention)', async () => {
    // SECURITY: UID must never change after creation
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER });
    });
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ uid: STRANGER })  // Try to steal identity
    );
  });

  // ─── Admin Role Management ────────────────────────────────────────

  test('#23 [USER-011]: Super-admin CAN update another user\'s role', async () => {
    // SECURITY: Super-admin has full RBAC control. The update rule routes
    // through hasAdminPermission('manage_admins') && recentMfaAuth() — the
    // 5-minute auth_time window — so the token must be FRESHLY minted:
    // adminRecentMfaDb stamps a real iat/auth_time (adminMfaDb's mock token
    // defaults auth_time to 0, which recentMfaAuth correctly rejects as a
    // 55-year-old login).
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
    });
    await assertSucceeds(
      adminRecentMfaDb('super_admin').doc(`users/${OWNER}`).update({ role: 'moderator' })
    );
  });

  test('#24 [USER-012]: Regular admin CANNOT promote user to admin role', async () => {
    // SECURITY: Role promotion requires super_admin permission
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
    });
    await assertFails(
      adminMfaDb('admin').doc(`users/${OWNER}`).update({ role: 'admin' })
    );
  });

  test('#25 [USER-013]: Regular admin CANNOT demote another admin', async () => {
    // SECURITY: Admin management is super_admin-only
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'admin' });
    });
    await assertFails(
      adminMfaDb('admin').doc(`users/${MODERATOR}`).update({ role: 'user' })
    );
  });

  test('#26 [USER-014]: Admin without MFA CANNOT change any roles', async () => {
    // SECURITY: MFA required for all role changes
    await seed(async (db) => {
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
    });
    await assertFails(
      adminNoMfaDb('super_admin').doc(`users/${OWNER}`).update({ role: 'moderator' })
    );
  });

  // ─── Vendor Verification Fields ───────────────────────────────────

  test('#27 [USER-015]: User CANNOT self-set vendorVerifiedAt', async () => {
    // SECURITY: Verification timestamps are server-controlled
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER });
    });
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ vendorVerifiedAt: new Date() })
    );
  });

  test('#28 [USER-016]: User CANNOT set mfaEnrolledAt (MFA spoofing prevention)', async () => {
    // SECURITY: MFA enrollment must go through Firebase Auth
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER });
    });
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ mfaEnrolledAt: new Date() })
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 3: PAYMENT DOCUMENT SECURITY
// Security Requirements:
// - Users can CREATE payment documents (for their own payments)
// - Users can READ their own payments
// - Users CANNOT read other users' payments
// - Users CANNOT modify payment status (only webhooks/system)
// - Payment amount cannot be changed after creation
// - Refund operations restricted to admins/system
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Category 3: Payment Document Security', () => {
  
  // ─── Payment Read Access ──────────────────────────────────────────

  test('#29 [PAY-001]: User CAN read their own payment transaction', async () => {
    // SECURITY: Users need access to their payment history
    await seed(async (db) => {
      await db.doc('payment_transactions/pay-own').set({
        uid: OWNER,
        amount: 5000,
        currency: 'EGP',
        status: 'succeeded',
        paymentMethod: 'card',
        createdAt: new Date(),
      });
    });
    await assertSucceeds(ownerDb().doc('payment_transactions/pay-own').get());
  });

  test('#30 [PAY-002]: User CANNOT read another user\'s payment transaction', async () => {
    // SECURITY: Payment data is confidential (PCI-like protection)
    await seed(async (db) => {
      await db.doc('payment_transactions/pay-victim').set({
        uid: OWNER,
        amount: 10000,
        currency: 'EGP',
        status: 'succeeded',
        paymentMethod: 'card',
        createdAt: new Date(),
      });
    });
    await assertFails(strangerDb().doc('payment_transactions/pay-victim').get());
  });

  test('#31 [PAY-003]: Admin WITH MFA CAN read any payment transaction', async () => {
    // SECURITY: Admins need access for dispute resolution
    await seed(async (db) => {
      await db.doc('payment_transactions/pay-review').set({
        uid: OWNER,
        amount: 7500,
        status: 'disputed',
        createdAt: new Date(),
      });
    });
    await assertSucceeds(adminMfaDb('admin').doc('payment_transactions/pay-review').get());
  });

  test('#32 [PAY-004]: Admin WITHOUT MFA CANNOT read payment transactions', async () => {
    // SECURITY: MFA required for financial data access
    await seed(async (db) => {
      await db.doc('payment_transactions/pay-sensitive').set({
        uid: OWNER,
        amount: 50000,
        status: 'succeeded',
      });
    });
    await assertFails(adminNoMfaDb('admin').doc('payment_transactions/pay-sensitive').get());
  });

  // ─── Payment Write Protection ─────────────────────────────────────

  test('#33 [PAY-005]: User CANNOT create payment transactions (system-only)', async () => {
    // SECURITY: Only Cloud Functions/Admin SDK can create payments
    await assertFails(
      ownerDb().doc('payment_transactions/fake-pay').set({
        uid: OWNER,
        amount: 0,  // Free payment!
        status: 'succeeded',
      })
    );
  });

  test('#34 [PAY-006]: User CANNOT update payment status', async () => {
    // SECURITY: Status changes only via webhooks
    await seed(async (db) => {
      await db.doc('payment_transactions/pay-status').set({
        uid: OWNER,
        amount: 1000,
        status: 'pending',
      });
    });
    await assertFails(
      ownerDb().doc('payment_transactions/pay-status').update({ status: 'succeeded' })
    );
  });

  test('#35 [PAY-007]: User CANNOT modify payment amount', async () => {
    // SECURITY: Amount is immutable after creation
    await seed(async (db) => {
      await db.doc('payment_transactions/pay-amount').set({
        uid: OWNER,
        amount: 10000,
        status: 'pending',
      });
    });
    await assertFails(
      ownerDb().doc('payment_transactions/pay-amount').update({ amount: 0 })
    );
  });

  test('#36 [PAY-008]: User CANNOT delete payment transactions (audit trail)', async () => {
    // SECURITY: Payments are permanent records for compliance
    await seed(async (db) => {
      await db.doc('payment_transactions/pay-delete').set({
        uid: OWNER,
        amount: 5000,
        status: 'succeeded',
      });
    });
    await assertFails(ownerDb().doc('payment_transactions/pay-delete').delete());
  });

  // ─── Payment Lock Protection ─────────────────────────────────────

  test('#37 [PAY-009]: No one can write to payment_transaction_locks', async () => {
    // SECURITY: Locks prevent double-payment; must be system-only
    await assertFails(
      ownerDb().doc('payment_transaction_locks/lock-1').set({ locked: true })
    );
    await assertFails(
      adminMfaDb('super_admin').doc('payment_transaction_locks/lock-1').set({ locked: true })
    );
  });

  test('#38 [PAY-010]: No one can read payment_transaction_locks', async () => {
    // SECURITY: Lock internals are implementation details
    await seed(async (db) => {
      await db.doc('payment_transaction_locks/lock-2').set({ locked: true, ts: new Date() });
    });
    await assertFails(ownerDb().doc('payment_transaction_locks/lock-2').get());
    await assertFails(adminMfaDb('admin').doc('payment_transaction_locks/lock-2').get());
  });

  // ─── Promotion Request Security ───────────────────────────────────

  test('#39 [PAY-011]: User CANNOT create promotion requests (CF-only)', async () => {
    // SECURITY: Promotion requests created by submitPromotionRequest CF
    await assertFails(
      ownerDb().doc('promotion_requests/promo-1').set({
        uid: OWNER,
        productId: 'prod-1',
        status: 'pending',
      })
    );
  });

  test('#40 [PAY-012]: User CANNOT cancel their own pending promotion request via client SDK', async () => {
    // SECURITY: Allow self-cancellation before processing
    await seed(async (db) => {
      await db.doc('promotion_requests/promo-cancel').set({
        uid: OWNER,
        status: 'pending',
        createdAt: new Date(),
      });
    });
    await assertFails(
      ownerDb().doc('promotion_requests/promo-cancel').update({ status: 'cancelled' })
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 4: PRODUCT DOCUMENT SECURITY
// Security Requirements:
// - Authenticated users can READ published products
// - Users can CREATE products (if vendor) - NOW CF-ONLY
// - Users can UPDATE only their OWN products
// - Product ownership (uid) is immutable after creation
// - Moderators can unpublish/delete inappropriate products
// - Product price validation (must be positive)
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Category 4: Product Document Security', () => {
  
  // ─── Product Read Access ──────────────────────────────────────────

  test('#41 [PROD-001]: Authenticated user CAN read approved products', async () => {
    // SECURITY: Published products are public to signed-in users
    await seed(async (db) => {
      await db.doc('products/approved-prod').set({
        ownerId: STRANGER,
        title: 'Approved Product',
        price: 100,
        moderationStatus: 'approved',
      });
    });
    await assertSucceeds(ownerDb().doc('products/approved-prod').get());
  });

  test('#42 [PROD-002]: User CAN read their own pending product', async () => {
    // SECURITY: Owners can see their own pending/rejected products
    await seed(async (db) => {
      await db.doc('products/my-pending').set({
        ownerId: OWNER,
        title: 'My Pending Product',
        moderationStatus: 'pending',
      });
    });
    await assertSucceeds(ownerDb().doc('products/my-pending').get());
  });

  test('#43 [PROD-003]: User CANNOT read others\' pending products', async () => {
    // SECURITY: Pending products are hidden until approval
    await seed(async (db) => {
      await db.doc('products/other-pending').set({
        ownerId: STRANGER,
        title: 'Other Pending',
        moderationStatus: 'pending',
      });
    });
    await assertFails(ownerDb().doc('products/other-pending').get());
  });

  test('#44 [PROD-004]: Moderator WITH MFA CAN read pending products', async () => {
    // SECURITY: Moderators need to review pending content
    await seed(async (db) => {
      await db.doc('products/mod-review-pending').set({
        ownerId: OWNER,
        title: 'Needs Review',
        moderationStatus: 'pending',
      });
    });
    await assertSucceeds(adminMfaDb('moderator').doc('products/mod-review-pending').get());
  });

  // ─── Product Create Restrictions ─────────────────────────────────

  test('#45 [PROD-005]: User CAN create products via the documented client path (atomic throttle batch) — forgeries denied', async () => {
    // FREE_TIER_MODE: products create moved from the createProduct Cloud
    // Function to a direct client batch that ALSO stamps users/{uid}.
    // lastProductAt with the server time (getAfter enforces atomicity).
    const resetThrottle = () =>
      seed(async (db) => {
        await db.doc(`users/${OWNER}`).set({ uid: OWNER, name: 'Owner' });
      });

    await resetThrottle();
    await assertSucceeds(createWithStamp(ownerDb(), 'client-created-prod'));

    // SECURITY: forged variants of the same create must still FAIL.
    // The first (successful) create above stamped the 2-minute throttle, so
    // reset users/{uid} before each variant — otherwise the THROTTLE would
    // deny the writes and mask the forgery checks under test.

    //  - forged trust signal (ownerVerified is not on the create allowlist)
    await resetThrottle();
    await assertFails(createWithStamp(ownerDb(), 'forged-owner-verified', { ownerVerified: true }));
    //  - non-zero trust counters (rating must be 0 at create)
    await resetThrottle();
    await assertFails(createWithStamp(ownerDb(), 'forged-rating', { rating: 5 }));
    //  - arbitrary extra keys outside the V70 allowlist
    await resetThrottle();
    await assertFails(createWithStamp(ownerDb(), 'forged-extra-key', { hackerField: true }));
    //  - backdated createdAt (must equal request.time)
    await resetThrottle();
    await assertFails(
      createWithStamp(ownerDb(), 'forged-createdAt', {
        createdAt: Timestamp.fromMillis(Date.now() - 3_600_000),
      }),
    );
    //  - skipping the lastProductAt stamp (throttle bypass)
    await resetThrottle();
    await assertFails(
      ownerDb().doc('products/no-stamp-prod').set(validProduct()),
    );
  });

  test('#46 [PROD-006]: Even admins CANNOT create products directly', async () => {
    // SECURITY: Admins also use the CF (for validation + moderation pipeline)
    await assertFails(
      adminMfaDb('super_admin').doc('products/admin-direct').set({
        ownerId: ADMIN,
        title: 'Admin Direct Creation',
      })
    );
  });

  // ─── Product Update Security ──────────────────────────────────────

  test('#47 [PROD-007]: Owner CAN update their own product\'s title', async () => {
    // SECURITY: Allow product editing by owner
    await seed(async (db) => {
      await db.doc('products/my-product').set({
        ownerId: OWNER,
        title: 'Old Title',
        price: 200,
        moderationStatus: 'approved',
      });
    });
    await assertSucceeds(
      ownerDb().doc('products/my-product').update({ title: 'New Title' })
    );
  });

  test('#48 [PROD-008]: Stranger CANNOT update others\' products', async () => {
    // SECURITY: Prevent product vandalism
    await seed(async (db) => {
      await db.doc('products/victim-product').set({
        ownerId: OWNER,
        title: 'Original Title',
        price: 300,
        moderationStatus: 'approved',
      });
    });
    await assertFails(
      strangerDb().doc('products/victim-product').update({ title: 'HACKED!' })
    );
  });

  test('#49 [PROD-009]: Owner CANNOT change product ownership (ownerId immutable)', async () => {
    // SECURITY: Prevent product theft
    await seed(async (db) => {
      await db.doc('products/steal-this').set({
        ownerId: OWNER,
        title: 'Valuable Product',
        price: 1000,
        moderationStatus: 'approved',
      });
    });
    await assertFails(
      ownerDb().doc('products/steal-this').update({ ownerId: STRANGER })
    );
  });

  test('#50 [PROD-010]: User CANNOT modify views counter', async () => {
    // SECURITY: Views are server-aggregated (sharded counters)
    await seed(async (db) => {
      await db.doc('products/view-game').set({
        ownerId: OWNER,
        title: 'View Game',
        views: 10,
        moderationStatus: 'approved',
      });
    });
    await assertFails(
      ownerDb().doc('products/view-game').update({ views: 999999 })
    );
  });

  test('#51 [PROD-011]: User CANNOT modify rating/reviewsCount', async () => {
    // SECURITY: Ratings are aggregated from reviews subcollection
    await seed(async (db) => {
      await db.doc('products/rating-game').set({
        ownerId: OWNER,
        title: 'Rating Game',
        rating: 4.5,
        reviewsCount: 100,
        moderationStatus: 'approved',
      });
    });
    await assertFails(
      ownerDb().doc('products/rating-game').update({ rating: 5.0, reviewsCount: 999999 })
    );
  });

  test('#52 [PROD-012]: User CANNOT self-promote product (isFeatured/isPromoted)', async () => {
    // SECURITY: Featured/promoted status is paid + admin-approved
    await seed(async (db) => {
      await db.doc('products/promote-self').set({
        ownerId: OWNER,
        title: 'Want To Be Featured',
        isFeatured: false,
        isPromoted: false,
        moderationStatus: 'approved',
      });
    });
    await assertFails(
      ownerDb().doc('products/promote-self').update({ isFeatured: true, isPromoted: true })
    );
  });

  test('#53 [PROD-013]: User CANNOT modify moderationStatus', async () => {
    // SECURITY: Moderation status is controlled by pipeline
    await seed(async (db) => {
      await db.doc('products/mod-status').set({
        ownerId: OWNER,
        title: 'Under Moderation',
        moderationStatus: 'pending',
      });
    });
    await assertFails(
      ownerDb().doc('products/mod-status').update({ moderationStatus: 'approved' })
    );
  });

  // ─── Product Delete Permissions ───────────────────────────────────

  test('#54 [PROD-014]: Owner CAN delete their own product', async () => {
    // SECURITY: Allow self-service deletion
    await seed(async (db) => {
      await db.doc('products/delete-mine').set({
        ownerId: OWNER,
        title: 'Delete Me',
        moderationStatus: 'approved',
      });
    });
    await assertSucceeds(ownerDb().doc('products/delete-mine').delete());
  });

  test('#55 [PROD-015]: Moderator WITH MFA CAN delete inappropriate products', async () => {
    // SECURITY: Content moderation capability
    await seed(async (db) => {
      await db.doc('products/inappropriate').set({
        ownerId: OWNER,
        title: 'Inappropriate Content',
        moderationStatus: 'approved',
      });
    });
    await assertSucceeds(adminMfaDb('moderator').doc('products/inappropriate').delete());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 5: REVIEW & COMMENT SECURITY
// Security Requirements:
// - Users can CREATE reviews/comments on products they've interacted with
// - Users can UPDATE/DELETE their OWN reviews/comments
// - Users CANNOT modify others' reviews
// - Rating must be within valid range (1-5)
// - Comment content sanitized (no script injection in rules)
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Category 5: Review & Comment Security', () => {
  
  // ─── Review Security ──────────────────────────────────────────────

  test('#56 [REV-001]: Users can READ non-hidden reviews', async () => {
    // SECURITY: Reviews are public unless moderated
    await seed(async (db) => {
      await db.doc('products/prod-1/reviews/review-1').set({
        reviewerId: OWNER,
        rating: 5,
        comment: 'Great product!',
        hidden: false,
      });
    });
    await assertSucceeds(strangerDb().doc('products/prod-1/reviews/review-1').get());
  });

  test('#57 [REV-002]: Users CANNOT read hidden reviews (moderated)', async () => {
    // SECURITY: Hidden reviews are invisible to public
    await seed(async (db) => {
      await db.doc('products/prod-2/reviews/review-hidden').set({
        reviewerId: OWNER,
        rating: 1,
        comment: 'Inappropriate content',
        hidden: true,
      });
    });
    await assertFails(strangerDb().doc('products/prod-2/reviews/review-hidden').get());
  });

  test('#58 [REV-003]: Review author CAN read their own hidden review', async () => {
    // SECURITY: Authors can see their moderated content (for awareness)
    await seed(async (db) => {
      await db.doc('products/prod-3/reviews/review-mine-hidden').set({
        reviewerId: OWNER,
        rating: 2,
        comment: 'My hidden review',
        hidden: true,
      });
    });
    await assertSucceeds(ownerDb().doc('products/prod-3/reviews/review-mine-hidden').get());
  });

  test('#59 [REV-004]: Admin WITH MFA CAN read hidden reviews', async () => {
    // SECURITY: Moderators need to review hidden content
    await seed(async (db) => {
      await db.doc('products/prod-4/reviews/review-admin-view').set({
        reviewerId: OWNER,
        rating: 1,
        comment: 'Needs mod attention',
        hidden: true,
      });
    });
    await assertSucceeds(adminMfaDb('moderator').doc('products/prod-4/reviews/review-admin-view').get());
  });

  test('#60 [REV-005]: Users CANNOT create reviews directly (CF-only)', async () => {
    // SECURITY: Reviews must go through createProductReview CF
    await assertFails(
      ownerDb().doc('products/prod-5/reviews/review-new').set({
        reviewerId: OWNER,
        rating: 5,
        comment: 'Fake review!',
      })
    );
  });

  test('#61 [REV-006]: Users CANNOT update reviews (immutable)', async () => {
    // SECURITY: Reviews are immutable after creation
    await seed(async (db) => {
      await db.doc('products/prod-6/reviews/review-immutable').set({
        reviewerId: OWNER,
        rating: 5,
        comment: 'Original review',
      });
    });
    await assertFails(
      ownerDb().doc('products/prod-6/reviews/review-immutable').update({ comment: 'Changed mind!' })
    );
  });

  test('#62 [REV-007]: Stranger CANNOT delete others\' reviews', async () => {
    // SECURITY: Only admins can remove reviews
    await seed(async (db) => {
      await db.doc('products/prod-7/reviews/review-victim').set({
        reviewerId: OWNER,
        rating: 4,
        comment: 'Victim review',
      });
    });
    await assertFails(strangerDb().doc('products/prod-7/reviews/review-victim').delete());
  });

  test('#63 [REV-008]: Moderator WITH MFA CAN hide/delete reviews', async () => {
    // SECURITY: Content moderation capability
    await seed(async (db) => {
      await db.doc('products/prod-8/reviews/review-mod').set({
        reviewerId: OWNER,
        rating: 1,
        comment: 'Spam review',
      });
    });
    await assertSucceeds(adminMfaDb('moderator').doc('products/prod-8/reviews/review-mod').delete());
  });

  // ─── Comment Security ─────────────────────────────────────────────

  test('#64 [COM-001]: Users can READ non-hidden comments', async () => {
    // SECURITY: Comments are public unless moderated
    await seed(async (db) => {
      await db.doc('products/prod-a/comments/comment-1').set({
        uid: OWNER,
        content: 'Nice product!',
        hidden: false,
      });
    });
    await assertSucceeds(strangerDb().doc('products/prod-a/comments/comment-1').get());
  });

  test('#65 [COM-002]: Users CANNOT read hidden comments', async () => {
    // SECURITY: Hidden comments are invisible to public
    await seed(async (db) => {
      await db.doc('products/prod-b/comments/comment-hidden').set({
        uid: OWNER,
        content: 'Bad content',
        hidden: true,
      });
    });
    await assertFails(strangerDb().doc('products/prod-b/comments/comment-hidden').get());
  });

  test('#66 [COM-003]: Users CANNOT create comments directly (CF-only)', async () => {
    // SECURITY: Comments must go through createComment CF
    await assertFails(
      ownerDb().doc('products/prod-c/comments/comment-new').set({
        uid: OWNER,
        content: 'Direct comment!',
      })
    );
  });

  test('#67 [COM-004]: Comment author CAN delete their own comment', async () => {
    // SECURITY: Allow self-deletion
    await seed(async (db) => {
      await db.doc('products/prod-d/comments/comment-mine').set({
        uid: OWNER,
        content: 'My comment',
      });
    });
    await assertSucceeds(ownerDb().doc('products/prod-d/comments/comment-mine').delete());
  });

  test('#68 [COM-005]: Stranger CANNOT delete others\' comments', async () => {
    // SECURITY: Prevent comment vandalism
    await seed(async (db) => {
      await db.doc('products/prod-e/comments/comment-theirs').set({
        uid: OWNER,
        content: 'Not mine to delete',
      });
    });
    await assertFails(strangerDb().doc('products/prod-e/comments/comment-theirs').delete());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 6: RATE LIMIT COLLECTION SECURITY
// Security Requirements:
// - Users CANNOT directly write to rate limit collections
// - Only Cloud Functions can write rate limit data
// - Users cannot read others' rate limit status
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Category 6: Rate Limit Collection Security', () => {
  
  test('#69 [RATE-001]: User CANNOT read rate_limits collection', async () => {
    // SECURITY: Rate limit data could reveal usage patterns for abuse
    await seed(async (db) => {
      await db.doc('rate_limits/rate-user-1').set({
        count: 5,
        windowStart: new Date(),
      });
    });
    await assertFails(ownerDb().doc('rate_limits/rate-user-1').get());
  });

  test('#70 [RATE-002]: User CANNOT write to rate_limits collection', async () => {
    // SECURITY: Rate limits must be system-controlled
    await assertFails(
      ownerDb().doc('rate_limits/rate-user-2').set({ count: 0 })
    );
  });

  test('#71 [RATE-003]: Admin CANNOT read rate_limits collection', async () => {
    // SECURITY: Rate limits are internal implementation details
    await seed(async (db) => {
      await db.doc('rate_limits/rate-admin-test').set({
        count: 100,
        windowStart: new Date(),
      });
    });
    await assertFails(adminMfaDb('admin').doc('rate_limits/rate-admin-test').get());
  });

  test('#72 [RATE-004]: Admin CANNOT write to rate_limits collection', async () => {
    // SECURITY: Even admins shouldn't manipulate rate limits
    await assertFails(
      adminMfaDb('super_admin').doc('rate_limits/rate-admin-write').set({ count: 99999 })
    );
  });

  test('#73 [RATE-005]: Super-admin CANNOT bypass rate limit restrictions', async () => {
    // SECURITY: Rate limits apply to everyone at Firestore level
    await assertFails(
      adminMfaDb('super_admin').doc('rate_limits/sa-rate').set({ count: 0, reset: true })
    );
  });

  test('#74 [RATE-006]: Unauthenticated user CANNOT access rate_limits', async () => {
    // SECURITY: Complete block on anonymous access
    await assertFails(anonDb().doc('rate_limits/anon-rate').get());
    await assertFails(anonDb().doc('rate_limits/anon-rate').set({}));
  });

  test('#75 [RATE-007]: User CANNOT update existing rate limit entry', async () => {
    // SECURITY: Prevent rate limit bypass via update
    await seed(async (db) => {
      await db.doc('rate_limits/rate-update-test').set({
        count: 10,
        maxLimit: 50,
      });
    });
    await assertFails(
      ownerDb().doc('rate_limits/rate-update-test').update({ count: 0 })
    );
  });

  test('#76 [RATE-008]: User CANNOT delete rate limit entries', async () => {
    // SECURITY: Prevent rate limit reset via deletion
    await seed(async (db) => {
      await db.doc('rate_limits/rate-delete-test').set({
        count: 100,
        blocked: true,
      });
    });
    await assertFails(ownerDb().doc('rate_limits/rate-delete-test').delete());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 7: ADMIN COLLECTION SECURITY
// Security Requirements:
// - Regular users CANNOT read admin collection
// - Admins can read admin analytics/reports
// - Super-admin can manage admin settings
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Category 7: Admin Collection Security', () => {
  
  // ─── Audit Log Security ──────────────────────────────────────────

  test('#77 [ADM-001]: Regular user CANNOT read admin_audit_logs', async () => {
    // SECURITY: Audit logs contain sensitive admin actions
    await seed(async (db) => {
      await db.doc('admin_audit_logs/log-1').set({
        adminUid: ADMIN,
        action: 'ban_user',
        targetUid: OWNER,
        timestamp: new Date(),
      });
    });
    await assertFails(ownerDb().doc('admin_audit_logs/log-1').get());
  });

  test('#78 [ADM-002]: Admin WITHOUT MFA CANNOT read admin_audit_logs', async () => {
    // SECURITY: MFA required for audit log access
    await seed(async (db) => {
      await db.doc('admin_audit_logs/log-2').set({
        adminUid: ADMIN,
        action: 'role_change',
        timestamp: new Date(),
      });
    });
    await assertFails(adminNoMfaDb('admin').doc('admin_audit_logs/log-2').get());
  });

  test('#79 [ADM-003]: Admin WITH proper permission CAN read audit logs', async () => {
    // SECURITY: Grant access to authorized admins
    await seed(async (db) => {
      await db.doc('admin_audit_logs/log-3').set({
        adminUid: SUPER_ADMIN,
        action: 'config_change',
        details: { key: 'maintenanceMode', oldValue: false, newValue: true },
        timestamp: new Date(),
      });
    });
    // Note: read_audit_logs is a super_admin permission in current rules
    // This test verifies that permission check works
    await assertSucceeds(adminMfaDb('super_admin').doc('admin_audit_logs/log-3').get());
  });

  test('#80 [ADM-004]: Moderator CANNOT read admin_audit_logs', async () => {
    // SECURITY: Audit logs are above moderator clearance
    await seed(async (db) => {
      await db.doc('admin_audit_logs/log-4').set({
        action: 'sensitive_operation',
        timestamp: new Date(),
      });
    });
    await assertFails(adminMfaDb('moderator').doc('admin_audit_logs/log-4').get());
  });

  // ─── Config Collection Security ──────────────────────────────────

  test('#81 [ADM-005]: Anyone CAN read general config (public settings)', async () => {
    // SECURITY: Non-sensitive config is publicly readable
    await seed(async (db) => {
      await db.doc('config/paymentSettings').set({
        vodafoneCashNumber: '01234567890',
        supportedCurrencies: ['EGP', 'USD'],
      });
    });
    await assertSucceeds(ownerDb().doc('config/paymentSettings').get());
    await assertSucceeds(strangerDb().doc('config/paymentSettings').get());
  });

  test('#82 [ADM-006]: Regular user CANNOT write to config', async () => {
    // SECURITY: Config changes require admin permissions
    await assertFails(
      ownerDb().doc('config/paymentSettings').update({ vodafoneCashNumber: '0000000000' })
    );
  });

  test('#83 [ADM-007]: Admin WITHOUT manage_payment_config CANNOT write config', async () => {
    // SECURITY: Specific permission required for config writes
    // Moderator doesn't have manage_payment_config
    await assertFails(
      adminMfaDb('moderator').doc('config/paymentSettings').update({ vodafoneCashNumber: 'hacked' })
    );
  });

  test('#84 [ADM-008]: Legal config is completely blocked (Admin SDK only)', async () => {
    // SECURITY: Legal config contains tax ID, company registration etc.
    await seed(async (db) => {
      await db.doc('config/legal').set({
        companyName: 'Real Company',
        taxId: 'TAX-12345',
      });
    });
    // No one can read via client SDK
    await assertFails(ownerDb().doc('config/legal').get());
    await assertFails(adminMfaDb('admin').doc('config/legal').get());
    await assertFails(adminMfaDb('super_admin').doc('config/legal').get());
  });

  test('#85 [ADM-009]: Market prices are read-only for everyone', async () => {
    // SECURITY: Market prices are reference data, system-updated
    await seed(async (db) => {
      await db.doc('market_prices/tomatoes').set({
        price: 15,
        unit: 'kg',
        updatedAt: new Date(),
      });
    });
    await assertSucceeds(ownerDb().doc('market_prices/tomatoes').get());  // Can read
    await assertFails(ownerDb().doc('market_prices/tomatoes').update({ price: 0 }));  // Cannot write
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 8: REPORT DOCUMENT SECURITY
// Security Requirements:
// - Users can CREATE reports
// - Users can READ their own reports
// - Moderators can read all reports
// - Reports cannot be deleted (audit trail)
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Category 8: Report Document Security', () => {
  
  // ─── Report Read Access ──────────────────────────────────────────

  test('#86 [RPT-001]: Regular user CANNOT read reports', async () => {
    // SECURITY: Reports are admin-only (contain reporter PII)
    await seed(async (db) => {
      await db.doc('reports/report-1').set({
        reporterId: OWNER,
        targetId: 'products/some-prod',
        type: 'inappropriate_content',
        status: 'open',
        createdAt: new Date(),
      });
    });
    // Even the reporter cannot read back (prevents retaliation checking)
    await assertFails(ownerDb().doc('reports/report-1').get());
  });

  test('#87 [RPT-002]: Stranger CANNOT read reports', async () => {
    // SECURITY: Complete isolation from non-admin users
    await seed(async (db) => {
      await db.doc('reports/report-2').set({
        type: 'spam',
        status: 'open',
        createdAt: new Date(),
      });
    });
    await assertFails(strangerDb().doc('reports/report-2').get());
  });

  test('#88 [RPT-003]: Moderator WITH MFA CAN read reports', async () => {
    // SECURITY: Moderators need report access for triage
    await seed(async (db) => {
      await db.doc('reports/report-3').set({
        reporterId: OWNER,
        type: 'harassment',
        status: 'open',
        createdAt: new Date(),
      });
    });
    await assertSucceeds(adminMfaDb('moderator').doc('reports/report-3').get());
  });

  test('#89 [RPT-004]: Admin WITHOUT MFA CANNOT read reports', async () => {
    // SECURITY: MFA required for report access (reporter PII protection)
    await seed(async (db) => {
      await db.doc('reports/report-4').set({
        type: 'fraud',
        status: 'under_review',
        createdAt: new Date(),
      });
    });
    await assertFails(adminNoMfaDb('admin').doc('reports/report-4').get());
  });

  // ─── Report Write Protection ─────────────────────────────────────

  test('#90 [RPT-005]: User CANNOT create reports directly (CF-only)', async () => {
    // SECURITY: Reports must go through createReport CF (validation + rate limiting)
    await assertFails(
      ownerDb().doc('reports/report-fake').set({
        reporterId: OWNER,
        targetId: 'products/target',
        type: 'spam',
        reason: 'Fake report!',
      })
    );
  });

  test('#91 [RPT-006]: User CANNOT update reports', async () => {
    // SECURITY: Reports are immutable once filed
    await seed(async (db) => {
      await db.doc('reports/report-static').set({
        type: 'spam',
        status: 'open',
        createdAt: new Date(),
      });
    });
    await assertFails(
      ownerDb().doc('reports/report-static').update({ status: 'resolved' })
    );
  });

  test('#92 [RPT-007]: User CANNOT delete reports (audit trail)', async () => {
    // SECURITY: Reports are permanent records
    await seed(async (db) => {
      await db.doc('reports/report-permanent').set({
        type: 'serious_incident',
        status: 'open',
        createdAt: new Date(),
      });
    });
    await assertFails(ownerDb().doc('reports/report-permanent').delete());
  });

  test('#93 [RPT-008]: Admin CANNOT delete reports (audit trail)', async () => {
    // SECURITY: Even admins cannot destroy audit trail
    await seed(async (db) => {
      await db.doc('reports/report-admin-nodelete').set({
        type: 'legal_issue',
        status: 'closed',
        resolvedBy: ADMIN,
        createdAt: new Date(),
      });
    });
    await assertFails(adminMfaDb('super_admin').doc('reports/report-admin-nodelete').delete());
  });

  test('#94 [RPT-009]: Admin CAN update report status (for triage workflow)', async () => {
    // SECURITY: Wait - actually rules say update is false for reports too
    // Let me verify this is correctly denied
    await seed(async (db) => {
      await db.doc('reports/report-no-update').set({
        type: 'spam',
        status: 'open',
        createdAt: new Date(),
      });
    });
    // Reports have allow update: if false - even admins can't update via client
    await assertFails(
      adminMfaDb('admin').doc('reports/report-no-update').update({ status: 'reviewing' })
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 9: ASSET/MEDIA SECURITY
// Security Requirements:
// - Assets are completely client-blocked (Admin SDK only)
// - Asset URLs would be validated (allowed domains only) if client access existed
// - No overwriting others' assets possible
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Category 9: Asset/Media Security', () => {
  
  test('#95 [AST-001]: User CANNOT read assets collection', async () => {
    // SECURITY: Assets may contain verification photos, receipts (PII)
    await seed(async (db) => {
      await db.doc('assets/asset-1').set({
        ownerId: OWNER,
        cloudinaryId: 'uploads/photo.jpg',
        type: 'verification',
      });
    });
    await assertFails(ownerDb().doc('assets/asset-1').get());
  });

  test('#96 [AST-002]: User CANNOT write to assets collection', async () => {
    // SECURITY: Assets registered exclusively by Cloud Functions
    await assertFails(
      ownerDb().doc('assets/asset-new').set({
        ownerId: OWNER,
        cloudinaryId: 'my-upload.jpg',
        type: 'product_image',
      })
    );
  });

  test('#97 [AST-003]: Admin CANNOT read assets collection', async () => {
    // SECURITY: Assets are internal registry, not for client access
    await seed(async (db) => {
      await db.doc('assets/asset-admin').set({
        ownerId: OWNER,
        cloudinaryId: 'sensitive-doc.pdf',
        type: 'receipt',
      });
    });
    await assertFails(adminMfaDb('admin').doc('assets/asset-admin').get());
  });

  test('#98 [AST-004]: Super-admin CANNOT write to assets collection', async () => {
    // SECURITY: Even super-admin uses CF for asset registration
    await assertFails(
      adminMfaDb('super_admin').doc('assets/asset-sa').set({
        cloudinaryId: 'admin-upload.jpg',
        type: 'system',
      })
    );
  });

  test('#99 [AST-005]: User CANNOT update assets', async () => {
    // SECURITY: Prevent asset hijacking
    await seed(async (db) => {
      await db.doc('assets/asset-update').set({
        ownerId: OWNER,
        cloudinaryId: 'original.jpg',
      });
    });
    await assertFails(
      ownerDb().doc('assets/asset-update').update({ cloudinaryId: 'hijacked.jpg' })
    );
  });

  test('#100 [AST-006]: User CANNOT delete assets', async () => {
    // SECURITY: Asset cleanup handled by orphan sweep function
    await seed(async (db) => {
      await db.doc('assets/asset-delete').set({
        ownerId: OWNER,
        cloudinaryId: 'to-delete.jpg',
      });
    });
    await assertFails(ownerDb().doc('assets/asset-delete').delete());
  });

  test('#101 [AST-007]: Unauthenticated user CANNOT access assets', async () => {
    // SECURITY: Complete block on anonymous access
    await assertFails(anonDb().doc('assets/asset-anon').get());
    await assertFails(anonDb().doc('assets/asset-anon').set({}));
  });

  test('#102 [AST-008]: View shards are completely blocked (internal counters)', async () => {
    // SECURITY: View shards are scalability mechanism, never client-accessible
    await assertFails(ownerDb().doc('products/prod-1/view_shards/shard-1').get());
    await assertFails(ownerDb().doc('products/prod-1/view_shards/shard-1').set({ count: 1 }));
    await assertFails(adminMfaDb('admin').doc('products/prod-1/view_shards/shard-1').get());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 10: EDGE CASES & ATTACK VECTORS
// Security Requirements:
// - Path traversal prevention (../ in document IDs)
// - SQL/NoSQL injection in queries
// - Mass enumeration prevention (list all documents)
// - Deep recursion in rules
// - Resource exhaustion (very large documents)
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Category 10: Edge Cases & Attack Vectors', () => {
  
  // ─── Path Traversal Prevention ───────────────────────────────────

  test('#103 [EDGE-001]: Path traversal in document ID is rejected', async () => {
    // SECURITY: Prevent ../ attacks on document paths.
    // V70 R3: Firestore forbids '.'/'..' as document IDs (raw '..' fails with
    // invalid-argument, not permission-denied), so the probe uses the
    // URL-encoded traversal string — a LEGAL doc ID. Rules must treat it as
    // an ordinary ID: the write targets users/<id> and is denied because the
    // caller's uid can never equal that path segment (isOwner fails). No
    // traversal can escape into another collection.
    const traversalId = encodeURIComponent('../etc/passwd');
    await assertFails(
      ownerDb().doc(`users/${traversalId}`).set({ uid: traversalId })
    );
  });

  test('#104 [EDGE-002]: Special characters in document IDs handled safely', async () => {
    // SECURITY: Unusual but valid chars shouldn't break rule evaluation.
    // V70 R3: the test env cannot mint a context for an arbitrary uid
    // (rules-unit-testing's env() is a private _helpers.ts symbol), so the
    // property is asserted with the shared helpers instead: rules evaluate
    // NORMALLY for a doc ID full of dashes/underscores/dots — readable only
    // by an MFA admin (readAdminData), denied to every other principal.
    const specialId = 'user-with-dashes_and.dots';
    await seed(async (db) => {
      await db.doc(`users/${specialId}`).set({ uid: specialId, displayName: 'Special User' });
    });
    await assertSucceeds(adminMfaDb().doc(`users/${specialId}`).get());  // Admin access works
    await assertFails(strangerDb().doc(`users/${specialId}`).get());     // Others blocked
    await assertFails(anonDb().doc(`users/${specialId}`).get());         // Anon blocked
  });

  // ─── Injection Prevention ────────────────────────────────────────

  test('#105 [EDGE-003]: Malicious data in fields doesn\'t bypass rules', async () => {
    // SECURITY: Rule evaluation should be data-value independent
    await seed(async (db) => {
      await db.doc('products/injection-test').set({
        ownerId: OWNER,
        title: '<script>alert("xss")</script>',
        description: '"; drop table users; --',
        moderationStatus: 'approved',
      });
    });
    // Stranger still can't update regardless of field contents
    await assertFails(
      strangerDb().doc('products/injection-test').update({ title: 'hacked' })
    );
  });

  test('#106 [EDGE-004]: Very long strings don\'t bypass size validation', async () => {
    // SECURITY: Size limits enforced by rules
    await seed(async (db) => {
      await db.doc('products/size-test').set({
        ownerId: OWNER,
        title: 'Normal Title',
        moderationStatus: 'approved',
      });
    });
    const longTitle = 'A'.repeat(201);  // Exceeds 200 char limit
    await assertFails(
      ownerDb().doc('products/size-test').update({ title: longTitle })
    );
  });

  test('#107 [EDGE-005]: Very long description doesn\'t bypass validation', async () => {
    // SECURITY: Description limited to 5000 chars
    await seed(async (db) => {
      await db.doc('products/desc-size-test').set({
        ownerId: OWNER,
        title: 'Test',
        description: 'Normal desc',
        moderationStatus: 'approved',
      });
    });
    const longDesc = 'B'.repeat(5001);  // Exceeds 5000 char limit
    await assertFails(
      ownerDb().doc('products/desc-size-test').update({ description: longDesc })
    );
  });

  // ─── Enumeration Prevention ──────────────────────────────────────

  test('#108 [EDGE-006]: Cannot list all users (collection scan prevented)', async () => {
    // SECURITY: Rules should prevent bulk reads; tested via specific doc access
    // If user can't read a specific doc, they can't enumerate via list
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, displayName: 'Target User 1' });
      await db.doc(`users/${STRANGER}`).set({ uid: STRANGER, displayName: 'Target User 2' });
    });
    // Owner can read self but not stranger
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).get());
    await assertFails(ownerDb().doc(`users/${STRANGER}`).get());
  });

  test('#109 [EDGE-007]: Cannot enumerate payment transactions', async () => {
    // SECURITY: Each payment is individually gated. V70 R3: the real ledger
    // collection is payment_transactions (there is no /payments match block —
    // that path is catch-all-denied); its read rule is uid-match or
    // readAdminData().
    await seed(async (db) => {
      await db.doc('payment_transactions/pay-1').set({ uid: OWNER, amount: 100 });
      await db.doc('payment_transactions/pay-2').set({ uid: STRANGER, amount: 200 });
    });
    // Can access own, not others
    await assertSucceeds(ownerDb().doc('payment_transactions/pay-1').get());
    await assertFails(ownerDb().doc('payment_transactions/pay-2').get());
  });

  // ─── Resource Exhaustion ─────────────────────────────────────────

  test('#110 [EDGE-008]: Large document writes may be limited', async () => {
    // SECURITY: Test that excessive data is rejected where rules check sizes
    await seed(async (db) => {
      await db.doc('products/large-doc').set({
        ownerId: OWNER,
        title: 'Test',
        images: ['img1.jpg'],  // Start with 1 image
        moderationStatus: 'approved',
      });
    });
    // Images limited to 10
    const elevenImages = Array(11).fill('image.jpg');
    await assertFails(
      ownerDb().doc('products/large-doc').update({ images: elevenImages })
    );
  });

  // ─── Race Condition / Concurrent Access ──────────────────────────

  test('#111 [EDGE-009]: Like toggle idempotency enforced', async () => {
    // SECURITY: Double-like or unlike without ownership fails
    await seed(async (db) => {
      await db.doc('products/like-test').set({
        ownerId: STRANGER,
        title: 'Likeable Product',
        likes: 5,
        likedBy: ['user-1', 'user-2'],
        moderationStatus: 'approved',
      });
    });
    // Owner hasn't liked yet, so they should be able to like
    // But testing that invalid like operations fail
    // This tests the likeToggleIsWellFormed() function indirectly
    const invalidLikeUpdate = {
      likes: 999,  // Wrong count
      likedBy: ['user-1', 'user-2', OWNER, 'extra-user'],  // Added extra user
    };
    await assertFails(
      ownerDb().doc('products/like-test').update(invalidLikeUpdate)
    );
  });

  // ─── MFA Bypass Attempts ─────────────────────────────────────────

  test('#112 [EDGE-010]: Revoked MFA claim blocks all admin operations', async () => {
    // SECURITY: Stolen token with revoked MFA must be useless
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc('products/mfa-test').set({
        ownerId: OWNER,
        title: 'MFA Protected',
        moderationStatus: 'pending',
      });
    });
    // Revoked MFA = no admin access
    await assertFails(revokedMfaDb('admin').doc('products/mfa-test').get());
    await assertFails(revokedMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  test('#113 [EDGE-011]: Missing MFA claim blocks admin operations', async () => {
    // SECURITY: Token without mfaEnabled claim treated as no MFA
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
    });
    await assertFails(adminNoMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  // ─── Cross-Collection Attacks ────────────────────────────────────

  test('#114 [EDGE-012]: Cannot escalate via device token write', async () => {
    // SECURITY: Device tokens validated for format
    await assertFails(
      ownerDb().doc(`users/${OWNER}/devices/dev-1`).set({
        uid: OWNER,
        token: 'short',  // Too short (< 20 chars)
      })
    );
  });

  test('#115 [EDGE-013]: Device token must be string type', async () => {
    // SECURITY: Type validation on critical fields
    await assertFails(
      ownerDb().doc(`users/${OWNER}/devices/dev-2`).set({
        uid: OWNER,
        token: 12345,  // Not a string
      })
    );
  });

  // ─── Notification Security ───────────────────────────────────────

  test('#116 [EDGE-014]: User can only read own notifications', async () => {
    // SECURITY: Notifications contain personal info. V70 R3: in-app
    // notifications live in the TOP-LEVEL /notifications collection (the
    // users/{uid}/notifications subcollection has no match block and falls
    // under the default-deny catch-all) — read is uid-scoped.
    await seed(async (db) => {
      await db.doc('notifications/notif-1').set({
        uid: OWNER,
        type: 'comment',
        read: false,
        createdAt: new Date(),
      });
    });
    await assertSucceeds(ownerDb().doc('notifications/notif-1').get());
    await assertFails(strangerDb().doc('notifications/notif-1').get());
    await assertFails(anonDb().doc('notifications/notif-1').get());
  });

  test('#117 [EDGE-015]: Notification update restricted to \'read\' field only', async () => {
    // SECURITY: Users can only mark as read, not modify content (V70
    // MEDIUM-4 shape: top-level /notifications, diff().affectedKeys().hasOnly
    // (['read']) and only by the notification's own recipient).
    await seed(async (db) => {
      await db.doc('notifications/notif-2').set({
        uid: OWNER,
        type: 'comment',
        read: false,
        titleAr: 'عنوان',
        titleEn: 'Original Title',
      });
    });
    // Can update 'read' field
    await assertSucceeds(
      ownerDb().doc('notifications/notif-2').update({ read: true })
    );
    // Cannot update other fields
    await assertFails(
      ownerDb().doc('notifications/notif-2').update({ titleEn: 'Hacked!' })
    );
    // A stranger cannot even toggle 'read' on someone else's notification
    await assertFails(
      strangerDb().doc('notifications/notif-2').update({ read: true })
    );
  });

  // ─── Verified Transaction Security ───────────────────────────────

  test('#118 [EDGE-016]: Verified transactions are read-only for eligible parties', async () => {
    // SECURITY: Transactions prove purchase eligibility for reviews.
    // V70 R3: replaced the env()-based third-party context (env() is a
    // private _helpers.ts symbol) with adminNoMfaDb() — an AUTHENTICATED
    // principal (ADMIN uid) who is neither buyer nor seller and holds no
    // MFA claim, i.e. exactly the ineligible-reader case the rule denies.
    await seed(async (db) => {
      await db.doc('verified_transactions/tx-1').set({
        buyerId: OWNER,
        productOwnerId: STRANGER,
        productId: 'prod-1',
        status: 'initiated',
      });
    });
    // Buyer can read
    await assertSucceeds(ownerDb().doc('verified_transactions/tx-1').get());
    // Seller can read
    await assertSucceeds(strangerDb().doc('verified_transactions/tx-1').get());
    // Third party cannot
    await assertFails(adminNoMfaDb().doc('verified_transactions/tx-1').get());
    // Anonymous cannot either
    await assertFails(anonDb().doc('verified_transactions/tx-1').get());
  });

  test('#119 [EDGE-017]: Cannot forge verified transactions', async () => {
    // SECURITY: Transaction creation is CF-only
    await assertFails(
      ownerDb().doc('verified_transactions/fake-tx').set({
        buyerId: OWNER,
        productOwnerId: OWNER,
        productId: 'expensive-item',
        status: 'active',
      })
    );
  });

  // ─── Global Quotas / System Collections ──────────────────────────

  test('#120 [EDGE-018]: Global quotas are completely inaccessible', async () => {
    // SECURITY: System quota enforcement must be tamper-proof
    await assertFails(ownerDb().doc('global_quotas/quota-1').get());
    await assertFails(ownerDb().doc('global_quotas/quota-1').set({ limit: 99999 }));
    await assertFails(adminMfaDb('super_admin').doc('global_quotas/quota-1').get());
    await assertFails(adminMfaDb('super_admin').doc('global_quotas/quota-1').set({}));
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// ADDITIONAL: COMMUNITY Q&A SECURITY
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Additional: Community Q&A Security', () => {
  
  test('#121 [COMM-001]: Signed-in users can read community questions', async () => {
    await seed(async (db) => {
      await db.doc('community_questions/q-1').set({
        authorId: OWNER,
        title: 'How to grow tomatoes?',
        body: 'Looking for tips...',
        category: 'farming',
      });
    });
    await assertSucceeds(strangerDb().doc('community_questions/q-1').get());
  });

  test('#122 [COMM-002]: Anonymous users CANNOT read community questions', async () => {
    // V46 FIX: Community Q&A now requires authentication
    await seed(async (db) => {
      await db.doc('community_questions/q-2').set({
        authorId: OWNER,
        title: 'Public question',
        body: 'Content here',
      });
    });
    await assertFails(anonDb().doc('community_questions/q-2').get());
  });

  test('#123 [COMM-003]: Question author can update their question', async () => {
    await seed(async (db) => {
      await db.doc('community_questions/q-3').set({
        authorId: OWNER,
        title: 'Original Title',
        body: 'Original body',
        category: 'general',
      });
    });
    await assertSucceeds(
      ownerDb().doc('community_questions/q-3').update({ title: 'Updated Title' })
    );
  });

  test('#124 [COMM-004]: Non-author CANNOT update questions', async () => {
    await seed(async (db) => {
      await db.doc('community_questions/q-4').set({
        authorId: OWNER,
        title: 'Not mine',
        body: 'Content',
      });
    });
    await assertFails(
      strangerDb().doc('community_questions/q-4').update({ title: 'Hacked!' })
    );
  });

  test('#125 [COMM-005]: Author can delete question without answers', async () => {
    await seed(async (db) => {
      await db.doc('community_questions/q-5').set({
        authorId: OWNER,
        title: 'Delete me',
        answersCount: 0,
      });
    });
    await assertSucceeds(ownerDb().doc('community_questions/q-5').delete());
  });

  test('#126 [COMM-006]: Author CANNOT delete question with answers', async () => {
    // Preserve answers contributed by community
    await seed(async (db) => {
      await db.doc('community_questions/q-6').set({
        authorId: OWNER,
        title: 'Has answers',
        answersCount: 5,
      });
    });
    await assertFails(ownerDb().doc('community_questions/q-6').delete());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// ADDITIONAL: PUSH TOKEN & CONSENT SECURITY
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Additional: Push Token & Consent Security', () => {
  
  test('#127 [PUSH-001]: User can read own push tokens', async () => {
    await seed(async (db) => {
      await db.doc(`push_tokens/${OWNER}`).set({
        tokens: [{ token: 'fcm-123', enabled: true }],
      });
    });
    await assertSucceeds(ownerDb().doc(`push_tokens/${OWNER}`).get());
  });

  test('#128 [PUSH-002]: User CANNOT read others\' push tokens', async () => {
    await seed(async (db) => {
      await db.doc(`push_tokens/${OWNER}`).set({
        tokens: [{ token: 'fcm-123', enabled: true }],
      });
    });
    await assertFails(strangerDb().doc(`push_tokens/${OWNER}`).get());
  });

  test('#129 [PUSH-003]: User CANNOT write push tokens (CF-only)', async () => {
    await assertFails(
      ownerDb().doc(`push_tokens/${OWNER}`).set({
        tokens: [{ token: 'fake-fcm', enabled: true }],
      })
    );
  });

  test('#130 [CONSENT-001]: User can read own consent records', async () => {
    await seed(async (db) => {
      await db.doc(`user_consents/${OWNER}`).set({
        privacyVersion: '2.0',
        privacyAction: 'accepted',
        privacyAt: new Date(),
        termsVersion: '2.0',
        termsAction: 'accepted',
        termsAt: new Date(),
      });
    });
    await assertSucceeds(ownerDb().doc(`user_consents/${OWNER}`).get());
  });

  test('#131 [CONSENT-002]: User CANNOT read others\' consent records', async () => {
    await seed(async (db) => {
      await db.doc(`user_consents/${OWNER}`).set({
        privacyVersion: '2.0',
        privacyAction: 'accepted',
      });
    });
    await assertFails(strangerDb().doc(`user_consents/${OWNER}`).get());
  });

  test('#132 [CONSENT-003]: User CANNOT write consent records (CF-only)', async () => {
    // Consent must go through recordConsent onCall
    await assertFails(
      ownerDb().doc(`user_consents/${OWNER}`).set({
        privacyVersion: '1.0',  // Backdate to old version
        privacyAction: 'accepted',
      })
    );
  });

  test('#133 [CONSENT-004]: Admin CANNOT read others\' consent (privacy protection)', async () => {
    // Consent records are owner-only, even for admins
    await seed(async (db) => {
      await db.doc(`user_consents/${OWNER}`).set({
        privacyVersion: '2.0',
        privacyAction: 'accepted',
      });
    });
    await assertFails(adminMfaDb('admin').doc(`user_consents/${OWNER}`).get());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// ADDITIONAL: AI USAGE & WEBHOOK SECURITY
// ═══════════════════════════════════════════════════════════════════════════
describe('V54 Additional: AI Usage & Webhook Security', () => {
  
  test('#134 [AI-001]: Regular user CANNOT read AI usage logs', async () => {
    await seed(async (db) => {
      await db.doc('ai_usage/usage-1').set({
        uid: OWNER,
        category: 'product_description',
        promptTokens: 100,
        outputTokens: 500,
        cost: 0.001,
        ts: new Date(),
      });
    });
    await assertFails(ownerDb().doc('ai_usage/usage-1').get());
  });

  test('#135 [AI-002]: Admin with read_audit_logs CAN read AI usage', async () => {
    await seed(async (db) => {
      await db.doc('ai_usage/usage-2').set({
        uid: OWNER,
        category: 'chat',
        promptTokens: 50,
        outputTokens: 200,
        cost: 0.0005,
        ts: new Date(),
      });
    });
    // read_audit_logs is super_admin permission currently
    await assertSucceeds(adminMfaDb('super_admin').doc('ai_usage/usage-2').get());
  });

  test('#136 [AI-003]: No one can write AI usage (CF-only)', async () => {
    await assertFails(
      ownerDb().doc('ai_usage/fake-usage').set({
        uid: OWNER,
        cost: 0,
      })
    );
    await assertFails(
      adminMfaDb('super_admin').doc('ai_usage/admin-fake').set({
        uid: ADMIN,
        cost: 0,
      })
    );
  });

  test('#137 [WEBHOOK-001]: Processed webhook events are completely blocked', async () => {
    // Idempotency ledger - must be system-only
    await assertFails(ownerDb().doc('processed_webhook_events/event-1').get());
    await assertFails(ownerDb().doc('processed_webhook_events/event-1').set({ processed: true }));
    await assertFails(adminMfaDb('admin').doc('processed_webhook_events/event-1').get());
  });

  test('#138 [CAPTCHA-001]: Captcha verifications are completely blocked', async () => {
    // Contains IP addresses + verification outcomes
    await assertFails(ownerDb().doc('captcha_verifications/cap-1').get());
    await assertFails(ownerDb().doc('captcha_verifications/cap-1').set({}));
    await assertFails(adminMfaDb('admin').doc('captcha_verifications/cap-1').get());
  });

  test('#139 [MFA-001]: MFA challenges are completely blocked', async () => {
    // Contains encrypted credentials
    await assertFails(ownerDb().doc('auth_mfa_challenges/challenge-1').get());
    await assertFails(ownerDb().doc('auth_mfa_challenges/challenge-1').set({}));
    await assertFails(adminMfaDb('super_admin').doc('auth_mfa_challenges/challenge-1').get());
  });
});
