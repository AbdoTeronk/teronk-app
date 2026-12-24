// ============================================================
//  V50 P1-5 — Payment State Machine Types
// ============================================================
//
//  Defines the complete payment state machine model for Teronk's
//  dual-gateway payment system (Stripe + Paymob).
//
//  This module is the SINGLE SOURCE OF TRUTH for:
//    - PaymentStatus enum (all valid states)
//    - PaymentProvider enum (supported gateways)
//    - Transition rules (encoded in VALID_TRANSITIONS)
//    - Domain interfaces (IdempotencyRecord, ReconciliationMismatch)
//
//  All other payment modules import from here — never define
//  status strings inline.
// ============================================================

// ─── Payment Status Enum ────────────────────────────────────────────────────
//
//  Complete lifecycle of a payment transaction:
//
//    created → pending → authorized → paid
//                     → failed
//                     → expired
//           pending → paid          (Paymob direct pay, no auth step)
//    paid → partial_refund → refunded
//    paid → disputed               (chargeback / open dispute)
//    any  → failed                (on provider error)
//

/** All possible states for a payment transaction. */
export type PaymentStatus =
  | 'created'         // Initial state — record created, awaiting provider interaction
  | 'pending'         // Awaiting payment provider confirmation (user completing checkout)
  | 'authorized'      // Provider authorized funds (captured later) — Stripe-only
  | 'paid'            // Fully paid and captured
  | 'partial_refund'  // Partially refunded (some amount returned)
  | 'refunded'        // Fully refunded
  | 'failed'          // Payment failed (declined, insufficient funds, etc.)
  | 'expired'         // Payment session expired (user abandoned)
  | 'disputed';       // Chargeback or open dispute

/** Supported payment providers. */
export type PaymentProvider = 'stripe' | 'paymob';

/** Legacy alias for backward compatibility with ledger.ts */
export type PaymentTransactionStatus = 
  | 'pending' 
  | 'succeeded' 
  | 'failed' 
  | 'refunded';

// ─── Valid Transitions ──────────────────────────────────────────────────────
//
//  State machine transition table.
//  Key = current state, Value = array of allowed next states.
//
//  Design decisions:
//    - 'created' can only go to 'pending' (provider initiated)
//    - 'pending' branches to: authorized (Stripe auth), paid (Paymob direct),
//      failed, expired
//    - 'authorized' must go through 'paid' before refund
//    - 'paid' can become partial_refund, refunded, or disputed
//    - 'partial_refund' can only progress to fully 'refunded'
//    - Terminal states: failed, refunded, disputed (no exits)
//    - 'expired' is terminal (user must create new payment)
//

const RAW_TRANSITIONS = {
  // Initial flow
  created: ['pending'],

  // Awaiting user action / provider confirmation
  pending: ['authorized', 'paid', 'failed', 'expired'],

  // Funds held, awaiting capture (Stripe-specific)
  authorized: ['paid', 'failed', 'expired'],

  // Successfully paid
  paid: ['partial_refund', 'refunded', 'disputed', 'failed'],

  // Partial refund issued
  partial_refund: ['refunded', 'disputed'],

  // Terminal states (no valid transitions out)
  failed: [],
  refunded: [],
  expired: [],
  disputed: [],
} as const;

// Deep-freeze at runtime (as-const alone only prevents *reassignment* through
// TypeScript's type system — it does nothing at runtime, so a `.push()`
// against a live reference used to silently corrupt this shared payment
// state-machine table for every other consumer in the process). Freezing
// each nested array — not just the top-level object — is what actually
// makes `.push()`/`.pop()`/etc throw in strict mode.
Object.freeze(RAW_TRANSITIONS);
for (const key of Object.keys(RAW_TRANSITIONS) as (keyof typeof RAW_TRANSITIONS)[]) {
  Object.freeze(RAW_TRANSITIONS[key]);
}

export const VALID_TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = RAW_TRANSITIONS;

// ─── Terminal States ────────────────────────────────────────────────────────

/** States from which no further transitions are possible. */
export const TERMINAL_STATES: ReadonlySet<PaymentStatus> = new Set<PaymentStatus>([
  'failed',
  'refunded',
  'expired',
  'disputed',
]);

/** States that represent a successful (money-received) outcome. */
export const SUCCESS_STATES: ReadonlySet<PaymentStatus> = new Set<PaymentStatus>([
  'authorized',
  'paid',
  'partial_refund',
]);

// ─── Idempotency Types ──────────────────────────────────────────────────────

/**
 * Idempotency key format: {operation}:{provider}:{id}
 * Examples:
 *   "create:stripe:session_123"
 *   "webhook:paymob:txn_456"
 *   "refund:stripe:pi_789"
 *   "activate:internal:promo_abc"
 */

/** Status of an idempotency record. */
export type IdempotencyStatus = 'processing' | 'completed' | 'failed';

/** Stored idempotency record for deduplication. */
export interface IdempotencyRecord {
  /** The idempotency key (unique per operation). */
  key: string;
  /** Cached result of the operation (or error details). */
  result: unknown;
  /** When this record was created. */
  createdAt: Date;
  /** When this record expires (TTL). */
  expiresAt: Date;
  /** Current processing status. */
  status: IdempotencyStatus;
  /** Optional: error message if status is 'failed'. */
  error?: string;
}

/** Default TTL for idempotency records (48 hours in ms). */
export const IDEMPOTENCY_TTL_MS = 48 * 60 * 60 * 1000;

// ─── Reconciliation Types ───────────────────────────────────────────────────

