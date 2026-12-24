// ============================================================
//  V22 Phase 12 — Stripe payment integration scaffold (via fetch)
// ============================================================
//
//  This module implements the Stripe integration WITHOUT the Stripe
//  SDK — it uses the Stripe REST API via Node 18+ global fetch. The
//  decision was made to avoid adding a new npm dependency (the
//  Stripe SDK is ~1MB; the few REST calls we need are ~50 lines of
//  fetch + JSON parsing).
//
//  createStripePaymentIntent — onCall. Creates a PaymentIntent on
//  Stripe + returns the clientSecret so the client can confirm
//  payment on-device via the Stripe.js SDK (which IS a client-side
//  dependency, already accounted for in the V22-FRONTEND scope).
//
//  handleStripeWebhook — onRequest. Verifies the Stripe signature
//  header + handles payment_intent.succeeded / payment_intent.
//  payment_failed events. Updates the matching payment_transactions
//  + promotion_requests docs.
//
//  refundStripePayment — onCall (admin-only). Issues a refund for
//  a captured PaymentIntent. Used by the admin panel for dispute
//  resolution.
// ============================================================

import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import type { Request } from 'firebase-functions/v2/https';
import type { Response } from 'express';
import type { Transaction } from 'firebase-admin/firestore';
import {
  db, FieldValue, FUNCTION_REGION,
  stripeSecretKey, stripeWebhookSecret, assertDocId, assertString,
  writeAuditLog, Sentry,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';
import { validatePaymentTransition, type PaymentTransactionStatus } from './ledger.js';
import { withSpanAsync } from '../system/telemetry.js';
// AUDIT FIX (P0-3) — checkCombinedRateLimit existed in rate-limit.ts but
// was never wired to any callable. Payment-initiation endpoints had NO
// rate limit at all (createPaymobPaymentKey has its own inline limiter;
// this one had none), so a compromised/scripted account could hammer
// Stripe's PaymentIntent API with no server-side throttle. We apply
// IP+user combined limiting here: 10/min per IP (covers shared NAT/office
// networks), 5/min per user (a legitimate buyer never needs more than a
// couple of PaymentIntent creations in a minute).
import { checkCombinedRateLimit, extractIpHash } from '../rate-limit.js';

/**
 * V22 Phase 12 — Internal Stripe PaymentIntent creation helper.
 *
 * Extracted from the onCall wrapper so that submitPromotionRequest can
 * call this directly without going through the Firebase Functions framework.
 */
export async function createStripePaymentIntentInternal(params: {
  uid: string;
  amount: number;
  currency: string;
  productId: string;
  packageId: string;
  requestId?: string; // V54: Required for idempotency key
}): Promise<{ clientSecret: string; paymentIntentId: string }> {
  const { uid, amount, currency, productId, packageId } = params;

  const secret = stripeSecretKey.value();
  if (!secret) {
    logger.error('createStripePaymentIntent: STRIPE_SECRET_KEY not configured');
    throw new HttpsError('failed-precondition', 'خدمة الدفع غير مُهيّأة');
  }

  // V54 FIX: Use requestId-based idempotency key instead of time-bucketed key.
  //
  // OLD FORMAT (PROBLEMATIC):
  //   teronk_{uid}_{productId}_{packageId}_{hourBucket}
  //   → Two legitimate payments in the same hour would COLLIDE
  //   → Not truly idempotent per-request
  //
  // NEW FORMAT (SECURE):
  //   teronk_payment_{requestId}
  //   → Each payment request gets a UNIQUE key
  //   → No collisions between legitimate concurrent requests
  //   → requestId is the promotion_requests doc ID (immutable, unique per request)
  //
  // This ensures:
  // 1. One payment request = one idempotency key (exactly-once semantics)
  // 2. Two legitimate payments don't conflict even if same user/product/package
  // 3. Stripe's idempotency matches our Firestore idempotency (payment_idempotency collection)
  const idempotencyKey = `teronk_payment_${params.requestId || 'unknown'}`;

  try {
    // V24-C1: wrap the Stripe REST call in an OTel span. The span
    // captures the network round-trip duration + the amount/currency
    // for cost/perf analysis in Sentry Performance. Payment logic,
    // webhook handler, and refund function are UNCHANGED — only the
    // span wrapper was added around this fetch.
    const { clientSecret, paymentIntentId } = await withSpanAsync(
      'stripe.createIntent',
      async () => {
        const resp = await fetch('https://api.stripe.com/v1/payment_intents', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${secret}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Stripe-Idempotency-Key': idempotencyKey,
          },
          body: new URLSearchParams({
            amount: String(amount),
            currency: currency.toLowerCase(),
            // Metadata: tied back to the Firestore docs so the webhook
            // can find them without parsing the idempotency key.
            'metadata[uid]': uid,
            'metadata[productId]': productId,
            'metadata[packageId]': packageId,
            'metadata[source]': 'teronk_promotion',
          }).toString(),
        });

        if (!resp.ok) {
          const body = await resp.text().catch(() => '');
          logger.error('Stripe payment_intents create failed', { status: resp.status, body });
          throw new HttpsError('internal', 'تعذّر إنشاء نية الدفع');
        }

        const pi = await resp.json() as { id: string; client_secret: string };
        return { clientSecret: pi.client_secret, paymentIntentId: pi.id };
      },
      {
        'payment.amount': amount,
        'payment.currency': currency,
      },
    );

    return { clientSecret, paymentIntentId };
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    logger.error('createStripePaymentIntent: fetch failed', { uid, err });
    Sentry.captureException(err, { tags: { function: 'createStripePaymentIntent' } });
    throw new HttpsError('internal', 'تعذّر الاتصال بـ Stripe');
  }
}

