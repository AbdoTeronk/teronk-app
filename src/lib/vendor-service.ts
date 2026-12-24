// ============================================================
//  Vendor Service — Reviews & Verification  (Teronk v8)
// ============================================================

import {
  collection, doc, getDoc, getDocs, setDoc, serverTimestamp, writeBatch,
  query, where, orderBy, limit, getAggregateFromServer, count, average,
} from 'firebase/firestore';
import { getDb, getAuthInstance } from './firebase';
import { submitVerificationRequestRemote, reviewVerificationRequestRemote } from './firebase/functions/admin';
import { FREE_TIER_MODE } from './free-tier-flags';
import type { VendorReview, VendorVerification } from '../types';

import { createLogger } from './logger';
import { createAsyncKeyedCache } from './async-cache';
import { isSafeMediaUrl } from './url-safety';

const msg = (ar: string, en: string): string =>
  typeof document !== 'undefined' && document.documentElement?.lang === 'en' ? en : ar;
const log = createLogger('lib:vendor-service');

// ─── Live vendor rating summary ────────────────────────────────────────────
//
// BUG FIX: `Product.farmerRating` / `farmerReviewsCount` are hardcoded to 0
// at listing creation time (see AddProductView.tsx) and NOTHING in the
// codebase ever updates them afterward — real vendor reviews are only
// ever aggregated live, client-side, inside VendorRatingModal when a user
// actually opens it. The result: the always-visible "seller rating" badge
// on every product card / details page showed a permanent, misleading 0,
// even for sellers with plenty of real 5-star reviews. Fix: a small
// server-side aggregate query (count()/average() — downloads zero review
// documents, cheap even on the free tier), with a short in-memory cache
// so rendering many product cards for the same seller doesn't fire a
// duplicate aggregate query per card.
const RATING_CACHE_TTL_MS = 5 * 60 * 1000;
// A failed aggregate (missing index, permission error, offline…) is remembered
// for a minute so remounting cards — or React StrictMode's double effect in
// dev — don't re-fire the same failing request and re-log the same error.
const RATING_ERROR_BACKOFF_MS = 60 * 1000;

interface RatingSummary { average: number; count: number }

async function loadVendorRating(vendorId: string): Promise<RatingSummary> {
  const db = getDb();
  if (!db) throw new Error('Firestore is not initialised');
  const snap = await getAggregateFromServer(
    query(collection(db, 'vendor_reviews'), where('vendorId', '==', vendorId), where('hidden', '==', false)),
    { count: count(), average: average('rating') },
  );
  const data = snap.data();
  return { average: Math.round((data.average ?? 0) * 10) / 10, count: data.count };
}

// Concurrent callers for the same vendor share ONE in-flight query, successes
// are cached for RATING_CACHE_TTL_MS and failures for RATING_ERROR_BACKOFF_MS
// (see lib/async-cache.ts for why finished-success-only caching was not enough).
const ratingCache = createAsyncKeyedCache<RatingSummary>(loadVendorRating, {
  ttlMs: RATING_CACHE_TTL_MS,
  errorTtlMs: RATING_ERROR_BACKOFF_MS,
  fallback: () => ({ average: 0, count: 0 }),
  onError: (err) => log.error('Error computing vendor rating summary:', err instanceof Error ? err : undefined),
});

export async function getVendorRatingSummary(vendorId: string): Promise<RatingSummary> {
  if (!vendorId) return { average: 0, count: 0 };
  // Firebase not initialised yet: answer with zeros but do NOT cache that.
  if (!getDb()) return { average: 0, count: 0 };
  // Return a copy so callers can never mutate the shared cached object.
  return { ...(await ratingCache.get(vendorId)) };
}

// Called after a new review is submitted so the just-reviewed vendor's
// badge reflects it immediately instead of showing the stale cached value
// for up to RATING_CACHE_TTL_MS.
export function invalidateVendorRatingCache(vendorId: string): void {
  ratingCache.invalidate(vendorId);
}

// ─── Vendor Reviews ────────────────────────────────────────────────────────

/**
 * Get all reviews for a vendor, sorted newest first (max 50).
 *
 * BUG FIX: guards against a missing/empty vendorId. Firestore's
 * `where('vendorId', '==', undefined)` throws a hard client-side error
 * ("Unsupported field value: undefined") instead of returning no results —
 * this was reachable whenever a caller rendered VendorRatingModal for a
 * product missing `ownerId` (e.g. legacy/malformed listing data), since
 * the modal is fed `vendorId={product.ownerId}` with no upstream check.
 */
