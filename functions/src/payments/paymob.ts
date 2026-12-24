// ============================================================
//  V23 — Paymob payment integration (via fetch) — MENA local methods
// ============================================================
//
//  This module implements the Paymob integration WITHOUT a Paymob SDK
//  — it uses Paymob's REST API via Node 18+ global fetch (mirroring
//  payments/stripe.ts). Paymob is the leading Egypt/MENA gateway and
//  supports Fawry, Vodafone Cash, Meza, InstaPay, and card payments
//  in EGP. This is critical for the Egyptian market which is Teronk's
//  primary audience — many users do not have international cards and
//  cannot use Stripe.
//
//  Required env vars (set with firebase functions:secrets:set):
//    PAYMOB_API_KEY         — merchant API key from the Paymob dashboard
//                             (Dashboard → Settings → API Keys).
//    PAYMOB_HMAC_SECRET     — HMAC secret for webhook signature
//                             verification (Dashboard → Settings →
//                             Security → HMAC). Used by
//                             verifyPaymobHmac.
//    PAYMOB_INTEGRATION_ID  — card integration ID, numeric
//                             (Dashboard → Payment Methods → Card →
//                             Integration ID).
//    PAYMOB_IFRAME_ID       — hosted-checkout iframe ID, numeric
//                             (Dashboard → Payment Methods → Card →
//                             Iframe ID). Used to build the iframe URL.
//
//  All optional: if any is unset, createPaymobPaymentKey fails fast
//  with a failed-precondition error (Stripe is the default gateway;
//  Paymob is opt-in — see usePaymentProvider in src/lib/payments.ts).
//
//  createPaymobPaymentKey — onCall. Issues a Paymob auth token, creates
//  an order, generates a payment key, returns the iframe URL for the
//  client to open in a new tab. Records the transaction in
//  payment_transactions via recordPaymentTransaction.
//
//  handlePaymobWebhook — onRequest. Verifies the Paymob HMAC signature
//  over the concatenated webhook fields (SHA-512), then on success
//  marks the payment_transactions doc as 'paid' + approves the linked
//  promotion_request (the same flow the Stripe webhook uses, but
//  triggered by Paymob's transaction callback).
//
//  refundPaymobPayment — onCall (admin-only). Issues a refund against
//  a captured Paymob transaction. Used by the admin panel for dispute
//  resolution.
//
//  HMAC algorithm (per Paymob docs): concatenate the values of these
//  webhook fields in EXACT order (no separators), then SHA-512 with
//  the PAYMOB_HMAC_SECRET, compare the hex digest to the `hmac` query
//  param Paymob sends on the callback URL:
//    amount_cents, created_at, currency, error_occured,
//    has_parent_transaction, id, integration_id, is_3d_secure,
//    is_auth, is_capture, is_refunded, is_standalone_payment,
//    is_voided, order.id, owner, pending, source_data.pan,
//    source_data.sub_type, source_data.type, success
//
//  The comparison uses crypto.timingSafeEqual to prevent timing
//  attacks that could reveal the secret byte-by-byte (mirror of the
//  Stripe webhook's timing-safe comparison).
//
//  Webhook URL configuration: Paymob does NOT post to a Hosting
//  rewrite path like Stripe. Configure the webhook callback URL in
//  the Paymob Dashboard to point directly at the deployed function:
//    https://<region>-<project>.cloudfunctions.net/handlePaymobWebhook
//  (firebase.json is intentionally NOT modified — the function URL
//  is reachable without a Hosting rewrite, and Paymob's dashboard
//  accepts the raw function URL.)
// ============================================================

import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import type { Request } from 'firebase-functions/v2/https';
import type { Response } from 'express';
import { defineSecret, defineString } from 'firebase-functions/params';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  db, FieldValue, FUNCTION_REGION,
  assertDocId, assertString, writeAuditLog, Sentry,
} from '../config.js';
import type { Transaction } from 'firebase-admin/firestore';
import { requireAdminRole } from '../auth/roles.js';
import { recordPaymentTransaction, validatePaymentTransition, type PaymentProvider, type PaymentTransactionStatus } from './ledger.js';
import { canTransition } from './state-machine.js';
import type { PaymentStatus } from './types.js';
import { computePromotedUntil } from '../promotions/promotions.js';

// ─── Paymob runtime params ──────────────────────────────────────────────────
// Declared inline (not in config.ts) to keep Paymob concerns scoped to this
// module — config.ts is shared infrastructure owned by V22-BACKEND. The CLI
// discovers secrets/params declared anywhere in the codebase, so defining
// them here is equivalent.
export const paymobApiKey = defineSecret('PAYMOB_API_KEY');
export const paymobHmacSecret = defineSecret('PAYMOB_HMAC_SECRET');
// Integration ID + Iframe ID are numeric IDs, not secrets — defineString
// lets us access them consistently + fail-fast if unset.
export const paymobIntegrationId = defineString('PAYMOB_INTEGRATION_ID', { default: '' });
export const paymobIframeId = defineString('PAYMOB_IFRAME_ID', { default: '' });

// V46 P0 #8 — 'paymob' is now a valid PaymentProvider (was cast through
// 'unknown' before the type was widened in ledger.ts).
const PAYMOB_PROVIDER: PaymentProvider = 'paymob';

