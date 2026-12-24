// ============================================================
//  V22 Phase 15 — Comments: create + hide + onCreate/onDelete triggers
// ============================================================
//
//  onProductCommentAdded — onDocumentCreated('products/{productId}/
//  comments/{commentId}'). Increments the parent product's
//  `commentCount` counter (V21 Phase 8) + notifies the listing owner.
//
//  onProductCommentDeleted — onDocumentDeleted, same path. Decrements
//  `commentCount` (V68 fix — see comment above the function for why
//  this replaces the old client-side best-effort decrement).
//
//  createComment — onCall. Writes a comment doc to the products/
//  {id}/comments subcollection. Server-trusted name/avatar
//  (getServerProfile) — the client cannot impersonate another user.
//  V22 Phase 11: now also runs detectSpam() on the text; rejects
//  with invalid-argument if the text matches spam patterns.
//
//  hideComment — onCall (moderator-only). Soft-hides a comment by
//  setting hidden:true. Audit-logged.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentCreated, onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, assertDocId, assertString,
  writeAuditLog, getServerProfile, notifyUser,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';
import { detectSpam, detectDuplicateContent } from '../moderation/spam-detect.js';

const COMMENT_WINDOW_MS = 10 * 60 * 1000;
const COMMENT_MAX_PER_WINDOW = 20;

/**
 * V20: New comment on a product → notify the listing owner (skip self-comments).
 * Migrated from the old "watch the parent's `comments` array grow" trigger to a
 * subcollection onCreate trigger — same UX, but now fires per-comment-doc
 * instead of diffing arrays, and works with the unbounded subcollection model.
 *
 * V21: this trigger is now the SOLE maintainer of the `commentCount` counter
 * on the parent product doc — it increments by 1 on every new comment. The
 * legacy `comments` embedded array is gone (firestore.rules blocks ANY
 * client write to it, and createProduct no longer initializes it). The
 * counter is what the client reads (the product doc) instead of counting
 * the subcollection on every render — a 50-comment listing used to
 * re-download 50 comment objects just to render "50 comments"; now it
 * reads a single integer.
 */
export const onProductCommentAdded = onDocumentCreated('products/{productId}/comments/{commentId}', async (event) => {
  const comment = event.data?.data();
  if (!comment) return;

  const productRef = db.collection('products').doc(event.params.productId);

  // V21: increment the commentCount counter on the product doc. Use
  // FieldValue.increment(1) — atomic, contention-free at the document
  // level ( Firestore serializes concurrent increments but each one is
  // a single-node write, so even a viral listing getting 100 comments/
  // second won't queue like the legacy arrayUnion did). Errors here are
  // non-fatal — the comment was already created in the subcollection,
  // so a missed counter increment just means a slight under-count until
  // the next repair sweep. The -1 path is owned by onProductCommentDeleted
  // below, the mirror image of this trigger.
  await productRef.update({ commentCount: FieldValue.increment(1) }).catch((err: unknown) =>
    logger.warn('onProductCommentAdded: failed to increment commentCount', { productId: event.params.productId, err }),
  );

  // Read the parent product to get the owner + title (denormalizing them onto
  // every comment doc would bloat the subcollection and create update churn
  // when a listing's title is edited).
  const productSnap = await productRef.get();
  if (!productSnap.exists) return;
  const product = productSnap.data() || {};
  const ownerId = String(product.ownerId || '');
  if (!ownerId || comment.uid === ownerId) return;

  const title = product.title || product.titleEn || '';
  await notifyUser({
    uid: ownerId,
    type: 'comment',
    titleAr: `💬 تعليق جديد على "${title}"`,
    titleEn: `💬 New comment on "${product.titleEn || title}"`,
    bodyAr: `${comment.name}: ${String(comment.text || '').slice(0, 120)}`,
    bodyEn: `${comment.name}: ${String(comment.text || '').slice(0, 120)}`,
    targetTab: 'product_details',
    targetProductId: event.params.productId,
  });
});

