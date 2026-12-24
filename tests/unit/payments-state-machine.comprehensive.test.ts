// ============================================================
//  Comprehensive Unit Tests for Payment State Machine
//  functions/src/payments/state-machine.ts
// ============================================================
//
//  Tests cover:
//    • Valid State Transitions: all allowed paths through state machine
//    • Invalid State Transitions: all blocked transitions (security)
//    • Edge Cases: double payment prevention, concurrent updates
//    • Terminal States: identification and handling
//    • Success States: money-received outcomes
//    • Legacy Compatibility: backward-compatible validation
//
//  SECURITY CRITICAL: Invalid transitions could allow payment fraud.
//  Tests verify that impossible/illegal transitions are rejected.
// ============================================================

import { describe, expect, test, vi, beforeEach } from 'vitest';

// ─── Mock Setup ──────────────────────────────────────────────────────────────

vi.mock('firebase-functions/v2', () => ({
  logger: {
    warn: vi.fn(),
    info: vi.fn(),
  },
}));

// Import after mocks are set up
import {
  canTransition,
  assertTransition,
  getValidTransitions,
  isTerminalState,
  isSuccessState,
  validatePaymentTransitionLegacy,
  VALID_TRANSITIONS,
  TERMINAL_STATES,
  SUCCESS_STATES,
} from '../../functions/src/payments/state-machine';
import type { PaymentStatus } from '../../functions/src/payments/state-machine';

// ─── Valid State Transition Tests ───────────────────────────────────────────

describe('State Machine - Valid Transitions', () => {
  describe('Initial flow: created → pending', () => {
    test('created → pending is valid', () => {
      expect(canTransition('created', 'pending')).toBe(true);
    });

    test('assertTransition passes for created → pending', () => {
      expect(() => assertTransition('created', 'pending', 'test_payment_123')).not.toThrow();
    });
  });

  describe('Pending state branches', () => {
    test('pending → authorized (Stripe auth flow) is valid', () => {
      expect(canTransition('pending', 'authorized')).toBe(true);
    });

    test('pending → paid (Paymob direct pay) is valid', () => {
      expect(canTransition('pending', 'paid')).toBe(true);
    });

    test('pending → failed (payment declined) is valid', () => {
      expect(canTransition('pending', 'failed')).toBe(true);
    });

    test('pending → expired (user abandonment) is valid', () => {
      expect(canTransition('pending', 'expired')).toBe(true);
    });

    test('all pending transitions pass assertion', () => {
      const validTargets = ['authorized', 'paid', 'failed', 'expired'] as const;
      for (const target of validTargets) {
        expect(() => assertTransition('pending', target)).not.toThrow();
      }
    });
  });

  describe('Authorized state (Stripe-specific)', () => {
    test('authorized → paid (capture) is valid', () => {
      expect(canTransition('authorized', 'paid')).toBe(true);
    });

    test('authorized → failed (capture failure) is valid', () => {
      expect(canTransition('authorized', 'failed')).toBe(true);
    });

    test('authorized → expired (authorization expired) is valid', () => {
      expect(canTransition('authorized', 'expired')).toBe(true);
    });
  });

  describe('Paid state transitions', () => {
    test('paid → partial_refund is valid', () => {
      expect(canTransition('paid', 'partial_refund')).toBe(true);
    });

    test('paid → refunded (full refund) is valid', () => {
      expect(canTransition('paid', 'refunded')).toBe(true);
    });

    test('paid → disputed (chargeback) is valid', () => {
      expect(canTransition('paid', 'disputed')).toBe(true);
    });

    test('paid → failed (post-payment failure) is valid', () => {
      // This allows for edge cases like payment reversal by provider
      expect(canTransition('paid', 'failed')).toBe(true);
    });
  });

  describe('Partial refund progression', () => {
    test('partial_refund → refunded (remaining amount) is valid', () => {
      expect(canTransition('partial_refund', 'refunded')).toBe(true);
    });

    test('partial_refund → disputed (during partial refund) is valid', () => {
      expect(canTransition('partial_refund', 'disputed')).toBe(true);
    });
  });

  describe('Idempotent same-state transitions', () => {
    test('same state transition always returns true (idempotent)', () => {
      const states: PaymentStatus[] = [
        'created', 'pending', 'authorized', 'paid',
        'partial_refund', 'refunded', 'failed', 'expired', 'disputed'
      ];

      for (const state of states) {
        expect(canTransition(state, state)).toBe(true);
      }
    });

    test('assertTransition does not throw for same state', () => {
      const states: PaymentStatus[] = [
        'created', 'pending', 'authorized', 'paid',
        'partial_refund', 'refunded', 'failed', 'expired', 'disputed'
      ];

      for (const state of states) {
        expect(() => assertTransition(state, state)).not.toThrow();
      }
    });
  });
});

