// ============================================================
//  V22 Phase 15 — Compliance: GDPR (data export + account deletion)
// ============================================================
//
//  exportMyData — onCall. GDPR Art. 20 right to data portability.
//  Returns EVERY user-authored document (including comments and product
//  reviews written on other users' pages) in bounded pages; the client
//  follows `next` until it is null. No account is too large to export.
//  Rate-limited to 1 COMPLETED export per 24h.
//
//  deleteMyAccount — onCall. GDPR Art. 17 right to erasure.
//  Anonymizes the profile + verification docs, hard-deletes devices
//  + notifications + Auth user, PRESERVES marketplace transaction
//  records (tax/anti-fraud legal obligation). Idempotent.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
// recursiveDelete is a method on the Firestore instance in firebase-admin v12+; not an exported function.
import { logger } from 'firebase-functions/v2';
import { FieldPath } from 'firebase-admin/firestore';
import {
  db, auth, FieldValue, MUTATION_CALL_OPTIONS,
  readRateLimit, writeRateLimit, Sentry,
} from '../config.js';
// V46 P0 #5 — MFA verification for account deletion.
// R12: proportional gate — fresh login for everyone, real MFA only for
// privileged roles and for users who actually enrolled a factor.
import { requireRecentReauth } from '../auth/require-mfa.js';
// V70.2 R9: pure helpers (unit-tested without an emulator) — see
// compliance/product-anonymization.ts.
import {
  buildSellerAnonymizationPatch,
  isActiveListing,
  buildCommentAnonymizationPatch,
  buildProductReviewAnonymizationPatch,
  buildQaAnonymizationPatch,
  buildVendorReviewAnonymizationPatch,
} from './product-anonymization.js';
import { commitInChunks } from './erasure.js';
import { markLinkedAssetsOrphaned } from '../media/cloudinary.js';
import {
  buildExportPage,
  parseExportCursor,
  type ExportSection,
  type ExportDoc,
} from './export-pages.js';

// ─── Export sections ────────────────────────────────────────────────────────
//  Order matters only for the cursor (section index). Every query is bound
//  to the caller's uid, so a forged cursor can never reach another user's
//  data — at worst it skips or repeats the caller's own documents.

function collectionAccepts(collectionPath: string): (p: string) => boolean {
  const depth = collectionPath.split('/').length + 1;
  return (p) => p.startsWith(`${collectionPath}/`) && p.split('/').length === depth;
}
function groupAccepts(collectionId: string): (p: string) => boolean {
  return (p) => {
    const segs = p.split('/');
    return segs.length >= 2 && segs.length % 2 === 0 && segs[segs.length - 2] === collectionId;
  };
}

function querySection(
  name: string,
  key: string,
  accepts: (path: string) => boolean,
  makeQuery: () => FirebaseFirestore.Query,
  shape: (d: FirebaseFirestore.QueryDocumentSnapshot) => Record<string, unknown>,
): ExportSection {
  return {
    name,
    key,
    accepts,
    async fetch(afterPath, limit): Promise<ExportDoc[]> {
      let q = makeQuery().orderBy(FieldPath.documentId());
      if (afterPath) q = q.startAfter(db.doc(afterPath));
      const snap = await q.limit(limit).get();
      return snap.docs.map((d) => ({ path: d.ref.path, value: shape(d) }));
    },
  };
}

const plain = (d: FirebaseFirestore.QueryDocumentSnapshot): Record<string, unknown> => ({ id: d.id, ...d.data() });
const withParent = (parentKey: string) => (d: FirebaseFirestore.QueryDocumentSnapshot): Record<string, unknown> => ({
  id: d.id,
  [parentKey]: d.ref.parent.parent?.id ?? null,
  ...d.data(),
});

