// ============================================================
//  V50 P1-5 — Payment Reconciliation Job
// ============================================================
//
//  Scheduled function (runs every 6 hours) that compares internal
//  payment ledger against provider records to detect:
//    - Dropped webhooks (provider says paid, we say pending)
//    - Status mismatches
//    - Amount discrepancies
//    - Missing records
//
//  Supports both Stripe and Paymob providers.
//  Auto-fixes safe issues (expired sessions, stale pending records).
//  Alerts on critical mismatches requiring manual review.
//
//  Schedule: every 21600 seconds (6 hours)
//  Collection: payment_transactions
//  Output: reconciliation_mismatches collection + logs + Sentry
// ============================================================

import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue,
  stripeSecretKey,
  Sentry,
} from '../config.js';
import {
  paymobApiKey,
} from './paymob.js';
import {
  PaymentStatus,
  PaymentProvider,
  ReconciliationMismatch,
  ReconciliationResult,
  ReconciliationRunSummary,
  DiscrepancyType,
  MismatchSeverity,
  mapStripeStatus,
} from './types.js';
import { canTransition } from './state-machine.js';

// ─── Configuration ──────────────────────────────────────────────────────────

/** How often to run the reconciliation job. */
export const RECONCILIATION_SCHEDULE = 'every 360 minutes'; // 6 hours

/** Maximum age for 'pending' transactions before they're flagged. */
export const PENDING_STALE_THRESHOLD_MS = 60 * 60 * 1000; // 1 hour

/** Maximum age for 'authorized' transactions before they're flagged. */
export const AUTHORIZED_STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000; // 24 hours

/** Maximum number of transactions to process per run. */
export const MAX_TRANSACTIONS_PER_RUN = 200;

/** Firestore collection for storing detected mismatches. */
export const MISMATCHES_COLLECTION = 'reconciliation_mismatches';

// ─── Provider Status Checkers ───────────────────────────────────────────────

/**
 * Check transaction status at Stripe.
 *
 * @param stripeSecret  Stripe API secret key.
 * @param paymentIntentId  The Stripe PaymentIntent ID.
 * @returns Provider status string or null if not found.
 */
async function checkStripeStatus(
  stripeSecret: string,
  paymentIntentId: string,
): Promise<{ status: string | null; amount?: number; currency?: string }> {
  try {
    const resp = await fetch(
      `https://api.stripe.com/v1/payment_intents/${paymentIntentId}`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${stripeSecret}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      },
    );

    if (!resp.ok) {
      if (resp.status === 404) {
        return { status: null }; // Not found at Stripe
      }
      throw new Error(`Stripe API error: ${resp.status}`);
    }

    const pi = await resp.json() as {
      status?: string;
      amount?: number;
      currency?: string;
    };

    return {
      status: pi.status ?? null,
      amount: pi.amount,
      currency: pi.currency,
    };
  } catch (err) {
    logger.error('checkStripeStatus: failed', { paymentIntentId, err });
    throw err;
  }
}

/**
 * Check transaction status at Paymob.
 *
 * @param apiKey  Paymob API key.
 * @param orderId  The Paymob order ID.
 * @param txId  Optional: Paymob transaction ID for more specific lookup.
 * @returns Provider status or null if not found.
 */
async function checkPaymobStatus(
  apiKey: string,
  orderId: string,
  txId?: string,
): Promise<{ status: string | null; amount?: number }> {
  try {
    // Get auth token first
    const authResp = await fetch('https://accept.paymob.com/api/auth/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: apiKey }),
    });

    if (!authResp.ok) {
      throw new Error(`Paymob auth failed: ${authResp.status}`);
    }

    const authData = await authResp.json() as { token?: string };
    if (!authData.token) {
      throw new Error('Paymob auth returned no token');
    }

    // If we have a transaction ID, look it up directly
    if (txId) {
      const txResp = await fetch(`https://accept.paymob.com/api/transactions/${txId}`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${authData.token}`,
          'Content-Type': 'application/json',
        },
      });

      if (txResp.ok) {
        const tx = await txResp.json() as {
          success?: boolean;
          pending?: boolean;
          amount_cents?: number;
        };
        return {
          status: tx.success ? 'paid' : tx.pending ? 'pending' : 'failed',
          amount: tx.amount_cents,
        };
      }
    }

    // Fallback: look up by order ID
    const orderResp = await fetch(`https://accept.paymob.com/api/ecommerce/orders/${orderId}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${authData.token}`,
        'Content-Type': 'application/json',
      },
    });

    if (!orderResp.ok) {
      if (orderResp.status === 404) {
        return { status: null }; // Not found
      }
      throw new Error(`Paymob order API error: ${orderResp.status}`);
    }

    const order = await orderResp.json() as {
      amount_cents?: number;
      paid_amount_cents?: number;
      status?: string;
    };

    // Paymob order status mapping
    let paymobStatus: string;
    if (order.paid_amount_cents && order.paid_amount_cents > 0) {
      paymobStatus = 'paid';
    } else if (order.status === 'in_progress' || order.status === 'pending') {
      paymobStatus = 'pending';
    } else {
      paymobStatus = 'failed'; // expired / canceled / etc.
    }

    return {
      status: paymobStatus,
      amount: order.amount_cents ?? order.paid_amount_cents,
    };
  } catch (err) {
    logger.error('checkPaymobStatus: failed', { orderId, txId, err });
    throw err;
  }
}