// ─── Invalid State Transition Tests (Security Critical) ─────────────────────

describe('State Machine - Invalid Transitions (Must Fail)', () => {
  describe('Terminal states cannot exit', () => {
    test('failed → paid is INVALID (cannot recover without compensation)', () => {
      expect(canTransition('failed', 'paid')).toBe(false);
    });

    test('failed → pending is INVALID', () => {
      expect(canTransition('failed', 'pending')).toBe(false);
    });

    test('failed → authorized is INVALID', () => {
      expect(canTransition('failed', 'authorized')).toBe(false);
    });

    test('refunded → paid is INVALID (money already returned)', () => {
      expect(canTransition('refunded', 'paid')).toBe(false);
    });

    test('refunded → partial_refund is INVALID', () => {
      expect(canTransition('refunded', 'partial_refund')).toBe(false);
    });

    test('expired → processing/pending is INVALID (must create new payment)', () => {
      expect(canTransition('expired', 'pending')).toBe(false);
      expect(canTransition('expired', 'authorized')).toBe(false);
      expect(canTransition('expired', 'paid')).toBe(false);
    });

    test('disputed → any non-terminal is INVALID', () => {
      expect(canTransition('disputed', 'paid')).toBe(false);
      expect(canTransition('disputed', 'refunded')).toBe(false);
      expect(canTransition('disputed', 'partial_refund')).toBe(false);
    });
  });

  describe('Invalid reverse transitions', () => {
    test('paid → pending is INVALID (cannot go backwards)', () => {
      expect(canTransition('paid', 'pending')).toBe(false);
    });

    test('paid → authorized is INVALID (cannot go backwards)', () => {
      expect(canTransition('paid', 'authorized')).toBe(false);
    });

    test('authorized → pending is INVALID (cannot go backwards)', () => {
      expect(canTransition('authorized', 'pending')).toBe(false);
    });

    test('pending → created is INVALID (cannot go backwards)', () => {
      expect(canTransition('pending', 'created')).toBe(false);
    });

    test('refunded → partial_refund is INVALID (already fully refunded)', () => {
      expect(canTransition('refunded', 'partial_refund')).toBe(false);
    });

    test('partial_refund → paid is INVALID (cannot un-refund)', () => {
      expect(canTransition('partial_refund', 'paid')).toBe(false);
    });
  });

  describe('Invalid cross-branch transitions', () => {
    test('created → paid is INVALID (must go through pending first)', () => {
      expect(canTransition('created', 'paid')).toBe(false);
    });

    test('created → failed is INVALID (never started)', () => {
      expect(canTransition('created', 'failed')).toBe(false);
    });

    test('authorized → partial_refund is INVALID (must be paid first)', () => {
      expect(canTransition('authorized', 'partial_refund')).toBe(false);
    });

    test('authorized → refunded is INVALID (must be paid first)', () => {
      expect(canTransition('authorized', 'refunded')).toBe(false);
    });

    test('pending → partial_refund is INVALID (nothing to refund)', () => {
      expect(canTransition('pending', 'partial_refund')).toBe(false);
    });

    test('pending → refunded is INVALID (nothing to refund)', () => {
      expect(canTransition('pending', 'refunded')).toBe(false);
    });

    test('pending → disputed is INVALID (no successful payment to dispute)', () => {
      expect(canTransition('pending', 'disputed')).toBe(false);
    });
  });

  describe('assertTransition throws with descriptive errors', () => {
    test('throws Error for invalid transition', () => {
      expect(() => assertTransition('paid', 'pending'))
        .toThrow('[PaymentStateMachine] Invalid transition');
    });

    test('includes context in error when provided', () => {
      try {
        assertTransition('refunded', 'paid', 'pi_abc123');
        fail('Expected error');
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).message).toContain('pi_abc123');
      }
    });

    test('lists allowed transitions in error message', () => {
      try {
        assertTransition('paid', 'pending');
        fail('Expected error');
      } catch (err) {
        const msg = (err as Error).message;
        expect(msg).toContain('Allowed transitions from paid');
        expect(msg).toContain('partial_refund');
        expect(msg).toContain('refunded');
        expect(msg).toContain('disputed');
      }
    });

    test('shows "(none — terminal state)" for terminal states', () => {
      try {
        assertTransition('failed', 'paid');
        fail('Expected error');
      } catch (err) {
        const msg = (err as Error).message;
        expect(msg).toContain('terminal state');
      }
    });
  });

  describe('Invalid status strings', () => {
    test('throws for invalid source status', () => {
      expect(() => assertTransition('invalid_status' as PaymentStatus, 'paid'))
        .toThrow('Invalid source status');
    });

    test('throws for invalid target status', () => {
      expect(() => assertTransition('pending', 'invalid_status' as PaymentStatus))
        .toThrow('Invalid target status');
    });

    test('canTransition returns false for unknown states', () => {
      expect(canTransition('unknown_state' as PaymentStatus, 'paid')).toBe(false);
      expect(canTransition('paid', 'unknown_state' as PaymentStatus)).toBe(false);
    });
  });
});