/** Types of discrepancies that can be detected during reconciliation. */
export type DiscrepancyType = 
  | 'status_mismatch'     // Internal status ≠ provider status
  | 'amount_mismatch'     // Internal amount ≠ provider amount
  | 'currency_mismatch'   // Internal currency ≠ provider currency
  | 'missing_record';     // Record exists internally but not at provider

/** Severity levels for reconciliation alerts. */
export type MismatchSeverity = 'critical' | 'warning' | 'info';

/** A detected mismatch between internal ledger and provider records. */
export interface ReconciliationMismatch {
  /** Internal payment transaction ID. */
  paymentId: string;
  /** Current status in our Firestore ledger. */
  internalStatus: PaymentStatus;
  /** Status reported by the payment provider. */
  providerStatus: string;
  /** Which payment provider this transaction uses. */
  provider: PaymentProvider;
  /** Type of discrepancy detected. */
  discrepancyType: DiscrepancyType;
  /** How severe this mismatch is. */
  severity: MismatchSeverity;
  /** When this mismatch was detected. */
  detectedAt: Date;
  /** Whether the system auto-resolved this mismatch. */
  autoResolved: boolean;
  /** Details about the resolution (if autoResolved=true) or recommended action. */
  resolutionNote?: string;
  /** Amount difference (for amount_mismatch). */
  amountDiff?: number;
}

/** Result of a single payment reconciliation check. */
export interface ReconciliationResult {
  /** The payment ID that was checked. */
  paymentId: string;
  /** Whether the reconciliation was successful (no mismatches). */
  success: boolean;
  /** Any mismatches found (empty if success=true). */
  mismatches: ReconciliationMismatch[];
  /** Provider-reported data for reference. */
  providerData: Record<string, unknown>;
}

/** Summary of a full reconciliation run. */
export interface ReconciliationRunSummary {
  /** When this run started. */
  startedAt: Date;
  /** When this run completed. */
  completedAt: Date;
  /** Total transactions checked. */
  totalChecked: number;
  /** Transactions successfully reconciled (no issues). */
  reconciled: number;
  /** Transactions with critical mismatches. */
  criticalMismatches: number;
  /** Transactions with warning-level mismatches. */
  warningMismatches: number;
  /** Transactions that were auto-fixed. */
  autoFixed: number;
  /** Errors encountered during the run. */
  errors: number;
}

// ─── Payment Transaction Record ─────────────────────────────────────────────

/** Complete payment transaction record as stored in Firestore. */
export interface PaymentTransactionRecord {
  /** User ID who initiated the payment. */
  uid: string;
  /** Payment intent / order ID (used as Firestore doc ID). */
  paymentIntentId: string;
  /** Amount in smallest currency unit (piastres for EGP). */
  amount: number;
  /** Currency code (ISO 4217). */
  currency: string;
  /** Product ID being purchased. */
  productId: string;
  /** Package/plan ID being purchased. */
  packageId: string;
  /** Current payment status. */
  status: PaymentStatus;
  /** Payment provider used. */
  provider: PaymentProvider;
  /** When this record was first created. */
  createdAt: Date;
  /** When this record was last updated. */
  updatedAt: Date;
  
  // Optional fields (populated during lifecycle)
  /** Stripe client secret (for Stripe payments). */
  clientSecret?: string;
  /** Paymob payment key (for Paymob payments). */
  providerPaymentKeyId?: string;
  /** Paymob order ID (for Paymob payments). */
  providerOrderId?: string;
  /** Provider's transaction ID (from webhook). */
  providerTransactionId?: string;
  /** Refund ID (if refunded). */
  refundId?: string;
  /** Who issued the refund (if applicable). */
  refundedBy?: string;
  /** When payment was captured/completed. */
  paidAt?: Date;
  /** When refund was issued. */
  refundedAt?: Date;
  /** Reason for failure (if failed). */
  failureReason?: string;
  /** When the reconciliation sweep last checked this transaction. */
  reconciledAt?: Date;
}

// ─── Status Mapping Helpers ─────────────────────────────────────────────────

/**
 * Map Stripe PaymentIntent statuses to our PaymentStatus.
 * 
 * Stripe statuses: requires_payment_method, requires_confirmation,
 * requires_action, processing, succeeded, canceled
 */
export function mapStripeStatus(stripeStatus: string): PaymentStatus | null {
  const mapping: Record<string, PaymentStatus> = {
    requires_payment_method: 'pending',
    requires_confirmation: 'pending',
    requires_action: 'pending',
    processing: 'authorized',  // Funds being held
    succeeded: 'paid',
    canceled: 'expired',       // User canceled = expired session
  };
  return mapping[stripeStatus] ?? null;
}

/**
 * Map Paymob transaction statuses to our PaymentStatus.
 *
 * Paymob statuses: success, pending, void, refunded, declined, timeout
 */
export function mapPaymobStatus(paymobSuccess: boolean, paymobPending: boolean): PaymentStatus {
  if (paymobSuccess) return 'paid';
  if (paymobPending) return 'pending';
  return 'failed';
}

// ─── Type Guards ────────────────────────────────────────────────────────────

/** Check if a value is a valid PaymentStatus. */
export function isValidPaymentStatus(status: unknown): status is PaymentStatus {
  return typeof status === 'string' && status in VALID_TRANSITIONS;
}

/** Check if a value is a valid PaymentProvider. */
export function isValidPaymentProvider(provider: unknown): provider is PaymentProvider {
  return provider === 'stripe' || provider === 'paymob';
}
