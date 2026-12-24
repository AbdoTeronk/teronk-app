// ============================================================
//  V22 Phase 15 — Reviews: product reviews (verified-transaction gated)
// ============================================================
//
//  createProductReview — onCall. Buyer must have a verified_transaction
//  with the seller (status='initiated') to leave a review. One review
//  per (product, reviewer) — doc id `${productId}_${reviewerId}`. The
//  transaction is marked 'consumed' on review so it can't be reused.
//
//  onProductReviewWritten — onDocumentWritten('products/{productId}/
//  reviews/{reviewId}'). Recomputes product.rating + product.reviewsCount
//  from the actual review subcollection.
//
//  hideProductReview — onCall (moderator-only). Soft-hides a review.
//  Audit-logged.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, assertDocId, assertString,
  readRateLimit, writeRateLimit, writeAuditLog, getServerProfile, Sentry,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';

/**
 * V20: Product reviews (verified-transaction gated).
 *
 * Replaces the legacy mockReviews (src/data.ts) which were a static UI
 * placeholder. Real reviews now live in products/{id}/reviews/{reviewId}
 * and are gated by verified-transaction eligibility — see
 * ProductContact above (formerly VerifiedTransaction). One review per (productId, reviewerId):
 * the doc id is `{productId}_{reviewerId}` so a second write would
 * overwrite the first, but we allow only create (not update) so the
 * rating can't be edited after submission (prevents score manipulation).
 *
 * Rating aggregation is server-authoritative: the onProductReviewWritten
 * trigger recomputes product.rating + product.reviewsCount whenever a
 * review doc is created/hidden/unhidden, so the parent doc's aggregate
 * fields can NEVER drift from the actual review subcollection.
 */
export const createProductReview = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const rating = req.data?.rating;
  const comment = assertString(req.data?.comment, 'comment', 1000, true)!;
  const commentEn = assertString(req.data?.commentEn, 'commentEn', 1000);
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new HttpsError('invalid-argument', 'التقييم يجب أن يكون من 1 إلى 5');
  }

  const profile = await getServerProfile(uid);
  const productRef = db.collection('products').doc(productId);
  const reviewRef = productRef.collection('reviews').doc(`${productId}_${uid}`);
  const txDocId = `${productId}_${uid}`;
  const txRef = db.collection('verified_transactions').doc(txDocId);

  await db.runTransaction(async (tx) => {
    const [productSnap, reviewSnap, txSnap, rateState] = await Promise.all([
      tx.get(productRef),
      tx.get(reviewRef),
      tx.get(txRef),
      readRateLimit(tx, uid, 'productReview'),
    ]);
    if (!productSnap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');
    if (productSnap.data()?.ownerId === uid) {
      throw new HttpsError('invalid-argument', 'لا يمكنك تقييم إعلانك');
    }
    if (reviewSnap.exists) {
      throw new HttpsError('already-exists', 'لقد قمت بتقييم هذا الإعلان من قبل');
    }
    if (!txSnap.exists) {
      throw new HttpsError('failed-precondition', 'يجب التواصل مع البائع أولًا قبل التقييم');
    }
    const txData = txSnap.data() || {};
    if (txData.status !== 'initiated') {
      throw new HttpsError('failed-precondition', 'أهلية التقييم غير صالحة أو مُلغاة');
    }
    writeRateLimit(tx, rateState);

    tx.create(reviewRef, {
      productId,
      reviewerId: uid,
      reviewerName: profile.name,
      reviewerAvatar: profile.avatar,
      rating,
      comment,
      ...(commentEn ? { commentEn } : {}),
      transactionId: txDocId,
      hidden: false,
      createdAt: FieldValue.serverTimestamp(),
    });

    // Mark the transaction as consumed so it can't be reused.
    tx.update(txRef, { status: 'consumed', consumedAt: FieldValue.serverTimestamp() });
  });

  return { id: reviewRef.id };
});

/**
 * V20: Rating aggregation trigger. Fires whenever a product review is
 * created, hidden (by moderator/seller), or unhidden, and recomputes the
 * parent product's `rating` + `reviewsCount` from the actual review
 * subcollection — so the aggregate can NEVER drift from the source data
 * (the bug that vendor reviews had before onVendorReviewWritten fixed it
 * for /vendor_reviews; this mirrors that pattern for product reviews).
 */
export const onProductReviewWritten = onDocumentWritten('products/{productId}/reviews/{reviewId}', async (event) => {
  const productId = event.params.productId;
  const productRef = db.collection('products').doc(productId);
  try {
    const snap = await productRef.collection('reviews').where('hidden', '==', false).get();
    const ratings = snap.docs.map((d) => Number(d.data().rating) || 0);
    const reviewsCount = ratings.length;
    const avgRating = reviewsCount > 0 ? ratings.reduce((s, r) => s + r, 0) / reviewsCount : 0;
    await productRef.update({
      rating: Math.round(avgRating * 10) / 10,
      reviewsCount,
    });
  } catch (err) {
    logger.error('Failed to aggregate product reviews', { productId, err });
    Sentry.captureException(err, { tags: { productId } });
  }
});

/**
 * V20: moderator-only soft-hide of a product review. Same pattern as
 * hideComment — preserves the audit trail and the (productId, reviewerId)
 * uniqueness lock so the same buyer can't spam a replacement.
 */
export const hideProductReview = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  const { uid } = await requireAdminRole(req, 'hide_product_review');
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const reviewId = assertDocId(req.data?.reviewId, 'reviewId', 160, true)!;
  const reason = assertString(req.data?.reason, 'reason', 500);

  const reviewRef = db.collection('products').doc(productId).collection('reviews').doc(reviewId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(reviewRef);
    if (!snap.exists) throw new HttpsError('not-found', 'التقييم غير موجود');
    if (snap.data()?.hidden === true) throw new HttpsError('failed-precondition', 'التقييم مخفي بالفعل');
    tx.update(reviewRef, {
      hidden: true,
      hiddenBy: uid,
      hiddenAt: FieldValue.serverTimestamp(),
      ...(reason ? { hideReason: reason } : {}),
    });
  });
  await writeAuditLog({
    actorId: uid,
    action: 'ADMIN_HIDE_PRODUCT_REVIEW',
    targetType: 'product_review',
    targetId: `${productId}/${reviewId}`,
    reason,
  });
  return { hidden: true };
});