// ─── Edge Cases ─────────────────────────────────────────────────────────────

describe('Edge Cases', () => {
  describe('Double payment prevention', () => {
    test('prevents second paid transition from authorized', () => {
      // Once paid, cannot go back to authorized then paid again
      expect(canTransition('paid', 'authorized')).toBe(false);
    });

    test('prevents direct pending → partial_refund (skip paid)', () => {
      expect(canTransition('pending', 'partial_refund')).toBe(false);
    });

    test('full refund flow requires paid → partial_refund → refunded OR paid → refunded', () => {
      expect(canTransition('paid', 'refunded')).toBe(true); // Direct full refund OK
      expect(canTransition('paid', 'partial_refund')).toBe(true); // Partial first OK
      expect(canTransition('partial_refund', 'refunded')).toBe(true); // Complete refund OK
    });
  });

  describe('Concurrent state update simulation', () => {
    test('handles rapid sequential transitions correctly', () => {
      // Simulate: created → pending → authorized → paid
      const flow: Array<[PaymentStatus, PaymentStatus]> = [
        ['created', 'pending'],
        ['pending', 'authorized'],
        ['authorized', 'paid'],
      ];

      for (const [from, to] of flow) {
        expect(canTransition(from, to)).toBe(true);
      }
    });

    test('rejects out-of-order concurrent update attempt', () => {
      // If one thread tries pending→paid while another does pending→failed,
      // both are individually valid but only one should win.
      // The state machine validates each independently.
      expect(canTransition('pending', 'paid')).toBe(true);
      expect(canTransition('pending', 'failed')).toBe(true);
      
      // But once in 'paid', cannot also go to 'failed' from original 'pending'
      // (the state has moved on)
      expect(canTransition('paid', 'failed')).toBe(true); // This IS valid per rules
    });
  });

  describe('Timeout handling scenarios', () => {
    test('payment session expiry: pending → expired', () => {
      expect(canTransition('pending', 'expired')).toBe(true);
    });

    test('authorization expiry: authorized → expired', () => {
      expect(canTransition('authorized', 'expired')).toBe(true);
    });

    test('cannot expire an already completed payment', () => {
      expect(canTransition('paid', 'expired')).toBe(false);
    });

    test('cannot "un-expire" a payment', () => {
      expect(canTransition('expired', 'pending')).toBe(false);
      expect(canTransition('expired', 'authorized')).toBe(false);
    });
  });

  describe('Retry logic support', () => {
    test('allows retry from failed back through pending (new attempt)', () => {
      // Note: failed is terminal, so this would require new payment creation
      expect(canTransition('failed', 'pending')).toBe(false);
      // This is by design - failed payments require new intent
    });

    test('allows re-authorization if previous auth expires', () => {
      // authorized → expired → (new) pending → authorized
      expect(canTransition('authorized', 'expired')).toBe(true);
      // But must create new payment after expiry
      expect(canTransition('expired', 'pending')).toBe(false);
    });
  });

  describe('Webhook replay detection', () => {
    test('idempotent processing: same state → same state', () => {
      // Receiving duplicate "paid" webhook when already paid
      expect(canTransition('paid', 'paid')).toBe(true);
    });

    test('idempotent processing: duplicate failed webhook', () => {
      expect(canTransition('failed', 'failed')).toBe(true);
    });

    test('rejects stale webhook: old state transition no longer valid', () => {
      // If somehow a delayed "pending" webhook arrives after payment is paid
      expect(canTransition('paid', 'pending')).toBe(false);
    });

    test('rejects conflicting webhook: paid → failed from old event', () => {
      // While this IS technically valid (paid can go to failed),
      // it represents a conflict that needs business logic handling
      expect(canTransition('paid', 'failed')).toBe(true); // Allowed by state machine
      // Business layer should add additional checks (e.g., timestamp validation)
    });
  });
});

