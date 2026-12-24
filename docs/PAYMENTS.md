# Payments — V57

> **Last Updated: V57**
>
> Payment flow, providers (Stripe + Paymob), state machine,
> idempotency, webhooks, reconciliation, and financial controls
> for Teronk V57.

---

## Overview

Teronk handles payments for **promotion packages** (featured listings, banners, priority placement). Actual product transactions happen off-platform — buyers contact sellers via in-app chat and arrange payment separately.

**Security Posture:** Security controls implemented and subject to formal assessment.
**Payment Security:** Card data handled via Stripe.js (PCI-DSS scope minimized). No raw card data touches our servers.

---

## Payment Providers

| Provider | Region | Status | Use Case | Methods |
|----------|--------|--------|----------|---------|
| **Stripe** | Global | ✅ Primary | Credit/debit cards, international | Visa, MC, Amex, etc. |
| **Paymob** | Egypt/MEA | ✅ Secondary | Local Egyptian payment methods | Fawry, Wallet, Cards |

### Provider Selection Logic

```typescript
// functions/src/payments/types.ts
const PAYMOB_COUNTRIES = ['EG', 'SA', 'AE', 'QA', 'KW', 'BH', 'OM', 'JO'];

export function selectPaymentProvider(userCountry: string): PaymentProvider {
  if (PAYMOB_COUNTRIES.includes(userCountry)) {
    return 'paymob'; // Better local methods for MEA region
  }
  return 'stripe'; // Default global provider
}
```

---

## Payment State Machine

### State Diagram

```
                         ┌─────────────┐
                         │   CREATED   │ ◀── Initial state
                         │             │     Promotion request submitted
                         └──────┬──────┘
                                │
                                │ validate + create payment intent
                                ▼
                         ┌─────────────┐
                   ┌────▶│   PENDING   │ ◀── Awaiting payment
                   │     │             │
                   │     └──────┬──────┘
                   │            │
                   │     ┌──────┴──────┐
                   │     │             │
                   │     ▼             ▼
                   │  ┌─────────┐  ┌──────────┐
                   │  │  PAID    │  │  FAILED  │
                   │  └────┬────┘  └────┬─────┘
                   │       │            │
                   │       ▼            │ retry allowed
                   │  ┌─────────────┐  │
                   │  │ PROCESSING  │  │
                   │  └──────┬──────┘  │
                   │         │         │
                   │    ┌────┴────┐    │
                   │    │         │    │
                   │    ▼         ▼    │
                   │  ┌──────┐ ┌──────┴─┐
                   │  │COMPL │ │REFUNDED│◀──┘
                   │  │ETED  │ └───┬────┘
                   │  └──────┘     │
                   │               │ dispute opened
                   │               ▼
                   │        ┌──────────────┐
                   └───────▶│   DISPUTED   │
                            └──────────────┘
```

### State Descriptions

| State | Description | User Actions | Admin Actions |
|-------|-------------|-------------|---------------|
| `CREATED` | Request submitted, awaiting payment proof | Upload receipt (Paymob) / Pay (Stripe) | — |
| `PENDING` | Payment intent created, awaiting completion | Complete payment via provider | — |
| `PAID` | Payment confirmed by provider webhook | View status, track promotion | Approve/reject activation |
| `PROCESSING` | Promotion being applied/activated | Wait for completion | Monitor progress |
| `COMPLETED` | Promotion active and running | View analytics, extend | Extend/cancel if needed |
| `FAILED` | Payment failed or declined | Retry with different method | Refund if charged |
| `REFUNDED` | Money returned to payer | Open dispute if needed | Process dispute response |
| `DISPUTED` | Chargeback or formal dispute opened | Provide evidence | Respond to provider |

### Valid Transitions

```typescript
// functions/src/payments/state-machine.ts
export const VALID_TRANSITIONS: Record<string, string[]> = {
  'CREATED': ['PENDING', 'FAILED'],
  'PENDING': ['PAID', 'FAILED', 'CANCELLED'],
  'PAID': ['PROCESSING', 'REFUNDED'],
  'PROCESSING': ['COMPLETED', 'FAILED'],
  'COMPLETED': [],                          // Terminal
  'FAILED': ['PENDING'],                    // Retry
  'REFUNDED': ['DISPUTED'],                  // If disputed after refund
  'DISPUTED': ['RESOLVED'],                  // Terminal
};

export function validateTransition(
  from: string, 
  to: string
): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false;
}
```

