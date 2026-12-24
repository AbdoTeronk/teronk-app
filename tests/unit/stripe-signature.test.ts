// ============================================================
//  Unit tests for tests/e2e/staging-setup.ts:
//  computeStripeSignatureHeader
// ============================================================
//
//  This is the one piece of the V38 webhook-reconciliation E2E test
//  (tests/e2e/staging-payments.spec.ts, test 4) that's pure logic with
//  no dependency on a live staging environment — so unlike the E2E
//  test itself, it can be verified here without network access.
//
//  Tests:
//    • Header format is exactly `t=<seconds>,v1=<64 lowercase hex chars>`,
//      matching Stripe's documented Stripe-Signature format
//      (https://docs.stripe.com/webhooks/signature — "t=<timestamp>,
//      v1=<signature>").
//    • Same (payload, secret, timestamp) always produces the same
//      signature (determinism — required for the E2E test's assertion
//      to be meaningful).
//    • Different secrets/payloads produce different signatures (sanity
//      check that both are actually used in the HMAC, not ignored).
//    • Independently re-derives the HMAC via node:crypto directly (not
//      through computeStripeSignatureHeader) using the exact
//      construction Stripe documents — signed_payload =
//      `${timestamp}.${raw_body}`, HMAC-SHA256 keyed with the webhook
//      secret, hex-encoded — and asserts it matches the helper's output.
//      This isn't a canned Stripe-published fixture (Stripe's docs
//      describe the algorithm but don't publish a fixed worked example
//      triple); it's a from-scratch second implementation of the same
//      documented steps, which would catch a mistake in
//      computeStripeSignatureHeader that a test only checking internal
//      consistency (same function in, same function out) could not.
// ============================================================

import { describe, expect, test } from 'vitest';
import { createHmac } from 'node:crypto';
import { computeStripeSignatureHeader } from '../e2e/staging-setup';

describe('computeStripeSignatureHeader', () => {
  test('matches header format t=<seconds>,v1=<64-char hex>', () => {
    const header = computeStripeSignatureHeader('{"hello":"world"}', 'whsec_test_secret', 1614556800);
    expect(header).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
  });

  test('embeds the exact timestamp passed in', () => {
    const header = computeStripeSignatureHeader('{}', 'whsec_x', 1700000000);
    expect(header.startsWith('t=1700000000,v1=')).toBe(true);
  });

  test('is deterministic for the same inputs', () => {
    const a = computeStripeSignatureHeader('{"a":1}', 'whsec_x', 1700000000);
    const b = computeStripeSignatureHeader('{"a":1}', 'whsec_x', 1700000000);
    expect(a).toBe(b);
  });

  test('different secrets produce different signatures for the same payload', () => {
    const a = computeStripeSignatureHeader('{"a":1}', 'whsec_one', 1700000000);
    const b = computeStripeSignatureHeader('{"a":1}', 'whsec_two', 1700000000);
    expect(a).not.toBe(b);
  });

  test('different payloads produce different signatures for the same secret', () => {
    const a = computeStripeSignatureHeader('{"a":1}', 'whsec_x', 1700000000);
    const b = computeStripeSignatureHeader('{"a":2}', 'whsec_x', 1700000000);
    expect(a).not.toBe(b);
  });

  test('defaults timestamp to "now" when omitted', () => {
    const before = Math.floor(Date.now() / 1000);
    const header = computeStripeSignatureHeader('{}', 'whsec_x');
    const after = Math.floor(Date.now() / 1000);
    const match = header.match(/^t=(\d+),v1=/);
    expect(match).not.toBeNull();
    const embedded = Number(match![1]);
    expect(embedded).toBeGreaterThanOrEqual(before);
    expect(embedded).toBeLessThanOrEqual(after);
  });

  // ── Independent re-derivation via node:crypto directly ──────────────────
  // Computes the expected signature using the algorithm Stripe documents
  // (https://docs.stripe.com/webhooks/signature) as a second, independent
  // implementation — not by calling computeStripeSignatureHeader itself —
  // so this test would catch a mistake in the helper (e.g. wrong
  // delimiter, wrong digest encoding) that a self-consistency check
  // alone could not.
  test('independently re-derives the same HMAC Stripe documents', () => {
    const payload = '{"id":"evt_test_webhook","object":"event"}';
    const secret = 'whsec_test_secret';
    const timestamp = 1492774577;
    const expectedSig = createHmac('sha256', secret).update(`${timestamp}.${payload}`, 'utf8').digest('hex');

    const header = computeStripeSignatureHeader(payload, secret, timestamp);
    expect(header).toBe(`t=${timestamp},v1=${expectedSig}`);
  });
});
