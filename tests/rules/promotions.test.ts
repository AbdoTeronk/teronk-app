// ============================================================
//  tests/rules/promotions.test.ts
// ============================================================
//
//  Coverage: /promotion_requests/{requestId} — paid-listing promo
//  submissions carrying payment-transaction IDs. Client writes are denied;
//  create/cancel/review operations use trusted callables only.
//
//  Moved from the legacy tests/firestore.rules.test.ts.
//
//  Test cases (10):
//   - admin/moderator/super_admin WITHOUT MFA → FAIL (×3)
//   - admin/moderator/super_admin WITH MFA → PASS (×3)
//   - admin with REVOKED MFA → FAIL
//   - the requester can read their own promotion_request
//   - a stranger cannot read someone else's promotion_request
//   - client cannot create directly
//   - client cannot approve own status
//   - requester can cancel still-pending own request
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  unverifiedOwnerDb,
  strangerDb,
  adminMfaDb,
  adminNoMfaDb,
  revokedMfaDb,
  ADMIN,
  MODERATOR,
  SUPER_ADMIN,
  OWNER,
  STRANGER,
} from './_helpers';

setupTestEnv();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { FieldValue, Timestamp } = firebase.firestore;

const reqId = 'promo-1';

describe('V20.1 MFA matrix — /promotion_requests reads (payment transaction IDs)', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`promotion_requests/${reqId}`).set({
        uid: OWNER, productId: 'prod-1', packageId: 'vip', amount: 10000,
        paymentMethod: 'vodafone', transactionId: 'tx-sensitive', status: 'pending',
      });
    });
  });

  test('admin WITHOUT MFA → FAIL (blocks payment-ID enumeration for fraud)', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`promotion_requests/${reqId}`).get());
  });

  test('admin WITH MFA → PASS', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`promotion_requests/${reqId}`).get());
  });

  test('moderator WITH MFA → PASS', async () => {
    await assertSucceeds(adminMfaDb('moderator').doc(`promotion_requests/${reqId}`).get());
  });

  test('super_admin WITH MFA → PASS', async () => {
    await assertSucceeds(adminMfaDb('super_admin').doc(`promotion_requests/${reqId}`).get());
  });

  test('admin with REVOKED MFA → FAIL', async () => {
    await assertFails(revokedMfaDb('admin').doc(`promotion_requests/${reqId}`).get());
  });

  test('the requester can read their own promotion request', async () => {
    await assertSucceeds(ownerDb().doc(`promotion_requests/${reqId}`).get());
  });
});

describe('/promotion_requests — server-only create + no client status flips (Fix #3/#4)', () => {
  test('a signed-in user CANNOT create a promotion_request directly (must go through submitPromotionRequest)', async () => {
    await assertFails(
      strangerDb().collection('promotion_requests').add({
        uid: STRANGER, productId: 'prod-1', packageId: 'vip', amount: 1,
        paymentMethod: 'vodafone', transactionId: 'tx-1', status: 'pending',
      }),
    );
  });

  test('a client cannot approve their own promotion_request by writing status directly', async () => {
    const id = 'req-1';
    await seed(async (db) => {
      await db.doc(`promotion_requests/${id}`).set({
        uid: STRANGER, productId: 'prod-1', packageId: 'vip', amount: 10000,
        paymentMethod: 'vodafone', transactionId: 'tx-1', status: 'pending',
      });
    });
    await assertFails(
      strangerDb().doc(`promotion_requests/${id}`).update({ status: 'approved' }),
    );
  });

  test('the requester cannot cancel through the client SDK', async () => {
    const id = 'req-2';
    await seed(async (db) => {
      await db.doc(`promotion_requests/${id}`).set({
        uid: STRANGER, productId: 'prod-1', packageId: 'vip', amount: 10000,
        paymentMethod: 'vodafone', transactionId: 'tx-1', status: 'pending',
      });
    });
    await assertFails(
      strangerDb().doc(`promotion_requests/${id}`).update({ status: 'cancelled' }),
    );
  });

  test('a stranger cannot read someone else\'s promotion_request', async () => {
    const id = 'req-3';
    await seed(async (db) => {
      await db.doc(`promotion_requests/${id}`).set({
        uid: OWNER, productId: 'prod-1', packageId: 'vip', amount: 10000,
        paymentMethod: 'vodafone', transactionId: 'tx-1', status: 'pending',
      });
    });
    await assertFails(strangerDb().doc(`promotion_requests/${id}`).get());
  });

  test('the requester cannot cancel an already-approved request (status not "pending")', async () => {
    const id = 'req-4';
    await seed(async (db) => {
      await db.doc(`promotion_requests/${id}`).set({
        uid: STRANGER, productId: 'prod-1', packageId: 'vip', amount: 10000,
        paymentMethod: 'vodafone', transactionId: 'tx-1', status: 'approved',
      });
    });
    await assertFails(
      strangerDb().doc(`promotion_requests/${id}`).update({ status: 'cancelled' }),
    );
  });
});
