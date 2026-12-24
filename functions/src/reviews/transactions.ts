// ============================================================
//  V22 Phase 15 — Reviews: verified transactions (review eligibility)
// ============================================================
//
//  createVerifiedTransaction — onCall. A buyer may only leave a
//  product review after a verified transaction. The "transaction" is
//  server-attested: it's created here when the buyer sends their FIRST
//  message to the seller through the in-app chat (ChatModal calls
//  createVerifiedTransaction on first send). One per (buyer, product)
//  — idempotent return on the second attempt.
//
//  revokeVerifiedTransaction — onCall (seller-only). Marks a
//  transaction as 'revoked' (e.g. buyer sent spam/abuse), which
//  invalidates any review already written against it.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, assertDocId, assertString,
  readRateLimit, writeRateLimit, writeAuditLog,
} from '../config.js';

/**
 * V20: Verified transactions — review eligibility.
 *
 * A buyer may only leave a product review after a verified transaction.
 * The "transaction" is server-attested: it's created here when the buyer
 * sends their FIRST message to the seller through the in-app chat
 * (ChatModal calls createVerifiedTransaction on first send). This is the
 * same trust model as Airbnb/Amazon — you can only review something you
 * actually engaged with, which prevents competitors from review-bombing
 * each other's listings.
 *
 * One ProductContact per (buyer, product). A second contact attempt
 * returns the existing transaction id (idempotent). A seller can revoke
 * a transaction (marking the contact as spam) via revokeVerifiedTransaction,
 * which also invalidates any review written against it.
 */
export const createVerifiedTransaction = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;

  const productRef = db.collection('products').doc(productId);
  const txRef = db.collection('verified_transactions').doc(`${productId}_${uid}`);

  let result = { id: txRef.id, created: false };
  await db.runTransaction(async (tx) => {
    const [productSnap, existingSnap, rateState] = await Promise.all([
      tx.get(productRef),
      tx.get(txRef),
      readRateLimit(tx, uid, 'verifiedTransaction'),
    ]);
    if (!productSnap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');
    const ownerId = String(productSnap.data()?.ownerId || '');
    if (ownerId === uid) {
      // A seller contacting their own listing doesn't create eligibility —
      // would let sellers self-review. Return the existing/noop instead of
      // erroring so the chat flow isn't broken for the seller viewing their
      // own product's contact button.
      return;
    }
    if (existingSnap.exists) {
      const existing = existingSnap.data() || {};
      if (existing.status === 'revoked') {
        throw new HttpsError('permission-denied', 'تم إلغاء أهليتك للتقييم على هذا الإعلان');
      }
      // Already initiated — idempotent return, no rate-limit consumption.
      return;
    }
    writeRateLimit(tx, rateState);
    tx.create(txRef, {
      productId,
      productOwnerId: ownerId,
      buyerId: uid,
      status: 'initiated',
      initiatedAt: FieldValue.serverTimestamp(),
    });
    result = { id: txRef.id, created: true };
  });
  return result;
});

/**
 * Seller-only: revoke a buyer's verified transaction (e.g. the buyer
 * sent spam/abuse through the chat). Revokes review eligibility AND
 * hides any review already written against this transaction, so a
 * bad-actor buyer can't leave a parting shot after being blocked.
 */
export const revokeVerifiedTransaction = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const transactionId = assertDocId(req.data?.transactionId, 'transactionId', 160, true)!;
  const reason = assertString(req.data?.reason, 'reason', 500);

  const txRef = db.collection('verified_transactions').doc(transactionId);
  await db.runTransaction(async (tx) => {
    // V20.1: rate-limit BEFORE the transaction read so an attacker can't
    // burn a Firestore read per request by enumerating transaction IDs.
    const rateState = await readRateLimit(tx, uid, 'revoke');
    const snap = await tx.get(txRef);
    if (!snap.exists) throw new HttpsError('not-found', 'العملية غير موجودة');
    const data = snap.data() || {};
    if (data.productOwnerId !== uid) {
      throw new HttpsError('permission-denied', 'يمكن فقط مالك الإعلان إلغاء أهلية التقييم');
    }
    writeRateLimit(tx, rateState);
    if (data.status === 'revoked') return;
    tx.update(txRef, {
      status: 'revoked',
      revokedAt: FieldValue.serverTimestamp(),
      revokedBy: uid,
      ...(reason ? { revokeReason: reason } : {}),
    });

    // Hide any review written against this transaction.
    if (data.productId && data.buyerId) {
      const reviewRef = db.collection('products').doc(data.productId)
        .collection('reviews').doc(`${data.productId}_${data.buyerId}`);
      const reviewSnap = await tx.get(reviewRef);
      if (reviewSnap.exists && !reviewSnap.data()?.hidden) {
        tx.update(reviewRef, {
          hidden: true,
          hiddenBy: uid,
          hiddenAt: FieldValue.serverTimestamp(),
          hideReason: 'transaction_revoked',
        });
      }
    }
  });
  await writeAuditLog({
    actorId: uid,
    action: 'SELLER_REVOKED_TRANSACTION',
    targetType: 'verified_transaction',
    targetId: transactionId,
    reason,
  });
  return { revoked: true };
});