// ─── Paymob auth-token cache ────────────────────────────────────────────────
// Paymob tokens expire in 1h. We cache for 50min to leave a safety margin
// (a token that expires mid-flight causes a 401 on the next call).
// Module-level singleton — survives across warm invocations of the same
// instance. Cold starts re-fetch.
interface PaymobTokenCache { value: string; expiresAt: number; }
let paymobToken: PaymobTokenCache | null = null;
const PAYMOB_TOKEN_TTL_MS = 50 * 60 * 1000; // 50 minutes

/**
 * Fetch (or return the cached) Paymob auth token. Paymob tokens expire in
 * 1h; we cache for 50min to leave a safety margin so a token that's about
 * to expire isn't used for a multi-step flow.
 *
 * Throws HttpsError('failed-precondition') if PAYMOB_API_KEY is not set.
 */
async function getPaymobToken(): Promise<string> {
  const now = Date.now();
  if (paymobToken && paymobToken.expiresAt > now) {
    return paymobToken.value;
  }
  const apiKey = paymobApiKey.value();
  if (!apiKey) {
    throw new HttpsError('failed-precondition', 'خدمة الدفع غير مُهيّأة');
  }
  const resp = await fetch('https://accept.paymob.com/api/auth/tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey }),
  });
  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    logger.error('Paymob auth/tokens failed', { status: resp.status, body });
    throw new HttpsError('internal', 'تعذّر المصادقة على بوابة الدفع');
  }
  const data = await resp.json() as { token?: string };
  if (!data.token) {
    throw new HttpsError('internal', 'استجابة Paymob غير صالحة');
  }
  paymobToken = { value: data.token, expiresAt: now + PAYMOB_TOKEN_TTL_MS };
  return paymobToken.value;
}

// ─── Rate-limit (5 createPaymobPaymentKey calls per uid per minute) ─────────
// Inline rate-limit (mirrors config.ts readRateLimit/writeRateLimit but
// without a transaction — for a 5/min cap, a race letting one extra call
// through is acceptable). Stored in rate_limits/{uid} alongside the other
// rate-limit counters so the existing /rate_limits rules (admin-SDK-only)
// apply.
const PAYMOB_RATE_WINDOW_MS = 60 * 1000;
const PAYMOB_RATE_MAX = 5;
const PAYMOB_RATE_COUNT_FIELD = 'paymobPaymentKeyCount';
const PAYMOB_RATE_START_FIELD = 'paymobPaymentKeyWindowStart';

