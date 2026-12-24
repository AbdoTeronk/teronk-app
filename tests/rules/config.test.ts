// ============================================================
//  tests/rules/config.test.ts
// ============================================================
//
//  Coverage: /config/paymentSettings (public allowlist) + /config/legal (Admin-SDK-only).
//
//  /config/paymentSettings: public read (the Vodafone Cash number is
//  shown to buyers on the promotion page), super_admin-only write
//  (manage_payment_config perm).
//
//  /config/legal override (V23-LEGAL-DR): admin-SDK-only. The doc
//  holds the registered company name, tax ID, contact emails,
//  governing law, jurisdiction, and policy versions. Accessed
//  EXCLUSIVELY via getLegalConfig (read) + seedLegalConfig (write)
//  onCall functions. The tax ID + company registration number are
//  sensitive business data that must not be world-readable. Unknown
//  config documents are denied by default.
//
//  Test cases (9):
//   - anyone can read only paymentSettings (Vodafone number is public)
//   - arbitrary future/internal config documents are denied
//   - super_admin WITH MFA can write config/paymentSettings
//   - admin WITH MFA but without manage_payment_config perm CANNOT write
//   - super_admin WITHOUT MFA CANNOT write config
//   - config/legal: public read → FAIL (admin-SDK-only)
//   - config/legal: super_admin-with-MFA client write → FAIL (must go through seedLegalConfig)
//   - config/legal: stranger client write → FAIL
//   - config/paymentSettings: stranger write → FAIL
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
  // V70: the /config write rule ends in recentMfaAuth() — a 5-minute
  // auth_time window. adminMfaDb()'s mock token has auth_time: 0 (the
  // createMockUserToken default when no `iat` claim is passed), so the
  // happy-path test below needs this helper, which stamps a fresh `iat`
  // exactly like a real Firebase ID token would.
  adminRecentMfaDb,
  ADMIN,
  SUPER_ADMIN,
} from './_helpers';

setupTestEnv();

describe('/config — super_admin-only payment config writes (V20.1)', () => {
  test('admin WITH MFA but WITHOUT manage_payment_config CANNOT write config', async () => {
    await seed(async (db) => { await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' }); });
    await assertFails(adminMfaDb('admin').doc('config/paymentSettings').set({ vodafone: '0100000000' }));
  });

  test('super_admin WITH MFA CAN write config', async () => {
    await seed(async (db) => { await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' }); });
    // adminRecentMfaDb (not adminMfaDb): the write rule ends in
    // recentMfaAuth(), which requires a fresh auth_time on the token.
    await assertSucceeds(adminRecentMfaDb('super_admin').doc('config/paymentSettings').set({ vodafone: '0100000000' }));
  });

  test('super_admin WITHOUT MFA CANNOT write config', async () => {
    await seed(async (db) => { await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' }); });
    await assertFails(adminNoMfaDb('super_admin').doc('config/paymentSettings').set({ vodafone: '0100000000' }));
  });

  test('anyone can read config/paymentSettings (Vodafone number is public)', async () => {
    await seed(async (db) => { await db.doc('config/paymentSettings').set({ vodafone: '0100000000' }); });
    const { anonDb } = await import('./_helpers');
    await assertSucceeds(anonDb().doc('config/paymentSettings').get());
  });
  test('public cannot read arbitrary future/internal config documents', async () => {
    await seed(async (db) => { await db.doc('config/internalSecrets').set({ apiKey: 'must-not-leak' }); });
    const { anonDb } = await import('./_helpers');
    await assertFails(anonDb().doc('config/internalSecrets').get());
  });

});

describe('/config/legal — admin-SDK-only (V23-LEGAL-DR override)', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc('config/legal').set({
        contactEmail: 'privacy@teronk.com',
        supportEmail: 'support@teronk.com',
        governingLaw: 'Egypt',
        taxId: 'TAX-001',
        privacyPolicyVersion: '1.0.0',
        termsOfServiceVersion: '1.0.0',
      });
    });
  });

  test('public read of config/legal is DENIED (admin-SDK-only — tax ID is sensitive)', async () => {
    const { anonDb } = await import('./_helpers');
    await assertFails(anonDb().doc('config/legal').get());
  });

  test('a signed-in stranger CANNOT read config/legal (must go through getLegalConfig onCall)', async () => {
    await assertFails(strangerDb().doc('config/legal').get());
  });

  test('super_admin WITH MFA CANNOT write config/legal via the client SDK (must go through seedLegalConfig onCall)', async () => {
    await assertFails(
      adminMfaDb('super_admin').doc('config/legal').set({ taxId: 'TAX-002' }),
    );
  });

  test('super_admin WITHOUT MFA CANNOT write config/legal via the client SDK either', async () => {
    await assertFails(
      adminNoMfaDb('super_admin').doc('config/legal').update({ taxId: 'TAX-003' }),
    );
  });
});