---

## Stripe Integration

### Payment Flow

```
┌──────────┐    ┌──────────────┐    ┌─────────────────┐    ┌──────────────┐
│  User     │    │  createPromo │    │  Stripe API     │    │  Return      │
│  selects  │───▶│  Payment     │───▶│  createPayment  │───▶│  clientSecret│
│  package  │    │  (callable)  │    │  Intent         │    │              │
└──────────┘    └──────────────┘    └─────────────────┘    └──────┬───────┘
                                                              │
                                                              ▼
                                                   ┌──────────────────┐
                                                   │  Stripe.js       │
                                                   │  confirmCard     │
                                                   │  Payment        │
                                                   └────────┬─────────┘
                                                            │
                                               ┌────────────┴────────────┐
                                               │                         │
                                               ▼                         ▼
                                        ┌─────────────┐          ┌─────────────┐
                                        │  SUCCESS    │          │  FAILURE    │
                                        │  (3DS done) │          │  Show error │
                                        └──────┬──────┘          └─────────────┘
                                               │
                                               ▼
                                        ┌──────────────────────────────────┐
                                        │  WEBHOOK: payment_intent.succeeded│
                                        │  → Update status to PAID         │
                                        │  → Activate promotion            │
                                        │  → Record in ledger              │
                                        └──────────────────────────────────┘
```

### Server-Side Intent Creation

```typescript
// functions/src/payments/stripe.ts
export async function createStripePaymentIntent(
  data: { 
    packageId: string; 
    uid: string;
    couponCode?: string;
  }
): Promise<{ clientSecret: string; paymentIntentId: string }> {
  // 1. Look up package pricing (server-side - never trust client)
  const pkg = await getValidPackage(data.packageId);
  let amount = pkg.priceCents;  // In smallest currency unit
  
  // 2. Apply coupon if provided and valid
  if (data.couponCode) {
    const discount = await validateCoupon(data.couponCode);
    amount = Math.max(0, amount - discount.amountOff);
  }
  
  // 3. Get or create Stripe customer
  const customerId = await getOrCreateStripeCustomer(data.uid);
  
  // 4. Create PaymentIntent with fraud metadata
  const paymentIntent = await stripe.paymentIntents.create({
    amount,
    currency: pkg.currency.toLowerCase(), // 'usd', 'egp', etc.
    customer: customerId,
    metadata: {
      packageId: data.packageId,
      uid: data.uid,
      type: 'promotion',
      teronk_env: process.env.FIREBASE_CONFIG?.project_id || 'unknown',
    },
    automatic_payment_methods: { enabled: true },
    // SCA requirements for European cards
    payment_method_options: {
      card: {
        setup_future_usage: 'off_session',
      },
    },
  });
  
  // 5. Create promotion record in PENDING state
  await admin.firestore().collection('promotions').add({
    uid: data.uid,
    packageId: data.packageId,
    amount,
    currency: pkg.currency,
    status: 'PENDING',
    provider: 'stripe',
    stripePaymentIntentId: paymentIntent.id,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  
  return { 
    clientSecret: paymentIntent.client_secret,
    paymentIntentId: paymentIntent.id,
  };
}
```

### Webhook Handling

```typescript
// functions/src/payments/stripe.ts — Webhook endpoint
export const handleStripeWebhook = functions.https.onRequest(
  async (req, res) => {
    const sig = req.headers['stripe-signature'];
    
    let event: Stripe.Event;
    try {
      // Verify signature (CRITICAL for security)
      event = stripe.webhooks.constructEvent(
        req.rawBody,
        sig!,
        STRIPE_WEBHOOK_SECRET
      );
    } catch (err) {
      console.error('Webhook signature verification failed:', err);
      return res.status(400).send(`Webhook Error: ${err}`);
    }
    
    switch (event.type) {
      case 'payment_intent.succeeded':
        await handlePaymentSuccess(event.data.object as Stripe.PaymentIntent);
        break;
        
      case 'payment_intent.payment_failed':
        await handlePaymentFailure(event.data.object as Stripe.PaymentIntent);
        break;
        
      case 'charge.dispute.created':
        await handleDisputeCreated(event.data.object as Stripe.Dispute);
        break;
        
      case 'charge.refunded':
        await handleRefund(event.data.object as Stripe.Charge);
        break;
        
      default:
        console.log('Unhandled event type:', event.type);
    }
    
    res.json({ received: true });
  }
);

async function handlePaymentSuccess(paymentIntent: Stripe.PaymentIntent) {
  const promoRef = await findPromoByStripeId(paymentIntent.id);
  
  if (!promoRef) {
    console.error('Promotion not found for payment:', paymentIntent.id);
    return; // Idempotent - will be reconciled later
  }
  
  await promoRef.update({
    status: 'PAID',
    paidAt: admin.firestore.FieldValue.serverTimestamp(),
    stripeChargeId: paymentIntent.latest_charge,
  });
  
  // Record in ledger
  await recordLedgerEntry({
    type: 'payment',
    amount: paymentIntent.amount,
    currency: paymentIntent.currency,
    provider: 'stripe',
    providerTransactionId: paymentIntent.id,
    promotionId: promoRef.id,
    uid: paymentIntent.metadata?.uid,
    status: 'settled',
  });
  
  // Activate promotion (async)
  await activatePromotion(promoRef.id);
}
```

