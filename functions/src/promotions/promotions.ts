// ============================================================
//  V22 Phase 15 + Phase 12 — Promotions: submit + review
// ============================================================
//
//  submitPromotionRequest — onCall. Server-side ownership check +
//  server-side package pricing (client cannot fake the amount). V22
//  Phase 12: if paymentMethod is 'card', calls createStripePaymentIntent
//  and returns the clientSecret so the client can confirm payment
//  on-device; the Stripe webhook updates the doc status to 'paid'
//  asynchronously. Otherwise ('vodafone'/'instapay'/'bank') keeps
//  the manual receipt-upload path.
//
//  reviewPromotionRequest — onCall (admin/super_admin only).
//  Approves or rejects a pending promotion. On approval, sets
//  isFeatured=true + isPromoted=true on the product. Notifies the
//  owner. Audit-logged.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, Timestamp, MUTATION_CALL_OPTIONS, assertDocId, SENSITIVE_MEDIA_ENABLED,
  normalizedTransactionKey, readRateLimit, writeRateLimit,
  writeAuditLog, notifyUser, Sentry,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';
import { createStripePaymentIntentInternal as createStripePaymentIntent } from '../payments/stripe.js';
import { recordPaymentTransaction } from '../payments/ledger.js';
import { buildCloudinaryAssetRecord } from '../media/cloudinary.js';

// V22 Phase 12 — package prices (in EGP, whole currency units). The
// 'card'/'paymob' payment methods route through Stripe/Paymob — both
// gateways require the SMALLEST currency unit (piastres = EGP × 100),
// so any code that sends `amount` to a gateway MUST multiply by 100.
// Exported so stripe.ts / paymob.ts can re-derive the trusted price
// from packageId without ever trusting a client-supplied amount.
export const PROMOTION_PACKAGE_PRICES: Record<string, number> = {
  basic: 200,
  premium: 500,
  golden: 1500,
  vip: 10000,
};

