// ============================================================
//  V22 Phase 12 → V50 P1-5 — Payment ledger (internal bookkeeping)
// ============================================================
//
//  recordPaymentTransaction — internal helper. Writes a single
//  payment_transactions/{paymentIntentId} doc with { uid, amount,
//  currency, productId, packageId, status, provider, createdAt,
//  updatedAt }. The doc id is the Stripe PaymentIntent id (which is
//  globally unique per Stripe account), so the write is idempotent
//  by design — a second call with the same paymentIntentId overwrites
//  the doc with the latest status.
//
//  reconcilePaymentTransactions — onSchedule('every 1 hour'). Legacy
//  reconciliation (Stripe-only). For new dual-provider reconciliation,
//  see payments/reconcile.ts (reconcilePaymentsV50).
//
//  V50 P1-5: Now imports state machine from dedicated modules:
//    - PaymentStatus, PaymentProvider from ./types.js
//    - canTransition, assertTransition from ./state-machine.js
//
//  No external deps — pure Firestore + fetch.
// ============================================================

import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import type { Timestamp } from 'firebase-admin/firestore';
import { db, FieldValue, stripeSecretKey, Sentry } from '../config.js';

// V50 P1-5 — Import types from centralized types module
export type { PaymentStatus, PaymentProvider, PaymentTransactionStatus } from './types.js';
export {
  VALID_TRANSITIONS,
  TERMINAL_STATES,
  SUCCESS_STATES,
  mapStripeStatus,
  mapPaymobStatus,
  isValidPaymentStatus,
  isValidPaymentProvider,
} from './types.js';

// Re-export for backward compatibility (existing code imports these from ledger.js)
export type { 
  PaymentTransactionRecord as LedgerTransactionRecord,
  IdempotencyRecord,
  ReconciliationMismatch,
  ReconciliationResult,
  ReconciliationRunSummary,
  DiscrepancyType,
  MismatchSeverity,
} from './types.js';

// V46 P0 #8 — Paymob is now a first-class provider alongside Stripe.
// Note: Type definitions now live in types.ts; re-exporting here for compat.
import { PaymentProvider as _PP, PaymentTransactionStatus as _PTS } from './types.js';
type PaymentProvider = _PP;
type PaymentTransactionStatus = _PTS;