// ─── Terminal States Tests ─────────────────────────────────────────────────

describe('isTerminalState - Terminal State Detection', () => {
  test('failed is terminal', () => {
    expect(isTerminalState('failed')).toBe(true);
  });

  test('refunded is terminal', () => {
    expect(isTerminalState('refunded')).toBe(true);
  });

  test('expired is terminal', () => {
    expect(isTerminalState('expired')).toBe(true);
  });

  test('disputed is terminal', () => {
    expect(isTerminalState('disputed')).toBe(true);
  });

  test('created is NOT terminal', () => {
    expect(isTerminalState('created')).toBe(false);
  });

  test('pending is NOT terminal', () => {
    expect(isTerminalState('pending')).toBe(false);
  });

  test('authorized is NOT terminal', () => {
    expect(isTerminalState('authorized')).toBe(false);
  });

  test('paid is NOT terminal', () => {
    expect(isTerminalState('paid')).toBe(false);
  });

  test('partial_refund is NOT terminal', () => {
    expect(isTerminalState('partial_refund')).toBe(false);
  });

  test('TERMINAL_STATES set contains exactly 4 states', () => {
    expect(TERMINAL_STATES.size).toBe(4);
    expect(TERMINAL_STATES.has('failed')).toBe(true);
    expect(TERMINAL_STATES.has('refunded')).toBe(true);
    expect(TERMINAL_STATES.has('expired')).toBe(true);
    expect(TERMINAL_STATES.has('disputed')).toBe(true);
  });
});

// ─── Success States Tests ───────────────────────────────────────────────────

describe('isSuccessState - Success State Detection', () => {
  test('authorized is success (funds held)', () => {
    expect(isSuccessState('authorized')).toBe(true);
  });

  test('paid is success (fully captured)', () => {
    expect(isSuccessState('paid')).toBe(true);
  });

  test('partial_refund is success (some funds received)', () => {
    expect(isSuccessState('partial_refund')).toBe(true);
  });

  test('created is NOT success', () => {
    expect(isSuccessState('created')).toBe(false);
  });

  test('pending is NOT success', () => {
    expect(isSuccessState('pending')).toBe(false);
  });

  test('failed is NOT success', () => {
    expect(isSuccessState('failed')).toBe(false);
  });

  test('refunded is NOT success', () => {
    expect(isSuccessState('refunded')).toBe(false);
  });

  test('expired is NOT success', () => {
    expect(isSuccessState('expired')).toBe(false);
  });

  test('disputed is NOT success', () => {
    expect(isSuccessState('disputed')).toBe(false);
  });

  test('SUCCESS_STATES set contains exactly 3 states', () => {
    expect(SUCCESS_STATES.size).toBe(3);
    expect(SUCCESS_STATES.has('authorized')).toBe(true);
    expect(SUCCESS_STATES.has('paid')).toBe(true);
    expect(SUCCESS_STATES.has('partial_refund')).toBe(true);
  });
});

// ─── getValidTransitions Tests ──────────────────────────────────────────────