async function checkPaymobRateLimit(uid: string): Promise<void> {
  const ref = db.collection('rate_limits').doc(uid);
  const snap = await ref.get();
  const data = snap.exists ? (snap.data() || {}) : {};
  const now = Date.now();
  const start = typeof data[PAYMOB_RATE_START_FIELD] === 'number'
    ? data[PAYMOB_RATE_START_FIELD] : 0;
  const count = (now - start < PAYMOB_RATE_WINDOW_MS
    && typeof data[PAYMOB_RATE_COUNT_FIELD] === 'number')
    ? data[PAYMOB_RATE_COUNT_FIELD] : 0;
  if (count >= PAYMOB_RATE_MAX) {
    throw new HttpsError('resource-exhausted', 'تم تجاوز الحد المسموح، حاول مرة أخرى لاحقًا');
  }
  await ref.set({
    [PAYMOB_RATE_START_FIELD]: now,
    [PAYMOB_RATE_COUNT_FIELD]: count + 1,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

/**
 * V23 — Create a Paymob payment key + iframe URL for a promotion purchase.
 *
 * V38 SECURITY FIX: this callable previously trusted a client-supplied
 * `amount` (bounded only to [100, 10_000_000] piastres = 1-100,000 EGP)
 * plus client-supplied `productId`/`packageId`, with NO check that the
 * amount matched the package price, NO check that the caller owns
 * productId, and NO check that a real promotion request even existed.
 * Any signed-in user could call this directly (Firebase onCall
 * functions are public endpoints, independent of whether the frontend
 * UI wires them up) and pay as little as 1 EGP for e.g. the 10,000 EGP
 * 'vip' package's worth of activation — because the webhook then
 * matched on the loose (uid, packageId, status) query and would
 * approve ANY 'awaiting_payment' request for that package (see
 * handlePaymobWebhook's fix below for the other half of this chain).
 *
 * Fix: this callable now requires `requestId` (the promotion_requests
 * doc id created by submitPromotionRequest with paymentMethod='paymob')
 * instead of amount/currency/productId/packageId. It re-reads that doc,
 * verifies the caller owns it and it's still 'awaiting_payment', and
 * derives amount/productId/packageId from the TRUSTED doc fields —
 * client input for those is no longer accepted at all. It also binds
 * the resulting Paymob order id back onto the doc, which
 * handlePaymobWebhook now uses for an exact match instead of the old
 * loose query.
 *
 * Flow:
 *   1. Load + validate the promotion_requests/{requestId} doc (owned by
 *      caller, status='awaiting_payment'). Derive amount (EGP→piastres),
 *      productId, packageId from it.
 *   2. Rate-limit check (5/min per uid for payment-key creation — same
 *      cap as Stripe intent creation).
 *   3. Fetch the Paymob auth token (cached for 50min).
 *   4. Create the Paymob order: POST /api/ecommerce/orders with
 *      { auth_token, delivery_needed: false, amount_cents, currency,
 *        items: [], merchant_order_id: productId + '-' + Date.now() }.
 *      Capture the returned `id` (the Paymob order id — globally unique
 *      per Paymob account, used as the payment_transactions doc id).
 *   5. Generate the payment key: POST /api/acceptance/payment_keys
 *      with { auth_token, amount_cents, expiration: 3600, order_id,
 *        billing_data: {...}, currency, integration_id,
 *        lock_order_when_paid: true }.
 *      billing_data is required by Paymob even when shipping isn't
 *      needed — we fetch the user's email/phone from users/{uid} and
 *      fill the rest with 'NA' placeholders (documented in the JSDoc
 *      below).
 *   6. Bind providerOrderId onto the promotion_requests doc + record a
 *      payment_transactions doc via recordPaymentTransaction
 *      (provider: 'paymob', status: 'pending').
 *   7. Audit-log the creation.
 *   8. Return { paymentKey, iframeUrl, transactionId, providerOrderId }
 *      where iframeUrl is the hosted-checkout URL the client opens in
 *      a new tab.
 *
 * Idempotency: the merchant_order_id embeds the productId + a timestamp
 * so retries within the same second hit the same Paymob order; Paymob
 * dedupes by merchant_order_id for 1h.
 */
export const createPaymobPaymentKey = onCall(
  { secrets: [paymobApiKey], enforceAppCheck: true, region: FUNCTION_REGION },
  async (req) => {
    if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
    const uid = req.auth.uid;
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

    const productId = requestData.productId;
    const packageId = requestData.packageId;
    // amount on the doc is in whole EGP (server-priced by
    // submitPromotionRequest) — Paymob needs piastres. Paymob's
    // Egyptian integration only accepts EGP.
    const currency = 'EGP';
    const amount = Math.round(requestData.amount * 100);

    // Fail-fast if Paymob isn't configured — Stripe is the default
    // gateway; Paymob is opt-in.
    const integrationId = paymobIntegrationId.value();

    const iframeId = paymobIframeId.value();
    if (!integrationId || !iframeId) {
      logger.error('createPaymobPaymentKey: PAYMOB_INTEGRATION_ID or PAYMOB_IFRAME_ID not configured');
      throw new HttpsError('failed-precondition', 'خدمة الدفع غير مُهيّأة');
    }

    Sentry.addBreadcrumb({
      category: 'paymob',
      message: 'createPaymobPaymentKey start',
      data: { productId, packageId, currency, amount },
      level: 'info',
    });

    await checkPaymobRateLimit(uid);

    try {
      // Step 1: auth token (cached).
      const authToken = await getPaymobToken();

      // Step 2: create the Paymob order.
      const merchantOrderId = `${productId}-${Date.now()}`;
      const orderResp = await fetch('https://accept.paymob.com/api/ecommerce/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          auth_token: authToken,
          delivery_needed: false,
          amount_cents: amount,
          currency,
          items: [],
          merchant_order_id: merchantOrderId,
        }),
      });
      if (!orderResp.ok) {
        const body = await orderResp.text().catch(() => '');
        logger.error('Paymob orders create failed', { status: orderResp.status, body });
        throw new HttpsError('internal', 'تعذّر إنشاء طلب الدفع');
      }
      const order = await orderResp.json() as { id?: number };
      if (!order.id) {
        throw new HttpsError('internal', 'استجابة Paymob غير صالحة');
      }
      const providerOrderId = String(order.id);

      Sentry.addBreadcrumb({
        category: 'paymob',
        message: 'Paymob order created',
        data: { providerOrderId, merchantOrderId },
        level: 'info',
      });

      // Step 3: fetch the user's profile for billing_data. Paymob
      // requires ALL billing fields even when delivery_needed=false;
      // we use 'NA' placeholders for any missing address field.
      // V38: use a clearly-fake local-domain placeholder that won't trip
      // the production build guard (which rejects 'teronk.example' /
      // 'YOUR-PROJECT' / 'YOUR-DOMAIN' as ship-blockers).
      let email = 'na@teronk.local';
      let phone = '01000000000';
      let firstName = 'Teronk';
      let lastName = 'User';
      try {
        const userSnap = await db.collection('users').doc(uid).get();
        if (userSnap.exists) {
          const d = userSnap.data() || {};
          if (typeof d.email === 'string' && d.email.includes('@')) email = d.email;
          if (typeof d.phone === 'string' && d.phone.length >= 8) phone = d.phone;
          if (typeof d.name === 'string' && d.name.trim().length > 0) {
            const parts = d.name.trim().split(/\s+/);
            firstName = parts[0] || 'Teronk';
            lastName = parts.slice(1).join(' ') || 'User';
          }
        }
      } catch (err) {
        // Non-fatal — fall back to placeholders.
        logger.warn('createPaymobPaymentKey: user profile fetch failed, using placeholders', { uid, err });
      }

      // Step 4: generate the payment key. billing_data fields are
      // required by Paymob even when shipping isn't needed; 'NA' is
      // the documented placeholder for unknown address fields.
      const keyResp = await fetch('https://accept.paymob.com/api/acceptance/payment_keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          auth_token: authToken,
          amount_cents: amount,
          expiration: 3600,
          order_id: providerOrderId,
          billing_data: {
            first_name: firstName,
            last_name: lastName,
            email,
            phone_number: phone,
            apartment: 'NA',
            floor: 'NA',
            street: 'NA',
            building: 'NA',
            shipping_method: 'PKG',
            city: 'Cairo',
            country: 'EG',
            state: 'NA',
            postal_code: 'NA',
          },
          currency,
          integration_id: Number(integrationId),
          lock_order_when_paid: true,
        }),
      });
      if (!keyResp.ok) {
        const body = await keyResp.text().catch(() => '');
        logger.error('Paymob payment_keys create failed', { status: keyResp.status, body });
        throw new HttpsError('internal', 'تعذّر إنشاء مفتاح الدفع');
      }
      const keyData = await keyResp.json() as { token?: string };
      if (!keyData.token) {
        throw new HttpsError('internal', 'استجابة Paymob غير صالحة');
      }
      const paymentKey = keyData.token;

      // Step 5: record the transaction in the ledger. The doc id is
      // the Paymob order id (globally unique per Paymob account) —
      // mirrors how Stripe uses the PaymentIntent id as the doc id.
      // Paymob-specific fields (providerOrderId, providerPaymentKeyId)
      // are added via a follow-up merge since recordPaymentTransaction
      // only sets the shared fields.
      await recordPaymentTransaction({
        uid,
        paymentIntentId: providerOrderId,
        amount,
        currency,
        productId,
        packageId,
        status: 'pending',
        provider: PAYMOB_PROVIDER,
      });
      await db.collection('payment_transactions').doc(providerOrderId).set({
        providerOrderId,
        providerPaymentKeyId: paymentKey,
        merchantOrderId,
        paymentProvider: 'paymob',
      }, { merge: true });

      // V38 SECURITY FIX: bind this Paymob order id to THIS specific
      // promotion_requests doc. handlePaymobWebhook now matches on this
      // exact field instead of a loose (uid, packageId, status) query —
      // see this function's JSDoc for the exploit the old query allowed.
      await requestRef.set({ providerOrderId }, { merge: true });

      // Step 6: audit log.
      await writeAuditLog({
        actorId: uid,
        action: 'PAYMOB_PAYMENT_KEY_CREATED',
        targetType: 'payment_transaction',
        targetId: providerOrderId,
        after: { productId, packageId, amount, currency, merchantOrderId },
      });

      // Step 7: build the iframe URL the client opens in a new tab.
      const iframeUrl = `https://accept.paymob.com/api/acceptance/iframes/${iframeId}?payment_token=${paymentKey}`;

      Sentry.addBreadcrumb({
        category: 'paymob',
        message: 'createPaymobPaymentKey done',
        data: { providerOrderId },
        level: 'info',
      });

      return {
        paymentKey,
        iframeUrl,
        transactionId: providerOrderId,
        providerOrderId,
      };
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      logger.error('createPaymobPaymentKey: fetch failed', { uid, err });
      Sentry.captureException(err, { tags: { function: 'createPaymobPaymentKey' } });
      throw new HttpsError('internal', 'تعذّر الاتصال بـ Paymob');
    }
  },
);

