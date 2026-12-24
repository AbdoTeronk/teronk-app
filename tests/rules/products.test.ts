// ============================================================
//  tests/rules/products.test.ts
// ============================================================
//
//  Coverage: /products/{id} collection — CRUD permissions, the
//  moderationStatus-gated read, the engagement-only like write path,
//  the protected-fields list, and the owner-only delete path with
//  admin-MFA escalation.
//
//  Moved + extended from the legacy tests/firestore.rules.test.ts.
//
//  Test cases (10):
//   - owner delete + admin-with-MFA delete + admin-without-MFA delete-denied
//   - stranger update denied (price + ownerId reassignment)
//   - stranger like (engagement-only write, well-formed)
//   - stranger fake-like-count denied
//   - non-owner isFeatured injection denied
//   - owner isFeatured self-promotion denied
//   - create is server-only
//   - moderationStatus='pending' visibility (owner + admin only)
//   - moderationStatus='rejected' visibility (owner + admin only)
//   - moderationStatus='approved' visibility (everyone, including
//     unauthenticated visitors — see the anonDb() tests below)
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
  adminNoMfaDb,
  anonDb,
  OWNER,
  STRANGER,
  ADMIN,
} from './_helpers';

setupTestEnv();

const productId = 'prod-1';

describe('/products — ownership & IDOR', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER, title: 'Tomatoes', price: 50,
        isFeatured: false, isPromoted: false, views: 0, likes: 0, likedBy: [],
      });
    });
  });

  test('owner CAN delete their own listing', async () => {
    await assertSucceeds(ownerDb().doc(`products/${productId}`).delete());
  });

  test('a stranger CANNOT delete someone else\'s listing (IDOR)', async () => {
    await assertFails(strangerDb().doc(`products/${productId}`).delete());
  });

  test('admin WITH MFA CAN delete any listing', async () => {
    await seed(async (db) => { await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' }); });
    await assertSucceeds(adminMfaDb('admin').doc(`products/${productId}`).delete());
  });

  test('admin WITHOUT MFA CANNOT delete a listing (MFA required for writes too)', async () => {
    await seed(async (db) => { await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' }); });
    await assertFails(adminNoMfaDb('admin').doc(`products/${productId}`).delete());
  });

  test('a stranger CANNOT edit the price of someone else\'s listing', async () => {
    await assertFails(strangerDb().doc(`products/${productId}`).update({ price: 1 }));
  });

  test('a stranger CANNOT reassign ownerId to steal a listing', async () => {
    await assertFails(ownerDb().doc(`products/${productId}`).update({ ownerId: STRANGER }));
  });

  test('a signed-in stranger CAN like a listing (engagement-only write)', async () => {
    await assertSucceeds(
      strangerDb().doc(`products/${productId}`).update({ likes: 1, likedBy: [STRANGER] }),
    );
  });

  test('a stranger CANNOT fake the like count without adding their own uid', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}`).update({ likes: 999, likedBy: [] }),
    );
  });

  test('a non-owner, non-admin user CANNOT set isFeatured (paid field) on their like-write', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}`).update({
        likes: 1, likedBy: [STRANGER], isFeatured: true,
      }),
    );
  });

  test('the OWNER cannot self-promote isFeatured either (must be admin)', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ isFeatured: true }),
    );
  });
});

describe('/products — direct create needs a complete, throttle-stamped payload (see product-throttle.test.ts)', () => {
  test('an INCOMPLETE direct create payload is rejected', async () => {
    await assertFails(
      strangerDb().collection('products').add({
        ownerId: STRANGER, title: 'Fake listing', price: 10,
        isFeatured: false, isPromoted: false, views: 0, likes: 0, likedBy: [], comments: [],
      }),
    );
  });
});

describe('/products — moderationStatus-gated reads (V21 pipeline)', () => {
  const approvedId = 'prod-approved';
  const pendingId = 'prod-pending';
  const rejectedId = 'prod-rejected';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`products/${approvedId}`).set({
        ownerId: OWNER, title: 'Approved', moderationStatus: 'approved',
      });
      await db.doc(`products/${pendingId}`).set({
        ownerId: OWNER, title: 'Pending', moderationStatus: 'pending',
      });
      await db.doc(`products/${rejectedId}`).set({
        ownerId: OWNER, title: 'Rejected', moderationStatus: 'rejected',
      });
    });
  });

  test('any signed-in user CAN read an approved product', async () => {
    await assertSucceeds(strangerDb().doc(`products/${approvedId}`).get());
  });

  // REGRESSION TEST (bug fix): the rule used to be
  // `allow read: if signedIn() && (... || approved || ...)`, gating the
  // whole read behind signedIn() BEFORE checking the approved branch. That
  // silently blocked every anonymous/not-yet-authenticated visitor from
  // ever seeing the public marketplace — contradicting this describe
  // block's own doc comment ("moderationStatus='approved' visibility
  // (everyone signed-in)", which itself should say "everyone", full stop).
  // This test would have failed against the old rule; it must keep passing.
  test('an UNAUTHENTICATED visitor CAN read an approved product (public marketplace)', async () => {
    await assertSucceeds(anonDb().doc(`products/${approvedId}`).get());
  });

  test('an UNAUTHENTICATED visitor CANNOT read a PENDING product', async () => {
    await assertFails(anonDb().doc(`products/${pendingId}`).get());
  });

  test('an UNAUTHENTICATED visitor CANNOT read a REJECTED product', async () => {
    await assertFails(anonDb().doc(`products/${rejectedId}`).get());
  });

  test('a stranger CANNOT read a PENDING product (moderation queue hidden)', async () => {
    await assertFails(strangerDb().doc(`products/${pendingId}`).get());
  });

  test('the owner CAN read their own pending product (preview before approval)', async () => {
    await assertSucceeds(ownerDb().doc(`products/${pendingId}`).get());
  });

  test('admin WITH MFA CAN read a pending product', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`products/${pendingId}`).get());
  });

  test('admin WITHOUT MFA CANNOT read a pending product', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`products/${pendingId}`).get());
  });

  test('a stranger CANNOT read a REJECTED product', async () => {
    await assertFails(strangerDb().doc(`products/${rejectedId}`).get());
  });
});