// ─── Mismatch Detection ─────────────────────────────────────────────────────

/**
 * Detect discrepancies between internal and provider status.
 *
 * @param internalStatus  Our recorded status.
 * @param providerStatus  Provider's reported status (raw).
 * @param provider        Which provider.
 * @param paymentId       Transaction ID.
 * @returns Detected mismatch or null if consistent.
 */
function detectMismatch(
  internalStatus: PaymentStatus,
  providerStatus: string | null,
  provider: PaymentProvider,
  paymentId: string,
  firestoreAmount?: number,
  providerAmount?: number,
): ReconciliationMismatch | null {
  // Map provider status to our enum
  let mappedProviderStatus: PaymentStatus | null;

  if (provider === 'stripe') {
    if (providerStatus === null) return null;
    mappedProviderStatus = mapStripeStatus(providerStatus);
  } else {
    // Paymob: we get simplified status from checkPaymobStatus
    if (providerStatus === 'paid') mappedProviderStatus = 'paid';
    else if (providerStatus === 'pending') mappedProviderStatus = 'pending';
    else if (providerStatus === 'failed') mappedProviderStatus = 'failed';
    else mappedProviderStatus = null;
  }

  // Case 1: Provider has no record of this transaction
  if (providerStatus === null) {
    // If we still think it's pending/authorized, that's concerning
    if (internalStatus === 'pending' || internalStatus === 'authorized') {
      return createMismatch(paymentId, internalStatus, 'NOT_FOUND', provider, 
        'missing_record', 'warning');
    }
    // Terminal states are fine even if provider purged old records
    return null;
  }

  // Case 2: Status mismatch
  if (mappedProviderStatus && mappedProviderStatus !== internalStatus) {
    // Determine severity based on the mismatch type
    let severity: MismatchSeverity = 'info';
    let discrepancyType: DiscrepancyType = 'status_mismatch';

    // We say pending, provider says paid → critical (dropped webhook!)
    if ((internalStatus === 'pending' || internalStatus === 'authorized') && 
        mappedProviderStatus === 'paid') {
      severity = 'critical';
      discrepancyType = 'status_mismatch';
    }
    // We say paid, provider says failed → very critical (possible fraud/reversal)
    else if (internalStatus === 'paid' && mappedProviderStatus === 'failed') {
      severity = 'critical';
      discrepancyType = 'status_mismatch';
    }
    // We say pending, provider says failed/expired → warning (stale record)
    else if ((internalStatus === 'pending' || internalStatus === 'authorized') &&
             (mappedProviderStatus === 'failed' || mappedProviderStatus === 'expired')) {
      severity = 'warning';
      discrepancyType = 'status_mismatch';
    }

    const mismatch = createMismatch(paymentId, internalStatus, providerStatus, 
      provider, discrepancyType, severity);
    
    // Add amount info if available
    if (firestoreAmount !== undefined && providerAmount !== undefined && 
        firestoreAmount !== providerAmount) {
      mismatch.amountDiff = Math.abs(firestoreAmount - providerAmount);
      mismatch.discrepancyType = 'amount_mismatch';
    }

    return mismatch;
  }

  // Case 3: Same status but amount mismatch
  if (firestoreAmount !== undefined && providerAmount !== undefined && 
      firestoreAmount !== providerAmount) {
    const mismatch = createMismatch(paymentId, internalStatus, providerStatus,
      provider, 'amount_mismatch', 'warning');
    mismatch.amountDiff = Math.abs(firestoreAmount - providerAmount);
    return mismatch;
  }

  return null;
}