/**
 * V22 Phase 12 — Create a Stripe PaymentIntent for a promotion purchase.
 *
 * V38 SECURITY FIX: this callable is directly reachable by any
 * authenticated client (it does not require going through
 * submitPromotionRequest first — Firebase onCall functions are public
 * endpoints). It previously trusted a client-supplied `amount` (bounded
 * only to [100, 10_000_000] piastres, i.e. 1–100,000 EGP) plus
 * client-supplied `productId`/`packageId` metadata, with NO check that
 * the amount matched the package price. Combined with the webhook's old
 * loose (uid, packageId, status) match (also fixed — see
 * handleStripeWebhook below), this let any signed-in user activate an
 * expensive package (e.g. the 10,000 EGP 'vip' package) by: (1) calling
 * submitPromotionRequest normally to create a real 'awaiting_payment'
 * request, then (2) calling THIS callable directly with amount=100 (1
 * EGP) and the same productId/packageId, paying the $1, and letting the
 * webhook approve the original (unrelated, cheaper-PaymentIntent)
 * request because it only checked uid+packageId+status.
 *
 * Fix: this callable now requires `requestId` (the promotion_requests
 * doc id created by submitPromotionRequest) instead of amount/currency/
 * productId/packageId. It re-reads that doc, verifies the caller owns
 * it and it's still 'awaiting_payment', and derives amount/productId/
 * packageId from the TRUSTED doc fields — client input for those is no
 * longer accepted at all. It also binds the resulting PaymentIntent id
 * back onto the doc, which handleStripeWebhook now uses for an exact
 * match instead of the old loose query.
 */
