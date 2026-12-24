// Spark (free-tier) direct-write model for vendor verification + promotions.
// Requires the Firestore emulator (`npm run test:rules`).
import { describe, beforeEach, test } from 'vitest';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import {
  setupTestEnv, assertFails, assertSucceeds, seed,
  ownerDb, strangerDb, unverifiedOwnerDb, adminMfaDb, adminNoMfaDb, ADMIN, OWNER, STRANGER,
} from './_helpers';

setupTestEnv();
const { FieldValue, Timestamp } = firebase.firestore;

const B = 'https://firebasestorage.googleapis.com/v0/b/proj.firebasestorage.app/o';
const url = (folder: string, uid: string, name = 'a1b2c3d4-0000.jpg') =>
  `${B}/teronk%2F${folder}%2F${uid}%2F${name}?alt=media&token=11111111-2222-3333-4444-555555555555`;

// ───────────── Vendor verification ─────────────
const verif = (uid: string, over: Record<string, unknown> = {}) => ({
  userId: uid, userName: 'Name', idImageUrl: url('verifications', uid),
  selfieUrl: null, status: 'pending', submittedAt: FieldValue.serverTimestamp(),
  reviewedAt: null, rejectionReason: null, ...over,
});

describe('vendor_verifications — owner submit', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
    });
  });
  test('owner creates a valid pending request', async () => {
    await assertSucceeds(ownerDb().doc(`vendor_verifications/${OWNER}`).set(verif(OWNER)));
  });
  test('unverified e-mail is denied', async () => {
    await assertFails(unverifiedOwnerDb().doc(`vendor_verifications/${OWNER}`).set(verif(OWNER)));
  });
  test("other user's folder URL is denied", async () => {
    await assertFails(ownerDb().doc(`vendor_verifications/${OWNER}`).set(verif(OWNER, { idImageUrl: url('verifications', STRANGER) })));
  });
  test('receipts-folder URL is denied', async () => {
    await assertFails(ownerDb().doc(`vendor_verifications/${OWNER}`).set(verif(OWNER, { idImageUrl: url('promotion-receipts', OWNER) })));
  });
  test('pre-approved status is denied', async () => {
    await assertFails(ownerDb().doc(`vendor_verifications/${OWNER}`).set(verif(OWNER, { status: 'approved' })));
  });
  test('doc id of another user is denied', async () => {
    await assertFails(ownerDb().doc(`vendor_verifications/${STRANGER}`).set(verif(STRANGER)));
  });
  test('re-submit over a PENDING request is denied', async () => {
    await seed(async (db) => { await db.doc(`vendor_verifications/${OWNER}`).set({ ...verif(OWNER), submittedAt: Timestamp.now() }); });
    await assertFails(ownerDb().doc(`vendor_verifications/${OWNER}`).set(verif(OWNER)));
  });
  test('re-submit after REJECTION is allowed', async () => {
    await seed(async (db) => { await db.doc(`vendor_verifications/${OWNER}`).set({ ...verif(OWNER, { status: 'rejected' }), submittedAt: Timestamp.now() }); });
    await assertSucceeds(ownerDb().doc(`vendor_verifications/${OWNER}`).set(verif(OWNER)));
  });
});

describe('vendor_verifications — admin review (batch with users flag)', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user', vendorVerified: false });
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`vendor_verifications/${OWNER}`).set({ ...verif(OWNER), submittedAt: Timestamp.now() });
    });
  });
  const review = (db: firebase.firestore.Firestore, decision: 'approved' | 'rejected', flag: boolean) => {
    const b = db.batch();
    b.update(db.doc(`vendor_verifications/${OWNER}`), { status: decision, reviewedAt: FieldValue.serverTimestamp(), reviewedBy: ADMIN, rejectionReason: null });
    b.update(db.doc(`users/${OWNER}`), { vendorVerified: flag, vendorVerifiedAt: FieldValue.serverTimestamp() });
    return b.commit();
  };
  test('admin+MFA approves and sets the badge', async () => {
    await assertSucceeds(review(adminMfaDb('admin') as never, 'approved', true));
  });
  test('admin without MFA is denied', async () => {
    await assertFails(review(adminNoMfaDb('admin') as never, 'approved', true));
  });
  test('badge cannot be set when the decision is rejected', async () => {
    await assertFails(review(adminMfaDb('admin') as never, 'rejected', true));
  });
  test('owner cannot self-approve or set the badge', async () => {
    await assertFails(ownerDb().doc(`vendor_verifications/${OWNER}`).update({ status: 'approved' }));
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ vendorVerified: true }));
  });
});