export async function getVendorReviews(vendorId: string): Promise<VendorReview[]> {
  const db = getDb();
  if (!db || !vendorId) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'vendor_reviews'),
        where('vendorId', '==', vendorId),
        where('hidden', '==', false),
        orderBy('createdAt', 'desc'),
        limit(50),
      ),
    );
    return snap.docs.map(d => ({ id: d.id, ...d.data() } as VendorReview));
  } catch (err) {
    log.error('Error fetching vendor reviews:', err instanceof Error ? err : undefined);
    return [];
  }
}

/**
 * Returns true if `reviewerId` has already reviewed `vendorId`.
 * DocId convention: `${vendorId}_${reviewerId}` guarantees one review per pair.
 */
export async function hasReviewedVendor(
  vendorId: string,
  reviewerId: string,
): Promise<boolean> {
  const db = getDb();
  if (!db || !vendorId || !reviewerId) return false;
  try {
    const snap = await getDoc(doc(db, 'vendor_reviews', `${vendorId}_${reviewerId}`));
    return snap.exists();
  } catch {
    return false;
  }
}

/**
 * Submit a vendor review.
 * Throws if the user has already reviewed this vendor.
 *
 * FREE_TIER_MODE: TEMPORARY (Spark-tier MVP — no Blaze, createVendorReview
 * Cloud Function undeployed): direct client create, replacing the
 * Function. Doc id forced to `${vendorId}_${reviewerId}` (mirrors
 * hasReviewedVendor's convention above) — a second attempt hits
 * `allow update: if false` in firestore.rules instead of overwriting.
 * NOT reproduced (real limitation, not a rules gap): reviewerName/
 * reviewerAvatar are trusted from the client's own profile (no
 * getServerProfile() without a Function) — same trust model already
 * accepted elsewhere in this codebase under free tier. The vendor's
 * denormalized rating is NOT updated here for the same reason product
 * ratings aren't: the UI computes the average live from this
 * collection instead, so it can never drift.
 * Revert to createVendorReviewRemote() once Blaze + the Function are back.
 */
export async function submitVendorReview(
  review: Omit<VendorReview, 'id'>,
): Promise<void> {
  const db = getDb();
  const auth = getAuthInstance();
  if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
  const user = auth.currentUser;

  const rating = review.rating;
  const comment = review.comment.trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new Error('التقييم غير صالح');
  }
  if (!comment || comment.length > 1000) {
    throw new Error('نص التعليق غير صالح');
  }
  if (review.vendorId === user.uid) {
    throw new Error('لا يمكنك تقييم نفسك');
  }

  const docId = `${review.vendorId}_${user.uid}`;
  await setDoc(doc(db, 'vendor_reviews', docId), {
    vendorId: review.vendorId,
    reviewerId: user.uid,
    reviewerName: user.displayName || 'مستخدم',
    reviewerAvatar: user.photoURL ?? null,
    rating,
    comment,
    hidden: false,
    createdAt: serverTimestamp(),
  });
  invalidateVendorRatingCache(review.vendorId);
}

// ─── Vendor Verification ───────────────────────────────────────────────────

/**
 * Submit a vendor verification request. Spark (FREE_TIER_MODE): direct write
 * constrained by firestore.rules. Blaze: trusted callable.
 */