// ─── Paymob webhook HMAC verification ────────────────────────────────────────
//
//  Paymob signs each transaction callback with HMAC-SHA512 over a
//  fixed-order concatenation of selected webhook fields. We re-compute
//  the HMAC and compare with `crypto.timingSafeEqual` (NOT `===`) to
//  prevent timing attacks that could reveal the secret byte-by-byte.
//
//  The fields, in EXACT order, are:
//    amount_cents, created_at, currency, error_occured,
//    has_parent_transaction, id, integration_id, is_3d_secure,
//    is_auth, is_capture, is_refunded, is_standalone_payment,
//    is_voided, order.id, owner, pending, source_data.pan,
//    source_data.sub_type, source_data.type, success
//
//  Paymob sends the computed HMAC as the `hmac` query param on the
//  callback URL. If verification fails, the request is rejected with
//  401 — never process an unsigned webhook (it could be a forged
//  request from an attacker trying to fake a payment).
const HMAC_FIELD_PATHS: readonly string[] = [
  'amount_cents', 'created_at', 'currency', 'error_occured',
  'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure',
  'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment',
  'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan',
  'source_data.sub_type', 'source_data.type', 'success',
];

/**
 * Resolve a dotted path ('order.id', 'source_data.pan') against the
 * webhook obj. Returns the empty string for missing fields — Paymob's
 * HMAC is computed over the raw values, and missing fields contribute
 * the empty string to the concatenation.
 */
function resolveField(obj: Record<string, unknown>, path: string): string {
  const parts = path.split('.');
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return '';
    }
  }
  if (cur === null || cur === undefined) return '';
  return String(cur);
}

/**
 * V23 — Verify the Paymob webhook HMAC signature.
 *
 * Computes HMAC-SHA512 over the concatenated field values and compares
 * the hex digest with the `hmac` query param using timingSafeEqual.
 * Returns false on any mismatch (including length mismatch, which
 * timingSafeEqual would otherwise throw on).
 */
function verifyPaymobHmac(obj: Record<string, unknown>, hmacHeader: string, secret: string): boolean {
  if (!hmacHeader || !secret) return false;
  const concatenated = HMAC_FIELD_PATHS.map((p) => resolveField(obj, p)).join('');
  const expected = createHmac('sha512', secret).update(concatenated).digest('hex');
  if (expected.length !== hmacHeader.length) return false;
  // timingSafeEqual requires equal-length buffers — checked above.
  try {
    return timingSafeEqual(Buffer.from(expected), Buffer.from(hmacHeader));
  } catch {
    return false;
  }
}