// ───────────── Promotions ─────────────
const lockId = (m: string, t: string) => `${m}_${t.toLowerCase()}`;
const submit = (db: firebase.firestore.Firestore, o: { amount?: number; pkg?: string; tx?: string; proof?: string; lock?: boolean; uidOnLock?: string } = {}) => {
  const tx = o.tx ?? 'TX-12345';
  const b = db.batch();
  b.set(db.doc('promotion_requests/p1'), {
    uid: OWNER, productId: 'prod1', productTitle: 'T', packageId: o.pkg ?? 'basic', amount: o.amount ?? 200,
    paymentMethod: 'vodafone', transactionId: tx, senderInfo: null,
    paymentProofUrl: o.proof ?? url('promotion-receipts', OWNER), status: 'pending', createdAt: FieldValue.serverTimestamp(),
  });
  if (o.lock !== false) {
    b.set(db.doc(`payment_transaction_locks/${lockId('vodafone', tx)}`), {
      uid: o.uidOnLock ?? OWNER, requestId: 'p1', paymentMethod: 'vodafone', transactionId: tx, createdAt: FieldValue.serverTimestamp(),
    });
  }
  return b.commit();
};

describe('promotion_requests — owner submit (manual payment)', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
      await db.doc('products/prod1').set({ ownerId: OWNER, title: 'T', isSold: false });
    });
  });
  test('valid request + lock succeeds', async () => { await assertSucceeds(submit(ownerDb() as never)); });
  test('wrong amount for package is denied', async () => { await assertFails(submit(ownerDb() as never, { amount: 1 })); });
  test('cheaper package price with premium id is denied', async () => { await assertFails(submit(ownerDb() as never, { pkg: 'premium', amount: 200 })); });
  test('missing lock is denied', async () => { await assertFails(submit(ownerDb() as never, { lock: false })); });
  test('receipt from another folder is denied', async () => { await assertFails(submit(ownerDb() as never, { proof: url('promotion-receipts', STRANGER) })); });
  test('non-owner of the product is denied', async () => {
    await seed(async (db) => { await db.doc('products/prod1').set({ ownerId: STRANGER, title: 'T' }); });
    await assertFails(submit(ownerDb() as never));
  });
  test('sold product is denied', async () => {
    await seed(async (db) => { await db.doc('products/prod1').set({ ownerId: OWNER, title: 'T', isSold: true }); });
    await assertFails(submit(ownerDb() as never));
  });
  test('reusing the same reference is denied', async () => {
    await assertSucceeds(submit(ownerDb() as never));
    await assertFails(submit(ownerDb() as never));
  });
  test('unverified e-mail is denied', async () => { await assertFails(submit(unverifiedOwnerDb() as never)); });
});

describe('promotion_requests — admin review', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc('products/prod1').set({ ownerId: OWNER, title: 'T', isFeatured: false, isPromoted: false });
      await db.doc('promotion_requests/p1').set({ uid: OWNER, productId: 'prod1', packageId: 'basic', amount: 200, paymentMethod: 'vodafone', transactionId: 'TX-12345', paymentProofUrl: url('promotion-receipts', OWNER), status: 'pending' });
    });
  });
  const approve = (db: firebase.firestore.Firestore, days: number) => {
    const b = db.batch();
    b.update(db.doc('promotion_requests/p1'), { status: 'approved', reviewedBy: ADMIN, reviewedAt: FieldValue.serverTimestamp(), rejectionReason: null });
    b.update(db.doc('products/prod1'), {
      isFeatured: true, isPromoted: true, promotedPackage: 'basic',
      promotedAt: FieldValue.serverTimestamp(), promotedUntil: Timestamp.fromMillis(Date.now() + days * 86_400_000),
    });
    return b.commit();
  };
  test('admin+MFA approves with the exact 2-day window', async () => { await assertSucceeds(approve(adminMfaDb('admin') as never, 2)); });
  test('admin cannot grant extra days', async () => { await assertFails(approve(adminMfaDb('admin') as never, 30)); });
  test('admin without MFA is denied', async () => { await assertFails(approve(adminNoMfaDb('admin') as never, 2)); });
  test('owner cannot approve own request or feature own product', async () => {
    await assertFails(ownerDb().doc('promotion_requests/p1').update({ status: 'approved' }));
    await assertFails(ownerDb().doc('products/prod1').update({ isFeatured: true }));
  });
});