export async function submitVerificationRequest(
  request: Omit<VendorVerification, 'id' | 'status' | 'submittedAt'>,
): Promise<void> {
  const auth = getAuthInstance();
  if (!auth?.currentUser) throw new Error(msg('يجب تسجيل الدخول', 'Please sign in first'));
  if (!FREE_TIER_MODE) {
    await submitVerificationRequestRemote({
      idImageUrl: request.idImageUrl,
      ...(request.selfieUrl ? { selfieUrl: request.selfieUrl } : {}),
    });
    return;
  }
  // Spark mode: direct write, fully constrained by firestore.rules
  // (own doc id, own Storage folder URLs, status 'pending', server time).
  // Re-submission is only allowed by the rules after a rejection.
  const db = getDb();
  if (!db) throw new Error(msg('الخدمة غير متاحة حاليًا', 'Service is currently unavailable'));
  const user = auth.currentUser;
  if (user.emailVerified !== true && !user.phoneNumber) {
    throw new Error(msg('يجب تفعيل بريدك الإلكتروني أو رقم هاتفك قبل إرسال طلب التوثيق', 'Please verify your email or phone number before submitting'));
  }
  const uid = user.uid;
  const folderMarker = `/o/teronk%2Fverifications%2F${encodeURIComponent(uid)}%2F`;
  if (!isSafeMediaUrl(request.idImageUrl) || !request.idImageUrl.includes(folderMarker)) {
    throw new Error(msg('رابط صورة الهوية غير صالح', 'Invalid ID image URL'));
  }
  if (request.selfieUrl) {
    if (!isSafeMediaUrl(request.selfieUrl) || !request.selfieUrl.includes(folderMarker)) {
      throw new Error(msg('رابط صورة السيلفي غير صالح', 'Invalid selfie URL'));
    }
    if (request.selfieUrl === request.idImageUrl) {
      throw new Error(msg('صورة السيلفي يجب أن تختلف عن صورة الهوية', 'Selfie must be a different image from the ID'));
    }
  }
  await setDoc(doc(db, 'vendor_verifications', uid), {
    userId: uid,
    userName: (request.userName || auth.currentUser.displayName || 'مستخدم').slice(0, 120),
    idImageUrl: request.idImageUrl,
    selfieUrl: request.selfieUrl ?? null,
    status: 'pending',
    submittedAt: serverTimestamp(),
    reviewedAt: null,
    rejectionReason: null,
  });
}

/**
 * Fetch the verification record for a specific user.
 */
export async function getMyVerification(
  userId: string,
): Promise<VendorVerification | null> {
  const db = getDb();
  if (!db) return null;
  try {
    const snap = await getDoc(doc(db, 'vendor_verifications', userId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...snap.data() } as VendorVerification;
  } catch (err) {
    log.error('Error fetching verification status:', err instanceof Error ? err : undefined);
    return null;
  }
}

/**
 * Admin: fetch all pending verification requests (FIFO order).
 */
export async function getPendingVerifications(): Promise<VendorVerification[]> {
  const db = getDb();
  if (!db) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'vendor_verifications'),
        where('status', '==', 'pending'),
        orderBy('submittedAt', 'asc'),
        limit(50),
      ),
    );
    return snap.docs.map(d => ({ id: d.id, ...d.data() } as VendorVerification));
  } catch (err) {
    log.error('Error fetching pending verifications:', err instanceof Error ? err : undefined);
    return [];
  }
}

/**
 * Admin review is performed by the trusted callable, which enforces RBAC/MFA
 * and atomically updates the verification record and user verification flag.
 */
export async function reviewVerification(
  userId: string,
  decision: 'approved' | 'rejected',
  rejectionReason?: string,
): Promise<void> {
  if (!FREE_TIER_MODE) {
    await reviewVerificationRequestRemote({ userId, decision, rejectionReason });
    return;
  }
  const db = getDb();
  const reviewer = getAuthInstance()?.currentUser;
  if (!db || !reviewer) throw new Error(msg('يجب تسجيل الدخول', 'Please sign in first'));
  const verifRef = doc(db, 'vendor_verifications', userId);
  const verifSnap = await getDoc(verifRef);
  if (!verifSnap.exists()) throw new Error(msg('طلب التوثيق غير موجود', 'Verification request not found'));
  if (verifSnap.data().status !== 'pending') throw new Error(msg('تمت مراجعة هذا الطلب مسبقًا', 'This request has already been reviewed'));
  // One atomic batch: the rules tie users/{uid}.vendorVerified to this decision.
  const batch = writeBatch(db);
  batch.update(doc(db, 'vendor_verifications', userId), {
    status: decision,
    reviewedAt: serverTimestamp(),
    reviewedBy: reviewer.uid,
    rejectionReason: decision === 'rejected'
      ? (rejectionReason?.trim().slice(0, 500) || 'لم يتم اجتياز متطلبات التوثيق')
      : null,
  });
  batch.update(doc(db, 'users', userId), {
    vendorVerified: decision === 'approved',
    vendorVerifiedAt: serverTimestamp(),
  });
  await batch.commit();
}