/**
 * Create a standardized mismatch object.
 */
function createMismatch(
  paymentId: string,
  internalStatus: PaymentStatus,
  providerStatus: string,
  provider: PaymentProvider,
  discrepancyType: DiscrepancyType,
  severity: MismatchSeverity,
): ReconciliationMismatch {
  return {
    paymentId,
    internalStatus,
    providerStatus,
    provider,
    discrepancyType,
    severity,
    detectedAt: new Date(),
    autoResolved: false,
  };
}

// ─── Auto-Resolution Logic ─────────────────────────────────────────────────

/**
 * Attempt to auto-resolve a detected mismatch.
 *
 * Only safe resolutions are applied automatically:
 *   - pending → failed (provider confirms failure/expiration)
 *   - pending → paid   (provider confirms success)
 *   - authorized → expired (after 24h timeout)
 *
 * Critical mismatches are NEVER auto-resolved — they require manual review.
 *
 * @param mismatch  The detected mismatch.
 * @returns Whether the mismatch was auto-resolved.
 */
async function autoResolveMismatch(mismatch: ReconciliationMismatch): Promise<boolean> {
  const { paymentId, internalStatus, providerStatus, provider, severity } = mismatch;

  // Never auto-resolve critical mismatches
  if (severity === 'critical') {
    logger.warn('autoResolveMismatch: critical mismatch requires manual review', { paymentId, mismatch });
    return false;
  }

  const txRef = db.collection('payment_transactions').doc(paymentId);
  
  try {
    // Safe resolution: update to match provider
    let newStatus: PaymentStatus | null = null;
    let resolutionNote: string | undefined;

    if (provider === 'stripe') {
      const mappedStatus = mapStripeStatus(providerStatus);
      
      // Only allow these auto-resolutions
      if (internalStatus === 'pending' && mappedStatus === 'paid') {
        newStatus = 'paid';
        resolutionNote = 'Auto-resolved: Stripe confirmed payment (dropped webhook)';
      } else if (internalStatus === 'pending' && mappedStatus === 'failed') {
        newStatus = 'failed';
        resolutionNote = 'Auto-resolved: Stripe confirmed failure';
      } else if (internalStatus === 'pending' && mappedStatus === 'expired') {
        newStatus = 'expired';
        resolutionNote = 'Auto-resolved: Payment session expired at Stripe';
      } else if (internalStatus === 'authorized' && mappedStatus === 'paid') {
        newStatus = 'paid';
        resolutionNote = 'Auto-resolved: Stripe captured authorized payment';
      } else if (internalStatus === 'authorized' && (mappedStatus === 'failed' || mappedStatus === 'expired')) {
        newStatus = 'failed';
        resolutionNote = `Auto-resolved: Authorization ${mappedStatus}`;
      }
    } else {
      // Paymob
      if (internalStatus === 'pending' && providerStatus === 'paid') {
        newStatus = 'paid';
        resolutionNote = 'Auto-resolved: Paymob confirmed payment (dropped webhook)';
      } else if (internalStatus === 'pending' && providerStatus === 'failed') {
        newStatus = 'failed';
        resolutionNote = 'Auto-resolved: Paymob confirmed failure';
      }
    }

    if (newStatus && canTransition(internalStatus, newStatus)) {
      await txRef.set({
        status: newStatus,
        updatedAt: FieldValue.serverTimestamp(),
        reconciledAt: FieldValue.serverTimestamp(),
        reconciliationNote: resolutionNote,
      }, { merge: true });

      mismatch.autoResolved = true;
      mismatch.resolutionNote = resolutionNote;
      
      logger.info('autoResolveMismatch: auto-resolved', { paymentId, from: internalStatus, to: newStatus });
      return true;
    }

    return false;
  } catch (err) {
    logger.error('autoResolveMismatch: failed to resolve', { paymentId, err });
    return false;
  }
}

// ─── Main Reconciliation Function ───────────────────────────────────────────

/**
 * V50 P1-5 — Reconcile payments against provider records.
 *
 * Scheduled function that runs every 6 hours. For each transaction
 * in a non-terminal state older than the threshold:
 *   1. Query the provider API for current status
 *   2. Compare with internal status
 *   3. Log discrepancies
 *   4. Auto-fix where safe
 *   5. Alert on critical mismatches
 */