function buildExportSections(uid: string): ExportSection[] {
  const profilePath = `users/${uid}`;
  return [
    {
      name: 'profile',
      key: 'profile',
      accepts: (p) => p === profilePath,
      async fetch(afterPath): Promise<ExportDoc[]> {
        if (afterPath) return [];
        const snap = await db.collection('users').doc(uid).get();
        return snap.exists ? [{ path: snap.ref.path, value: (snap.data() ?? {}) as Record<string, unknown> }] : [];
      },
    },
    querySection('devices', 'devices', collectionAccepts(`users/${uid}/devices`),
      () => db.collection('users').doc(uid).collection('devices'),
      (d) => { const { token: _token, ...rest } = d.data(); return { id: d.id, ...rest }; }),
    querySection('products', 'products', collectionAccepts('products'),
      () => db.collection('products').where('ownerId', '==', uid), plain),
    querySection('community_questions', 'communityQuestions', collectionAccepts('community_questions'),
      () => db.collection('community_questions').where('authorId', '==', uid), plain),
    // collectionGroup: a user may have answered questions owned by others.
    querySection('answers', 'communityAnswers', groupAccepts('answers'),
      () => db.collectionGroup('answers').where('authorId', '==', uid), withParent('parentQuestionId')),
    // R12: comments + product reviews live under OTHER users' products.
    // Needs the COLLECTION_GROUP single-field indexes already declared in
    // firestore.indexes.json (comments.uid, reviews.reviewerId).
    querySection('product_comments', 'productComments', groupAccepts('comments'),
      () => db.collectionGroup('comments').where('uid', '==', uid), withParent('parentProductId')),
    querySection('product_reviews', 'productReviews', groupAccepts('reviews'),
      () => db.collectionGroup('reviews').where('reviewerId', '==', uid), withParent('parentProductId')),
    querySection('vendor_verifications', 'vendorVerifications', collectionAccepts('vendor_verifications'),
      () => db.collection('vendor_verifications').where('userId', '==', uid), plain),
    querySection('vendor_reviews', 'vendorReviews', collectionAccepts('vendor_reviews'),
      () => db.collection('vendor_reviews').where('reviewerId', '==', uid), plain),
    // The user is either buyer OR seller; the client merges both sections
    // under one key and de-duplicates by id.
    querySection('transactions_as_buyer', 'verifiedTransactions', collectionAccepts('verified_transactions'),
      () => db.collection('verified_transactions').where('buyerId', '==', uid), plain),
    querySection('transactions_as_seller', 'verifiedTransactions', collectionAccepts('verified_transactions'),
      () => db.collection('verified_transactions').where('sellerId', '==', uid), plain),
    querySection('promotion_requests', 'promotionRequests', collectionAccepts('promotion_requests'),
      () => db.collection('promotion_requests').where('uid', '==', uid), plain),
    querySection('reports', 'reports', collectionAccepts('reports'),
      () => db.collection('reports').where('reporterId', '==', uid), plain),
    querySection('notifications', 'notifications', collectionAccepts('notifications'),
      () => db.collection('notifications').where('uid', '==', uid), plain),
  ];
}

/**
 * GDPR Art. 20 — Right to data portability (paged, complete).
 *
 * The user receives their OWN data (including phone + email — that is the
 * point of portability), so nothing is stripped except secrets (FCM device
 * tokens). Request: `{ cursor?: { s, a } }`. Response: one page
 * `{ schemaVersion: 2, uid, exportedAt, items, next, docCount }`; the
 * client repeats the call with `cursor: next` until `next === null`.
 *
 * Rate limits:
 *   • `export` — 1 COMPLETED export per 24h. Checked (read-only) on every
 *     page, consumed only on the FINAL page, so a network failure halfway
 *     never burns the user's daily export.
 *   • `exportPage` — bounds the total page calls per 24h so the callable
 *     cannot be used as a free Firestore scanner.
 *
 * NEVER logs the returned data — only counts + the audit-log entry.
 */