/**
 * V68 fix (audit finding — this replaces the old TODO): decrements the
 * parent product's `commentCount` whenever a comment doc is hard-deleted,
 * mirroring onProductCommentAdded's +1. Covers every deletion route a
 * client-side decrement can't reliably cover on its own: a hard delete
 * via the Admin SDK / Firebase Console, a future cascaded product-delete
 * cleanup, or a client that goes offline between its `deleteDoc` and its
 * own decrement call. FieldValue.increment is used for the same
 * contention-free reason onProductCommentAdded uses it. Errors are
 * logged, not thrown — the delete itself already succeeded, so a missed
 * decrement just leaves commentCount slightly over, the same trade-off
 * already accepted on the increment side.
 *
 * ⚠️ FREE_TIER_MODE interaction (see docs/FREE_TIER_MODE.md): this
 * project is currently on Firebase Spark with NO Cloud Functions
 * deployed, so this trigger does not run today. `data-service.
 * deleteOwnComment` (the only hard-delete path reachable right now — the
 * comment author's own client-side delete, allowed by firestore.rules
 * `allow delete: if resource.data.uid == uid`) therefore still carries
 * its own best-effort `increment(-1)` and must keep doing so until Blaze
 * is restored. Once Blaze is back and this trigger goes live, that
 * client-side decrement becomes redundant (double-decrement risk) and
 * should be removed from deleteOwnComment as part of the same
 * FREE_TIER_MODE unwind pass already documented for the other markers.
 */
export const onProductCommentDeleted = onDocumentDeleted('products/{productId}/comments/{commentId}', async (event) => {
  const productRef = db.collection('products').doc(event.params.productId);
  await productRef.update({ commentCount: FieldValue.increment(-1) }).catch((err: unknown) =>
    logger.warn('onProductCommentDeleted: failed to decrement commentCount', { productId: event.params.productId, err }),
  );
});

/**
 * V20: createComment now writes to the `products/{productId}/comments`
 * subcollection instead of `arrayUnion` onto the product doc's `comments`
 * field. The embedded array capped a listing at 250 comments AND forced
 * the client to re-download the entire array on every new comment — a
 * viral listing would blow past the 1MiB Firestore document limit. The
 * subcollection is unbounded and lets the client subscribe to only the
 * newest page of comments.
 *
 * The transaction still combines rate-limit + write so the rate limit
 * can't be bypassed by skipping the check. firestore.rules now denies
 * ANY client write to the subcollection (allow create: if false) — this
 * callable is the only path, exactly like the old array path.
 *
 * V22 Phase 11: now runs detectSpam() on the comment text BEFORE the
 * transaction. If detectSpam returns isSpam:true, the call is rejected
 * with invalid-argument and an Arabic "looks spammy, please rephrase"
 * message — the client surfaces it as a form error on the comment box.
 *
 * Returns the new comment with its subcollection doc id so the caller
 * can reconcile optimistic UI.
 */
