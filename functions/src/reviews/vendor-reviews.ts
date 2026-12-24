// ============================================================
//  V22 Phase 15 — Reviews: vendor reviews + rating aggregation
// ============================================================
//
//  createVendorReview — onCall. One review per (vendor, reviewer)
//  (doc id `${vendorId}_${reviewerId}`). Server-trusted reviewer
//  name/avatar.
//
//  onVendorReviewWritten — onDocumentWritten('vendor_reviews/
//  {reviewId}'). Recomputes vendorRating + vendorReviewsCount on
//  users/{vendorId} from the actual review subcollection. Fixes the
//  pre-V20 bug where the aggregation ran client-side and always
//  failed with permission-denied.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, assertDocId, assertString,
  readRateLimit, writeRateLimit, getServerProfile, writeAuditLog,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';

export const createVendorReview = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const vendorId = assertDocId(req.data?.vendorId, 'vendorId', 128, true)!;
  const comment = assertString(req.data?.comment, 'comment', 500, true)!;
  const rating = req.data?.rating;
  if (vendorId === uid) throw new HttpsError('invalid-argument', 'لا يمكنك تقييم نفسك');
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new HttpsError('invalid-argument', 'التقييم يجب أن يكون من 1 إلى 5');
  }

  const [vendorSnap, profile] = await Promise.all([
    db.collection('users').doc(vendorId).get(),
    getServerProfile(uid),
  ]);
  if (!vendorSnap.exists) throw new HttpsError('not-found', 'البائع غير موجود');

  const reviewRef = db.collection('vendor_reviews').doc(`${vendorId}_${uid}`);
  await db.runTransaction(async (tx) => {
    const [rateState, existing] = await Promise.all([
      readRateLimit(tx, uid, 'vendorReview'),
      tx.get(reviewRef),
    ]);
    if (existing.exists) throw new HttpsError('already-exists', 'لقد قمت بتقييم هذا البائع من قبل');
    writeRateLimit(tx, rateState);
    tx.create(reviewRef, {
      vendorId,
      reviewerId: uid,
      reviewerName: profile.name,
      reviewerAvatar: profile.avatar,
      rating,
      comment,
      hidden: false, // V46 P0 #1 complement — default visible
      createdAt: FieldValue.serverTimestamp(),
    });
  });
  return { id: reviewRef.id };
});

/**
 * BUG FIX: vendor rating aggregation used to run client-side
 * (src/lib/vendor-service.ts _refreshVendorRating), calling
 * updateDoc(users/{vendorId}, {...}) straight from the reviewer's browser.
 * That write always failed with permission-denied — firestore.rules only
 * lets a user write their OWN /users doc or lets an admin write any doc,
 * and the reviewer is never the vendor (enforced by the review's own
 * create rule). The failure was silently swallowed, so vendorRating /
 * vendorReviewsCount never actually updated.
 *
 * Fixed by moving the aggregation here: this runs with Admin SDK
 * privileges (bypasses Security Rules) any time a review is created,
 * edited, or removed for a vendor, and keeps users/{vendorId} in sync.
 */
export const onVendorReviewWritten = onDocumentWritten('vendor_reviews/{reviewId}', async (event) => {
  const before = event.data?.before.exists ? event.data.before.data() : null;
  const after = event.data?.after.exists ? event.data.after.data() : null;
  const vendorId = after?.vendorId || before?.vendorId;
  if (!vendorId) return;

  const snap = await db.collection('vendor_reviews').where('vendorId', '==', vendorId).where('hidden', '==', false).get();
  const ratings = snap.docs.map((d) => Number(d.data().rating) || 0);
  const reviewsCount = ratings.length;
  const avgRating = reviewsCount > 0 ? ratings.reduce((s, r) => s + r, 0) / reviewsCount : 0;

  await db.collection('users').doc(vendorId).update({
    vendorRating: Math.round(avgRating * 10) / 10,
    vendorReviewsCount: reviewsCount,
  }).catch((err) => {
    // e.g. the vendor's user doc doesn't exist (shouldn't happen in
    // practice) — log but don't throw, this is a non-critical background job.
    logger.error('Failed to update vendor rating', { vendorId, err });
  });
});

/**
 * V46 P0 #1 complement — moderator-only soft-hide of a vendor review.
 * Same pattern as hideProductReview: preserves the audit trail and the
 * (vendorId, reviewerId) uniqueness lock so the same reviewer can't
 * spam a replacement review after hiding.
 */
export const hideVendorReview = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  const { uid } = await requireAdminRole(req, 'hide_vendor_review');
  const reviewId = assertDocId(req.data?.reviewId, 'reviewId', 256, true)!;
  const reason = assertString(req.data?.reason, 'reason', 500);

  const reviewRef = db.collection('vendor_reviews').doc(reviewId);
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
    action: 'ADMIN_HIDE_VENDOR_REVIEW',
    targetType: 'vendor_review',
    targetId: reviewId,
    reason,
  });
  return { hidden: true };
});