export const exportMyData = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;

  const sections = buildExportSections(uid);
  let cursor;
  try {
    cursor = parseExportCursor(req.data?.cursor, sections.length);
  } catch {
    throw new HttpsError('invalid-argument', 'مؤشر التصدير غير صالح');
  }

  await db.runTransaction(async (tx) => {
    await readRateLimit(tx, uid, 'export'); // throws resource-exhausted if a completed export is already in the window
    const pageState = await readRateLimit(tx, uid, 'exportPage');
    writeRateLimit(tx, pageState);
  });

  try {
    const page = await buildExportPage(sections, cursor);

    if (page.next === null) {
      // Final page: consume the daily export quota + audit (counts only).
      await db.runTransaction(async (tx) => {
        const state = await readRateLimit(tx, uid, 'export');
        writeRateLimit(tx, state);
      });
      // Audit log: NO payload contents — just the fact that an export
      // completed. admin_audit_logs is admin-only read.
      await db.collection('admin_audit_logs').add({
        action: 'EXPORT_MY_DATA',
        actorId: uid,
        targetType: 'user',
        targetId: uid,
        extra: { paged: true, finalPageDocs: page.docCount },
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    logger.info('exportMyData page served', { uid, docCount: page.docCount, final: page.next === null });

    return {
      schemaVersion: 2,
      uid,
      exportedAt: new Date().toISOString(),
      items: page.items,
      next: page.next,
      docCount: page.docCount,
    };
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    if (err instanceof RangeError) throw new HttpsError('invalid-argument', 'مؤشر التصدير غير صالح');
    logger.error('exportMyData failed', { uid, err });
    // V20.1 / V20.2: never leak uid to Sentry (GDPR PII).
    Sentry.captureException(err, { tags: { function: 'exportMyData' } });
    throw new HttpsError('internal', 'تعذّر تصدير بياناتك، حاول مرة أخرى لاحقًا');
  }
});

/**
 * GDPR Art. 17 — Right to erasure ("right to be forgotten").
 *
 * ANONYMIZES (not hard-deletes) the user's profile + verification docs,
 * DELETES their devices + notifications + Auth user, and PRESERVES
 * marketplace transaction records (tax/anti-fraud legal obligation).
 *
 * Guards (refuse with `failed-precondition`):
 *   - Caller must type `DELETE` as confirmation.
 *   - Caller must not be the last super_admin (would brick admin access).
 *   - Caller must not have active (unsold, visible) listings.
 *   - Caller must not have pending verified_transactions as seller.
 *
 * The callable is IDEMPOTENT: if a previous run partially completed (e.g.
 * anonymized the profile but failed to delete the Auth user), the next
 * run sees `users/{uid}.deletedAt` is set and the Auth user is gone, and
 * returns success without redoing the work. This is critical because the
 * rate-limit is 3/day — a transient Auth outage must not require a 24h
 * wait for the user to retry.
 *
 * On `auth.deleteUser` failure AFTER anonymization succeeded: a critical
 * Sentry event is emitted + the function throws — the user must retry
 * (the next attempt will skip the already-anonymized fields).
 */
export const deleteMyAccount = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;

  // Confirmation string — prevents accidental taps from triggering a
  // destructive irreversible action.
  if (req.data?.confirm !== 'DELETE') {
    throw new HttpsError(
      'invalid-argument',
      'لتأكيد حذف الحساب، أرسل قيمة confirm مساوية لكلمة DELETE',
    );
  }

  // R12 — re-authentication gate. Account deletion is irreversible, so the
  // caller must have signed in within the last 5 minutes. An ordinary user
  // (no second factor enrolled) is NOT forced through MFA — they cannot
  // have one unless Identity Platform is enabled, and GDPR Art. 17 /
  // Google Play require self-service deletion. Privileged roles and users
  // who DO have a second factor still have to prove it (see
  // requireRecentReauth in auth/require-mfa.ts).
  await requireRecentReauth(uid, req.auth.token as Record<string, unknown>);

  // Rate-limit (counts toward 3/day regardless of whether the rest of
  // the function succeeds — partial work counts as an attempt).
  await db.runTransaction(async (tx) => {
    const state = await readRateLimit(tx, uid, 'deleteAccount');
    writeRateLimit(tx, state);
  });

  // V70.2 R11: which erasure step is running — surfaced in Sentry + the
  // error detail so a failed deletion is diagnosable and resumable.
  let stage = 'init';
  // R12: true only once THIS run's auth.deleteUser() succeeded. From that
  // moment the erasure is irreversible and complete, so nothing after it
  // may surface an error to the caller (they could never retry anyway).
  let authDeleted = false;
  let anonymizedDocsForReport = 0;
  try {
    const profileRef = db.collection('users').doc(uid);
    const profileSnap = await profileRef.get();
    const profile = profileSnap.exists ? (profileSnap.data() as Record<string, unknown>) : null;

    // ── IDEMPOTENCY CHECK ─────────────────────────────────────────────
    // If a previous run already anonymized the profile AND the Auth user
    // is gone, the deletion is complete — return success without redoing
    // any work. The user might be retrying after a confusing error path.
    const alreadyAnonymized = !!profile?.deletedAt;
    let authUserExists = true;
    try {
      await auth.getUser(uid);
    } catch (err: unknown) {
      // auth.getUser throws `auth/user-not-found` for deleted users.
      const code = (err as { code?: string })?.code;
      if (code === 'auth/user-not-found') {
        authUserExists = false;
      } else {
        // Some other Auth error (network, internal). Fail CLOSED — we
        // don't want to assume the user is gone and silently succeed.
        logger.warn('deleteMyAccount: auth.getUser failed unexpectedly', { uid, err });
        throw new HttpsError('unavailable', 'تعذّر التحقق من حساب المصادقة، حاول مرة أخرى');
      }
    }
    if (alreadyAnonymized && !authUserExists) {
      // Already done — idempotent success.
      return { success: true, anonymizedDocs: 0, deletedAuthUser: true, alreadyDeleted: true };
    }

    // V70.2 R11 RESUME MODE. When the profile already carries deletedAt a
    // previous run got past the guards and started erasing (profile
    // wiped, role nulled) but did not finish. The guards below must NOT
    // run again: they would either be meaningless (role already nulled)
    // or — GUARD 2 — wrongly BLOCK the retry because the very listings
    // the interrupted run was about to hide are still active, leaving the
    // account permanently half-erased. Skip straight to the idempotent
    // erasure steps.
    if (!alreadyAnonymized) {
    // ── GUARD 1: refuse if caller is the last super_admin ─────────────
    if (profile?.role === 'super_admin') {
      const superCountSnap = await db.collection('users').where('role', '==', 'super_admin').get();
      if (superCountSnap.size <= 1) {
        throw new HttpsError(
          'failed-precondition',
          'أنت آخر مدير supreme (super_admin) في النظام — يجب نقل الملكية إلى حساب آخر قبل حذف حسابك.',
        );
      }
    }

    // ── GUARD 2: refuse if caller has active listings ─────────────────
    // V70 R5 FIX (legacy-doc blind spot): the original guard queried
    // `isSold == false && hidden == false` in Firestore. Firestore
    // equality filters NEVER match a document whose field is missing,
    // so legacy products created before the `hidden`/`isSold` fields
    // existed were invisible to this guard: deletion proceeded and those
    // listings stayed publicly readable forever after the account was
    // gone (the products read rule defaults moderationStatus to
    // 'approved' for exactly those legacy docs). Query by ownerId only
    // and classify "active" in memory using the same defaults the read
    // rule applies:
    //   active = isSold !== true
    //         && hidden !== true
    //         && (moderationStatus ?? 'approved') == 'approved'
    const ownedProductsSnap = await db.collection('products')
      .where('ownerId', '==', uid)
      .get();
    const activeListings = ownedProductsSnap.docs.filter((doc) => {
      const v = doc.data() as Record<string, unknown>;
      const moderationStatus = typeof v.moderationStatus === 'string' ? v.moderationStatus : 'approved';
      return v.isSold !== true
        && v.hidden !== true
        && moderationStatus === 'approved';
    });
    if (activeListings.length > 0) {
      throw new HttpsError(
        'failed-precondition',
        'لديك إعلانات نشطة — يرجى تحديد كل إعلان كـ"مباع" أو حذفه قبل حذف الحساب.',
      );
    }

    // ── GUARD 3: refuse if caller has pending verified_transactions ───
    const pendingTxSnap = await db.collection('verified_transactions')
      .where('sellerId', '==', uid)
      .where('status', '==', 'pending')
      .get();
    if (pendingTxSnap.size > 0) {
      throw new HttpsError(
        'failed-precondition',
        'لديك معاملات قيد الانتظار كـبائع — يرجى حلها قبل حذف الحساب.',
      );
    }

    }
    stage = 'profile';
    let anonymizedDocs = 0;

    // ── 1. Anonymize the profile (NOT hard-delete) ────────────────────
    // The doc is kept so historical references (products.ownerId,
    // verified_transactions.buyerId, etc.) don't 404. This is GDPR-
    // compliant: Art. 17 allows retention where legally required, and
    // marketplace transaction records ARE required for tax + anti-fraud.
    await profileRef.set({
      deletedAt: FieldValue.serverTimestamp(),
      displayName: null,
      phone: null,
      photoURL: null,
      // V70 AUDIT FIX (C-2 — GDPR Art. 17): the canonical Firestore profile
      // fields are `name`/`email`/`avatar`/`governorate` (written by
      // auth/email-auth.ts signup + Google sign-in, read by
      // config.ts getServerProfile). They were NOT in the erasure list —
      // only the Auth-profile field names were nulled — so the user's
      // email, real name, avatar and governorate survived account
      // deletion. Null them here.
      name: null,
      email: null,
      avatar: null,
      governorate: null,
      vendorVerified: false,
      role: null,
      adminRole: null,
      mfaEnrolledAt: null,
      vendorBusinessName: null,
      vendorLocation: null,
    }, { merge: true });
    anonymizedDocs++;

    // ── 1b. V70.2 R9 (critical owner-review finding 1): seller-PII ────
    // erasure on EVERY remaining product, then hide the rest.
    //
    // V70 R5 SAFETY NET (previous behavior) force-HID every remaining
    // non-sold listing but left SOLD products untouched — and product
    // docs carry denormalized seller identity (phone, farmerName,
    // farmerAvatar) that stayed publicly readable forever after the
    // account was gone: the products read rule serves approved listings
    // to anonymous visitors, and sold+approved docs kept the deleted
    // seller's name/photo/phone in plain sight. The retained legal
    // record is verified_transactions (opaque uids only) — NOT the
    // seller identity baked into product documents.
    //
    // New behavior (Admin SDK — bypasses the client-facing
    // touchesProtectedFields() rule, which is exactly what allows
    // nulling the protected identity fields):
    //   • EVERY owned product (sold included): phone → null,
    //     farmerName → non-PII placeholder, farmerAvatar → null.
    //   • Non-sold, non-hidden products (pending/rejected leftovers,
    //     anything that slipped between the guard read and this write —
    //     e.g. a parallel session creating a listing seconds before
    //     deletion): ALSO hidden:true, as before.
    //   • Sold products stay visible but anonymous — the buyer can
    //     still reference what they purchased, with no seller identity
    //     attached.
    // Batched at 450 (Firestore batch cap is 500).
    stage = 'products';
    const sellerPatch = buildSellerAnonymizationPatch();
    // R11: re-read the products NOW (after the profile write) instead of
    // reusing the guard-time snapshot — a listing created between the
    // guard read and this point would otherwise be missed by the sweep.
    const sweepSnap = await db.collection('products').where('ownerId', '==', uid).get();
    const sweepDocs = sweepSnap.docs;
    const visibleProducts = sweepDocs.filter((doc) => {
      const v = doc.data() as Record<string, unknown>;
      return v.isSold !== true && v.hidden !== true;
    });
    // R11: NO swallowed errors — a failed chunk aborts the whole deletion
    // BEFORE auth.deleteUser(); the user retries and resume mode re-runs
    // this (idempotent) step.
    const anonymizedProducts = await commitInChunks(db, sweepDocs, (batch, doc) => {
      const v = doc.data() as Record<string, unknown>;
      batch.update(doc.ref, {
        ...sellerPatch,
        ...(isActiveListing(v) ? {
          hidden: true,
          hiddenBy: uid,
          hiddenAt: FieldValue.serverTimestamp(),
        } : {}),
      });
    });
    const hiddenProducts = visibleProducts.length;

    // ── 2. Hard-delete FCM device tokens (no historical value) ────────
    stage = 'devices';
    await db.recursiveDelete(db.collection('users').doc(uid).collection('devices'));

    // ── 3. Hard-delete notifications (operational, not historical) ────
    // db.recursiveDelete() only accepts CollectionReference|DocumentReference, not Query.
    // Since notifications have no subcollections, a simple batch delete suffices.
    // R11: was ONE writeBatch (Firestore caps a batch at 500 writes — an
    // account with 500+ notifications failed) whose error was swallowed.
    stage = 'notifications';
    const notificationsSnap = await db.collection('notifications').where('uid', '==', uid).get();
    await commitInChunks(db, notificationsSnap.docs, (batch, doc) => { batch.delete(doc.ref); });

    // ── 4. Anonymize vendor_verifications (KYC audit trail kept) ──────
    // Art. 17 exemption: KYC records must be retained for AML/anti-fraud.
    // Strip the PII image URLs but keep the doc as an audit record.
    // V22 Phase 4: the retention sweep now catches Cloudinary stragglers
    // (assets whose Firestore URL was nulled here but the CDN delete
    // didn't complete). The 30d delay gives deleteMyAccount time to
    // finish first.
    stage = 'vendor_verifications';
    const verificationsSnap = await db.collection('vendor_verifications').where('userId', '==', uid).get();
    anonymizedDocs += await commitInChunks(db, verificationsSnap.docs, (batch, doc) => {
      batch.set(doc.ref, {
        selfieUrl: null,
        idImageUrl: null,
        idFrontUrl: null,
        idBackUrl: null,
        redactedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });
    // Redacted identity documents must also enter the provider cleanup
    // queue. The scheduled sweep retries any Cloudinary deletion failures.
    for (const verificationDoc of verificationsSnap.docs) {
      await markLinkedAssetsOrphaned(verificationDoc.id, 'verification');
    }

    // V70.2 R10 FIX: steps 5/6 previously queried askerId / answererId and
    // wrote askerName / answererName — none of which exist. Questions and
    // answers are stored (client fallback AND Cloud Functions) with
    // authorId / authorName / authorAvatar, so the old queries matched
    // ZERO documents and author names/avatars survived deletion.
    // All steps below go through anonymizeByQuery() → commitInChunks()
    // (≤450 per batch, retried, and NEVER swallowed — R11).
    const anonymizeByQuery = async (
      label: string,
      snap: FirebaseFirestore.QuerySnapshot,
      patch: Record<string, unknown>,
    ): Promise<void> => {
      stage = label;
      anonymizedDocs += await commitInChunks(db, snap.docs, (batch, d) => {
        batch.set(d.ref, patch, { merge: true });
      });
    };

    // ── 5. Anonymize community_questions (keep text per GDPR recital 63)
    await anonymizeByQuery(
      'community_questions',
      await db.collection('community_questions').where('authorId', '==', uid).get(),
      buildQaAnonymizationPatch(),
    );

    // ── 6. Anonymize answers (collectionGroup — they may be on others' Qs)
    await anonymizeByQuery(
      'answers',
      await db.collectionGroup('answers').where('authorId', '==', uid).get(),
      buildQaAnonymizationPatch(),
    );

    // ── 7. Anonymize vendor_reviews (keep rating + text; name AND avatar are PII)
    await anonymizeByQuery(
      'vendor_reviews',
      await db.collection('vendor_reviews').where('reviewerId', '==', uid).get(),
      buildVendorReviewAnonymizationPatch(),
    );

    // ── 7b. Anonymize product comments + product reviews (V70.2 R10) ──
    // Each comment/review document denormalizes the author's display
    // name + avatar and lives under SOMEONE ELSE's product, so it was
    // never reached by the owner-scoped steps above. collectionGroup +
    // Admin SDK (rules do not apply). Needs the COLLECTION_GROUP
    // single-field overrides in firestore.indexes.json (comments.uid,
    // reviews.reviewerId) — deploy them with the rules.
    await anonymizeByQuery(
      'comments',
      await db.collectionGroup('comments').where('uid', '==', uid).get(),
      buildCommentAnonymizationPatch(),
    );
    await anonymizeByQuery(
      'product_reviews',
      await db.collectionGroup('reviews').where('reviewerId', '==', uid).get(),
      buildProductReviewAnonymizationPatch(),
    );

    // ── 8. (intentionally NOT deleting) ───────────────────────────────
    // products, verified_transactions, promotion_requests, reports —
    // these have legitimate business interest (tax, anti-fraud, dispute
    // resolution) and already don't contain PII beyond an ownerId/
    // buyerId/sellerId reference, which now points to an anonymized
    // profile.

    // ── 9. Audit log (NO PII) — written BEFORE the Auth user is removed ─
    // R12 FIX: this used to be written AFTER auth.deleteUser(). If that
    // write failed, the user got an error although their account was
    // already gone (and a retry is impossible: the token is dead). Now the
    // durable record is written first and FAIL-CLOSED: if it cannot be
    // written the Auth account still exists and the user simply retries.
    // Deterministic doc id + create-if-absent keeps retries idempotent.
    stage = 'audit';
    anonymizedDocsForReport = anonymizedDocs;
    const auditRef = db.collection('admin_audit_logs').doc(`DELETE_MY_ACCOUNT_${uid}`);
    if (!(await auditRef.get()).exists) {
      await auditRef.create({
        action: 'DELETE_MY_ACCOUNT',
        actorId: uid,
        targetType: 'user',
        targetId: uid,
        phase: 'erasure_complete',
        extra: { anonymizedDocs, hiddenProducts, anonymizedProducts },
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    // ── 10. Delete the Auth user (the actual erasure) ─────────────────
    // If a previous run already deleted the Auth user, skip — idempotent.
    stage = 'auth';
    if (authUserExists) {
      try {
        await auth.deleteUser(uid);
        authDeleted = true;
      } catch (err) {
        // Anonymization succeeded but Auth deletion failed — this is the
        // critical partial-state case documented in the spec. Emit a
        // CRITICAL Sentry event (the on-call must investigate) and throw
        // so the user can retry. The next retry will hit the idempotency
        // check above and skip the anonymization steps.
        Sentry.captureMessage(
          'deleteMyAccount: anonymization succeeded but auth.deleteUser failed — user must retry',
          {
            level: 'fatal',
            tags: { function: 'deleteMyAccount' },
            extra: { anonymizedDocs, hiddenProducts, anonymizedProducts },
          },
        );
        logger.error('deleteMyAccount: auth.deleteUser failed after anonymization', { uid, err });
        throw new HttpsError(
          'internal',
          'تم إخفاء بياناتك لكن تعذّر حذف حساب المصادقة — يرجى المحاولة مرة أخرى.',
        );
      }
    }

    // ── 11. Post-deletion bookkeeping — BEST EFFORT, never fails the call ─
    // The account is gone; an error here must not be shown to the user.
    // Failures are logged + sent to Sentry for the on-call instead.
    // auth.deleteUser already invalidates every token; the explicit revoke
    // below is defensive and may legitimately throw for a deleted user.
    await auth.revokeRefreshTokens(uid).catch((err: unknown) => {
      logger.warn('deleteMyAccount: revokeRefreshTokens failed (likely user already deleted)', { uid, err });
    });
    try {
      await auditRef.set({ phase: 'auth_deleted', authDeletedAt: FieldValue.serverTimestamp() }, { merge: true });
    } catch (err) {
      logger.error('deleteMyAccount: post-deletion audit update failed (account IS deleted)', { uid, err });
      Sentry.captureException(err, { tags: { function: 'deleteMyAccount', stage: 'post-delete-audit' } });
    }

    logger.info('deleteMyAccount completed', { uid, anonymizedDocs, hiddenProducts, anonymizedProducts });

    return { success: true, anonymizedDocs, deletedAuthUser: true, hiddenProducts, anonymizedProducts };
  } catch (err) {
    if (authDeleted) {
      // Defense in depth (R12): the Auth account is already gone, so the
      // erasure is complete — report success instead of a retry prompt the
      // user can no longer act on.
      logger.error('deleteMyAccount: error after auth deletion (erasure is complete)', { uid, stage, err });
      Sentry.captureException(err, { tags: { function: 'deleteMyAccount', stage: `post-delete:${stage}` } });
      return { success: true, anonymizedDocs: anonymizedDocsForReport, deletedAuthUser: true };
    }
    if (err instanceof HttpsError) throw err;
    logger.error('deleteMyAccount failed', { uid, stage, err });
    Sentry.captureException(err, { tags: { function: 'deleteMyAccount', stage } });
    // R11: the Auth account is only removed AFTER every erasure step
    // succeeds, so reaching here means it still exists and the user can
    // retry — resume mode continues from where this run stopped.
    throw new HttpsError(
      'internal',
      'تعذّر إتمام إخفاء بياناتك بالكامل فلم يُحذف حسابك بعد — أعد المحاولة وسيُستكمل الحذف من حيث توقّف.',
      { stage },
    );
  }
});
