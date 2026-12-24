// ============================================================
//  tests/rules/saved-searches.test.ts
// ============================================================
//
//  Coverage: /saved_searches/{id} + its /notified_products/{productId}
//  subcollection — the saved-search / price-alert feature added in
//  functions/src/products/saved-searches.ts.
//
//  Read policy: owner-only.
//  Write policy: FREE_TIER_MODE (V60) — createSavedSearch /
//    deleteSavedSearch onCall functions are unreachable on Spark, so the
//    owner now creates + deletes their OWN docs directly (uid == auth.uid,
//    active starts true, maxPrice must be null or a positive number).
//    The client is otherwise trusted for exactly ONE direct mutation:
//    toggling `active` on/off. Any other field in an update must be
//    rejected (diff().affectedKeys().hasOnly(['active'])).
//
//  notified_products/{productId}: an idempotency/dedup marker written
//  only by the matchSavedSearchesOnProductApproved trigger (Admin SDK).
//  Not client-readable or writable under any identity — it's an
//  internal log, not user-facing data.
//
//  Test cases (12):
//   - owner CAN read own saved_searches doc
//   - stranger CANNOT read another user's saved_searches doc
//   - admin WITH MFA CANNOT read another user's saved_searches doc (owner-only by design)
//   - owner CAN create a saved_searches doc directly (V60 FREE_TIER fallback)
//   - forged create (other uid / inactive / bad maxPrice) → FAIL
//   - owner CAN delete their own saved_searches doc directly (V60 FREE_TIER fallback)
//   - stranger CANNOT delete another user's saved_searches doc
//   - owner CAN toggle `active` off on their own doc
//   - owner CAN toggle `active` back on
//   - owner CANNOT change any other field via update (e.g. maxPrice) even alongside active
//   - stranger CANNOT toggle `active` on another user's doc
//   - nobody (owner included) can read or write the notified_products marker subcollection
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
  OWNER,
  ADMIN,
} from './_helpers';

setupTestEnv();

describe('/saved_searches/{id} — owner read + direct create/delete (V60) + active-only toggle', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc('saved_searches/alert-1').set({
        uid: OWNER,
        query: 'قمح',
        queryLower: 'قمح',
        category: 'grains',
        maxPrice: 500,
        active: true,
        createdAt: new Date(),
      });
    });
  });

  test('the owner CAN read their own saved_searches doc', async () => {
    await assertSucceeds(ownerDb().doc('saved_searches/alert-1').get());
  });

  test('a stranger CANNOT read another user\'s saved_searches doc', async () => {
    await assertFails(strangerDb().doc('saved_searches/alert-1').get());
  });

  test('an admin WITH MFA CANNOT read another user\'s saved_searches doc (owner-only by design)', async () => {
    await assertFails(adminMfaDb('admin').doc('saved_searches/alert-1').get());
  });

  // FREE_TIER_MODE (V60): createSavedSearch is unreachable on Spark, so a
  // well-formed direct create by the owner is allowed (uid == auth.uid,
  // active == true, maxPrice null-or-positive).
  test('the owner CAN create a saved_searches doc directly (V60 FREE_TIER fallback for createSavedSearch)', async () => {
    await assertSucceeds(
      strangerDb().doc('saved_searches/direct-1').set({
        uid: 'stranger-uid',
        query: 'ذرة',
        queryLower: 'ذرة',
        category: null,
        maxPrice: null,
        active: true,
        createdAt: new Date(),
      }),
    );
  });

  test('a client CANNOT create a saved_searches doc for (or from) another uid', async () => {
    // Forged uid: the create rule pins request.resource.data.uid == auth.uid.
    await assertFails(
      strangerDb().doc('saved_searches/rogue-1').set({
        uid: OWNER,
        query: 'ذرة',
        queryLower: 'ذرة',
        category: null,
        maxPrice: null,
        active: true,
        createdAt: new Date(),
      }),
    );
    // Price alerts must start active (a dormant alert is a forged shape)
    // and maxPrice must be null or a positive number, never zero/negative.
    await assertFails(
      strangerDb().doc('saved_searches/rogue-2').set({
        uid: 'stranger-uid',
        query: 'ذرة',
        queryLower: 'ذرة',
        category: null,
        maxPrice: null,
        active: false,
        createdAt: new Date(),
      }),
    );
    await assertFails(
      strangerDb().doc('saved_searches/rogue-3').set({
        uid: 'stranger-uid',
        query: 'ذرة',
        queryLower: 'ذرة',
        category: null,
        maxPrice: -1,
        active: true,
        createdAt: new Date(),
      }),
    );
  });

  // FREE_TIER_MODE (V60): deleteSavedSearch is unreachable on Spark, so the
  // owner may delete their own doc directly (owner-only, enforced by
  // resource.data.uid == request.auth.uid).
  test('the owner CAN delete their own saved_searches doc directly (V60 FREE_TIER fallback for deleteSavedSearch)', async () => {
    await seed(async (db) => {
      await db.doc('saved_searches/direct-delete').set({
        uid: OWNER,
        query: 'قمح',
        queryLower: 'قمح',
        category: 'grains',
        maxPrice: 500,
        active: true,
        createdAt: new Date(),
      });
    });
    await assertSucceeds(ownerDb().doc('saved_searches/direct-delete').delete());
  });

  test('a stranger CANNOT delete another user\'s saved_searches doc (owner-only delete)', async () => {
    await assertFails(strangerDb().doc('saved_searches/alert-1').delete());
  });

  test('the owner CAN toggle `active` off on their own doc', async () => {
    await assertSucceeds(ownerDb().doc('saved_searches/alert-1').update({ active: false }));
  });

  test('the owner CAN toggle `active` back on', async () => {
    await seed(async (db) => {
      await db.doc('saved_searches/alert-1').update({ active: false });
    });
    await assertSucceeds(ownerDb().doc('saved_searches/alert-1').update({ active: true }));
  });

  test('the owner CANNOT change any other field via update, even alongside active (diff().hasOnly([\'active\']))', async () => {
    await assertFails(
      ownerDb().doc('saved_searches/alert-1').update({ active: false, maxPrice: 999999 }),
    );
    await assertFails(
      ownerDb().doc('saved_searches/alert-1').update({ maxPrice: 999999 }),
    );
  });

  test('a stranger CANNOT toggle `active` on another user\'s doc', async () => {
    await assertFails(strangerDb().doc('saved_searches/alert-1').update({ active: false }));
  });

  describe('/saved_searches/{id}/notified_products/{productId} — internal dedup marker', () => {
    beforeEach(async () => {
      await seed(async (db) => {
        await db.doc('saved_searches/alert-1/notified_products/product-1').set({
          productId: 'product-1',
          notifiedAt: new Date(),
        });
      });
    });

    test('the owner of the parent saved_searches doc CANNOT read the marker', async () => {
      await assertFails(ownerDb().doc('saved_searches/alert-1/notified_products/product-1').get());
    });

    test('a stranger CANNOT read the marker', async () => {
      await assertFails(strangerDb().doc('saved_searches/alert-1/notified_products/product-1').get());
    });

    test('an admin WITH MFA CANNOT read the marker (Admin-SDK-only internal log)', async () => {
      await assertFails(adminMfaDb('admin').doc('saved_searches/alert-1/notified_products/product-1').get());
    });

    test('the owner CANNOT write a marker directly', async () => {
      await assertFails(
        ownerDb().doc('saved_searches/alert-1/notified_products/product-2').set({
          productId: 'product-2',
          notifiedAt: new Date(),
        }),
      );
    });
  });
});