---

## Paymob Integration

### Manual Verification Flow (Common in MEA)

```
1. User selects package
         ↓
2. System generates Paymob payment reference
         ↓
3. User pays via Paymob (Fawry, Wallet, Bank card)
         ↓
4. User uploads payment receipt/screenshot
         ↓
5. Admin reviews payment proof (manual step)
         ↓
6a. Admin approves → Promotion activated
   OR
6b. Admin rejects → User notified to retry/refund
```

### Paymob Webhook

```typescript
// functions/src/payments/paymob.ts
export const handlePaymobWebhook = functions.https.onRequest(
  async (req, res) => {
    const payload = req.body;
    
    // Verify Paymob signature (hmac)
    const isValid = verifyPaymobSignature(payload);
    if (!isValid) {
      return res.status(401).send('Invalid signature');
    }
    
    const { type, obj } = payload;
    
    switch (type) {
      case 'TRANSACTION':
        if (obj.success === true) {
          await handlePaymobSuccess(obj);
        } else {
          await handlePaymobFailure(obj);
        }
        break;
        
      default:
        console.log('Unhandled Paymob type:', type);
    }
    
    res.json({ success: true });
  }
);
```

---

## Idempotency & Safety

### Idempotency Keys

All payment mutations use idempotency keys to prevent double-charging:

```typescript
// functions/src/payments/idempotency.ts
import * as admin from 'firebase-admin';

const idempotencyCollection = 'idempotency';

export interface IdempotencyResult<T> {
  result: T;
  processedAt: admin.firestore.FieldValue;
}

/**
 * Wraps a function with idempotency guarantees.
 * If the key was already processed, returns cached result.
 */
export async function withIdempotency<T>(
  key: string,
  fn: () => Promise<T>,
  ttlMs: number = 24 * 60 * 60 * 1000  // 24 hour default
): Promise<T> {
  const docRef = admin.firestore()
    .collection(idempotencyCollection)
    .doc(key);
  
  const existing = await docRef.get();
  
  if (existing.exists) {
    const data = existing.data() as IdempotencyResult<T>;
    
    // Check TTL
    const age = Date.now() - (data.processedAt as any)?.toDate()?.getTime();
    if (age < ttlMs) {
      console.log(`Idempotency hit: ${key}`);
      return data.result;  // Return cached result
    }
    
    // Expired - delete and reprocess
    await docRef.delete();
  }
  
  // Execute the operation
  const result = await fn();
  
  // Store result
  await docRef.set({
    result,
    processedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  
  return result;
}

// Usage:
export async function createPaymentWithIdempotency(data: PaymentRequest) {
  const idempotencyKey = `payment:${data.uid}:${data.packageId}:${Date.now()}`;
  
  return withIdempotency(idempotencyKey, async () => {
    return createStripePaymentIntent(data);
  });
}
```

### Signature Verification

```typescript
// tests/unit/stripe-signature.test.ts
import Stripe from 'stripe';

export function verifyStripeSignature(
  payload: Buffer | string,
  signature: string
): Stripe.Event {
  try {
    return stripe.webhooks.constructEvent(
      payload,
      signature,
      STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    throw new HttpsError('invalid-argument', 'Invalid webhook signature');
  }
}
```

**CI Guard:** Ensures all webhook handlers verify signatures.

---

## Ledger & Reconciliation

### Transaction Recording

All financial events are recorded immutably:

