// ============================================================
//  tests/rules/reports.test.ts
// ============================================================
//
//  Coverage: /reports/{reportId} — moderator/admin triage queue.
//  V20.1 moved report reads off the legacy isAdmin() shim onto
//  readAdminData() (which requires MFA). Reporter PII (name, uid)
//  is the highest-value target here — a compromised admin password
//  without a second factor must NOT enumerate reporter identities
//  for retaliation.
//
//  Moved from the legacy tests/firestore.rules.test.ts.
//
//  Test cases (8):
//   - admin/moderator/super_admin WITHOUT MFA → FAIL (×3)
//   - admin/moderator/super_admin WITH MFA → PASS (×3)
//   - admin with REVOKED MFA → FAIL
//   - a regular user CANNOT read reports
//   - client cannot forge a report directly (server-only create)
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
  revokedMfaDb,
  ADMIN,
  MODERATOR,
  SUPER_ADMIN,
  OWNER,
  customDb,
} from './_helpers';

setupTestEnv();

describe('V20.1 MFA matrix — /reports reads', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc('reports/rep-1').set({
        reporterId: 'someone-else', reason: 'fraud', status: 'pending',
      });
    });
  });

  test('admin WITHOUT MFA → FAIL (blocks reporter-PII harvest for retaliation)', async () => {
    await assertFails(adminNoMfaDb('admin').doc('reports/rep-1').get());
  });

  test('admin WITH MFA → PASS', async () => {
    await assertSucceeds(adminMfaDb('admin').doc('reports/rep-1').get());
  });

  test('an enrolled-admin claim without a second-factor sign-in claim is DENIED', async () => {
    const passwordOnlyAdmin = customDb(ADMIN, { role: 'admin', mfaEnabled: true });
    await assertFails(passwordOnlyAdmin.doc('reports/rep-1').get());
  });

  test('moderator WITH MFA → PASS (moderators triage the report queue)', async () => {
    await assertSucceeds(adminMfaDb('moderator').doc('reports/rep-1').get());
  });

  test('super_admin WITH MFA → PASS', async () => {
    await assertSucceeds(adminMfaDb('super_admin').doc('reports/rep-1').get());
  });

  test('admin with REVOKED MFA → FAIL', async () => {
    await assertFails(revokedMfaDb('admin').doc('reports/rep-1').get());
  });

  test('a regular user CANNOT read reports', async () => {
    await assertFails(strangerDb().doc('reports/rep-1').get());
  });
});

describe('/reports — server-only creation', () => {
  test('a client cannot create a forged report directly', async () => {
    await seed(async (db) => {
      await db.doc('products/prod-report').set({ ownerId: OWNER, title: 'Real listing' });
    });
    await assertFails(
      strangerDb().doc(`reports/prod-report_stranger`).set({
        productId: 'prod-report', productOwnerId: OWNER, reporterId: 'stranger-uid',
        reporterName: 'Forged', reason: 'fraud', status: 'pending',
      }),
    );
  });

  test('a client cannot update the status of a report (admin-only via reviewReport)', async () => {
    await seed(async (db) => {
      await db.doc('reports/rep-2').set({
        reporterId: 'x', reason: 'fraud', status: 'pending',
      });
    });
    await assertFails(
      strangerDb().doc('reports/rep-2').update({ status: 'resolved' }),
    );
  });
});