export interface PaymentTransactionRecord {
  uid: string;
  paymentIntentId: string;
  amount: number;
  currency: string;
  productId: string;
  packageId: string;
  status: PaymentTransactionStatus;
  provider: PaymentProvider;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ─── V46 P0 #10 → V50 P1-5 — Payment state machine ────────────────────────
//
//  Enforces a strict set of valid state transitions. Invalid transitions
//  (e.g. failed→succeeded, refunded→anything, succeeded→failed) are
//  silently skipped with a WARNING log — they should never happen in
//  normal operation and indicate either a bug or a tampering attempt.
//
//  V50: State machine logic now lives in state-machine.ts. This module
//  re-exports validatePaymentTransition for backward compatibility but
//  delegates to the canonical implementation.
//
//  Valid transitions (see state-machine.ts for full diagram):
//    created → pending → authorized → paid
//                     → failed
//                     → expired
//           pending → paid (for Paymob direct pay)
//    paid → partial_refund → refunded
//    paid → disputed
//    any → failed (on provider error)

// Import the canonical implementation
import { 
  canTransition as _canTransition,
  validatePaymentTransitionLegacy,
} from './state-machine.js';

/**
 * V46 P0 #10 → V50 P1-5 — Validate that a payment status transition is allowed.
 *
 * @deprecated Use canTransition() or assertTransition() from state-machine.js instead.
 * This function is kept for backward compatibility with existing callers.
 *
 * @param currentStatus  The current status on the payment_transactions doc.
 * @param newStatus      The desired new status.
 * @param paymentIntentId  For logging only.
 * @returns true if the transition is valid, false if it should be skipped.
 */
export function validatePaymentTransition(
  currentStatus: PaymentTransactionStatus,
  newStatus: PaymentTransactionStatus,
  paymentIntentId: string,
): boolean {
  // Delegate to legacy-compatible validator in state-machine.ts
  // This handles the mapping between old ('succeeded') and new ('paid') statuses
  return validatePaymentTransitionLegacy(currentStatus, newStatus, paymentIntentId);
}

// Export the new state machine functions for forward-looking code
export { canTransition, assertTransition, getValidTransitions, isTerminalState, isSuccessState } from './state-machine.js';

/**
 * V22 Phase 12 — Record a payment transaction in the ledger.
 *
 * Idempotent: the doc id is the paymentIntentId (globally unique per
 * Stripe account). A second call with the same paymentIntentId
 * overwrites the doc with the latest status (merge:true so partial
 * updates don't wipe other fields).
 */
export async function recordPaymentTransaction(input: {
  uid: string;
  paymentIntentId: string;
  amount: number;
  currency: string;
  productId: string;
  packageId: string;
  status: PaymentTransactionStatus;
  provider: PaymentProvider;
}): Promise<void> {
  const ref = db.collection('payment_transactions').doc(input.paymentIntentId);
  await ref.set({
    uid: input.uid,
    paymentIntentId: input.paymentIntentId,
    amount: input.amount,
    currency: input.currency,
    productId: input.productId,
    packageId: input.packageId,
    status: input.status,
    provider: input.provider,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  // Only set createdAt on the first write (when the doc doesn't exist
  // yet). Use create + catch the already-exists case, OR just check
  // first. Simplest: read the doc, set createdAt only if missing.
  // Actually, merge:true with createdAt:serverTimestamp() would
  // overwrite createdAt on every call — we want it sticky. So we
  // read first + conditionally write.
  const existing = await ref.get();
  if (!existing.exists) {
    await ref.set({ createdAt: FieldValue.serverTimestamp() }, { merge: true });
  }
}

/**
 * V22 Phase 12 — Reconcile payment_transactions against the Stripe API.
 *
 * Scheduled sweep (every 1h) that catches dropped webhooks. For each
 * payment_transactions doc with status='pending' AND createdAt > 1h-ago
 * (give the webhook time to arrive first), calls the Stripe API to
 * fetch the PaymentIntent status + updates the Firestore doc if the
 * status changed.
 *
 * Idempotent: a doc whose status is already 'succeeded' or 'failed' is
 * skipped (the webhook already updated it).
 *
 * Per-doc error isolation: a Stripe API failure on one doc doesn't
 * abort the sweep — log + Sentry capture + continue.
 */
export const reconcilePaymentTransactions = onSchedule('every 60 minutes', async () => {
  const secretValue = stripeSecretKey.value();
  if (!secretValue) {
    // Stripe not configured (e.g. dev/preview environment). Skip
    // silently — there are no payment_transactions docs to reconcile
    // in those environments anyway.
    logger.info('reconcilePaymentTransactions: STRIPE_SECRET_KEY not set, skipping');
    return;
  }

  try {
    const cutoffMs = Date.now() - 60 * 60 * 1000; // 1h ago
    const cutoffDate = new Date(cutoffMs);
    const pendingSnap = await db.collection('payment_transactions')
      .where('status', '==', 'pending')
      .where('createdAt', '<', cutoffDate)
      .limit(100)
      .get();

    if (pendingSnap.empty) {
      logger.info('reconcilePaymentTransactions: no pending transactions to reconcile');
      return;
    }

    let reconciled = 0;
    let errors = 0;
    for (const doc of pendingSnap.docs) {
      const data = doc.data() as { paymentIntentId?: string };
      if (!data.paymentIntentId) continue;
      try {
        // Fetch the PaymentIntent from Stripe.
        const resp = await fetch(
          `https://api.stripe.com/v1/payment_intents/${data.paymentIntentId}`,
          {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${secretValue}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
          },
        );
        if (!resp.ok) {
          const body = await resp.text().catch(() => '');
          throw new Error(`Stripe GET payment_intents ${resp.status}: ${body}`);
        }
        const pi = await resp.json() as { status?: string };
        // Stripe PaymentIntent statuses: requires_payment_method,
        // requires_confirmation, requires_action, processing,
        // succeeded, canceled. Map to our ledger statuses.
        let newStatus: PaymentTransactionStatus | null = null;
        if (pi.status === 'succeeded') newStatus = 'succeeded';
        else if (pi.status === 'canceled') newStatus = 'failed';
        else if (pi.status === 'processing') {
          // Still processing — leave as pending, the next sweep will
          // re-check.
          continue;
        }
        // requires_payment_method / requires_confirmation / requires_action
        // after 1h means the user abandoned the payment — mark as failed.
        if (!newStatus && (pi.status === 'requires_payment_method' || pi.status === 'requires_confirmation' || pi.status === 'requires_action')) {
          newStatus = 'failed';
        }
        if (!newStatus) continue;

        // V46 P0 #10 — enforce valid state transition before applying.
        const currentStatus = (doc.data() as { status?: PaymentTransactionStatus }).status || 'pending';
        if (!validatePaymentTransition(currentStatus, newStatus, data.paymentIntentId)) {
          continue;
        }

        // V46 P0 #11 — reconciliation enhancement: check for amount and
        // currency mismatches between Firestore and the Stripe API response.
        const firestoreAmount = (doc.data() as { amount?: number }).amount;
        const firestoreCurrency = (doc.data() as { currency?: string }).currency;
        const stripeAmount = (pi as { amount?: number }).amount;
        const stripeCurrency = (pi as { currency?: string }).currency;
        if (typeof firestoreAmount === 'number' && typeof stripeAmount === 'number' && firestoreAmount !== stripeAmount) {
          const msg = `reconcilePaymentTransactions: amount mismatch for ${data.paymentIntentId}: Firestore=${firestoreAmount}, Stripe=${stripeAmount}`;
          logger.warn(msg);
          Sentry.captureMessage(msg, {
            level: 'warning',
            tags: { function: 'reconcilePaymentTransactions', paymentIntentId: data.paymentIntentId },
            extra: { firestoreAmount, stripeAmount },
          });
        }
        if (typeof firestoreCurrency === 'string' && typeof stripeCurrency === 'string' && firestoreCurrency.toLowerCase() !== stripeCurrency.toLowerCase()) {
          const msg = `reconcilePaymentTransactions: currency mismatch for ${data.paymentIntentId}: Firestore=${firestoreCurrency}, Stripe=${stripeCurrency}`;
          logger.warn(msg);
          Sentry.captureMessage(msg, {
            level: 'warning',
            tags: { function: 'reconcilePaymentTransactions', paymentIntentId: data.paymentIntentId },
            extra: { firestoreCurrency, stripeCurrency },
          });
        }

        await doc.ref.set({
          status: newStatus,
          updatedAt: FieldValue.serverTimestamp(),
          reconciledAt: FieldValue.serverTimestamp(),
        }, { merge: true });

        // If the transaction succeeded, also update the matching
        // promotion_requests doc to status='paid' (the webhook would
        // have done this; we're the safety net).
        // V38 SECURITY FIX: match by the exact paymentIntentId field
        // bound on the promotion_requests doc at creation time, not the
        // old loose (uid, packageId, status) query — see
        // createStripePaymentIntent's JSDoc in payments/stripe.ts for
        // why that query was exploitable.
        if (newStatus === 'succeeded') {
          const txUid = (doc.data() as { uid?: string }).uid;
          const promoSnap = await db.collection('promotion_requests')
            .where('paymentIntentId', '==', data.paymentIntentId)
            .where('status', '==', 'awaiting_payment')
            .limit(1)
            .get();
          const promoDoc = promoSnap.docs[0];
          if (promoDoc && promoDoc.data().uid === txUid) {
            await promoDoc.ref.set({
              status: 'paid',
              paymentIntentId: data.paymentIntentId,
              paidAt: FieldValue.serverTimestamp(),
            }, { merge: true });
          }
        }

        reconciled++;
      } catch (err) {
        errors++;
        logger.warn('reconcilePaymentTransactions: per-doc reconcile failed (non-fatal, continuing)', { docId: doc.id, err });
        Sentry.captureException(err, { tags: { function: 'reconcilePaymentTransactions', docId: doc.id } });
      }
    }

    logger.info(`reconcilePaymentTransactions: reconciled ${reconciled} of ${pendingSnap.size} pending transactions (${errors} errors)`);
    if (errors > 0) {
      Sentry.captureMessage(`reconcilePaymentTransactions completed with ${errors} errors`, {
        level: 'warning',
        tags: { function: 'reconcilePaymentTransactions' },
        extra: { reconciled, total: pendingSnap.size, errors },
      });
    }
  } catch (err) {
    logger.error('reconcilePaymentTransactions sweep failed', { err });
    Sentry.captureException(err, { tags: { function: 'reconcilePaymentTransactions' } });
  }
});
