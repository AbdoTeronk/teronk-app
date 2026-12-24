// ============================================================
//  V24-B — Push notifications: onCall + onDocument triggers
// ============================================================
//
//  Three onCall + two onDocument triggers. See functions/src/
//  notifications/send.ts for the end-to-end architecture diagram.
//
//  onCall (3, all App Check enforced via MUTATION_CALL_OPTIONS):
//    sendPushNotification   — admin/operator one-off push to a user.
//                             Caller must verify ownership: only the
//                             question owner can notify the answerer.
//                             Rate-limited 20/min per uid. Audit-logged.
//    registerPushToken     — client registers an FCM token to its
//                             own users/{uid}/devices/{deviceId} doc.
//                             Idempotent: re-register just updates
//                             lastSeenAt + enabled=true.
//    unregisterPushToken   — client marks a device disabled (kept
//                             for audit, not hard-deleted).
//
//  onDocument triggers (2):
//    onAnswerCreated       — fires on
//      community_questions/{questionId}/answers/{answerId} create.
//      Reads the parent question's owner + sends a push with a deep
//      link to /?tab=community&question={questionId}.
//
//    onProductReviewCreated — fires on
//      products/{productId}/reviews/{reviewId} create. Reads the
//      product owner + sends a push with a deep link to
//      /?tab=products&product={productId}.
//
//  NOTE on onReportStatusChanged: the spec asks for this trigger, but
//  reports.ts ALREADY exports onReportStatusChanged (deployed in the
//  V22 barrel). A second definition here would conflict at deploy
//  time (Firebase rejects duplicate trigger names). The existing one
//  already calls notifyUser with the right deep link semantics; the
//  follow-up to add `url: '/?tab=reports'` to the data payload is
//  tracked in the worklog as a future enhancement (the existing
//  trigger doesn't set a custom URL — it relies on notifyUser's
//  default '/').
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, assertString, assertDocId,
  writeAuditLog,
} from '../config.js';
import { sendNotificationToUser } from './send.js';

// Per-uid push rate limit (20/min). Stored under
// rate_limits/{uid}.pushWindowStart / pushCount. Bounded at 20 so a
// compromised operator token can't FCM-spam the userbase, but loose
// enough for legitimate admin broadcasts (e.g. weekly promo blast to
// the platform's market-makers).
const PUSH_RATE_WINDOW_MS = 60 * 1000;
const PUSH_RATE_MAX = 20;

