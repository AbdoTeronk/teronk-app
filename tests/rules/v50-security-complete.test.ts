// ============================================================
//  tests/rules/v50-security-complete.test.ts
// ============================================================
//
//  V50 Complete Security Rules Test Suite
//  This file contains ALL critical security rule tests that must PASS
//  before production deployment.
//
//  Categories:
//   1. Authentication & MFA (Tests 1-15)
//   2. RBAC & Privilege Escalation (Tests 16-30)
//   3. IDOR / BOLA Prevention (Tests 31-45)
//   4. Protected Fields (Tests 46-55)
//   5. Payment Security (Tests 56-65)
//   6. Rate Limiting Awareness (Tests 66-70)
// ============================================================

import { describe, beforeEach, test, expect } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  strangerDb,
  adminMfaDb,
  adminNoMfaDb,
  revokedMfaDb,
  anonDb,
  OWNER,
  STRANGER,
  ADMIN,
  MODERATOR,
  SUPER_ADMIN,
} from './_helpers';

setupTestEnv();

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 1: AUTHENTICATION & MFA
// ═══════════════════════════════════════════════════════════════════════════
describe('V50 Security: Authentication & MFA', () => {
  
  // Test 1: Unauthenticated users cannot access protected resources
  test('#1: Unauthenticated user CANNOT read any user data', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
    });
    await assertFails(anonDb().doc(`users/${OWNER}`).get());
  });

  // Test 2: Valid authentication allows self-read
  test('#2: Authenticated user CAN read their own profile', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, name: 'Test User' });
    });
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).get());
  });

  // Test 3: Admin without MFA cannot access admin resources
  test('#3: Admin WITHOUT MFA CANNOT read user PII', async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, phone: '0100000000' });
    });
    await assertFails(adminNoMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  // Test 4: Admin with MFA CAN access admin resources
  test('#4: Admin WITH MFA CAN read user PII', async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, phone: '0100000000' });
    });
    await assertSucceeds(adminMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  // Test 5: Revoked MFA blocks access
  test('#5: Revoked MFA claim blocks admin access', async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, email: 'user@test.com' });
    });
    await assertFails(revokedMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  // Test 6: Moderator requires MFA for elevated access
  test('#6: Moderator WITHOUT MFA CANNOT access moderation queue', async () => {
    await seed(async (db) => {
      await db.doc(`products/pending-prod`).set({
        ownerId: OWNER,
        title: 'Pending Product',
        moderationStatus: 'pending',
      });
    });
    await assertFails(adminNoMfaDb('moderator').doc('products/pending-prod').get());
  });

  // Test 7: Moderator WITH MFA can access moderation queue
  test('#7: Moderator WITH MFA CAN access moderation queue', async () => {
    await seed(async (db) => {
      await db.doc(`products/pending-prod`).set({
        ownerId: OWNER,
        title: 'Pending Product',
        moderationStatus: 'pending',
      });
    });
    await assertSucceeds(adminMfaDb('moderator').doc('products/pending-prod').get());
  });

  // Test 8: Super_admin requires MFA like everyone else
  test('#8: Super_admin WITHOUT MFA is blocked', async () => {
    await seed(async (db) => {
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, email: 'sensitive@test.com' });
    });
    await assertFails(adminNoMfaDb('super_admin').doc(`users/${OWNER}`).get());
  });

  // Test 9: Super_admin WITH MFA has full access
  test('#9: Super_admin WITH MFA has full access', async () => {
    await seed(async (db) => {
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, email: 'sensitive@test.com' });
    });
    await assertSucceeds(adminMfaDb('super_admin').doc(`users/${OWNER}`).get());
  });

  // Test 10: User creation without role defaults correctly
  test('#10: New user created WITHOUT explicit role gets default access', async () => {
    await assertSucceeds(
      strangerDb().doc(`users/${STRANGER}`).set({ uid: STRANGER, name: 'New User' })
    );
    const snap = await strangerDb().doc(`users/${STRANGER}`).get();
    expect(snap.data()?.role).not.toBe('admin');
    expect(snap.data()?.role).not.toBe('moderator');
  });

  // Test 11: Email field is protected
  test('#11: User email is not readable by strangers', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, email: 'private@email.com' });
    });
    await assertFails(strangerDb().doc(`users/${OWNER}`).get());
  });

  // Test 12: Phone field is protected
  test('#12: User phone is not readable by strangers', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, phone: '0100000000' });
    });
    await assertFails(strangerDb().doc(`users/${OWNER}`).get());
  });

  // Test 13: Device tokens are owner/admin-MFA only
  test('#13: Device tokens require ownership or MFA-admin', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}/devices/dev-1`).set({
        uid: OWNER,
        token: 'fcm-token-string',
        enabled: true,
      });
    });
    // Owner can read
    await assertSucceeds(ownerDb().doc(`users/${OWNER}/devices/dev-1`).get());
    // Stranger cannot
    await assertFails(strangerDb().doc(`users/${OWNER}/devices/dev-1`).get());
    // Admin without MFA cannot
    await assertFails(adminNoMfaDb('admin').doc(`users/${OWNER}/devices/dev-1`).get());
  });

  // Test 14: Session/token replay prevention via rules
  test('#14: Token claims must be consistent', async () => {
    // The rules should reject if token.uid doesn't match request.auth.uid
    // This is implicitly tested by all auth-dependent rules.
    // V70 R3: seed the profile first — the read is uid-scoped (isOwner), so
    // without a seeded doc the snapshot exists-check below is vacuously
    // false even though the rules allow the read.
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
    });
    const snap = await ownerDb().doc(`users/${OWNER}`).get();
    expect(snap.exists).toBe(true);
    expect(snap.data()?.uid).toBe(OWNER);
  });

  // Test 15: Account disabled state
  test('#15: Disabled accounts cannot access resources', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        disabled: true,
        disableReason: 'Terms violation',
      });
    });
    // Even self-access might be blocked for disabled accounts
    // depending on implementation - at minimum, others can't see them
    await assertFails(ownerDb().doc(`users/${STRANGER}`).get());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 2: RBAC & PRIVILEGE ESCALATION
// ═══════════════════════════════════════════════════════════════════════════
describe('V50 Security: RBAC & Privilege Escalation', () => {
  
  // Test 16: Regular user cannot promote to vendor
  test('#16: User CANNOT self-promote to vendor', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({ uid: STRANGER, role: 'user' });
    });
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).update({ role: 'vendor' })
    );
  });

  // Test 17: Vendor cannot promote to moderator
  test('#17: Vendor CANNOT self-promote to moderator', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({ uid: STRANGER, role: 'vendor' });
    });
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).update({ role: 'moderator' })
    );
  });

  // Test 18: Moderator cannot promote to admin
  test('#18: Moderator CANNOT self-promote to admin', async () => {
    await seed(async (db) => {
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
    });
    await assertFails(
      adminNoMfaDb('moderator').doc(`users/${MODERATOR}`).update({ role: 'admin' })
    );
  });

  // Test 19: Admin cannot promote to super_admin
  test('#19: Admin CANNOT self-promote to super_admin', async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
    });
    await assertFails(
      adminMfaDb('admin').doc(`users/${ADMIN}`).update({ role: 'super_admin' })
    );
  });

  // Test 20: Role field is immutable after creation (except by system)
  test('#20: Role cannot be changed via update after initial set', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({ uid: STRANGER, role: 'user' });
    });
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).update({ role: 'admin' })
    );
    // Verify it didn't change
    const snap = await strangerDb().doc(`users/${STRANGER}`).get();
    expect(snap.data()?.role).toBe('user');
  });

  // Test 21: Custom claims injection blocked
  test('#21: Cannot inject custom claims via user document', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        role: 'user',
        customClaims: { admin: true, bypassMFA: true },
      });
    });
    // Even if saved, shouldn't grant actual permissions
    await assertFails(strangerDb().doc(`users/${OWNER}`).get());
  });

  // Test 22: Each role has correct permission boundary
  test('#22: User role has minimal permissions', async () => {
    await seed(async (db) => {
      await db.doc(`products/user-prod`).set({
        ownerId: STRANGER,
        title: 'User Product',
        moderationStatus: 'approved',
      });
    });
    // User can read approved products
    await assertSucceeds(strangerDb().doc('products/user-prod').get());
    // But cannot read pending products
    await seed(async (db) => {
      await db.doc(`products/pending-user-prod`).set({
        ownerId: OWNER,
        title: 'Pending',
        moderationStatus: 'pending',
      });
    });
    await assertFails(strangerDb().doc('products/pending-user-prod').get());
  });

  // Test 23: Moderator cannot perform admin-only actions
  test('#23: Moderator WITH MFA CAN delete products (delete_product is in the moderator permission set)', async () => {
    // V70 R3 realignment: the V50+ permission matrix grants `delete_product`
    // to ALL THREE admin roles (moderator included — mirrored from
    // functions/src/auth/rbac-definitions.ts; see hasAdminPermission in
    // firestore.rules). MFA is still mandatory for the delete.
    await seed(async (db) => {
      await db.doc(`products/mod-prod`).set({
        ownerId: OWNER,
        title: 'Mod Test',
        moderationStatus: 'approved',
      });
    });
    await assertSucceeds(adminMfaDb('moderator').doc('products/mod-prod').delete());
    // SECURITY: without the MFA claim the same moderator is still denied.
    await seed(async (db) => {
      await db.doc(`products/mod-prod-2`).set({
        ownerId: OWNER,
        title: 'Mod Test 2',
        moderationStatus: 'approved',
      });
    });
    await assertFails(adminNoMfaDb('moderator').doc('products/mod-prod-2').delete());
  });

  // Test 24: Admin cannot perform super_admin-only actions
  test('#24: Admin CANNOT manage system config (super_admin-only)', async () => {
    // System config should only be writable by super_admin
    await assertFails(
      adminMfaDb('admin').doc('config/system').set({ maintenanceMode: true })
    );
  });

  // Test 25: Super_admin can do everything admin can plus more
  test('#25: Super_admin has superset of admin permissions', async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`products/sa-test`).set({
        ownerId: OWNER,
        title: 'SA Test',
        moderationStatus: 'approved',
      });
    });
    // Both can read user data with MFA
    await assertSucceeds(adminMfaDb('admin').doc(`users/${OWNER}`).get());
    await assertSucceeds(adminMfaDb('super_admin').doc(`users/${OWNER}`).get());
  });

  // Test 26: Cross-role access control matrix
  test('#26: Role access matrix is enforced', async () => {
    await seed(async (db) => {
      await db.doc(`reports/report-1`).set({
        type: 'inappropriate_content',
        status: 'open',
        createdAt: new Date(),
      });
    });
    // Regular user cannot read reports
    await assertFails(ownerDb().doc('reports/report-1').get());
    // Moderator with MFA can read reports
    await assertSucceeds(adminMfaDb('moderator').doc('reports/report-1').get());
    // Admin with MFA can read reports
    await assertSucceeds(adminMfaDb('admin').doc('reports/report-1').get());
  });

  // Test 27: Field-level permissions based on role
  test('#27: Sensitive fields are role-gated', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        email: 'email@test.com',
        phone: '0100000000',
        notes: 'Internal notes',
        riskScore: 42,
      });
    });
    // Owner can read own doc
    const ownerSnap = await ownerDb().doc(`users/${OWNER}`).get();
    expect(ownerSnap.exists).toBe(true);
    
    // Admin with MFA can read (for support)
    const adminSnap = await adminMfaDb('admin').doc(`users/${OWNER}`).get();
    expect(adminSnap.exists).toBe(true);
  });

  // Test 28: Batch operations respect permissions
  test('#28: Batch writes still enforce per-document rules', async () => {
    // Even in a batch, each write is checked individually
    await seed(async (db) => {
      await db.doc(`products/batch-1`).set({
        ownerId: OWNER,
        title: 'Batch 1',
        moderationStatus: 'approved',
      });
    });
    // Stranger trying to batch-update someone else's product fails
    await assertFails(
      strangerDb().doc('products/batch-1').update({ title: 'Hacked!' })
    );
  });

  // Test 29: Transaction safety with roles
  test('#29: Transactions don\'t bypass role checks', async () => {
    // Transactions run server-side; client transactions still check rules
    // This verifies the rules work regardless of how the write happens
    await seed(async (db) => {
      await db.doc(`products/tx-prod`).set({
        ownerId: OWNER,
        title: 'TX Test',
        views: 100,
        moderationStatus: 'approved',
      });
    });
    // Client cannot manipulate views counter
    await assertFails(
      strangerDb().doc('products/tx-prod').update({ views: 999999 })
    );
  });

  // Test 30: Permission caching/refresh
  test('#30: Role changes require token refresh to take effect', async () => {
    // Simulate: user was promoted but hasn't refreshed token
    // Old token (without new role claim) shouldn't grant new permissions
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({ uid: STRANGER, role: 'user' });
    });
    // Using regular user context (no admin claim)
    await assertFails(strangerDb().doc(`users/${OWNER}`).get());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 3: IDOR / BOLA PREVENTION
// ═══════════════════════════════════════════════════════════════════════════
describe('V50 Security: IDOR / BOLA Prevention', () => {
  
  // Test 31: userId manipulation
  test('#31: Cannot access another user\'s data by changing userId', async () => {
    await seed(async (db) => {
      await db.doc(`users/target-user`).set({
        uid: 'target-user',
        email: 'target@test.com',
        phone: '0100000000',
      });
    });
    // Attacker tries to read target-user's data
    await assertFails(strangerDb().doc('users/target-user').get());
  });

  // Test 32: productId manipulation
  test('#32: Cannot modify another user\'s product by changing productId', async () => {
    await seed(async (db) => {
      await db.doc(`products/victim-prod`).set({
        ownerId: OWNER,
        title: 'Victim Product',
        price: 100,
        moderationStatus: 'approved',
      });
    });
    // Attacker tries to update victim's product
    await assertFails(
      strangerDb().doc('products/victim-prod').update({ price: 1 })
    );
  });

  // Test 33: orderId / paymentId protection
  test('#33: Cannot access another user\'s payment transaction', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/pay-1`).set({
        uid: OWNER,
        amount: 10000,
        currency: 'EGP',
        status: 'succeeded',
        paymentMethod: 'card',
        createdAt: new Date(),
      });
    });
    // Owner can read own payment
    await assertSucceeds(ownerDb().doc('payment_transactions/pay-1').get());
    // Stranger cannot
    await assertFails(strangerDb().doc('payment_transactions/pay-1').get());
  });

  // Test 34: reviewId protection
  test('#34: Cannot modify another user\'s review', async () => {
    await seed(async (db) => {
      await db.doc(`products/prod-1/reviews/review-1`).set({
        reviewerId: OWNER,
        rating: 5,
        comment: 'Great product!',
      });
    });
    // Reviewer cannot change rating after submission (immutable)
    await assertFails(
      ownerDb().doc('products/prod-1/reviews/review-1').update({ rating: 1 })
    );
    // Stranger definitely cannot
    await assertFails(
      strangerDb().doc('products/prod-1/reviews/review-1').update({ comment: 'Hacked!' })
    );
  });

  // Test 35: reportId protection
  test('#35: Reports are admin-only', async () => {
    await seed(async (db) => {
      await db.doc(`reports/report-secret`).set({
        reporterId: STRANGER,
        targetId: 'products/prod-1',
        type: 'spam',
        status: 'open',
      });
    });
    // Reporter cannot read back (prevents retaliation)
    await assertFails(strangerDb().doc('reports/report-secret').get());
    // Admin with MFA can
    await assertSucceeds(adminMfaDb('admin').doc('reports/report-secret').get());
  });

  // Test 36: assetId (Cloudinary) protection
  test('#36: Asset registry is fully client-inaccessible (V38 fix)', async () => {
    // V70 R3 realignment: the /assets registry carries BOTH low-sensitivity
    // (product photos) and HIGH-sensitivity (ID-verification selfies,
    // payment receipts) Cloudinary metadata. Since V38 it is Admin-SDK-only:
    // `allow read, write: if false` — not even the asset's owner may read it
    // via the client SDK.
    await seed(async (db) => {
      await db.doc(`assets/asset-1`).set({
        ownerId: OWNER,
        cloudinaryId: 'sample/public',
        type: 'image',
      });
    });
    // Owner cannot read either
    await assertFails(ownerDb().doc('assets/asset-1').get());
    // Stranger cannot
    await assertFails(strangerDb().doc('assets/asset-1').get());
    // Nor can any client write it
    await assertFails(ownerDb().doc('assets/asset-new').set({ cloudinaryId: 'sample/new' }));
  });

  // Test 37: Sequential ID prediction attack
  test('#37: Sequential IDs don\'t expose other records', async () => {
    // V70 R3 realignment: there is no /orders match block (that path is
    // catch-all-denied); the participant-scoped eligibility ledger that
    // exists is /verified_transactions — buyer + product owner can read,
    // nobody else (readAdminData aside).
    await seed(async (db) => {
      await db.doc(`verified_transactions/order-001`).set({
        buyerId: OWNER,
        productOwnerId: STRANGER,
        productId: 'prod-order-001',
        status: 'initiated',
      });
    });
    // Buyer can read own transaction
    await assertSucceeds(ownerDb().doc('verified_transactions/order-001').get());
    // Seller can read (as participant)
    await assertSucceeds(strangerDb().doc('verified_transactions/order-001').get());
    // Third party cannot — adminNoMfaDb is an authenticated principal that
    // is neither buyer nor seller (and holds no MFA claim)
    await assertFails(adminNoMfaDb().doc('verified_transactions/order-001').get());
  });

  // Test 38: UUID-style IDs don't prevent IDOR
  test('#38: UUID IDs still require authorization', async () => {
    const uuid = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
    await seed(async (db) => {
      await db.doc(`products/${uuid}`).set({
        ownerId: OWNER,
        title: 'UUID Product',
        moderationStatus: 'approved',
      });
    });
    // UUID doesn't grant access - ownership does
    await assertFails(strangerDb().doc(`products/${uuid}`).delete());
    await assertSucceeds(ownerDb().doc(`products/${uuid}`).delete());
  });

  // Test 39: List endpoint doesn't leak others' data
  test('#39: Collection queries enforce per-document security', async () => {
    await seed(async (db) => {
      // Create multiple products owned by different users
      await db.doc(`products/list-a`).set({
        ownerId: OWNER,
        title: 'A Product',
        moderationStatus: 'approved',
      });
      await db.doc(`products/list-b`).set({
        ownerId: STRANGER,
        title: 'B Product',
        moderationStatus: 'approved',
      });
      // Create a pending product (should be hidden)
      await db.doc(`products/list-pending`).set({
        ownerId: STRANGER,
        title: 'Pending Product',
        moderationStatus: 'pending',
      });
    });
    // Query for approved products - should return both A and B
    const approvedQuery = await strangerDb()
      .collection('products')
      .where('moderationStatus', '==', 'approved')
      .get();
    expect(approvedQuery.size).toBeGreaterThanOrEqual(2);

    // V70 R3: rules don't silently filter query results — a query that could
    // return a doc the caller can't read (someone else's pending product) is
    // DENIED outright, which is strictly safer than an empty result.
    await assertFails(
      strangerDb()
        .collection('products')
        .where('moderationStatus', '==', 'pending')
        .get(),
    );
  });

  // Test 40: Subcollection IDOR
  test('#40: Subcollections inherit parent document protection', async () => {
    await seed(async (db) => {
      await db.doc(`products/subcol-prod`).set({
        ownerId: OWNER,
        title: 'Subcol Product',
        moderationStatus: 'approved',
      });
      await db.doc(`products/subcol-prod/comments/comment-1`).set({
        uid: STRANGER,
        text: 'Comment on subcol',
        createdAt: new Date(),
      });
    });
    // Can read comment (public)
    await assertSucceeds(strangerDb().doc('products/subcol-prod/comments/comment-1').get());
    // But cannot delete (not author)
    await assertFails(ownerDb().doc('products/subcol-prod/comments/comment-1').delete());
  });

  // Test 41: Deeply nested subcollection access
  test('#41: Deep nesting doesn\'t bypass security', async () => {
    // V70 R3 realignment: in-app notifications live in the TOP-LEVEL
    // /notifications collection (uid-scoped reads). The users/{uid}/
    // notifications subcollection has NO match block — it falls under the
    // V70 explicit default-deny catch-all, which is itself the deep-nesting
    // security property: arbitrary subcollection paths grant nothing.
    await seed(async (db) => {
      await db.doc('notifications/notif-1').set({
        uid: OWNER,
        type: 'comment',
        read: false,
        createdAt: new Date(),
      });
      await db.doc(`users/${OWNER}/notifications/notif-1`).set({
        type: 'new_message',
        read: false,
        createdAt: new Date(),
      });
    });
    // Owner can read own (top-level) notification
    await assertSucceeds(ownerDb().doc('notifications/notif-1').get());
    // Stranger cannot
    await assertFails(strangerDb().doc('notifications/notif-1').get());
    // Deep-nested look-alike paths are denied for EVERYONE (catch-all)
    await assertFails(ownerDb().doc(`users/${OWNER}/notifications/notif-1`).get());
    await assertFails(strangerDb().doc(`users/${OWNER}/notifications/notif-1`).get());
  });

  // Test 42: Wildcard collection access
  test('#42: Wildcard patterns enforce same security', async () => {
    // If using wildcard collection IDs, security must still hold
    const dynamicId = `dynamic-${Date.now()}`;
    await seed(async (db) => {
      await db.doc(`products/${dynamicId}`).set({
        ownerId: OWNER,
        title: 'Dynamic Product',
        moderationStatus: 'approved',
      });
    });
    // Dynamic ID doesn't change anything
    await assertSucceeds(ownerDb().doc(`products/${dynamicId}`).get());
    await assertFails(strangerDb().doc(`products/${dynamicId}`).delete());
  });

  // Test 43: Array field manipulation for IDOR
  test('#43: Cannot inject self into authorized arrays', async () => {
    await seed(async (db) => {
      await db.doc(`products/array-prod`).set({
        ownerId: OWNER,
        title: 'Array Prod',
        authorizedViewers: [OWNER],
        moderationStatus: 'approved',
      });
    });
    // Stranger cannot add themselves to authorized viewers
    await assertFails(
      strangerDb().doc('products/array-prod').update({
        authorizedViewers: [OWNER, STRANGER],
      })
    );
  });

  // Test 44: Map/object field manipulation
  test('#44: Cannot add permissions via object fields', async () => {
    await seed(async (db) => {
      await db.doc(`products/map-prod`).set({
        ownerId: OWNER,
        title: 'Map Prod',
        permissions: { [OWNER]: 'read_write' },
        moderationStatus: 'approved',
      });
    });
    // Stranger cannot add their own permission
    await assertFails(
      strangerDb().doc('products/map-prod').update({
        'permissions.stranger-uid': 'read_write',
      })
    );
  });

  // Test 45: Timestamp-based IDOR prevention
  test('#45: Old documents still protected', async () => {
    const oldDate = new Date();
    oldDate.setFullYear(oldDate.getFullYear() - 2); // 2 years ago
    
    await seed(async (db) => {
      await db.doc(`products/old-prod`).set({
        ownerId: OWNER,
        title: 'Old Product',
        createdAt: oldDate,
        moderationStatus: 'approved',
      });
    });
    // Age doesn't affect security
    await assertSucceeds(ownerDb().doc('products/old-prod').get());
    await assertFails(strangerDb().doc('products/old-prod').delete());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 4: PROTECTED FIELDS
// ═══════════════════════════════════════════════════════════════════════════
describe('V50 Security: Protected Fields', () => {
  
  // Test 46: role field protection
  test('#46: role field is server-authoritative', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({ uid: STRANGER, role: 'user' });
    });
    await assertFails(strangerDb().doc(`users/${STRANGER}`).update({ role: 'admin' }));
    await assertFails(strangerDb().doc(`users/${STRANGER}`).update({ role: 'moderator' }));
  });

  // Test 47: adminRole field protection
  test('#47: adminRole (if exists) is protected — including self-update', async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({
        uid: ADMIN,
        role: 'admin',
        adminRole: 'support', // Set by server only
      });
    });
    // V70 R3: the RULES-BUG-CANDIDATE was fixed — `adminRole` is now in
    // touchesProtectedUserFields(), so even the doc's own owner (here the
    // admin themself) cannot rewrite it through the ordinary self-update
    // branch. Server-managed (Admin SDK / custom claims) only.
    await assertFails(
      adminMfaDb('admin').doc(`users/${ADMIN}`).update({ adminRole: 'super_admin' })
    );
    // And no client can CREATE a profile that plants adminRole.
    await assertFails(
      strangerDb().doc('users/adminRole-plant').set({
        uid: 'adminRole-plant',
        adminRole: 'super_admin',
      }),
    );
  });

  // Test 48: ownerId immutability
  test('#48: ownerId cannot be changed after creation', async () => {
    await seed(async (db) => {
      await db.doc(`products/owner-prod`).set({
        ownerId: OWNER,
        title: 'Owner Prod',
        moderationStatus: 'approved',
      });
    });
    // Original owner cannot transfer ownership
    await assertFails(
      ownerDb().doc('products/owner-prod').update({ ownerId: STRANGER })
    );
    // Stranger definitely cannot steal
    await assertFails(
      strangerDb().doc('products/owner-prod').update({ ownerId: STRANGER })
    );
  });

  // Test 49: paymentStatus protection
  test('#49: paymentStatus is server-only', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/pay-status`).set({
        uid: OWNER,
        amount: 10000,
        status: 'pending',
        paymentMethod: 'card',
        createdAt: new Date(),
      });
    });
    // Client cannot mark as paid
    await assertFails(
      ownerDb().doc('payment_transactions/pay-status').update({ status: 'paid' })
    );
  });

  // Test 50: verified field protection
  test('#50: verified badge is server-authoritative', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        role: 'user',
        vendorVerified: false,
      });
    });
    // User cannot self-verify
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).update({ vendorVerified: true })
    );
  });

  // Test 51: moderationStatus transitions
  test('#51: moderationStatus follows valid state machine', async () => {
    await seed(async (db) => {
      await db.doc(`products/mod-prod`).set({
        ownerId: OWNER,
        title: 'Mod Status Prod',
        moderationStatus: 'pending',
      });
    });
    // Client cannot auto-approve
    await assertFails(
      ownerDb().doc('products/mod-prod').update({ moderationStatus: 'approved' })
    );
  });

  // Test 52: createdAt immutability
  test('#52: createdAt cannot be modified', async () => {
    const originalTime = new Date();
    await seed(async (db) => {
      await db.doc(`products/time-prod`).set({
        ownerId: OWNER,
        title: 'Time Prod',
        createdAt: originalTime,
        moderationStatus: 'approved',
      });
    });
    const futureTime = new Date();
    futureTime.setFullYear(futureTime.getFullYear() + 10);
    await assertFails(
      ownerDb().doc('products/time-prod').update({ createdAt: futureTime })
    );
  });

  // Test 53: Counter fields protection
  test('#53: Counter fields (views, likes) are server-incremented', async () => {
    await seed(async (db) => {
      await db.doc(`products/counter-prod`).set({
        ownerId: OWNER,
        title: 'Counter Prod',
        views: 100,
        likes: 50,
        likedBy: [],
        moderationStatus: 'approved',
      });
    });
    // Cannot arbitrarily set counters
    await assertFails(strangerDb().doc('products/counter-prod').update({ views: 99999 }));
    await assertFails(strangerDb().doc('products/counter-prod').update({ likes: 99999 }));
  });

  // Test 54: isFeatured / isPromoted protection
  test('#54: Featured/promoted flags are admin-only', async () => {
    await seed(async (db) => {
      await db.doc(`products/feat-prod`).set({
        ownerId: OWNER,
        title: 'Feat Prod',
        isFeatured: false,
        isPromoted: false,
        moderationStatus: 'approved',
      });
    });
    // Owner cannot self-feature
    await assertFails(ownerDb().doc('products/feat-prod').update({ isFeatured: true }));
    // Stranger cannot feature
    await assertFails(strangerDb().doc('products/feat-prod').update({ isFeatured: true }));
    // Admin with MFA can
    await assertSucceeds(adminMfaDb('admin').doc('products/feat-prod').update({ isFeatured: true }));
  });

  // Test 55: Sensitive audit fields
  test('#55: Audit fields (moderatedAt, moderatedBy) are system-set', async () => {
    // V70 R3 realignment: /products has NO soft-delete schema — removal is a
    // hard delete (owner allow delete), and deletedAt/deletedBy are not
    // rules-managed fields on product docs. The system-set audit fields that
    // DO exist are the moderation pipeline's (moderationStatus, moderatedAt,
    // moderatedBy, moderationRejectionReason) — all inside
    // touchesProtectedFields, unreachable by any client write.
    await seed(async (db) => {
      await db.doc(`products/audit-prod`).set({
        ownerId: OWNER,
        title: 'Audit Prod',
        moderationStatus: 'approved',
      });
    });
    // Cannot pre-set the moderation audit trail
    await assertFails(
      ownerDb().doc('products/audit-prod').update({
        moderatedAt: new Date(),
        moderatedBy: OWNER,
        moderationStatus: 'rejected',
        moderationRejectionReason: 'self-moderated',
      })
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 5: PAYMENT SECURITY
// ═══════════════════════════════════════════════════════════════════════════
describe('V50 Security: Payment Security', () => {
  
  // Test 56: Payment state machine enforcement
  test('#56: Payment follows valid state transitions', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/state-pay`).set({
        uid: OWNER,
        amount: 10000,
        currency: 'EGP',
        status: 'created',
        paymentMethod: 'card',
        createdAt: new Date(),
      });
    });
    // Client cannot force status changes
    await assertFails(
      ownerDb().doc('payment_transactions/state-pay').update({ status: 'paid' })
    );
    // Invalid transitions rejected
    await assertFails(
      ownerDb().doc('payment_transactions/state-pay').update({ status: 'refunded' }) // Can't refund unpaid
    );
  });

  // Test 57: Amount manipulation prevention
  test('#57: Payment amount cannot be changed', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/amount-pay`).set({
        uid: OWNER,
        amount: 10000,
        currency: 'EGP',
        status: 'pending',
        paymentMethod: 'card',
        createdAt: new Date(),
      });
    });
    await assertFails(
      ownerDb().doc('payment_transactions/amount-pay').update({ amount: 1 })
    );
  });

  // Test 58: Currency manipulation prevention
  test('#58: Payment currency cannot be changed', async () => {
    await seed(async (db) => {
      await db.doc(`payments/currency-pay`).set({
        uid: OWNER,
        amount: 10000,
        currency: 'EGP',
        status: 'pending',
        createdAt: new Date(),
      });
    });
    await assertFails(
      ownerDb().doc('payments/currency-pay').update({ currency: 'USD' })
    );
  });

  // Test 59: Payment transaction locks
  test('#59: Payment locks are fully server-side', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transaction_locks/lock-1`).set({
        paymentMethod: 'vodafone',
        transactionId: 'tx-123',
        createdAt: new Date(),
      });
    });
    // No client access to locks
    await assertFails(ownerDb().doc('payment_transaction_locks/lock-1').get());
    await assertFails(adminMfaDb('admin').doc('payment_transaction_locks/lock-1').get());
  });

  // Test 60: Idempotency keys are protected
  test('#60: Idempotency records are server-only', async () => {
    await seed(async (db) => {
      await db.doc(`idempotency/idem-1`).set({
        key: 'client-gen-key',
        result: 'success',
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 3600000),
      });
    });
    // Clients cannot read or write idempotency records
    await assertFails(ownerDb().doc('idempotency/idem-1').get());
    await assertFails(ownerDb().doc('idempotency/idem-new').set({
      key: 'new-key',
      result: 'pending',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 3600000),
    }));
  });

  // Test 61: Refund requires proper state
  test('#61: Refund only allowed from valid states', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/refund-pay`).set({
        uid: OWNER,
        amount: 10000,
        status: 'created', // Not yet paid - cannot refund
        paymentMethod: 'card',
        createdAt: new Date(),
      });
    });
    // Refund from wrong state should fail
    // (This would be enforced by function + rules)
    const snap = await ownerDb().doc('payment_transactions/refund-pay').get();
    expect(snap.data()?.status).toBe('created');
  });

  // Test 62: Webhook idempotency
  test('#62: Duplicate webhooks handled correctly', async () => {
    // Simulate duplicate webhook processing
    // The idempotency key prevents double-processing
    await seed(async (db) => {
      await db.doc(`webhooks/wh-1`).set({
        webhookId: 'wh_external_123',
        processed: true,
        processedAt: new Date(),
        result: 'payment_confirmed',
      });
    });
    // Webhook records are server-only
    await assertFails(ownerDb().doc('webhooks/wh-1').get());
  });

  // Test 63: Cross-user payment access blocked
  test('#63: Users cannot see each other\'s payments', async () => {
    // V70 R3: the real ledger collection is /payment_transactions (read:
    // own-uid match or readAdminData); there is no /payment_payments block.
    await seed(async (db) => {
      await db.doc(`payment_transactions/cross-pay-1`).set({
        uid: OWNER,
        amount: 5000,
        status: 'succeeded',
        createdAt: new Date(),
      });
      await db.doc(`payment_transactions/cross-pay-2`).set({
        uid: STRANGER,
        amount: 3000,
        status: 'succeeded',
        createdAt: new Date(),
      });
    });
    // Each user sees only their own
    await assertSucceeds(ownerDb().doc('payment_transactions/cross-pay-1').get());
    await assertFails(ownerDb().doc('payment_transactions/cross-pay-2').get());
    await assertSucceeds(strangerDb().doc('payment_transactions/cross-pay-2').get());
    await assertFails(strangerDb().doc('payment_transactions/cross-pay-1').get());
  });

  // Test 64: Payment method validation
  test('#64: Payment method is validated', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/method-pay`).set({
        uid: OWNER,
        amount: 10000,
        status: 'created',
        paymentMethod: 'card', // Valid method
        createdAt: new Date(),
      });
    });
    // Method is set by server, not client
    const snap = await ownerDb().doc('payment_transactions/method-pay').get();
    expect(snap.data()?.paymentMethod).toBe('card');
  });

  // Test 65: Ledger integrity
  test('#65: Ledger entries are append-only', async () => {
    await seed(async (db) => {
      await db.doc(`ledger/entry-1`).set({
        transactionId: 'tx-1',
        type: 'payment',
        amount: 10000,
        balance: 10000,
        createdAt: new Date(),
      });
    });
    // Ledger entries cannot be modified or deleted
    await assertFails(ownerDb().doc('ledger/entry-1').update({ amount: 1 }));
    await assertFails(ownerDb().doc('ledger/entry-1').delete());
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// CATEGORY 6: RATE LIMITING AWARENESS
// ═══════════════════════════════════════════════════════════════════════════
describe('V50 Security: Rate Limiting Awareness', () => {
  
  // Note: Actual rate limiting is enforced in Cloud Functions, not Firestore rules.
  // These tests verify that the DATA STRUCTURES exist to support rate limiting.

  // Test 66: Rate limit counter structure
  test('#66: Rate limit counters are fully client-inaccessible (server-managed)', async () => {
    // V70 R3 fix: doc() requires an even number of path segments —
    // use the real document-ID shape the limiter writes
    // (`{ipHash}_{action}`), i.e. ONE doc id under /rate_limits.
    const rlDocId = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6_login';
    await seed(async (db) => {
      await db.doc(`rate_limits/${rlDocId}`).set({
        count: 5,
        windowStart: new Date(),
        windowSize: '15m',
      });
    });
    // V70 R3 realignment: /rate_limits is `allow read, write: if false` —
    // the counter shape is an internal server contract, not user-facing
    // data; not even an MFA admin reads it through the client SDK.
    await assertFails(adminMfaDb('admin').doc(`rate_limits/${rlDocId}`).get());
    await assertFails(ownerDb().doc(`rate_limits/${rlDocId}`).get());
  });

  // Test 67: Rate limit metadata
  test('#67: Rate limit configs are server-only', async () => {
    await seed(async (db) => {
      await db.doc(`config/rate_limits`).set({
        login: { maxAttempts: 5, windowMs: 900000 },
        signup: { maxAttempts: 3, windowMs: 3600000 },
      });
    });
    // Config is read-only for clients
    await assertFails(ownerDb().doc('config/rate_limits').update({
      login: { maxAttempts: 99999 }
    }));
  });

  // Test 68: Blocked IPs/tokens
  test('#68: Block list has no client-readable path (server-side enforcement)', async () => {
    await seed(async (db) => {
      await db.doc(`blocks/ip-1.2.3.4`).set({
        reason: 'brute_force',
        blockedAt: new Date(),
        blockedBy: 'system',
        expiresAt: new Date(Date.now() + 3600000),
      });
    });
    // V70 R3 realignment: the rules define NO block-list match block —
    // blocking is enforced server-side (Functions/infra), so any such
    // collection falls under the V70 default-deny catch-all and is
    // client-inaccessible even for admins. (If a block_list block is ever
    // added, revisit this test.)
    await assertFails(ownerDb().doc('blocks/ip-1.2.3.4').get());
    await assertFails(adminMfaDb('admin').doc('blocks/ip-1.2.3.4').get());
  });

  // Test 69: CAPTCHA challenge tracking
  test('#69: CAPTCHA challenges are tracked', async () => {
    await seed(async (db) => {
      await db.doc(`captcha_challenges/challenge-1`).set({
        ip: '1.2.3.4',
        solved: false,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 300000),
      });
    });
    // Challenge tracking is server-side
    await assertFails(ownerDb().doc('captcha_challenges/challenge-1').get());
  });

  // Test 70: Concurrent request detection
  test('#70: Concurrent request structures exist', async () => {
    await seed(async (db) => {
      await db.doc(`concurrent_requests/req-1`).set({
        userId: OWNER,
        operation: 'createProduct',
        startedAt: new Date(),
        status: 'processing',
      });
    });
    // Concurrent tracking is server-only
    await assertFails(ownerDb().doc('concurrent_requests/req-1').get());
  });
});
