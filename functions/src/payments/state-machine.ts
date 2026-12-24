// ============================================================
//  V50 P1-5 — Payment State Machine Implementation
// ============================================================
//
//  Implements the payment state machine guards and transition
//  logic for Teronk's dual-gateway payment system.
//
//  This module provides:
//    - canTransition()  — check if a transition is valid (returns boolean)
//    - assertTransition() — throw if a transition is invalid
//    - getValidTransitions() — list all valid next states
//    - isTerminalState() — check if state is terminal
//    - Legacy compatibility with ledger.ts validatePaymentTransition()
//
//  All functions are pure (no side effects, no Firestore calls)
//  so they can be safely used in tests.
// ============================================================

import { logger } from 'firebase-functions/v2';
import {
  PaymentStatus,
  PaymentProvider,
  PaymentTransactionStatus,
  VALID_TRANSITIONS,
  TERMINAL_STATES,
  SUCCESS_STATES,
  isValidPaymentStatus,
} from './types.js';

// ─── Transition Validation ──────────────────────────────────────────────────

/**
 * Check if a state transition is valid.
 *
 * @param from  The current payment status.
 * @param to    The desired target status.
 * @returns `true` if the transition is allowed by the state machine.
 *
 * @example
 * ```ts
 * canTransition('pending', 'paid');     // true
 * canTransition('paid', 'refunded');    // true
 * canTransition('failed', 'paid');      // false — terminal state
 * canTransition('pending', 'disputed'); // false — invalid transition
 * ```
 */
export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  // Same state is always valid (idempotent no-op).
  if (from === to) return true;

  const allowed = VALID_TRANSITIONS[from];
  if (!allowed) {
    logger.warn('canTransition: unknown source state', { from });
    return false;
  }

  return allowed.includes(to);
}

/**
 * Assert that a state transition is valid; throw if not.
 *
 * Use this when an invalid transition indicates a bug or tampering
 * attempt that should be surfaced as an error (not silently skipped).
 *
 * @param from  The current payment status.
 * @param to    The desired target status.
 * @param context  Optional context for error messages (e.g., payment ID).
 * @throws {Error} If the transition is invalid.
 *
 * @example
 * ```ts
 * assertTransition('pending', 'paid', 'pi_123');      // OK
 * assertTransition('refunded', 'paid', 'pi_123');      // throws Error
 * ```
 */
export function assertTransition(
  from: PaymentStatus,
  to: PaymentStatus,
  context?: string,
): void {
  if (from === to) return; // Idempotent no-op is always fine.

  if (!isValidPaymentStatus(from)) {
    throw new Error(
      `[PaymentStateMachine] Invalid source status "${from}"${context ? ` for ${context}` : ''}`,
    );
  }

  if (!isValidPaymentStatus(to)) {
    throw new Error(
      `[PaymentStateMachine] Invalid target status "${to}"${context ? ` for ${context}` : ''}`,
    );
  }

  const allowed = VALID_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    const allowedStr = allowed.length > 0 ? allowed.join(', ') : '(none — terminal state)';
    throw new Error(
      `[PaymentStateMachine] Invalid transition: ${from} → ${to}` +
      `${context ? ` for ${context}` : ''}. ` +
      `Allowed transitions from ${from}: ${allowedStr}`,
    );
  }
}

/**
 * Get all valid next states from a given state.
 *
 * @param from  The current payment status.
 * @returns Array of valid target states (empty for terminal states).
 */
export function getValidTransitions(from: PaymentStatus): readonly PaymentStatus[] {
  return VALID_TRANSITIONS[from] ?? [];
}

/**
 * Check if a state is terminal (no valid exits).
 *
 * Terminal states: failed, refunded, expired, disputed
 *
 * @param status  The status to check.
 * @returns `true` if the state is terminal.
 */
export function isTerminalState(status: PaymentStatus): boolean {
  return TERMINAL_STATES.has(status);
}

/**
 * Check if a state represents a successful outcome (money received).
 *
 * Success states: authorized, paid, partial_refund
 *
 * @param status  The status to check.
 * @returns `true` if the state is a success state.
 */