export const createStripePaymentIntent = onCall(
  { secrets: [stripeSecretKey], enforceAppCheck: true, region: FUNCTION_REGION },
  async (req) => {
    if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
    const uid = req.auth.uid;

    // AUDIT FIX (P0-3) — combined IP+user rate limit on payment initiation.
    const ipHash = extractIpHash(req);
    await checkCombinedRateLimit(
      ipHash, uid, 'createStripePaymentIntent',
      60_000, 10,   // 10/min per IP
      60_000, 5,    // 5/min per user
    );

    const requestId = assertDocId(req.data?.requestId, 'requestId', 128, true)!;

    const requestRef = db.collection('promotion_requests').doc(requestId);
    const requestSnap = await requestRef.get();
    if (!requestSnap.exists) throw new HttpsError('not-found', 'طلب الترويج غير موجود');
    const requestData = requestSnap.data() as {
      uid?: string; status?: string; amount?: number; productId?: string; packageId?: string;
    };
    if (requestData.uid !== uid) throw new HttpsError('permission-denied', 'لا تملك هذا الطلب');
    if (requestData.status !== 'awaiting_payment') {
      throw new HttpsError('failed-precondition', 'هذا الطلب ليس بانتظار الدفع');
    }
    if (
      typeof requestData.amount !== 'number' || requestData.amount <= 0
      || typeof requestData.productId !== 'string' || typeof requestData.packageId !== 'string'
    ) {
      throw new HttpsError('internal', 'بيانات طلب الترويج غير صالحة');
    }

    // amount on the doc is in whole EGP (server-priced by
    // submitPromotionRequest) — Stripe needs piastres.
    const amountPiastres = Math.round(requestData.amount * 100);

    const pi = await createStripePaymentIntentInternal({
      uid,
      amount: amountPiastres,
      currency: 'egp',
      productId: requestData.productId,
      packageId: requestData.packageId,
      requestId: requestId, // V54: Pass for idempotency key
    });

    // Bind this PaymentIntent to the specific request doc — the webhook
    // matches on this exact field, not a loose uid+packageId query.
    await requestRef.set({ paymentIntentId: pi.paymentIntentId }, { merge: true });

    return pi;
  },
);

/**
 * V22 Phase 12 — Verify the Stripe webhook signature.
 *
 * Stripe signs each webhook with HMAC-SHA256 over the timestamp + raw
 * payload, using the webhook secret. We re-compute the signature and
 * compare (timing-safe). If verification fails, the request is rejected
 * with 401 — never process an unsigned webhook (it could be a forged
 * request from an attacker trying to fake a payment).
 *
 * We also enforce a 5-minute freshness window on the timestamp to
 * prevent replay attacks (an attacker who captured a legitimate
 * webhook payload can't re-send it 6 hours later).
 */
async function verifyStripeSignature(
  payload: string,
  sigHeader: string,
  secret: string,
): Promise<boolean> {
  const parts = sigHeader.split(',').reduce<Record<string, string>>((acc, kv) => {
    const [k, v] = kv.split('=');
    if (k && v) acc[k] = v;
    return acc;
  }, {});
  const t = parts['t'];
  const v1 = parts['v1'];
  if (!t || !v1) return false;

  // Freshness check — reject webhooks older than 5 minutes.
  const ts = parseInt(t, 10);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;

  // Compute the expected signature.
  const signedPayload = `${t}.${payload}`;
  const { createHmac, timingSafeEqual } = await import('node:crypto');
  const expectedSig = createHmac('sha256', secret).update(signedPayload).digest('hex');

  // Timing-safe comparison (Stripe recommends this to prevent timing
  // attacks that could reveal the secret byte-by-byte).
  if (expectedSig.length !== v1.length) return false;
  return timingSafeEqual(Buffer.from(expectedSig), Buffer.from(v1));
}

/**
 * V22 Phase 12 — Stripe webhook handler.
 *
 * onRequest function exposed at /stripeWebhook (see firebase.json
 * rewrite). Verifies the Stripe signature + handles:
 *
 *   - payment_intent.succeeded: update payment_transactions to
 *     status='succeeded' + update the matching promotion_requests
 *     doc to status='paid'. Idempotent — if the docs are already
 *     updated (e.g. the reconcilePaymentTransactions sweep ran
 *     first), the webhook is a no-op.
 *   - payment_intent.payment_failed: update payment_transactions to
 *     status='failed' + update the matching promotion_requests doc
 *     to status='failed' + notify the user.
 *
 * Returns 200 OK to Stripe immediately after the signature check
 * passes (Stripe retries on non-2xx, which can cause duplicate
 * processing if our handler is slow). The actual Firestore updates
 * happen after the 200 is sent — they're idempotent so a duplicate
 * webhook is safe.
 *
 * Stripe sends the raw body (application/json). Firebase Functions v2
 * parses it automatically, but we need the RAW body for signature
 * verification (the signature is over the raw bytes, not the parsed
 * JSON). We use req.rawBody if available, falling back to
 * JSON.stringify(req.body) for the emulator.
 */