```typescript
// functions/src/payments/ledger.ts
interface LedgerEntry {
  id: string;
  
  // Classification
  type: 'payment' | 'refund' | 'dispute' | 'adjustment';
  status: 'pending' | 'settled' | 'failed' | 'disputed';
  
  // Amounts (in smallest currency unit)
  amount: number;
  currency: string;
  
  // Provider info
  provider: 'stripe' | 'paymob';
  providerTransactionId: string;
  
  // References
  promotionId: string;
  uid: string;
  
  // Metadata
  createdAt: admin.firestore.Timestamp;
  settledAt?: admin.firestore.Timestamp;
  reason?: string;  // For refunds/disputes
}

async function recordLedgerEntry(entry: Omit<LedgerEntry, 'id'>): Promise<void> {
  await admin.firestore().collection('payment_transactions').add({
    ...entry,
    id: '',  // Auto-generated
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}
```

### Daily Reconciliation

Scheduled function compares our ledger vs provider records:

```typescript
// functions/src/payments/reconcile.ts
exports.dailyReconciliation = functions.pubsub
  .schedule('0 6 * * *')  // 6 AM UTC daily
  .timeZone('UTC')
  .onRun(async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    
    // 1. Get our ledger entries for yesterday
    const ledgerEntries = await getLedgerEntriesForDate(yesterday);
    
    // 2. Compare with Stripe
    const stripeDiscrepancies = await reconcileWithStripe(
      ledgerEntries.filter(e => e.provider === 'stripe'),
      yesterday
    );
    
    // 3. Compare with Paymob
    const paymobDiscrepancies = await reconcileWithPaymob(
      ledgerEntries.filter(e => e.provider === 'paymob'),
      yesterday
    );
    
    // 4. Report discrepancies
    const allDiscrepancies = [...stripeDiscrepancies, ...paymobDiscrepancies];
    
    if (allDiscrepancies.length > 0) {
      await alertFinanceTeam(allDiscrepancies);
      
      // Log for investigation
      console.warn(`Reconciliation found ${allDiscrepancies.length} discrepancies`);
    }
    
    return { 
      reconciled: ledgerEntries.length,
      discrepancies: allDiscrepancies.length,
    };
  });
```

### Discrepancy Types

| Type | Description | Severity |
|------|-------------|----------|
| Missing in ledger | Provider has transaction we don't | 🔴 Critical |
| Missing in provider | We have transaction provider doesn't | 🟡 Warning |
| Amount mismatch | Different amounts recorded | 🔴 Critical |
| Status mismatch | Different statuses | 🟡 Warning |

---

## Failure Handling

### Payment Failure Scenarios

| Scenario | Detection | Resolution |
|----------|-----------|------------|
| Insufficient funds | Stripe/Paymob error | Notify user, allow retry |
| Card declined | Provider error code | Show specific message |
| Fraud blocked | Stripe Radar | Block user, investigate |
| Network timeout | Client-side error | Retry with same idempotency key |
| Webhook missed | Reconciliation gap | Manual sync, auto-retry |
| Duplicate charge | Idempotency check | Refund automatically |

### Automatic Retry Logic

```typescript
// For transient failures
async function executeWithRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  delayMs: number = 1000
): Promise<T> {
  let lastError: Error;
  
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err as Error;
      
      if (attempt === maxRetries) throw err;
      
      // Exponential backoff
      await new Promise(resolve => 
        setTimeout(resolve, delayMs * Math.pow(2, attempt))
      );
    }
  }
  
  throw lastError!;
}
```

---

## Security Considerations

| Concern | Mitigation |
|---------|------------|
| **Card data exposure** | PCI scope minimized via Stripe.js; no raw cards on server |
| **Double-payment** | Idempotency keys on all mutations |
| **Webhook fraud** | HMAC signature verification (CI enforced) |
| **Replay attacks** | Timestamp checks + idempotency |
| **Price manipulation** | Server-side price lookup (never trust client) |
| **Unauthorized access** | Auth + role checks on all endpoints |
| **Amount tampering** | Server validates against package catalog |

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [SECURITY.md](./SECURITY.md) | Overall security posture |
| [FUNCTION_CONTRACTS_V50.md](./FUNCTION_CONTRACTS_V50.md) | Payment callable contracts |
| [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) | Payment attack runbook |
| [MONITORING_V50.md](./MONITORING_V50.md) | Payment monitoring alerts |