export const reconcilePaymentsV50 = onSchedule(RECONCILIATION_SCHEDULE, async () => {
  const startedAt = new Date();
  logger.info('reconcilePaymentsV50: starting reconciliation run', { startedAt });

  const summary: ReconciliationRunSummary = {
    startedAt,
    completedAt: startedAt, // Will be updated at end
    totalChecked: 0,
    reconciled: 0,
    criticalMismatches: 0,
    warningMismatches: 0,
    autoFixed: 0,
    errors: 0,
  };

  // Check if providers are configured
  const stripeSecret = stripeSecretKey.value();
  const paymobKey = paymobApiKey.value();

  if (!stripeSecret && !paymobKey) {
    logger.info('reconcilePaymentsV50: no payment providers configured, skipping');
    return;
  }

  try {
    // Query transactions that need reconciliation:
    // - pending > 1h old
    // - authorized > 24h old  
    // - created > 1h old (should have progressed to pending)
    const cutoffPending = new Date(Date.now() - PENDING_STALE_THRESHOLD_MS);
    const cutoffAuthorized = new Date(Date.now() - AUTHORIZED_STALE_THRESHOLD_MS);

    // We need to query multiple status types since Firestore doesn't support OR
    const queries = [
      db.collection('payment_transactions')
        .where('status', 'in', ['pending', 'created'])
        .where('createdAt', '<', cutoffPending),
      db.collection('payment_transactions')
        .where('status', '==', 'authorized')
        .where('createdAt', '<', cutoffAuthorized),
    ];

    const allDocs: Array<{ id: string; data: Record<string, unknown> }> = [];

    for (const query of queries) {
      const snap = await query.limit(MAX_TRANSACTIONS_PER_RUN).get();
      snap.docs.forEach(doc => {
        allDocs.push({ id: doc.id, data: doc.data() });
      });
    }

    // Deduplicate (in case a doc matches both queries)
    const seen = new Set<string>();
    const uniqueDocs = allDocs.filter(doc => {
      if (seen.has(doc.id)) return false;
      seen.add(doc.id);
      return true;
    }).slice(0, MAX_TRANSACTIONS_PER_RUN);

    summary.totalChecked = uniqueDocs.length;

    if (uniqueDocs.length === 0) {
      logger.info('reconcilePaymentsV50: no transactions need reconciliation');
      summary.completedAt = new Date();
      return;
    }

    logger.info(`reconcilePaymentsV50: checking ${uniqueDocs.length} transactions`);

    // Process each transaction
    for (const doc of uniqueDocs) {
      const docId = doc.id;
      const data = doc.data;
      const provider = (data.provider as PaymentProvider) || 'stripe';
      const internalStatus = (data.status as PaymentStatus) || 'pending';
      const firestoreAmount = data.amount as number | undefined;

      try {
        let result: ReconciliationResult = {
          paymentId: docId,
          success: true,
          mismatches: [],
          providerData: {},
        };

        // Check status at provider
        if (provider === 'stripe' && stripeSecret) {
          const providerData = await checkStripeStatus(stripeSecret, docId);
          result.providerData = providerData as unknown as Record<string, unknown>;

          const mismatch = detectMismatch(
            internalStatus,
            providerData.status,
            provider,
            docId,
            firestoreAmount,
            providerData.amount,
          );

          if (mismatch) {
            result.success = false;
            result.mismatches.push(mismatch);
          }
        } else if (provider === 'paymob' && paymobKey) {
          const txId = data.providerTransactionId as string | undefined;
          const providerData = await checkPaymobStatus(paymobKey, docId, txId);
          result.providerData = providerData as unknown as Record<string, unknown>;

          const mismatch = detectMismatch(
            internalStatus,
            providerData.status,
            provider,
            docId,
            firestoreAmount,
            providerData.amount,
          );

          if (mismatch) {
            result.success = false;
            result.mismatches.push(mismatch);
          }
        } else {
          // Provider not configured for this transaction type — skip
          logger.info(`reconcilePaymentsV50: skipping ${provider} transaction (not configured)`, { docId });
          continue;
        }

        // Handle mismatches
        if (!result.success) {
          for (const mismatch of result.mismatches) {
            // Update summary counters
            if (mismatch.severity === 'critical') {
              summary.criticalMismatches++;
            } else if (mismatch.severity === 'warning') {
              summary.warningMismatches++;
            }

            // Store mismatch in Firestore for review
            await db.collection(MISMATCHES_COLLECTION).add({
              ...mismatch,
              detectedAt: FieldValue.serverTimestamp(),
              runStartedAt: startedAt,
            });

            // Try auto-resolution
            const resolved = await autoResolveMismatch(mismatch);
            if (resolved) {
              summary.autoFixed++;
            }

            // Alert on critical
            if (mismatch.severity === 'critical') {
              Sentry.captureMessage(`Critical payment reconciliation mismatch: ${docId}`, {
                level: 'error',
                tags: {
                  function: 'reconcilePaymentsV50',
                  paymentId: docId,
                  provider,
                  discrepancyType: mismatch.discrepancyType,
                },
                extra: mismatch as unknown as Record<string, unknown>,
              });
            }
          }
        } else {
          summary.reconciled++;
        }

        // Update reconciled timestamp even for successful checks
        await db.collection('payment_transactions').doc(docId).set({
          reconciledAt: FieldValue.serverTimestamp(),
        }, { merge: true });

      } catch (err) {
        summary.errors++;
        logger.error('reconcilePaymentsV50: per-doc reconcile failed', { docId, err });
        Sentry.captureException(err, {
          tags: { function: 'reconcilePaymentsV50', docId },
        });
      }
    }

    summary.completedAt = new Date();

    // Log summary
    logger.info('reconcilePaymentsV50: run complete', {
      ...summary,
      durationMs: summary.completedAt.getTime() - summary.startedAt.getTime(),
    });

    // Alert if there were critical issues or many errors
    if (summary.criticalMismatches > 0) {
      Sentry.captureMessage(`Payment reconciliation found ${summary.criticalMismatches} critical mismatches`, {
        level: 'error',
        tags: { function: 'reconcilePaymentsV50' },
        extra: summary as unknown as Record<string, unknown>,
      });
    }

    if (summary.errors > 10) {
      Sentry.captureMessage(`Payment reconciliation had high error rate: ${summary.errors}/${summary.totalChecked}`, {
        level: 'warning',
        tags: { function: 'reconcilePaymentsV50' },
        extra: summary as unknown as Record<string, unknown>,
      });
    }

  } catch (err) {
    logger.error('reconcilePaymentsV50: run failed', { err });
    Sentry.captureException(err, { tags: { function: 'reconcilePaymentsV50' } });
  }
});

