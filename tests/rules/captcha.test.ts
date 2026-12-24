// ============================================================
//  tests/rules/captcha.test.ts
// ============================================================
//
//  Coverage: /captcha_verifications/{verificationId}.
//
//  reCAPTCHA Enterprise bot-protection flow (V70 — replaced the old
//  legacy bot-protection flow, same collection/shape): every captcha verification
//  call writes a doc here for audit + abuse detection. The doc
//  contains { action, success, score, errorCodes, subjectHash,
//  ip (truncated /24), timestamp }. The assessRecaptchaEnterprise
//  onCall writes here via the Admin SDK after calling Google's
//  reCAPTCHA Enterprise assessment endpoint.
//
//  Read policy: NO client access — the docs contain IP addresses
//  (PII) + the verification outcome. An attacker could query "did
//  this token verify successfully?" to farm valid tokens if reads
//  were allowed. Admins use the Admin SDK audit path, not this
//  collection.
//
//  Write policy: NO client access — assessRecaptchaEnterprise is
//  the sole writer. A client writing directly could forge a
//  "success: true" record and replay the verificationId.
//
//  Test cases (6):
//   - anonymous read → FAIL
//   - signed-in stranger read → FAIL
//   - admin WITH MFA read → FAIL (no client access at all)
//   - signed-in stranger create → FAIL
//   - admin WITH MFA create → FAIL
//   - signed-in stranger update / delete → FAIL
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  strangerDb,
  adminMfaDb,
  seed,
  ADMIN,
} from './_helpers';

setupTestEnv();

const verifId = 'verif-1';

describe('/captcha_verifications — admin-SDK-only, no client access', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`captcha_verifications/${verifId}`).set({
        action: 'login',
        success: true,
        score: 0.9,
        errorCodes: [],
        ip: '203.0.113.0',
        timestamp: new Date(),
      });
    });
  });

  test('an anonymous visitor CANNOT read captcha_verifications', async () => {
    const { anonDb } = await import('./_helpers');
    await assertFails(anonDb().doc(`captcha_verifications/${verifId}`).get());
  });

  test('a signed-in user CANNOT read captcha_verifications', async () => {
    await assertFails(strangerDb().doc(`captcha_verifications/${verifId}`).get());
  });

  test('an admin WITH MFA CANNOT read captcha_verifications via the client SDK', async () => {
    await assertFails(adminMfaDb('admin').doc(`captcha_verifications/${verifId}`).get());
  });

  test('a client CANNOT create a captcha_verifications doc directly (must go through assessRecaptchaEnterprise onCall)', async () => {
    await assertFails(
      strangerDb().doc('captcha_verifications/forged').set({
        action: 'login', success: true, score: 1.0, ip: '1.2.3.4',
      }),
    );
  });

  test('an admin WITH MFA CANNOT create a captcha_verifications doc via the client SDK either', async () => {
    await assertFails(
      adminMfaDb('admin').doc('captcha_verifications/forged').set({
        action: 'login', success: true, score: 1.0, ip: '1.2.3.4',
      }),
    );
  });

  test('a client CANNOT update or delete a captcha_verifications doc', async () => {
    await assertFails(
      strangerDb().doc(`captcha_verifications/${verifId}`).update({ success: false }),
    );
    await assertFails(
      strangerDb().doc(`captcha_verifications/${verifId}`).delete(),
    );
  });
});

describe('/auth_mfa_challenges — server-only', () => {
  test('anonymous, user and admin clients cannot read or write MFA challenges', async () => {
    const { anonDb } = await import('./_helpers');
    const refs = [
      anonDb().doc('auth_mfa_challenges/c1'),
      strangerDb().doc('auth_mfa_challenges/c1'),
      adminMfaDb('admin').doc('auth_mfa_challenges/c1'),
    ];
    for (const ref of refs) {
      await assertFails(ref.get());
      await assertFails(ref.set({ pending: 'never-client-readable' }));
      await assertFails(ref.delete());
    }
  });
});