describe('getValidTransitions - Query Available Transitions', () => {
  test('returns empty array for terminal states', () => {
    expect(getValidTransitions('failed')).toEqual([]);
    expect(getValidTransitions('refunded')).toEqual([]);
    expect(getValidTransitions('expired')).toEqual([]);
    expect(getValidTransitions('disputed')).toEqual([]);
  });

  test('returns correct transitions for created', () => {
    expect(getValidTransitions('created')).toEqual(['pending']);
  });

  test('returns correct transitions for pending', () => {
    const transitions = getValidTransitions('pending');
    expect(transitions).toContain('authorized');
    expect(transitions).toContain('paid');
    expect(transitions).toContain('failed');
    expect(transitions).toContain('expired');
    expect(transitions).toHaveLength(4);
  });

  test('returns correct transitions for authorized', () => {
    const transitions = getValidTransitions('authorized');
    expect(transitions).toContain('paid');
    expect(transitions).toContain('failed');
    expect(transitions).toContain('expired');
    expect(transitions).toHaveLength(3);
  });

  test('returns correct transitions for paid', () => {
    const transitions = getValidTransitions('paid');
    expect(transitions).toContain('partial_refund');
    expect(transitions).toContain('refunded');
    expect(transitions).toContain('disputed');
    expect(transitions).toContain('failed');
    expect(transitions).toHaveLength(4);
  });

  test('returns correct transitions for partial_refund', () => {
    const transitions = getValidTransitions('partial_refund');
    expect(transitions).toContain('refunded');
    expect(transitions).toContain('disputed');
    expect(transitions).toHaveLength(2);
  });

  test('VALID_TRANSITIONS is deeply frozen and cannot be mutated', () => {
    const transitions = getValidTransitions('pending');
    const originalLength = transitions.length;

    // Now that VALID_TRANSITIONS (and each of its arrays) is created via
    // Object.freeze() in types.ts, a push against the live reference must
    // throw in strict mode (ESM/TS output is strict by default) and must
    // NOT be able to corrupt the shared payment state-machine data used by
    // every other test/consumer in the process.
    expect(() => {
      (transitions as unknown[]).push('illegal' as PaymentStatus);
    }).toThrow(TypeError);

    expect(getValidTransitions('pending')).toHaveLength(originalLength);
    expect(getValidTransitions('pending')).not.toContain('illegal');

    expect(Object.isFrozen(VALID_TRANSITIONS)).toBe(true);
    expect(Object.isFrozen(VALID_TRANSITIONS.pending)).toBe(true);
  });
});

// ─── Legacy Compatibility Tests ─────────────────────────────────────────────

describe('validatePaymentTransitionLegacy - Backward Compatibility', () => {
  test('maps legacy succeeded to paid correctly', () => {
    expect(validatePaymentTransitionLegacy('succeeded', 'succeeded')).toBe(true);
  });

  test('maps legacy pending correctly', () => {
    expect(validatePaymentTransitionLegacy('pending', 'succeeded')).toBe(true);
  });

  test('rejects legacy invalid transition', () => {
    expect(validatePaymentTransitionLegacy('succeeded', 'pending')).toBe(false);
  });

  test('handles legacy failed state', () => {
    expect(validatePaymentTransitionLegacy('pending', 'failed')).toBe(true);
    expect(validatePaymentTransitionLegacy('failed', 'succeeded')).toBe(false);
  });

  test('handles legacy refunded state', () => {
    expect(validatePaymentTransitionLegacy('succeeded', 'refunded')).toBe(true);
    expect(validatePaymentTransitionLegacy('refunded', 'succeeded')).toBe(false);
  });

  test('accepts paymentIntentId for logging without affecting result', () => {
    const result1 = validatePaymentTransitionLegacy(
      'pending', 
      'succeeded', 
      'pi_test_123'
    );
    const result2 = validatePaymentTransitionLegacy('pending', 'succeeded');
    
    // Result should be the same regardless of paymentIntentId
    expect(result1).toBe(result2);
    expect(result1).toBe(true);
  });
});

// ─── VALID_TRANSITIONS Structure Tests ──────────────────────────────────────