export function isSuccessState(status: PaymentStatus): boolean {
  return SUCCESS_STATES.has(status);
}

// ─── Legacy Compatibility ────────────────────────────────────────────────────
//
//  The existing codebase uses 'succeeded' (Stripe) and 'paid' (Paymob)
//  as the "completed payment" status. This section provides backward-
//  compatible wrappers that map between the old and new type systems.
//

/** Map legacy status to new PaymentStatus. */
function legacyToNewStatus(legacy: PaymentTransactionStatus): PaymentStatus {
  switch (legacy) {
    case 'succeeded': return 'paid';
    case 'pending': return 'pending';
    case 'failed': return 'failed';
    case 'refunded': return 'refunded';
    default: {
      // Exhaustiveness check — TypeScript should catch missing cases
      const _exhaustive: never = legacy;
      return _exhaustive;
    }
  }
}

/** Map new PaymentStatus back to legacy where possible. */
function _newToLegacyStatus(status: PaymentStatus): PaymentTransactionStatus | null {
  switch (status) {
    case 'paid':
    case 'authorized':
    case 'partial_refund':
      return 'succeeded';
    case 'pending':
      return 'pending';
    case 'failed':
      return 'failed';
    case 'refunded':
      return 'refunded';
    // These have no legacy equivalent:
    case 'created':
    case 'expired':
    case 'disputed':
      return null;
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

/**
 * Legacy-compatible validation function.
 *
 * Mirrors the signature of `validatePaymentTransition` from ledger.ts
 * but uses the new state machine under the hood. This allows gradual
 * migration — existing callers don't need to change immediately.
 *
 * @param currentStatus  Legacy status string from Firestore.
 * @param newStatus      Target legacy status string.
 * @param paymentIntentId  For logging only.
 * @returns `true` if the transition is valid, `false` otherwise.
 *
 * @deprecated Use `canTransition()` or `assertTransition()` with new types instead.
 */
export function validatePaymentTransitionLegacy(
  currentStatus: PaymentTransactionStatus,
  newStatus: PaymentTransactionStatus,
  paymentIntentId?: string,
): boolean {
  const from = legacyToNewStatus(currentStatus);
  const to = legacyToNewStatus(newStatus);

  const result = canTransition(from, to);

  if (!result && paymentIntentId) {
    logger.warn(
      'validatePaymentTransitionLegacy: invalid legacy transition',
      { paymentIntentId, currentStatus, newStatus, mappedFrom: from, mappedTo: to },
    );
  }

  return result;
}

// ─── State Machine Diagram (for documentation) ──────────────────────────────
//
//                         ┌─────────────┐
//                         │   created   │
//                         └──────┬──────┘
//                                │
//                                ▼
//                         ┌─────────────┐
//                   ┌────▶│   pending   │◀───┐
//                   │     └──┬───┬───┬──┘    │
//                   │        │   │   │        │
//                   │        ▼   │   ▼        │
//                   │  ┌──────────┐ │  ┌──────────┐
//                   │  │authorized│ │  │  failed  │
//                   │  └────┬─────┘ │  └──────────┘
//                   │       │       │
//                   │       ▼       │
//                   │  ┌──────────┐ │
//                   └──│   paid   │─┘
//                      └──┬───┬───┘
//                    ┌─────┐   │
//                    ▼     │   ▼
//              ┌──────────┐ │  ┌──────────┐
//              │partial_  │─┘  │ disputed │
//              │ refund   │     └──────────┘
//              └────┬────┘
//                   ▼
//              ┌──────────┐
//              │ refunded │  (terminal)
//              └──────────┘
//
//  Terminal states: failed, expired, refunded, disputed
//  Paymob shortcut: pending → paid (no authorized step)
//

// ─── Export types for convenience ───────────────────────────────────────────

export type {
  PaymentStatus,
  PaymentProvider,
  PaymentTransactionStatus,
};

export {
  VALID_TRANSITIONS,
  TERMINAL_STATES,
  SUCCESS_STATES,
};