export const createComment = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const text = req.data?.text;

  if (typeof text !== 'string' || text.trim().length === 0 || text.length > 1000) {
    throw new HttpsError('invalid-argument', 'نص التعليق غير صالح');
  }

  // V22 Phase 11 — spam detection. Reject before the transaction so we
  // don't burn a rate-limit slot for a spam attempt. The detectSpam
  // function is intentionally lightweight (regex-based) so it adds <1ms
  // to the call.
  const spamCheck = detectSpam(text);
  if (spamCheck.isSpam) {
    throw new HttpsError('invalid-argument', 'يبدو أن المحتوى مزعج. أعد الصياغة.');
  }

  // V46 P1 #17 — duplicate content detection. Reject if the user's
  // new comment is >80% similar to any of their last 5 comments on
  // this product (catches re-post spam that evades the keyword-based
  // spam scanner).
  const dupCheck = await detectDuplicateContent(
    uid, text, `products/${productId}/comments`, db,
  );
  if (dupCheck.isDuplicate) {
    throw new HttpsError('invalid-argument', 'يبدو أنك نشرت هذا التعليق مسبقًا. اكتب شيئًا مختلفًا.');
  }

  // FIX #5: name/avatar are read from the server-trusted profile, never
  // taken from client input — see getServerProfile() for why
  // (impersonation / displaying someone else's name).
  const profile = await getServerProfile(uid);

  const rateRef = db.collection('rate_limits').doc(uid);
  const productRef = db.collection('products').doc(productId);
  const commentRef = productRef.collection('comments').doc();
  const comment = {
    id: commentRef.id,
    uid,
    name: profile.name,
    avatar: profile.avatar,
    text: text.trim(),
    date: new Date().toLocaleDateString('ar-EG'),
    createdAt: FieldValue.serverTimestamp(),
    hidden: false,
  };

  await db.runTransaction(async (tx) => {
    const [rateSnap, productSnap] = await Promise.all([tx.get(rateRef), tx.get(productRef)]);
    if (!productSnap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');

    const now = Date.now();
    const rateData = rateSnap.exists ? rateSnap.data() as { commentWindowStart?: number; commentCount?: number } : {};
    const windowStart = rateData.commentWindowStart ?? 0;
    const stillInWindow = now - windowStart < COMMENT_WINDOW_MS;
    const count = stillInWindow ? (rateData.commentCount ?? 0) : 0;

    if (stillInWindow && count >= COMMENT_MAX_PER_WINDOW) {
      throw new HttpsError('resource-exhausted', 'أنت تكتب تعليقات بسرعة كبيرة، حاول تاني بعد شوية');
    }

    tx.set(rateRef, {
      commentWindowStart: stillInWindow ? windowStart : now,
      commentCount: count + 1,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    // V20: write to the subcollection doc instead of arrayUnion on the
    // parent. The parent doc is never touched, so it can't hit the 1MiB
    // cap and concurrent comments never contend on the same document.
    tx.create(commentRef, comment);
  });

  return { comment: { ...comment, createdAt: null } };
});

/**
 * V20: moderator-only soft-hide of a comment. Sets `hidden: true` on the
 * subcollection doc — clients querying the public comment feed filter on
 * `hidden == false` (see data-service.subscribeToComments). The comment is
 * NOT deleted, preserving the audit trail and the author's ability to see
 * what was removed (transparency for the user, evidence for appeals).
 */
export const hideComment = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  const { uid } = await requireAdminRole(req, 'hide_comment');
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const commentId = assertDocId(req.data?.commentId, 'commentId', 128, true)!;
  const reason = assertString(req.data?.reason, 'reason', 500);

  const commentRef = db.collection('products').doc(productId).collection('comments').doc(commentId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(commentRef);
    if (!snap.exists) throw new HttpsError('not-found', 'التعليق غير موجود');
    const data = snap.data() || {};
    if (data.hidden === true) throw new HttpsError('failed-precondition', 'التعليق مخفي بالفعل');
    tx.update(commentRef, {
      hidden: true,
      hiddenBy: uid,
      hiddenAt: FieldValue.serverTimestamp(),
      ...(reason ? { hideReason: reason } : {}),
    });
  });
  await writeAuditLog({
    actorId: uid,
    action: 'ADMIN_HIDE_COMMENT',
    targetType: 'comment',
    targetId: `${productId}/${commentId}`,
    reason,
  });
  return { hidden: true };
});

/**
 * V56: replyToComment — onCall (product-owner-only). Lets the listing
 * owner post a single public reply under a comment on their own
 * product. Stored as `ownerReply` on the comment doc (one reply per
 * comment — re-calling overwrites it, matching the "edit my reply" UX).
 * Direct client writes to comment docs are blocked by firestore.rules
 * (`allow update: if false`), so this callable is the only path —
 * ownership is verified server-side against `products/{id}.ownerId`,
 * never trusted from client input.
 */