/**
 * V23 — Paymob webhook handler.
 *
 * onRequest function exposed at /handlePaymobWebhook (deployed function
 * URL). Verifies the HMAC signature, then on success marks the
 * payment_transactions doc as 'paid' + approves the linked
 * promotion_request (mirrors the Stripe webhook's success path).
 *
 * Idempotency: if the transaction doc is already 'paid', returns 200
 * without re-processing. Paymob retries on non-2xx, so we always
 * return 200 after the signature check passes — duplicate webhooks
 * are safe (the merge:true + status check makes them no-ops).
 *
 * The webhook body is the Paymob transaction object: { type, obj: {
 * id, success, pending, order: { id }, ... } }. The `type` field is
 * 'TRANSACTION' for payment success/failure callbacks.
 */

/**
 * V49 P1 #12 — Helper: approve linked promotion request (idempotent).
 *
 * Called AFTER the atomic transaction has successfully marked the
 * payment_transactions doc as 'paid'. This function:
 *   1. Queries for the promotion_request by providerOrderId
 *   2. Verifies uid matches (defense in depth)
 *   3. Approves the promotion in a sub-transaction (product flags)
 *
 * This is intentionally OUTSIDE the main webhook transaction because
 * Firestore transactions don't allow queries (.where()). The idempotency
 * guarantee is maintained because:
 *   - We query for status='awaiting_payment' only
 *   - The atomic transaction already set ledger status='paid'
 *   - Double-call is harmless (second call finds no 'awaiting_payment' docs)
 */
async function approveLinkedPromotionAtomic(
  providerOrderId: string,
  transactionId: string,
  firestoreDb: typeof db,
  fnLogger: typeof logger,
  fv: typeof FieldValue,
): Promise<void> {
  try {
    // Read the tx data to get uid for matching
    const txSnap = await firestoreDb.collection('payment_transactions').doc(providerOrderId).get();
    if (!txSnap.exists) return;
    const txData = txSnap.data() as { uid?: string } | undefined;
    if (!txData?.uid) return;

    const promoSnap = await firestoreDb.collection('promotion_requests')
      .where('providerOrderId', '==', providerOrderId)
      .where('status', '==', 'awaiting_payment')
      .limit(1)
      .get();

    if (promoSnap.empty) return; // No matching promotion (already approved or never existed)

    const promoDoc = promoSnap.docs[0];
    if (!promoDoc) return;
    const promoRef = promoDoc.ref;
    const promoData = promoDoc.data();

    // Defense in depth: verify uid matches
    if (promoData.uid !== txData.uid) {
      fnLogger.error('approveLinkedPromotionAtomic: uid mismatch — refusing to activate', {
        providerOrderId,
        ledgerUid: txData.uid,
        docUid: promoData.uid,
      });
      return;
    }

    // Approve in a sub-transaction (product flags + promotion status)
    await firestoreDb.runTransaction(async (txn: Transaction) => {
      txn.update(promoRef, {
        status: 'paid',
        providerOrderId,
        providerTransactionId: transactionId,
        paidAt: fv.serverTimestamp(),
      });

      if (promoData.productId) {
        txn.update(firestoreDb.collection('products').doc(promoData.productId), {
          isFeatured: true,
          isPromoted: true,
          promotedPackage: promoData.packageId || null,
          promotedAt: fv.serverTimestamp(),
          // V56: same server-trusted expiry as the admin-approval path
          // in promotions.ts — the expirePromotions scheduled function
          // auto-clears isFeatured/isPromoted once it passes.
          promotedUntil: computePromotedUntil(promoData.packageId || 'basic'),
        });
      }
    });

    // Audit log for the approval
    await firestoreDb.collection('admin_audit_logs').add({
      action: 'PAYMOB_PROMOTION_APPROVED',
      actorId: 'system',
      targetType: 'promotion_request',
      targetId: promoDoc.id,
      extra: { providerOrderId, providerTransactionId: transactionId },
      createdAt: fv.serverTimestamp(),
    });

    fnLogger.info('approveLinkedPromotionAtomic: promotion approved', { providerOrderId });
  } catch (err) {
    // Non-fatal: the ledger is already 'paid' — a sweep will catch this up
    fnLogger.error('approveLinkedPromotionAtomic: failed (non-fatal)', { providerOrderId, err });
  }
}

