// ============================================================
//  tests/rules/ai-usage.test.ts
// ============================================================
//
//  Coverage: /ai_usage/{docId} — AI Gateway per-user usage log.
//
//  Every call to the aiGateway (which askGemini wraps) writes a
//  usage record here: { uid, category, promptTokens, outputTokens,
//  cost, ts }. Used for per-user cost analytics + abuse detection.
//
//  Read policy: admin-only (read_audit_logs perm = super_admin with
//  MFA). The owner of a usage record CANNOT read it directly — the
//  rationale is that exposing the per-call cost would let a user
//  reverse-engineer the Gemini pricing model.
//
//  Write policy: clients can NEVER write — only callAiGateway
//  (Admin SDK inside the callable) writes here, so a client can't
//  forge a usage record to mask cost abuse.
//
//  Test cases (6):
//   - owner cannot read own record (deny by design)
//   - stranger cannot read
//   - admin WITH MFA but no read_audit_logs perm → FAIL
//   - super_admin WITH MFA → PASS
//   - super_admin WITHOUT MFA → FAIL
//   - client create → FAIL
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  strangerDb,
  adminMfaDb,
  adminNoMfaDb,
  STRANGER,
  ADMIN,
  SUPER_ADMIN,
} from './_helpers';

setupTestEnv();

const docId = 'ai-usage-1';

describe('/ai_usage — owner read denied, admin read (read_audit_logs perm), admin-SDK-only write', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`ai_usage/${docId}`).set({
        uid: STRANGER, category: 'product_description',
        promptTokens: 100, outputTokens: 200, cost: 0.001, ts: new Date(),
      });
    });
  });

  test('the OWNER of a usage record CANNOT read it (cost model is internal)', async () => {
    await assertFails(strangerDb().doc(`ai_usage/${docId}`).get());
  });

  test('a regular admin WITH MFA CANNOT read ai_usage (needs read_audit_logs = super_admin only)', async () => {
    await assertFails(adminMfaDb('admin').doc(`ai_usage/${docId}`).get());
  });

  test('super_admin WITH MFA CAN read ai_usage', async () => {
    await assertSucceeds(adminMfaDb('super_admin').doc(`ai_usage/${docId}`).get());
  });

  test('super_admin WITHOUT MFA CANNOT read ai_usage', async () => {
    await assertFails(adminNoMfaDb('super_admin').doc(`ai_usage/${docId}`).get());
  });

  test('a client CANNOT create an ai_usage record directly (must go through callAiGateway)', async () => {
    await assertFails(
      strangerDb().doc('ai_usage/forged').set({
        uid: STRANGER, category: 'product_description',
        promptTokens: 1, outputTokens: 1, cost: 0, ts: new Date(),
      }),
    );
  });

  test('a client CANNOT delete an ai_usage record (cost-abuse audit trail retention)', async () => {
    await assertFails(
      strangerDb().doc(`ai_usage/${docId}`).delete(),
    );
  });
});