export const replyToComment = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const commentId = assertDocId(req.data?.commentId, 'commentId', 128, true)!;
  const text = req.data?.text;

  if (typeof text !== 'string' || text.trim().length === 0 || text.length > 1000) {
    throw new HttpsError('invalid-argument', 'نص الرد غير صالح');
  }

  const spamCheck = detectSpam(text);
  if (spamCheck.isSpam) {
    throw new HttpsError('invalid-argument', 'يبدو أن المحتوى مزعج. أعد الصياغة.');
  }

  const productRef = db.collection('products').doc(productId);
  const commentRef = productRef.collection('comments').doc(commentId);

  const reply = {
    uid,
    text: text.trim(),
    date: new Date().toLocaleDateString('ar-EG'),
    createdAt: FieldValue.serverTimestamp(),
  };

  let commentAuthorId = '';
  let productTitleAr = '';
  let productTitleEn = '';

  await db.runTransaction(async (tx) => {
    const [productSnap, commentSnap] = await Promise.all([tx.get(productRef), tx.get(commentRef)]);
    if (!productSnap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');
    if (!commentSnap.exists) throw new HttpsError('not-found', 'التعليق غير موجود');

    const product = productSnap.data() || {};
    if (String(product.ownerId || '') !== uid) {
      throw new HttpsError('permission-denied', 'فقط صاحب الإعلان يمكنه الرد على التعليقات');
    }

    const commentData = commentSnap.data() || {};
    if (commentData.hidden === true) {
      throw new HttpsError('failed-precondition', 'لا يمكن الرد على تعليق محذوف');
    }

    commentAuthorId = String(commentData.uid || '');
    productTitleAr = String(product.title || '');
    productTitleEn = String(product.titleEn || productTitleAr);

    tx.update(commentRef, { ownerReply: reply });
  });

  // Notify the comment author, skipping self-replies (owner commenting
  // on their own listing then replying to themselves).
  if (commentAuthorId && commentAuthorId !== uid) {
    await notifyUser({
      uid: commentAuthorId,
      type: 'comment',
      titleAr: `↩️ رد صاحب الإعلان على تعليقك في "${productTitleAr}"`,
      titleEn: `↩️ The owner replied to your comment on "${productTitleEn}"`,
      bodyAr: reply.text.slice(0, 120),
      bodyEn: reply.text.slice(0, 120),
      targetTab: 'product_details',
      targetProductId: productId,
    });
  }

  return { reply: { ...reply, createdAt: null } };
});

/**
 * V56: ownerDeleteComment — onCall (product-owner-only). Lets the
 * listing owner remove a comment posted on their own product. Uses
 * the same soft-hide mechanism as the moderator `hideComment` path
 * (`hidden:true`) rather than a hard delete — preserves the audit
 * trail and keeps `commentCount` (a display-only, never-decremented
 * counter) consistent with the rest of the moderation model. The
 * comment's own author can still hard-delete it directly per
 * firestore.rules (`allow delete: if resource.data.uid == uid`);
 * this callable is the separate, product-owner path.
 */
export const ownerDeleteComment = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const commentId = assertDocId(req.data?.commentId, 'commentId', 128, true)!;

  const productRef = db.collection('products').doc(productId);
  const commentRef = productRef.collection('comments').doc(commentId);

  await db.runTransaction(async (tx) => {
    const [productSnap, commentSnap] = await Promise.all([tx.get(productRef), tx.get(commentRef)]);
    if (!productSnap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');
    if (!commentSnap.exists) throw new HttpsError('not-found', 'التعليق غير موجود');

    const product = productSnap.data() || {};
    if (String(product.ownerId || '') !== uid) {
      throw new HttpsError('permission-denied', 'فقط صاحب الإعلان يمكنه حذف التعليقات');
    }

    const data = commentSnap.data() || {};
    if (data.hidden === true) throw new HttpsError('failed-precondition', 'التعليق محذوف بالفعل');

    tx.update(commentRef, {
      hidden: true,
      hiddenBy: uid,
      hiddenAt: FieldValue.serverTimestamp(),
      hiddenByOwner: true,
    });
  });

  await writeAuditLog({
    actorId: uid,
    action: 'OWNER_DELETE_COMMENT',
    targetType: 'comment',
    targetId: `${productId}/${commentId}`,
  });

  return { hidden: true };
});
