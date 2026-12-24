// ============================================================
//  tests/rules/payments.test.ts
// ============================================================
//
//  Coverage: /payment_transactions/{txId} + /payment_transaction_locks.
//
//  payment_transactions is the V22 Phase 12 server-side ledger for
//  every Stripe PaymentIntent. Written ONLY by the Admin SDK
//  (recordPaymentTransaction inside submitPromotionRequest, the
//  Stripe webhook handler, reconcilePaymentTransactions). Clients
//  can NEVER write.
//
//  Read policy: a user can read their OWN transactions (uid match)
//  OR an admin with MFA can read any (for dispute resolution +
//  refund processing). readAdminData() enforces MFA so a stolen-
//  password admin can't enumerate payment history.
//
//  payment_transaction_locks is fully admin-SDK-only (no client
//  access) — these hold idempotency locks on Vodafone Cash
//  transaction IDs.
//
//  Test cases (8):
//   - owner read own transaction → PASS
//   - stranger read other's transaction → FAIL
//   - admin WITH MFA read → PASS
//   - admin WITHOUT MFA read → FAIL
//   - client create → FAIL
//   - client update → FAIL
//   - client delete → FAIL
//   - payment_transaction_locks: all client access denied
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
  OWNER,
  STRANGER,
  ADMIN,
} from './_helpers';

setupTestEnv();

const txId = 'pi_test_001';

describe('/payment_transactions — owner+admin read, admin-SDK-only write', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`payment_transactions/${txId}`).set({
        uid: OWNER, amount: 10000, currency: 'EGP', status: 'succeeded',
        paymentMethod: 'vodafone', transactionId: 'voda-tx-1', createdAt: new Date(),
      });
    });
  });

  test('the transaction OWNER can read their own payment record', async () => {
    await assertSucceeds(ownerDb().doc(`payment_transactions/${txId}`).get());
  });

  test('a stranger CANNOT read someone else\'s payment record', async () => {
    await assertFails(strangerDb().doc(`payment_transactions/${txId}`).get());
  });

  test('admin WITH MFA CAN read any payment record (dispute resolution)', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`payment_transactions/${txId}`).get());
  });

  test('admin WITHOUT MFA CANNOT read payment records (blocks payment history enumeration)', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`payment_transactions/${txId}`).get());
  });

  test('a client CANNOT create a payment_transactions doc directly (server-only ledger)', async () => {
    await assertFails(
      strangerDb().doc('payment_transactions/forged').set({
        uid: STRANGER, amount: 1, currency: 'EGP', status: 'succeeded',
      }),
    );
  });

  test('a client CANNOT update a payment_transactions doc (status flips must come from the webhook)', async () => {
    await assertFails(
      ownerDb().doc(`payment_transactions/${txId}`).update({ status: 'refunded' }),
    );
  });

  test('a client CANNOT delete a payment_transactions doc (tax/legal record retention)', async () => {
    await assertFails(
      ownerDb().doc(`payment_transactions/${txId}`).delete(),
    );
  });
});

describe('/payment_transaction_locks — fully admin-SDK-only', () => {
  const lockId = 'lock-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`payment_transaction_locks/${lockId}`).set({
        paymentMethod: 'vodafone', transactionId: 'tx-1', createdAt: new Date(),
      });
    });
  });

  test('a client CANNOT read a payment_transaction_lock', async () => {
    await assertFails(strangerDb().doc(`payment_transaction_locks/${lockId}`).get());
  });

  test('an admin WITH MFA CANNOT read/write a lock via the client SDK either', async () => {
    await assertFails(adminMfaDb('admin').doc(`payment_transaction_locks/${lockId}`).get());
    await assertFails(adminMfaDb('admin').doc(`payment_transaction_locks/${lockId}`).set({ x: 1 }));
  });
});