// No CORS — webhooks are server-to-server (Paymob → Cloud Function).
export const handlePaymobWebhook = onRequest(
  { region: FUNCTION_REGION, memory: '256MiB', timeoutSeconds: 15, secrets: [paymobHmacSecret] },
  async (req: Request, res: Response) => {
    const secret = paymobHmacSecret.value();
    if (!secret) {
      logger.error('handlePaymobWebhook: PAYMOB_HMAC_SECRET not configured');
      res.status(500).send('webhook secret not configured');
      return;
    }

    // Paymob sends the HMAC as a query param `hmac` on the callback URL.
    const hmacHeader = String(req.query.hmac || req.get('x-paymob-hmac') || '');
    const body = (req.body && typeof req.body === 'object')
      ? req.body as Record<string, unknown>
      : (() => {
          try { return JSON.parse(req.rawBody ? req.rawBody.toString('utf8') : '{}') as Record<string, unknown>; }
          catch { return {} as Record<string, unknown>; }
        })();

    // ROOT-CAUSE FIX (V57 audit): Paymob's callback payload is
    // `{ type: 'TRANSACTION', obj: { id, amount_cents, order: {...},
    // source_data: {...}, ... } }` — every field in HMAC_FIELD_PATHS
    // (amount_cents, id, order.id, source_data.pan, success, ...) lives
    // on the INNER `obj`, not on the outer `body`. The previous call
    // verified against `body`, so every `resolveField(body, path)` call
    // silently returned '' (the paths don't exist at the top level),
    // making `expected` a FIXED HMAC-SHA512('') regardless of the real
    // transaction data. In practice this meant every genuine Paymob
    // webhook (whose real HMAC is computed by Paymob over the actual
    // field values) would fail verification and be rejected — payments
    // would never be marked paid/failed automatically. `obj` must be
    // extracted before the HMAC check, and verification must run
    // against `obj`, not `body`.
    const obj = (body.obj || {}) as Record<string, unknown>;

    if (!verifyPaymobHmac(obj, hmacHeader, secret)) {
      logger.warn('handlePaymobWebhook: HMAC verification failed');
      res.status(401).send('invalid signature');
      return;
    }

    // V70 AUDIT FIX (M-1): freshness window. The HMAC covers `created_at`,
    // so this check is tamper-proof — a captured old callback can no
    // longer be replayed months later (the exact-duplicate case is
    // already handled by the atomic processed_webhook_events claim, but
    // a REPLAYED callback with a re-signed HMAC against a long-settled
    // transaction previously had no time gate). Paymob's created_at is
    // the transaction's creation time, so the window must tolerate
    // legitimate late retries: 24h (mirrors the Stripe webhook's 5-min
    // freshness which uses a dedicated sent-at timestamp instead).
    const createdAtRaw = typeof obj.created_at === 'string' ? obj.created_at : '';
    const createdAtMs = createdAtRaw ? Date.parse(createdAtRaw) : NaN;
    if (!Number.isNaN(createdAtMs)) {
      const ageMs = Date.now() - createdAtMs;
      const MAX_WEBHOOK_AGE_MS = 24 * 60 * 60 * 1000; // 24h
      if (ageMs > MAX_WEBHOOK_AGE_MS || ageMs < -5 * 60 * 1000) {
        logger.warn('handlePaymobWebhook: stale/future-dated callback rejected', {
          transactionId: obj.id ?? null,
          createdAt: createdAtRaw,
          ageMinutes: Math.round(ageMs / 60000),
        });
        // 200 — Paymob retries non-2xx; a permanently stale callback must
        // not enter a retry loop.
        res.status(200).send('stale callback ignored');
        return;
      }
    } else if (createdAtRaw) {
      logger.warn('handlePaymobWebhook: unparseable created_at — treating as stale (fail-closed)', { createdAt: createdAtRaw });
      res.status(200).send('invalid created_at ignored');
      return;
    }

    // Always return 200 after signature verification — Paymob retries on
    // non-2xx, which can cause duplicate processing. The Firestore
    // updates below are idempotent (merge:true + status check).
    res.status(200).send('ok');

    try {
      const type = body.type;
      if (type !== 'TRANSACTION' || !obj) {
        logger.info('handlePaymobWebhook: ignoring non-TRANSACTION callback', { type });
        return;
      }

      const success = obj.success === true;
      const pending = obj.pending === true;
      // BUG FIX: `obj.id !== undefined` is true when obj.id is `null`,
      // so String(null) === 'null' (a truthy string) slipped past the
      // "no transactionId" security gate below. Must also exclude null.
      const transactionId = obj.id !== undefined && obj.id !== null ? String(obj.id) : '';
      const order = (obj.order || {}) as Record<string, unknown>;
      const providerOrderId = order.id !== undefined && order.id !== null ? String(order.id) : '';
      if (!providerOrderId) {
        logger.warn('handlePaymobWebhook: missing order.id in callback', { transactionId });
        return;
      }

      // V49 P1 #12 — ATOMIC webhook idempotency.
      //
      // CRITICAL FIX: The old pattern (read → check → process → write marker)
      // had a race window where two concurrent identical callbacks could BOTH
      // pass the "not processed" check before either wrote the marker.
      //
      // New pattern: Firestore TRANSACTION atomically claims the event.
      // If two concurrent webhooks arrive, only one wins the claim — the
      // other sees `alreadyProcessed === true` and aborts without side effects.
      //
      // The transaction scope:
      //   1. Read/create processed_webhook_events/{eventId}
      //   2. If already processed → abort (no-op)
      //   3. Claim the event (write claim + status)
      //   4. Update payment_transactions status
      //   5. All writes are atomic — no double-promotion possible

      if (transactionId) {
        const eventId = `paymob_${transactionId}`;
        const eventRef = db.collection('processed_webhook_events').doc(eventId);

        await db.runTransaction(async (txn) => {
          // Step 1: Atomically read or create the event claim doc
          const eventSnap = await txn.get(eventRef);
          if (eventSnap.exists) {
            // Already claimed by a concurrent invocation — abort silently
            logger.info('handlePaymobWebhook: event already claimed (atomic), skipping', { eventId, providerOrderId });
            return; // Transaction commits as no-op
          }

          // Step 2: Claim this event atomically (prevents concurrent processing)
          txn.set(eventRef, {
            eventId,
            eventType: success ? 'TRANSACTION_SUCCESS' : 'TRANSACTION_FAILURE',
            status: 'claiming', // Will be updated to 'processed' after success
            paymentIntentId: providerOrderId,
            claimedAt: FieldValue.serverTimestamp(),
            // Store callback data for debugging
            callbackData: {
              transactionId,
              success,
              pending,
            },
          });

          // Step 3: Process the payment inside the same transaction
          const txRef = db.collection('payment_transactions').doc(providerOrderId);
          const txSnap = await txn.get(txRef);

          if (!txSnap.exists) {
            logger.warn('handlePaymobWebhook: payment_transactions doc not found (atomic)', { providerOrderId });
            // Mark event as skipped (order not found, but valid HMAC)
            txn.update(eventRef, { status: 'skipped', processedAt: FieldValue.serverTimestamp() });
            return;
          }

          const txData = txSnap.data() as { status?: string; uid?: string; packageId?: string };

          // Idempotent check: if already paid/succeeded, skip
          if (txData.status === 'paid' || txData.status === 'succeeded') {
            txn.update(eventRef, { status: 'skipped_already_paid', processedAt: FieldValue.serverTimestamp() });
            return;
          }

          // V70 AUDIT FIX (M-1): route the webhook's status write through
          // the shared payment state machine (the Stripe path already
          // validates transitions via validatePaymentTransition). An
          // invalid transition (e.g. refunded → paid) is skipped and
          // recorded instead of silently overwriting the ledger.
          const currentStatus = ((txData.status ?? 'pending') as PaymentStatus);
          const targetStatus: PaymentStatus | null = (success && !pending) ? 'paid' : (!success ? 'failed' : null);
          if (targetStatus !== null && currentStatus !== targetStatus && !canTransition(currentStatus, targetStatus)) {
            logger.warn('handlePaymobWebhook: invalid state transition — skipping', {
              providerOrderId, from: currentStatus, to: targetStatus,
            });
            txn.update(eventRef, {
              status: 'skipped_invalid_transition',
              from: currentStatus,
              to: targetStatus,
              processedAt: FieldValue.serverTimestamp(),
            });
            return;
          }

          if (success && !pending) {
            // ── Success path (atomic) ──────────────────────────────────
            txn.update(txRef, {
              status: 'paid',
              providerTransactionId: transactionId,
              paidAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });

            // Note: promotion_request approval requires a query (.where())
            // which is NOT allowed inside Firestore transactions. We do the
            // critical ledger update here (atomic) and the promotion approval
            // outside (idempotent via status check). This is safe because:
            //   - The ledger status='paid' is atomic (no double-charge)
            //   - Promotion approval checks status='awaiting_payment' (idempotent)
            //   - Worst case: delayed promotion by seconds until next sweep

            // Mark event as processed (ledger updated successfully)
            txn.update(eventRef, {
              status: 'processed',
              processedAt: FieldValue.serverTimestamp(),
              result: 'success',
            });

          } else if (!success) {
            // ── Failure path (atomic) ──────────────────────────────────
            txn.update(txRef, {
              status: 'failed',
              failureReason: String((obj.data as Record<string, unknown> | undefined)?.message || obj.error_occured || 'payment_failed'),
              updatedAt: FieldValue.serverTimestamp(),
            });

            txn.update(eventRef, {
              status: 'processed',
              processedAt: FieldValue.serverTimestamp(),
              result: 'failure',
            });
          } else {
            // pending === true: still processing
            txn.update(eventRef, {
              status: 'pending_retry',
              processedAt: FieldValue.serverTimestamp(),
            });
          }
        });

        // ── Post-transaction: promotion approval (outside transaction) ─────
        // This runs ONLY if the atomic transaction succeeded above.
        // The promotion approval is idempotent because it queries for
        // status='awaiting_payment' which was already checked/updated atomically.
        if (success && !pending) {
          await approveLinkedPromotionAtomic(providerOrderId, transactionId, db, logger, FieldValue);
        }

        logger.info('handlePaymobWebhook: atomic processing complete', { providerOrderId, transactionId });
        return; // Done — all processing was inside the transaction
      }

      // V54 CRITICAL FIX: Missing transactionId = REJECT
      //
      // SECURITY RATIONALE (same as Stripe webhook):
      //   - transactionId is Paymob's unique identifier for each transaction
      //   - Without it, we cannot prevent duplicate processing (replay attacks)
      //   - Processing without deduplication risks double-payment, double-refund
      //
      // PREVIOUS BEHAVIOR (INSECURE): fell through to a ~150-line
      // non-atomic fallback path (read → check → write) that had the
      // same TOCTOU race the atomic branch above exists to close, with
      // no dedup guard at all when transactionId was absent. Removed.
      logger.error('handlePaymobWebhook: REJECTED — no transactionId. Cannot guarantee idempotency.', {
        providerOrderId,
        type,
        success,
        pending,
      });

      // Security audit log for investigation
      await db.collection('security_alerts').add({
        alertType: 'WEBHOOK_REJECTED_NO_TRANSACTION_ID',
        severity: 'high',
        source: 'paymob',
        eventType: String(type || 'unknown'),
        providerOrderId,
        metadata: { success, pending },
        timestamp: FieldValue.serverTimestamp(),
        actionTaken: 'REJECTED',
        reason: 'Missing transactionId prevents idempotency guarantee',
      }).catch(() => {}); // Don't fail webhook processing if the alert write fails

      return; // REJECT this webhook
    } catch (err) {
      // The 200 was already sent to Paymob, so this won't cause a
      // retry. Log + Sentry capture — the reconcilePaymentTransactions
      // sweep will catch the missed update on the next run (currently
      // Stripe-only; extending it to Paymob is tracked as a follow-up).
      logger.error('handlePaymobWebhook: post-ack processing failed', { err });
      Sentry.captureException(err, { tags: { function: 'handlePaymobWebhook' } });
    }
  },
);