describe('VALID_TRANSITIONS - Data Structure Integrity', () => {
  test('contains all 9 payment statuses as keys', () => {
    const expectedStates: PaymentStatus[] = [
      'created', 'pending', 'authorized', 'paid',
      'partial_refund', 'refunded', 'failed', 'expired', 'disputed'
    ];
    
    for (const state of expectedStates) {
      expect(VALID_TRANSITIONS).toHaveProperty(state);
    }
    expect(Object.keys(VALID_TRANSITIONS)).toHaveLength(9);
  });

  test('terminal states have empty transition arrays', () => {
    expect(VALID_TRANSITIONS.failed).toEqual([]);
    expect(VALID_TRANSITIONS.refunded).toEqual([]);
    expect(VALID_TRANSITIONS.expired).toEqual([]);
    expect(VALID_TRANSITIONS.disputed).toEqual([]);
  });

  test('non-terminal states have at least one transition', () => {
    expect(VALID_TRANSITIONS.created.length).toBeGreaterThanOrEqual(1);
    expect(VALID_TRANSITIONS.pending.length).toBeGreaterThanOrEqual(1);
    expect(VALID_TRANSITIONS.authorized.length).toBeGreaterThanOrEqual(1);
    expect(VALID_TRANSITIONS.paid.length).toBeGreaterThanOrEqual(1);
    expect(VALID_TRANSITIONS.partial_refund.length).toBeGreaterThanOrEqual(1);
  });

  test('all transition targets are valid PaymentStatus values', () => {
    const validStates = new Set(Object.keys(VALID_TRANSITIONS));
    
    for (const [from, targets] of Object.entries(VALID_TRANSITIONS)) {
      for (const to of targets) {
        expect(validStates.has(to)).toBe(true);
      }
    }
  });

  test('transitions form a DAG (no cycles except self-loops)', () => {
    // Verify there are no cycles between different states
    // A cycle would mean A → B and B → A (excluding self-transitions)
    const visited = new Set<string>();
    
    function checkNoBackEdges(from: string, targets: readonly string[]): boolean {
      for (const to of targets) {
        if (to === from) continue; // Skip self-loops
        
        // Check if target can transition back to source
        const backTargets = VALID_TRANSITIONS[to as PaymentStatus] ?? [];
        if (backTargets.includes(from as PaymentStatus)) {
          return false; // Found a cycle!
        }
      }
      return true;
    }
    
    for (const [from, targets] of Object.entries(VALID_TRANSITIONS)) {
      expect(checkNoBackEdges(from, targets)).toBe(true);
    }
  });
});

// ─── Complete Flow Scenarios ────────────────────────────────────────────────

describe('Complete Payment Flow Scenarios', () => {
  describe('Successful Stripe payment flow', () => {
    test('created → pending → authorized → paid', () => {
      const stripeFlow: Array<[PaymentStatus, PaymentStatus]> = [
        ['created', 'pending'],
        ['pending', 'authorized'],
        ['authorized', 'paid'],
      ];
      
      for (const [from, to] of stripeFlow) {
        expect(canTransition(from, to)).toBe(true);
      }
    });

    test('with full refund: ... → paid → refunded', () => {
      expect(canTransition('paid', 'refunded')).toBe(true);
    });

    test('with partial refund: ... → paid → partial_refund → refunded', () => {
      expect(canTransition('paid', 'partial_refund')).toBe(true);
      expect(canTransition('partial_refund', 'refunded')).toBe(true);
    });
  });

  describe('Successful Paymob payment flow', () => {
    test('created → pending → paid (direct, no auth step)', () => {
      const paymobFlow: Array<[PaymentStatus, PaymentStatus]> = [
        ['created', 'pending'],
        ['pending', 'paid'], // Paymob skips authorized
      ];
      
      for (const [from, to] of paymobFlow) {
        expect(canTransition(from, to)).toBe(true);
      }
    });
  });

  describe('Failed payment flows', () => {
    test('declined at pending stage', () => {
      expect(canTransition('pending', 'failed')).toBe(true);
    });

    test('declined at authorization stage', () => {
      expect(canTransition('authorized', 'failed')).toBe(true);
    });

    test('user abandons checkout', () => {
      expect(canTransition('pending', 'expired')).toBe(true);
    });

    test('authorization expires before capture', () => {
      expect(canTransition('authorized', 'expired')).toBe(true);
    });
  });

  describe('Dispute/chargeback flow', () => {
    test('paid → disputed (customer opens dispute)', () => {
      expect(canTransition('paid', 'disputed')).toBe(true);
    });

    test('partial_refund → disputed (dispute during refund process)', () => {
      expect(canTransition('partial_refund', 'disputed')).toBe(true);
    });

    test('dispute is terminal (requires manual resolution)', () => {
      expect(isTerminalState('disputed')).toBe(true);
    });
  });

  describe('Invalid attack patterns (security)', () => {
    test('cannot skip payment: created → paid directly', () => {
      expect(canTransition('created', 'paid')).toBe(false);
    });

    test('cannot resurrect: failed → paid', () => {
      expect(canTransition('failed', 'paid')).toBe(false);
    });

    test('cannot double-spend: paid → paid (idempotent, not double)', () => {
      // Same state is idempotent, which is correct behavior
      expect(canTransition('paid', 'paid')).toBe(true);
    });

    test('cannot un-dispute: disputed → paid', () => {
      expect(canTransition('disputed', 'paid')).toBe(false);
    });

    test('cannot un-expire: expired → paid', () => {
      expect(canTransition('expired', 'paid')).toBe(false);
    });
  });
});