// No CORS — webhooks are server-to-server (Stripe → Cloud Function).
export const handleStripeWebhook = onRequest(
  { region: FUNCTION_REGION, memory: '256MiB', timeoutSeconds: 15, secrets: [stripeWebhookSecret] },
  async (req: Request, res: Response) => {
    const sigHeader = req.get('stripe-signature') || '';
    const secret = stripeWebhookSecret.value();
    if (!secret) {
      logger.error('handleStripeWebhook: STRIPE_WEBHOOK_SECRET not configured');
      res.status(500).send('webhook secret not configured');
      return;
    }

    // Get the raw body. Firebase Functions v2 exposes it as a Buffer
    // on req.rawBody. In the emulator, it may be undefined — fall back
    // to JSON.stringify(req.body) (the signature won't verify, but
    // the emulator is for dev only).
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);

    const valid = await verifyStripeSignature(rawBody, sigHeader, secret);
    if (!valid) {
      logger.warn('handleStripeWebhook: signature verification failed');
      res.status(401).send('invalid signature');
      return;
    }

    // Acknowledge to Stripe immediately so it doesn't retry. The
    // actual processing happens below — idempotent, so a duplicate
    // retry is safe.
    res.status(200).send('ok');

    const event = typeof req.body === 'object' ? req.body : JSON.parse(rawBody) as { id?: string; type?: string; data?: { object?: { id?: string; metadata?: Record<string, string> } } };
    const eventId = event?.id;
    const type = event?.type;
    const pi = event?.data?.object;
    if (!type || !pi?.id) {
      logger.warn('handleStripeWebhook: malformed event', { type, hasPi: !!pi });
      return;
    }

    const paymentIntentId = pi.id;
    const metadata = pi.metadata || {};
    const uid = metadata.uid;
    const productId = metadata.productId;
    const packageId = metadata.packageId;

    try {
      if (type !== 'payment_intent.succeeded' && type !== 'payment_intent.payment_failed') {
        // Other event types are ignored (not relevant to our flow).
        logger.info('handleStripeWebhook: ignoring event type', { type });
        return;
      }

      const targetStatus: PaymentTransactionStatus =
        type === 'payment_intent.succeeded' ? 'succeeded' : 'failed';

      // V54 CRITICAL FIX: Webhook without Event ID = REJECT
      //
      // SECURITY RATIONALE:
      //   - Event ID is Stripe's unique identifier for each webhook delivery
      //   - Without it, we cannot prevent duplicate processing (replay attacks)
      //   - An attacker could replay a captured webhook without an event ID
      //   - Processing without deduplication risks double-payment, double-refund
      //
      // PREVIOUS BEHAVIOR (INSECURE):
      //   if (!eventId) {
      //     logger.warn(...);  // Just warned, then CONTINUED processing!
      //   }
      //
      // NEW BEHAVIOR (SECURE):
      //   if (!eventId) {
      //     logger.error(...);  // Log error
      //     return;             // REJECT — do not process
      //   }
      //
      // This is a SECURITY GATE. Any webhook without a valid event ID is
      // treated as potentially malicious or corrupted and rejected outright.
      if (!eventId) {
        logger.error('handleStripeWebhook: REJECTED — event has no id. Cannot guarantee idempotency. This may be a replay attack or corrupted payload.', { 
          type, 
          paymentIntentId,
          hasMetadata: !!metadata,
          uid: uid ?? null,
        });
        
        // Security audit log for investigation
        await db.collection('security_alerts').add({
          alertType: 'WEBHOOK_REJECTED_NO_EVENT_ID',
          severity: 'high',
          source: 'stripe',
          eventType: type,
          paymentIntentId,
          metadata: { uid: uid ?? null },
          timestamp: FieldValue.serverTimestamp(),
          actionTaken: 'REJECTED',
          reason: 'Missing event ID prevents idempotency guarantee',
        }).catch(() => {}); // Don't fail if alert write fails
        
        return; // REJECT this webhook
      }

      // ATOMIC webhook idempotency — claim + process in single transaction.
      // eventId is guaranteed non-null here (rejected above if missing).
      const eventRef = db.collection('processed_webhook_events').doc(eventId);
      const txRef = db.collection('payment_transactions').doc(paymentIntentId);

      const claim = await db.runTransaction(async (txn: Transaction) => {
        // eventId is guaranteed to exist here (we rejected above if missing)
        const eventSnap = await txn.get(eventRef);
        if (eventSnap.exists) {
          // Already claimed by a concurrent/duplicate delivery — abort.
          return { proceed: false as const, reason: 'already_claimed' as const };
        }

        const txSnap = await txn.get(txRef);
        const currentStatus = (txSnap.data() as { status?: PaymentTransactionStatus })?.status || 'pending';
        const validTransition = validatePaymentTransition(currentStatus, targetStatus, paymentIntentId);

        // Claim the event first so a concurrent invocation never re-enters,
        // whether or not the transition below turns out to be valid.
        txn.set(eventRef, {
          eventId,
          eventType: type,
          paymentIntentId,
          status: validTransition ? 'processed' : 'skipped_invalid_transition',
          processedAt: FieldValue.serverTimestamp(),
        });

        if (!validTransition) {
          return { proceed: false as const, reason: 'invalid_transition' as const };
        }

        txn.set(txRef, {
          status: targetStatus,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });

        return { proceed: true as const, reason: 'processed' as const };
      });

      if (!claim.proceed) {
        logger.info('handleStripeWebhook: skipped (atomic claim)', { eventId, type, paymentIntentId, reason: claim.reason });
        return;
      }

      // Update the matching promotion_requests doc to status='paid'/'failed'
      // (only if it's currently 'awaiting_payment' — idempotent).
      // V38 SECURITY FIX: match the SPECIFIC promotion_requests doc that
      // this PaymentIntent was created for, via the paymentIntentId field
      // bound at creation time (createStripePaymentIntent /
      // submitPromotionRequest) — NOT a (uid, packageId) query, which
      // could let a cheap/unrelated PaymentIntent mark a different, more
      // expensive request as paid. See createStripePaymentIntent's JSDoc.
      // NOTE: unlike the Paymob webhook, a Stripe 'paid' status still
      // requires admin review via reviewPromotionRequest to actually
      // activate isFeatured/isPromoted.
      if (uid) {
        const promoSnap = await db.collection('promotion_requests')
          .where('paymentIntentId', '==', paymentIntentId)
          .where('status', '==', 'awaiting_payment')
          .limit(1)
          .get();
        if (!promoSnap.empty && promoSnap.docs[0]) {
          const promoDoc = promoSnap.docs[0];
          if (promoDoc.data().uid === uid) {
            await promoDoc.ref.set(
              targetStatus === 'succeeded'
                ? { status: 'paid', paymentIntentId, paidAt: FieldValue.serverTimestamp() }
                : { status: 'failed', paymentIntentId, failedAt: FieldValue.serverTimestamp() },
              { merge: true },
            );
          } else if (targetStatus === 'succeeded') {
            logger.error('handleStripeWebhook: uid mismatch between PaymentIntent metadata and matched promotion_request — refusing to mark paid', { paymentIntentId, metadataUid: uid, docUid: promoDoc.data().uid });
          }
        }
      }

      await db.collection('admin_audit_logs').add({
        action: targetStatus === 'succeeded' ? 'STRIPE_PAYMENT_SUCCEEDED' : 'STRIPE_PAYMENT_FAILED',
        actorId: 'system',
        targetType: 'payment_transaction',
        targetId: paymentIntentId,
        extra: { uid: uid ?? null, productId: productId ?? null, packageId: packageId ?? null },
        createdAt: FieldValue.serverTimestamp(),
      });
      logger.info(`handleStripeWebhook: ${type} processed`, { paymentIntentId, uid });
    } catch (err) {
      // The 200 was already sent to Stripe, so this won't cause a
      // retry. Log + Sentry capture — the reconcilePaymentTransactions
      // sweep will catch the missed update on the next run.
      logger.error('handleStripeWebhook: post-ack processing failed (reconcile sweep will catch up)', { paymentIntentId, err });
      Sentry.captureException(err, { tags: { function: 'handleStripeWebhook', paymentIntentId } });
    }
  },
);