// V56 — package durations (whole days). Matches the marketing copy
// shown on the packages screen: basic="يومين" (2 days), premium="أسبوع"
// (1 week), golden/vip="شهر" (30 days). Exported so paymob.ts's
// auto-approval webhook path can derive the same trusted expiry
// `reviewPromotionRequest` uses below — never taken from client input.
export const PROMOTION_PACKAGE_DURATION_DAYS: Record<string, number> = {
  basic: 2,
  premium: 7,
  golden: 30,
  vip: 30,
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * V56: computes the server-trusted `promotedUntil` Timestamp for a
 * package, starting from "now". A raw Timestamp (not serverTimestamp())
 * because it needs an arithmetic offset — Firestore's serverTimestamp()
 * sentinel can't be added to.
 */
export function computePromotedUntil(packageId: string): Timestamp {
  const days = PROMOTION_PACKAGE_DURATION_DAYS[packageId] ?? 30;
  return Timestamp.fromMillis(Date.now() + days * MS_PER_DAY);
}

export const submitPromotionRequest = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  // V20.1: assertDocId blocks '/' path-traversal via Admin SDK doc paths.
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const packageId = req.data?.packageId;
  const paymentMethod = req.data?.paymentMethod;
  const transactionId = req.data?.transactionId;
  const senderInfo = req.data?.senderInfo;
  const paymentProofUrl = req.data?.paymentProofUrl;

  if (typeof packageId !== 'string' || !(packageId in PROMOTION_PACKAGE_PRICES)) {
    throw new HttpsError('invalid-argument', 'باقة غير معروفة');
  }
  // V22 Phase 12: 'card' routes through Stripe. V38 SECURITY FIX: 'paymob'
  // now routes through the same trusted-price / requestId-bound flow as
  // 'card' (previously Paymob had its own untrusted direct-amount path —
  // see createPaymobPaymentKey in payments/paymob.ts for the full fix).
  // The legacy 'vodafone'/'instapay'/'bank' methods keep the manual
  // receipt path.
  if (paymentMethod !== 'vodafone' && paymentMethod !== 'instapay' && paymentMethod !== 'bank' && paymentMethod !== 'card' && paymentMethod !== 'paymob') {
    throw new HttpsError('invalid-argument', 'طريقة دفع غير مدعومة');
  }
  // For card/paymob payments, transactionId + receiptUrl are NOT required
  // (the gateway handles the payment attestation via its webhook). For
  // manual methods, transactionId is required (it's the Vodafone Cash /
  // InstaPay / bank transfer reference).
  if (paymentMethod !== 'card' && paymentMethod !== 'paymob') {
    if (typeof transactionId !== 'string' || transactionId.trim().length === 0 || transactionId.length > 100) {
      throw new HttpsError('invalid-argument', 'رقم العملية غير صالح');
    }
  }
  if (paymentProofUrl !== undefined && paymentProofUrl !== null && (typeof paymentProofUrl !== 'string' || paymentProofUrl.length > 2000)) {
    throw new HttpsError('invalid-argument', 'رابط الإيصال غير صالح');
  }

  // FIX #3 — Promotion ownership validation: only the actual owner of the
  // product can open a promotion request for it.
  const productRef = db.collection('products').doc(productId);
  const productSnap = await productRef.get();
  if (!productSnap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');
  if (productSnap.data()?.ownerId !== uid) {
    throw new HttpsError('permission-denied', 'لا تملك هذا الإعلان');
  }
  if (productSnap.data()?.isSold === true) throw new HttpsError('failed-precondition', 'لا يمكن ترويج إعلان تم بيعه');

  // FIX #4 — Server-side package pricing: `amount` is derived from the
  // trusted server-side price table, never taken from client input.
  // `amount` is in EGP (whole units) — the Stripe/Paymob helpers convert
  // to piastres (×100) themselves right before calling the gateway.
  const amount = PROMOTION_PACKAGE_PRICES[packageId];
  if (amount === undefined) {
    throw new HttpsError('invalid-argument', 'باقة الترويج غير صالحة');
  }
  const normalizedTx = paymentMethod === 'card' ? `stripe_${Date.now()}`
    : paymentMethod === 'paymob' ? `paymob_${Date.now()}`
    : (transactionId as string).trim();
  const sender = typeof senderInfo === 'string' ? senderInfo.trim().slice(0, 200) : null;
  const proof = paymentProofUrl || null;
  // Financial evidence must be an authenticated Cloudinary asset in the
  // owner's exact folder. A signed public upload URL is not accepted.
  if (proof && SENSITIVE_MEDIA_ENABLED.value() !== 'true') {
    throw new HttpsError('failed-precondition', 'إثباتات الدفع متوقفة حتى اكتمال اختبارات الصلاحيات والترحيل');
  }
  if (paymentMethod !== 'card' && paymentMethod !== 'paymob' && SENSITIVE_MEDIA_ENABLED.value() !== 'true') {
    throw new HttpsError('failed-precondition', 'إثباتات الدفع متوقفة حتى اكتمال اختبارات الصلاحيات والترحيل');
  }
  if (paymentMethod !== 'card' && paymentMethod !== 'paymob' && !proof) {
    throw new HttpsError('invalid-argument', 'إثبات الدفع مطلوب للمدفوعات اليدوية');
  }
  const transactionKey = normalizedTransactionKey(paymentMethod, normalizedTx);
  const transactionRef = db.collection('payment_transaction_locks').doc(transactionKey);

  const docRef = db.collection('promotion_requests').doc();
  const proofAsset = proof ? buildCloudinaryAssetRecord({
    uid, url: proof, resourceType: 'image', folder: `teronk/promotion-receipts/${uid}`,
    linkedResourceId: docRef.id, linkedResourceType: 'promotion', requireAuthenticated: true,
  }) : null;
  const proofAssetRef = proofAsset ? db.collection('assets').doc(proofAsset.id) : null;

  const result = await db.runTransaction(async (tx) => {
    const [rateState, currentProductSnap, transactionLockSnap, proofAssetSnap] = await Promise.all([
      readRateLimit(tx, uid, 'promotion'),
      tx.get(productRef),
      tx.get(transactionRef),
      proofAssetRef ? tx.get(proofAssetRef) : Promise.resolve(null),
    ]);
    if (!currentProductSnap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');
    const currentProduct = currentProductSnap.data() || {};
    if (currentProduct.ownerId !== uid) throw new HttpsError('permission-denied', 'لم تعد تملك هذا الإعلان');
    if (currentProduct.isSold === true) throw new HttpsError('failed-precondition', 'لا يمكن ترويج إعلان تم بيعه');
    if (transactionLockSnap.exists) {
      const lock = transactionLockSnap.data() || {};
      if (lock.uid === uid && typeof lock.requestId === 'string') return { id: lock.requestId };
      throw new HttpsError('already-exists', 'رقم العملية مستخدم بالفعل في طلب دفع آخر');
    }
    writeRateLimit(tx, rateState);

    if (proofAsset && proofAssetRef) {
      if (!proofAssetSnap?.exists) throw new HttpsError('failed-precondition', 'انتهت صلاحية رفع إثبات الدفع؛ أعد رفعه');
      const asset = proofAssetSnap.data() || {};
      if (asset.ownerId !== uid || asset.url !== proof || asset.folder !== `teronk/promotion-receipts/${uid}` ||
          asset.resourceType !== 'image' || asset.deliveryType !== 'authenticated' || asset.status !== 'active' || asset.linkedResourceId != null) {
        throw new HttpsError('permission-denied', 'إثبات الدفع غير مرتبط بحسابك أو لم يُرفع بصورة خاصة');
      }
    }
    tx.set(docRef, {
      uid,
      productId,
      productTitle: productSnap.data()?.title || null,
      packageId,
      amount,
      paymentMethod,
      transactionId: normalizedTx,
      senderInfo: sender,
      paymentProofUrl: proof,
      status: (paymentMethod === 'card' || paymentMethod === 'paymob') ? 'awaiting_payment' : 'pending',
      createdAt: FieldValue.serverTimestamp(),
    });
    if (proofAssetRef) tx.update(proofAssetRef, { linkedResourceId: docRef.id, linkedResourceType: 'promotion', linkedAt: FieldValue.serverTimestamp() });
    tx.create(transactionRef, { uid, requestId: docRef.id, paymentMethod, transactionId: normalizedTx, createdAt: FieldValue.serverTimestamp() });
    return { id: docRef.id };
  });

  // V22 Phase 12 — Stripe integration. If paymentMethod is 'card',
  // create a PaymentIntent and return the clientSecret so the client
  // can confirm payment on-device. The Stripe webhook will update the
  // promotion_requests doc status to 'paid' when payment succeeds.
  // Failures are fatal to THIS call (the user must retry) but the
  // promotion_requests doc was already created with status
  // 'awaiting_payment' — the user can retry the createStripePaymentIntent
  // call separately, OR fall back to a manual payment method.
  if (paymentMethod === 'card') {
    try {
      // V38 SECURITY FIX: Stripe requires the amount in the smallest
      // currency unit (piastres for EGP) — `amount` above is in whole
      // EGP. Previously this was passed to Stripe UN-converted, so a
      // 200 EGP package charged only 200 piastres (2 EGP) — a 99%
      // undercharge on every card payment.
      const amountPiastres = Math.round(amount * 100);
      // V70 AUDIT FIX (C-1): pass the promotion_requests doc id as
      // requestId. Without it, createStripePaymentIntentInternal falls
      // back to the shared idempotency key `teronk_payment_unknown`,
      // which Stripe caches for 24h — every subsequent card payment
      // (different params) fails with idempotency_error, and same-param
      // attempts return the FIRST PaymentIntent, binding multiple
      // promotion_requests docs to one PI and desyncing the webhook.
      const pi = await createStripePaymentIntent({
        uid,
        amount: amountPiastres,
        currency: 'egp',
        productId,
        packageId,
        requestId: result.id,
      });
      // V38 SECURITY FIX: bind the PaymentIntent id to THIS specific
      // promotion_requests doc. The webhook now matches on this exact
      // field instead of a loose (uid, packageId, status) query — the
      // old query would approve ANY 'awaiting_payment' request for the
      // same package when ANY PaymentIntent for that uid+packageId
      // succeeded, even one created directly (with an attacker-chosen,
      // minimal amount) via the public createStripePaymentIntent
      // callable. See payments/stripe.ts for the matching webhook fix.
      await db.collection('promotion_requests').doc(result.id).set({
        paymentIntentId: pi.paymentIntentId,
      }, { merge: true });
      // Record the transaction in the payment_transactions ledger so
      // the reconcilePaymentTransactions sweep can catch a dropped
      // webhook. Status='pending' until the webhook updates it.
      await recordPaymentTransaction({
        uid,
        paymentIntentId: pi.paymentIntentId,
        amount: amountPiastres,
        currency: 'egp',
        productId,
        packageId,
        status: 'pending',
        provider: 'stripe',
      });
      return { ...result, clientSecret: pi.clientSecret, paymentIntentId: pi.paymentIntentId };
    } catch (err) {
      // Stripe call failed — the promotion_requests doc is still in
      // 'awaiting_payment' status. The user can retry from the client
      // (the client calls a separate createStripePaymentIntent endpoint
      // with the existing requestId) OR fall back to a manual method.
      // V70 AUDIT FIX (H-3): never transmit `err.message` via HttpsError
      // details — `details` reaches the client verbatim and can embed
      // upstream fetch/URL internals. Log server-side instead.
      logger.error('createStripePaymentIntent failed inside submitPromotionRequest', {
        requestId: result.id,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new HttpsError('internal', 'تعذّر بدء عملية الدفع، حاول مرة أخرى أو اختر طريقة دفع أخرى');
    }
  }

  // Paymob: unlike Stripe, we don't create the payment order here — the
  // client opens Paymob's hosted-checkout iframe, which requires a
  // separate createPaymobPaymentKey call (that call now REQUIRES this
  // request's id and derives the trusted amount/productId/packageId from
  // this doc — see payments/paymob.ts). We just return the request id;
  // the client uses it as `requestId` for createPaymobPaymentKeyRemote.
  if (paymentMethod === 'paymob') {
    return result;
  }

  return result;
});

/**
 * طلبات ترويج الإعلانات — مراجعة (موافقة/رفض)
 *
 * الواجهة القديمة كانت تعرض "تأكيد فوري" بعد setTimeout وهمي (UI-generated
 * receipt) بدون أي تأكيد حقيقي للدفع، وكانت أحيانًا تحاول تفعيل isFeatured
 * مباشرة (يفشل بصمت لأن الـrules بترفضها لغير الأدمن). الحل: طلب الترويج
 * بقى مستند مستقل في promotion_requests/{id} (status: pending)، يُنشأ حصريًا
 * عبر submitPromotionRequest أعلاه (بعد التحقق من الملكية والسعر)، وبعدين
 * أدمن حقيقي يراجعه ويوافق/يرفض عبر الدالة دي فقط — هي الوحيدة اللي تقدر
 * تحوّل الحالة لـ approved/rejected وتفعّل isFeatured على المنتج، في
 * transaction واحدة عشان الطلب والمنتج يفضلوا متزامنين دايمًا (audit trail حقيقي).
 */
export const reviewPromotionRequest = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  // V20: RBAC + MFA — admin or super_admin only (moderator cannot approve payments).
  const { uid } = await requireAdminRole(req, 'review_promotion');

  const requestId = req.data?.requestId;
  const decision = req.data?.decision; // 'approved' | 'rejected'
  const rejectionReason = req.data?.rejectionReason;
  if (typeof requestId !== 'string' || !requestId) {
    throw new HttpsError('invalid-argument', 'requestId مطلوب');
  }
  if (decision !== 'approved' && decision !== 'rejected') {
    throw new HttpsError('invalid-argument', 'decision يجب أن تكون approved أو rejected');
  }

  const requestRef = db.collection('promotion_requests').doc(requestId);

  const result = await db.runTransaction(async (tx) => {
    const reqSnap = await tx.get(requestRef);
    if (!reqSnap.exists) throw new HttpsError('not-found', 'طلب الترويج غير موجود');
    const reqData = reqSnap.data()!;
    // V22 Phase 12: 'awaiting_payment' + 'paid' (Stripe webhook) are
    // both reviewable — 'awaiting_payment' lets an admin manually
    // approve if Stripe is unavailable; 'paid' is the normal flow.
    if (reqData.status !== 'pending' && reqData.status !== 'awaiting_payment' && reqData.status !== 'paid') {
      throw new HttpsError('failed-precondition', 'تم البت في هذا الطلب من قبل');
    }

    tx.update(requestRef, {
      status: decision,
      reviewedBy: uid,
      reviewedAt: FieldValue.serverTimestamp(),
      ...(decision === 'rejected' && typeof rejectionReason === 'string' ? { rejectionReason } : {}),
    });

    if (decision === 'approved' && reqData.productId) {
      const productRef = db.collection('products').doc(reqData.productId);
      tx.update(productRef, {
        isFeatured: true,
        isPromoted: true,
        promotedPackage: reqData.packageId || null,
        promotedAt: FieldValue.serverTimestamp(),
        // V56: server-trusted expiry — the expirePromotions scheduled
        // function clears isFeatured/isPromoted once this passes.
        promotedUntil: computePromotedUntil(reqData.packageId || 'basic'),
      });
    }

    return { productOwnerId: reqData.uid, productId: reqData.productId };
  });

  await writeAuditLog({ actorId: uid, action: decision === 'approved' ? 'ADMIN_APPROVED_PROMOTION' : 'ADMIN_REJECTED_PROMOTION', targetType: 'promotion_request', targetId: requestId, after: { status: decision, productId: result.productId } , reason: rejectionReason });

  if (result.productOwnerId) {
    await notifyUser({
      uid: result.productOwnerId,
      type: 'promotion',
      titleAr: decision === 'approved' ? '🎉 تم تفعيل إعلانك المميز بنجاح' : '❌ تم رفض طلب الترويج',
      titleEn: decision === 'approved' ? '🎉 Promoted Ad activated successfully' : '❌ Promotion request rejected',
      bodyAr: decision === 'approved'
        ? 'إعلانك الآن في صدارة نتائج البحث بالسوق الزراعي.'
        : 'تم رفض طلب الدفع الخاص بترويج إعلانك — راجع بيانات التحويل وحاول مرة أخرى.',
      bodyEn: decision === 'approved'
        ? 'Your ad is now pinned at the top of the agricultural market.'
        : 'Your promotion payment request was rejected — check the transfer details and try again.',
      targetTab: 'market',
      targetProductId: result.productId,
    });
  }

  return { status: decision };
});

/**
 * V56 — expirePromotions: onSchedule, runs every 30 minutes.
 *
 * Auto-un-promotes any product whose paid promotion window has passed.
 * `promotedUntil` is the server-trusted expiry set exclusively by
 * `reviewPromotionRequest` (admin approval) and the Paymob auto-approval
 * webhook (see payments/paymob.ts) — never client-writable (firestore.rules
 * `touchesPaidFields()` covers it, same as isFeatured/isPromoted).
 *
 * Clears isFeatured/isPromoted/promotedPackage/promotedUntil so the product
 * falls back to the regular (non-promoted) listing view automatically —
 * no manual admin action needed once a package's duration (2 days / week /
 * month, per PROMOTION_PACKAGE_DURATION_DAYS) runs out.
 *
 * Batched at 400 products/run (Firestore's 500-writes-per-batch cap) — at
 * a 30-minute cadence that's 19,200 expiries/day, comfortably ahead of
 * any realistic volume of concurrently-promoted listings.
 */
export const expirePromotions = onSchedule('every 30 minutes', async () => {
  try {
    const now = Timestamp.now();
    const expiredSnap = await db.collection('products')
      .where('isPromoted', '==', true)
      .where('promotedUntil', '<=', now)
      .limit(400)
      .get();

    if (expiredSnap.empty) return;

    const batch = db.batch();
    for (const doc of expiredSnap.docs) {
      batch.update(doc.ref, {
        isFeatured: false,
        isPromoted: false,
        promotedPackage: null,
        promotedUntil: FieldValue.delete(),
      });
    }
    await batch.commit();

    await Promise.all(expiredSnap.docs.map((doc) =>
      writeAuditLog({
        actorId: 'system',
        action: 'PROMOTION_AUTO_EXPIRED',
        targetType: 'product',
        targetId: doc.id,
      }),
    ));

    logger.info(`expirePromotions: un-promoted ${expiredSnap.size} product(s)`);
  } catch (err) {
    logger.error('expirePromotions failed', { err });
    Sentry.captureException(err);
  }
});

/**
 * BUG FIX: nothing anywhere ever told an admin a new promotion/subscription
 * payment request had come in. submitPromotionRequest (above) creates the
 * pending doc; reviewPromotionRequest (above) notifies the SELLER once an
 * admin has already acted — but between those two, an admin had to
 * remember to open the admin panel's promotion-review queue and check
 * manually, with zero signal that anything was waiting. A Firestore
 * onCreate trigger (rather than notifying from inside submitPromotionRequest
 * itself) catches every pending request regardless of which write path
 * created it — the real onCall function above, or the client's direct-write
 * fallback in dataService.submitPromotionRequest (data-service.ts) used
 * while Blaze functions are unavailable — with no duplicate-notify risk,
 * since exactly one Firestore document create event fires either way.
 */
export const onPromotionRequestCreated = onDocumentCreated('promotion_requests/{requestId}', async (event) => {
  const request = event.data?.data();
  if (!request || request.status !== 'pending') return;

  const adminsSnap = await db.collection('users').where('role', 'in', ['admin', 'super_admin']).get();
  if (adminsSnap.empty) {
    logger.warn('onPromotionRequestCreated: no admin/super_admin users found to notify', { requestId: event.params.requestId });
    return;
  }

  const packageLabel: Record<string, string> = {
    basic: 'الأساسية', premium: 'المميزة', golden: 'الذهبية', vip: 'الشركات الكبيرة',
  };
  const amount = typeof request.amount === 'number' ? request.amount : PROMOTION_PACKAGE_PRICES[request.packageId] ?? 0;
  const title = request.productTitle || '';

  await Promise.all(adminsSnap.docs.map((adminDoc) =>
    notifyUser({
      uid: adminDoc.id,
      type: 'promotion',
      titleAr: '💳 طلب اشتراك جديد في انتظار المراجعة',
      titleEn: '💳 New subscription request awaiting review',
      bodyAr: `باقة ${packageLabel[request.packageId] || request.packageId} — ${amount} جنيه${title ? ` — "${title}"` : ''}. راجع إيصال الدفع من لوحة الإدارة.`,
      bodyEn: `${request.packageId} package — EGP ${amount}${title ? ` — "${title}"` : ''}. Review the payment proof in the admin panel.`,
      // AdminPanel is a modal opened from the profile screen, not a
      // directly-routable tab — 'profile' is the closest real deep link;
      // the admin opens "لوحة الإدارة" from there to see the queue.
      targetTab: 'profile',
    }).catch((err: unknown) =>
      logger.error('onPromotionRequestCreated: notifyUser failed', { adminUid: adminDoc.id, err }),
    ),
  ));
});