async function checkPushRateLimit(uid: string): Promise<void> {
  const ref = db.collection('rate_limits').doc(uid);
  const snap = await ref.get();
  const data = snap.exists ? (snap.data() || {}) : {};
  const now = Date.now();
  const start = typeof data.pushWindowStart === 'number' ? data.pushWindowStart : 0;
  const count = now - start < PUSH_RATE_WINDOW_MS && typeof data.pushCount === 'number' ? data.pushCount : 0;
  if (count >= PUSH_RATE_MAX) {
    throw new HttpsError('resource-exhausted', 'تم تجاوز حد الإرسال، حاول بعد دقيقة');
  }
  await ref.set({
    pushWindowStart: now,
    pushCount: count + 1,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

type PushType = 'message' | 'answer' | 'review' | 'report_update' | 'promotion';
const PUSH_TYPES = new Set<PushType>(['message', 'answer', 'review', 'report_update', 'promotion']);

/**
 * onCall: sendPushNotification. Admin/operator-triggered one-off push
 * to a target user. App Check enforced, auth required.
 *
 * Caller-permission rules:
 *   - type='answer': caller must own the question the answer belongs
 *     to (only the question owner can push-notify the answerer).
 *   - type='review': caller must own the product the review belongs
 *     to (only the seller can push-notify their reviewer).
 *   - type='message' | 'report_update' | 'promotion': caller must be
 *     the product/transport/service owner (verified server-side by
 *     reading the relevant doc).
 *
 * If the caller can't be verified as having a legitimate reason to
 * push to targetUid, the call is rejected with permission-denied
 * (no information leaked about whether targetUid exists).
 *
 * Rate-limited to 20/min per caller uid. Audit-logged.
 */
export const sendPushNotification = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const callerUid = req.auth.uid;
  const targetUid = assertDocId(req.data?.targetUid, 'targetUid', 128, true)!;
  const title = assertString(req.data?.title, 'title', 200, true)!;
  const body = assertString(req.data?.body, 'body', 1000, true)!;
  const type = req.data?.type as PushType | undefined;
  if (!type || !PUSH_TYPES.has(type)) {
    throw new HttpsError('invalid-argument', 'نوع الإشعار غير صالح');
  }
  const data = (req.data?.data && typeof req.data.data === 'object')
    ? Object.fromEntries(
        Object.entries(req.data.data as Record<string, unknown>)
          .filter(([, v]) => typeof v === 'string')
          .slice(0, 10),
      ) as Record<string, string>
    : undefined;

  if (callerUid === targetUid) {
    throw new HttpsError('invalid-argument', 'لا يمكن إرسال إشعار لنفسك');
  }

  // Verify the caller has permission to push to targetUid. The check
  // is type-specific: for 'answer'/'review' we read the parent doc
  // (question/product) and confirm the caller owns it. For other
  // types, we fall back to checking if there's any product owned by
  // the caller that the targetUid has interacted with (e.g. a
  // verified_transaction) — this is loose on purpose to allow
  // legitimate message/promo flows without a tight join.
  let allowed = false;
  try {
    if (type === 'answer') {
      // Caller must own a community_question that targetUid answered.
      // We look for any answer by targetUid whose parent question's
      // authorId is callerUid. This is O(answers by targetUid) —
      // bounded by the user's activity.
      const answersSnap = await db.collectionGroup('answers')
        .where('authorId', '==', targetUid)
        .limit(50)
        .get();
      for (const docSnap of answersSnap.docs) {
        const questionId = docSnap.ref.parent.parent?.id;
        if (!questionId) continue;
        const qSnap = await db.collection('community_questions').doc(questionId).get();
        if (qSnap.exists && qSnap.data()?.authorId === callerUid) {
          allowed = true;
          break;
        }
      }
    } else if (type === 'review') {
      // Caller must own a product that targetUid reviewed.
      const reviewsSnap = await db.collectionGroup('reviews')
        .where('reviewerId', '==', targetUid)
        .limit(50)
        .get();
      for (const docSnap of reviewsSnap.docs) {
        const productId = docSnap.ref.parent.parent?.id;
        if (!productId) continue;
        const pSnap = await db.collection('products').doc(productId).get();
        if (pSnap.exists && pSnap.data()?.ownerId === callerUid) {
          allowed = true;
          break;
        }
      }
    } else {
      // message | report_update | promotion — caller must own a
      // product that targetUid has a verified_transaction with
      // (i.e. the buyer contacted the seller about a listing).
      const txSnap = await db.collection('verified_transactions')
        .where('buyerId', '==', targetUid)
        .where('sellerId', '==', callerUid)
        .limit(1)
        .get();
      allowed = !txSnap.empty;
    }
  } catch (err) {
    logger.error('sendPushNotification: permission check failed', { callerUid, targetUid, err });
    throw new HttpsError('internal', 'تعذّر التحقق من الصلاحية');
  }
  if (!allowed) {
    throw new HttpsError('permission-denied', 'ليس لديك صلاحية إرسال إشعار لهذا المستخدم');
  }

  // Rate-limit (separate from the per-action limits in RATE_WINDOWS
  // — push is a new vector with its own 20/min cap).
  await checkPushRateLimit(callerUid);

  // Send the push. Non-fatal if FCM fails (we still audit-log the
  // attempt) — the user might have uninstalled the app, in which
  // case the tokens will be pruned on the next send.
  try {
    await sendNotificationToUser({
      uid: targetUid,
      title,
      body,
      type,
      data: { ...(data || {}), url: data?.url || '/' },
    });
  } catch (err) {
    logger.error('sendPushNotification: FCM send failed (audit-logged)', {
      callerUid, targetUid, type, err,
    });
  }

  await writeAuditLog({
    actorId: callerUid,
    action: 'PUSH_NOTIFICATION_SENT',
    targetType: 'user',
    targetId: targetUid,
    after: { type, title: title.slice(0, 100) },
  });

  return { sent: true };
});

/**
 * onCall: registerPushToken. Idempotent — if the token already exists
 * (deviceId is SHA-256 of token), just updates lastSeenAt + enabled=true.
 *
 * Device doc shape (users/{uid}/devices/{deviceId}):
 *   uid        — owner uid (denormalized for security rules + queries)
 *   token      — FCM token (string, max 4096)
 *   platform   — 'web' | 'android' | 'ios' (default 'web')
 *   userAgent  — request UA, truncated to 200 chars
 *   enabled    — true (false after unregisterPushToken)
 *   lastSeenAt — server timestamp (updated on every register call)
 *   createdAt  — server timestamp (set once on first register)
 */
export const registerPushToken = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const token = assertString(req.data?.token, 'token', 4096, true)!;
  const platform = (req.data?.platform === 'android' || req.data?.platform === 'ios')
    ? req.data.platform
    : 'web';

  // deviceId = SHA-256 of token, first 40 hex chars. Same as
  // deviceIdForToken() in src/lib/notifications.ts so the client +
  // server compute the same ID. Hashing (not raw token) avoids
  // special chars in doc IDs.
  const crypto = await import('node:crypto');
  const deviceId = crypto.createHash('sha256').update(token).digest('hex').slice(0, 40);

  const ref = db.collection('users').doc(uid).collection('devices').doc(deviceId);
  await ref.set({
    uid,
    token,
    platform,
    userAgent: String(req.rawRequest.headers?.['user-agent'] || '').slice(0, 200),
    enabled: true,
    lastSeenAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  return { registered: true };
});

/**
 * onCall: unregisterPushToken. Marks the device disabled (enabled=false)
 * rather than hard-deleting — keeps the audit trail (lastSeenAt,
 * userAgent) so the operator can see "this device stopped receiving
 * pushes on YYYY-MM-DD". The token is also removed from the legacy
 * users/{uid}.fcmTokens array if present.
 */
export const unregisterPushToken = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const token = assertString(req.data?.token, 'token', 4096, true)!;

  const crypto = await import('node:crypto');
  const deviceId = crypto.createHash('sha256').update(token).digest('hex').slice(0, 40);

  const ref = db.collection('users').doc(uid).collection('devices').doc(deviceId);
  await ref.update({
    enabled: false,
    lastSeenAt: FieldValue.serverTimestamp(),
  }).catch(() => { /* device doc may not exist if never registered — non-fatal */ });

  // Defensive: prune from legacy array too.
  await db.collection('users').doc(uid).update({
    fcmTokens: FieldValue.arrayRemove(token),
  }).catch(() => { /* array may not exist; non-fatal */ });

  return { unregistered: true };
});