// ─── Manual Trigger Support ─────────────────────────────────────────────────

/**
 * Manually trigger reconciliation for a specific payment.
 *
 * Useful for admin tools or debugging. Can be called via an onCall
 * function or directly from other server code.
 *
 * @param paymentId  The payment transaction ID to reconcile.
 * @returns Reconciliation result.
 */
export async function reconcileSinglePayment(
  paymentId: string,
): Promise<ReconciliationResult> {
  const txRef = db.collection('payment_transactions').doc(paymentId);
  const txSnap = await txRef.get();

  if (!txSnap.exists) {
    throw new Error(`Payment transaction not found: ${paymentId}`);
  }

  const data = txSnap.data();
  const provider = (data?.provider as PaymentProvider) || 'stripe';
  const internalStatus = (data?.status as PaymentStatus) || 'pending';
  const firestoreAmount = data?.amount as number | undefined;

  const result: ReconciliationResult = {
    paymentId,
    success: true,
    mismatches: [],
    providerData: {},
  };

  if (provider === 'stripe') {
    const stripeSecret = stripeSecretKey.value();
    if (!stripeSecret) {
      throw new Error('Stripe not configured');
    }

    const providerData = await checkStripeStatus(stripeSecret, paymentId);
    result.providerData = providerData as unknown as Record<string, unknown>;

    const mismatch = detectMismatch(
      internalStatus,
      providerData.status,
      provider,
      paymentId,
      firestoreAmount,
      providerData.amount,
    );

    if (mismatch) {
      result.success = false;
      result.mismatches.push(mismatch);
      await autoResolveMismatch(mismatch);
    }
  } else if (provider === 'paymob') {
    const paymobKey = paymobApiKey.value();
    if (!paymobKey) {
      throw new Error('Paymob not configured');
    }

    const txId = data?.providerTransactionId as string | undefined;
    const providerData = await checkPaymobStatus(paymobKey, paymentId, txId);
    result.providerData = providerData as unknown as Record<string, unknown>;

    const mismatch = detectMismatch(
      internalStatus,
      providerData.status,
      provider,
      paymentId,
      firestoreAmount,
      providerData.amount,
    );

    if (mismatch) {
      result.success = false;
      result.mismatches.push(mismatch);
      await autoResolveMismatch(mismatch);
    }
  }

  // Update reconciled timestamp
  await txRef.set({ reconciledAt: FieldValue.serverTimestamp() }, { merge: true });

  return result;
}