/**
 * V23 — Refund a Paymob transaction (admin-only).
 *
 * Admin-only callable (super_admin with manage_payment_config — same
 * permission that gates Stripe refunds + payment-config changes).
 * Calls POST https://accept.paymob.com/api/transactions/refund with
 * the Paymob transaction id. Paymob handles the actual money movement
 * back to the customer's card/wallet.
 *
 * The refund is FULL by default (no amount parameter). A partial
 * refund can be requested via the optional `amount` parameter (in the
 * smallest currency unit). Audit-logged. The payment_transactions doc
 * is updated to status='refunded'.
 */
export const refundPaymobPayment = onCall(
  { secrets: [paymobApiKey], enforceAppCheck: true, region: FUNCTION_REGION },
  async (req) => {
    const { uid: actorId } = await requireAdminRole(req, 'manage_payment_config');
    const providerOrderId = assertDocId(req.data?.transactionId, 'transactionId', 128, true)!;
    const amountParam = req.data?.amount;
    const reason = assertString(req.data?.reason, 'reason', 500);

    const apiKey = paymobApiKey.value();
    if (!apiKey) {
      throw new HttpsError('failed-precondition', 'خدمة الدفع غير مُهيّأة');
    }

    // Read the existing transaction to get the Paymob transaction id
    // (the one captured by the webhook, stored as providerTransactionId)
    // + the amount for the audit log.
    const txRef = db.collection('payment_transactions').doc(providerOrderId);
    const txSnap = await txRef.get();
    if (!txSnap.exists) {
      throw new HttpsError('not-found', 'المعاملة غير موجودة');
    }
    const txData = txSnap.data() as {
      status?: string;
      amount?: number;
      providerTransactionId?: string;
    };
    if (txData.status === 'refunded') {
      // Idempotent — already refunded.
      return { refunded: true, alreadyRefunded: true };
    }

    // V54 SECURITY FIX — Validate state transition before processing refund.
    // This prevents refunding transactions that are not in a 'paid' (or
    // equivalent success) state, mirroring the same guard that exists in
    // stripe.ts refundStripePayment. Without this check, an admin could
    // accidentally (or maliciously) refund a pending/failed transaction.
    const currentStatus = (txData.status || 'pending') as PaymentTransactionStatus;
    if (!validatePaymentTransition(currentStatus, 'refunded', providerOrderId)) {
      throw new HttpsError('failed-precondition', 'لا يمكن استرداد معاملة في هذه الحالة');
    }

    const providerTxId = txData.providerTransactionId;
    if (!providerTxId) {
      // The transaction was never captured (no webhook arrived with
      // obj.id). Can't refund what wasn't paid.
      throw new HttpsError('failed-precondition', 'لم يتم تسجيل معاملة Paymob لهذا الطلب');
    }

    // Validate optional partial-refund amount.
    let amountCents: number | undefined;
    if (amountParam !== undefined && amountParam !== null) {
      if (typeof amountParam !== 'number' || !Number.isInteger(amountParam) || amountParam < 100 || amountParam > 10_000_000) {
        throw new HttpsError('invalid-argument', 'المبلغ غير صالح');
      }
      // V70 AUDIT FIX (M-3): clamp the partial-refund amount to the
      // captured transaction amount. Previously the value was only
      // range-checked in the abstract — an over-refund request would be
      // forwarded to Paymob, and if the provider accepted it the ledger
      // would be marked refunded beyond what was actually captured.
      const capturedAmount = typeof txData.amount === 'number' ? txData.amount : null;
      if (capturedAmount !== null && amountParam > capturedAmount) {
        throw new HttpsError(
          'invalid-argument',
          'مبلغ الاسترداد يتجاوز المبلغ المدفوع للمعاملة',
        );
      }
      amountCents = amountParam;
    }

    try {
      const authToken = await getPaymobToken();
      const refundResp = await fetch('https://accept.paymob.com/api/transactions/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          auth_token: authToken,
          transaction_id: Number(providerTxId),
          ...(amountCents !== undefined ? { amount_cents: amountCents } : {}),
        }),
      });
      if (!refundResp.ok) {
        const body = await refundResp.text().catch(() => '');
        logger.error('Paymob refund failed', { status: refundResp.status, body, providerOrderId });
        throw new HttpsError('internal', 'تعذّر إصدار الاسترداد من Paymob');
      }
      const refund = await refundResp.json() as { id?: number; amount?: number; success?: boolean };

      // Update the ledger.
      await txRef.set({
        status: 'refunded',
        refundId: refund.id !== undefined ? String(refund.id) : null,
        refundedAt: FieldValue.serverTimestamp(),
        refundedBy: actorId,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });

      await writeAuditLog({
        actorId,
        action: 'ADMIN_REFUNDED_PAYMOB_PAYMENT',
        targetType: 'payment_transaction',
        targetId: providerOrderId,
        before: { status: txData.status ?? null, amount: txData.amount ?? null },
        after: {
          status: 'refunded',
          refundId: refund.id !== undefined ? String(refund.id) : null,
          amount: refund.amount ?? amountCents ?? txData.amount ?? null,
        },
        reason,
      });

      return {
        refunded: true,
        refundId: refund.id !== undefined ? String(refund.id) : null,
        amount: refund.amount ?? amountCents ?? txData.amount,
      };
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      logger.error('refundPaymobPayment: fetch failed', { providerOrderId, err });
      Sentry.captureException(err, { tags: { function: 'refundPaymobPayment', providerOrderId } });
      throw new HttpsError('internal', 'تعذّر الاتصال بـ Paymob');
    }
  },
);