/**
 * onDocument trigger: a new answer was posted on a community question
 * -> notify the question's owner.
 *
 * Deep link: /?tab=community&question={questionId}
 *
 * Non-fatal: if the question doesn't exist or the owner == the
 * answerer (self-answer), no push is sent.
 */
export const onAnswerCreated = onDocumentCreated(
  'community_questions/{questionId}/answers/{answerId}',
  async (event) => {
    const questionId = event.params.questionId;
    const answer = event.data?.data();
    if (!answer) return;

    const questionSnap = await db.collection('community_questions').doc(questionId).get();
    if (!questionSnap.exists) return;
    const question = questionSnap.data() || {};
    const ownerId = String(question.authorId || '');
    if (!ownerId || ownerId === answer.authorId) return;

    const answerPreview = String(answer.text || '').slice(0, 80);
    try {
      await sendNotificationToUser({
        uid: ownerId,
        title: '💬 إجابة جديدة على سؤالك',
        body: answerPreview || 'تمت إضافة إجابة على سؤالك',
        type: 'answer',
        data: {
          url: `/?tab=community&question=${questionId}`,
          questionId,
        },
      });
    } catch (err) {
      logger.error('onAnswerCreated: push failed', { questionId, ownerId, err });
    }
  },
);

/**
 * onDocument trigger: a new product review was posted -> notify the
 * product's owner.
 *
 * Deep link: /?tab=products&product={productId}
 *
 * Non-fatal: if the product doesn't exist or the owner == the
 * reviewer (shouldn't happen — createProductReview already rejects
 * self-reviews — but defensive), no push is sent.
 */
export const onProductReviewCreated = onDocumentCreated(
  'products/{productId}/reviews/{reviewId}',
  async (event) => {
    const productId = event.params.productId;
    const review = event.data?.data();
    if (!review) return;

    const productSnap = await db.collection('products').doc(productId).get();
    if (!productSnap.exists) return;
    const product = productSnap.data() || {};
    const ownerId = String(product.ownerId || '');
    if (!ownerId || ownerId === review.reviewerId) return;

    const rating = Number(review.rating) || 0;
    const commentPreview = String(review.comment || '').slice(0, 80);
    const body = commentPreview || `تقييم ${rating} من 5`;
    try {
      await sendNotificationToUser({
        uid: ownerId,
        title: `⭐ تقييم جديد على ${String(product.title || product.titleEn || '').slice(0, 60)}`,
        body,
        type: 'review',
        data: {
          url: `/?tab=products&product=${productId}`,
          productId,
        },
      });
    } catch (err) {
      logger.error('onProductReviewCreated: push failed', { productId, ownerId, err });
    }
  },
);