/**
 * V22 Phase 12 — Refund a Stripe PaymentIntent (admin-only).
 *
 * Admin-only callable (super_admin with manage_payment_config — same
 * permission that gates payment-config changes). Calls POST
 * https://api.stripe.com/v1/refunds with the PaymentIntent id. Stripe
 * handles the actual money movement back to the customer's card.
 *
 * The refund is FULL (no partial-amount parameter). A partial refund
 * would require a separate UI flow; for the V22 scaffold we only
 * support full refunds (an admin who needs a partial refund can do
 * it directly in the Stripe dashboard).
 *
 * Audit-logged. The payment_transactions doc is updated to status=
 * 'refunded'.
 */
export const refundStripePayment = onCall(
  { secrets: [stripeSecretKey], enforceAppCheck: true, region: FUNCTION_REGION },
  async (req) => {
    const { uid: actorId } = await requireAdminRole(req, 'manage_payment_config');
    const paymentIntentId = assertString(req.data?.paymentIntentId, 'paymentIntentId', 200, true)!;
    const reason = assertString(req.data?.reason, 'reason', 500);

    const secret = stripeSecretKey.value();
    if (!secret) {
      throw new HttpsError('failed-precondition', 'خدمة الدفع غير مُهيّأة');
    }

    // Read the existing transaction to get the uid + amount for the
    // audit log.
    const txRef = db.collection('payment_transactions').doc(paymentIntentId);
    const txSnap = await txRef.get();
    if (!txSnap.exists) {
      throw new HttpsError('not-found', 'المعاملة غير موجودة');
    }
    const txData = txSnap.data() as { uid?: string; amount?: number; status?: string };
    if (txData.status === 'refunded') {
      // Idempotent — already refunded.
      return { refunded: true, alreadyRefunded: true };
    }

    // V46 P0 #10 — validate that succeeded→refunded is the only valid
    // refund transition.
    const currentStatus = (txData.status || 'pending') as PaymentTransactionStatus;
    if (!validatePaymentTransition(currentStatus, 'refunded', paymentIntentId)) {
      throw new HttpsError('failed-precondition', 'لا يمكن استرداد معاملة في هذه الحالة');
    }

    try {
      const resp = await fetch('https://api.stripe.com/v1/refunds', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${secret}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          // V70 AUDIT FIX (M-2): idempotency key. The read-check-write
          // sequence above is not transactional — two concurrent admin
          // calls could both pass the status check and create TWO Stripe
          // refunds. Binding the request to one key per PaymentIntent
          // makes Stripe treat retries/concurrent duplicates as one
          // refund (exactly-once at the provider, which is what matters
          // — the ledger write is already idempotent).
          'Idempotency-Key': `teronk_refund_${paymentIntentId}`,
        },
        body: new URLSearchParams({
          payment_intent: paymentIntentId,
          ...(reason ? { reason: 'requested_by_customer' } : {}),
          'metadata[adminUid]': actorId,
          ...(reason ? { 'metadata[reason]': reason.slice(0, 500) } : {}),
        }).toString(),
      });

      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        logger.error('Stripe refund failed', { status: resp.status, body, paymentIntentId });
        throw new HttpsError('internal', 'تعذّر إصدار الاسترداد من Stripe');
      }

      const refund = await resp.json() as { id: string; amount: number; status: string };

      // Update the ledger.
      await txRef.set({
        status: 'refunded',
        refundId: refund.id,
        refundedAt: FieldValue.serverTimestamp(),
        refundedBy: actorId,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });

      await writeAuditLog({
        actorId,
        action: 'ADMIN_REFUNDED_STRIPE_PAYMENT',
        targetType: 'payment_transaction',
        targetId: paymentIntentId,
        before: { status: txData.status ?? null, amount: txData.amount ?? null },
        after: { status: 'refunded', refundId: refund.id, amount: refund.amount },
        reason,
      });

      return { refunded: true, refundId: refund.id, amount: refund.amount };
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      logger.error('refundStripePayment: fetch failed', { paymentIntentId, err });
      Sentry.captureException(err, { tags: { function: 'refundStripePayment', paymentIntentId } });
      throw new HttpsError('internal', 'تعذّر الاتصال بـ Stripe');
    }
  },
);
