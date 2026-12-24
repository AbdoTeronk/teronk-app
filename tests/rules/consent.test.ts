// ============================================================
//  tests/rules/consent.test.ts
// ============================================================
//
//  Coverage: /user_consents/{uid} + /user_consents/{uid}/records/{recordId}.
//
//  V24-A re-consent flow: every privacy/terms policy acceptance (or
//  rejection) is recorded as a doc in user_consents/{uid}/records
//  (App Check + auth required, server writes via Admin SDK inside
//  the recordConsent onCall). The parent doc user_consents/{uid}
//  holds a denormalized "latest" snapshot so getLatestConsent can
//  read it without a subcollection scan.
//
//  Read policy: owner-only (the user can read their own consent
//  history; an admin cannot via the client SDK — admins use a
//  separate admin SDK audit path, not this collection). This is
//  intentionally tighter than /users/{uid}: consent records prove
//  the user existed + used the app at a specific time, which is
//  itself metadata a compromised admin password shouldn't see.
//
//  Write policy: Admin-SDK-only. The recordConsent onCall writes
//  here via the Admin SDK after validating the App Check token +
//  the auth context. A client can NEVER write directly — otherwise
//  a user could back-date a consent to a version they never saw.
//
//  Test cases (8):
//   - owner CAN read own user_consents doc
//   - owner CAN read own records subcollection
//   - stranger CANNOT read another user's consent doc
//   - stranger CANNOT read another user's records subcollection
//   - admin WITH MFA CANNOT read another user's consent (owner-only by design)
//   - client create user_consents/{uid} → FAIL
//   - client create records subcollection doc → FAIL
//   - client update / delete → FAIL
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  strangerDb,
  adminMfaDb,
  OWNER,
  STRANGER,
  ADMIN,
} from './_helpers';

setupTestEnv();

const recordId = 'rec-1';

describe('/user_consents/{uid} — owner read + admin-SDK-only write', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`user_consents/${OWNER}`).set({
        uid: OWNER,
        privacyVersion: '1.0.0', privacyAction: 'accept', privacyAt: new Date(),
        termsVersion: '1.0.0', termsAction: 'accept', termsAt: new Date(),
        updatedAt: new Date(),
      });
      await db.doc(`user_consents/${OWNER}/records/${recordId}`).set({
        uid: OWNER,
        policyType: 'privacy',
        version: '1.0.0',
        action: 'accept',
        timestamp: new Date(),
        userAgent: 'Mozilla/5.0',
        ipAddress: '203.0.113.0',
      });
    });
  });

  test('the owner CAN read their own user_consents doc', async () => {
    await assertSucceeds(ownerDb().doc(`user_consents/${OWNER}`).get());
  });

  test('the owner CAN read their own records subcollection', async () => {
    await assertSucceeds(ownerDb().collection(`user_consents/${OWNER}/records`).get());
  });

  test('a stranger CANNOT read another user\'s consent doc', async () => {
    await assertFails(strangerDb().doc(`user_consents/${OWNER}`).get());
  });

  test('a stranger CANNOT read another user\'s records subcollection', async () => {
    await assertFails(strangerDb().collection(`user_consents/${OWNER}/records`).get());
  });

  test('an admin WITH MFA CANNOT read another user\'s consent doc (owner-only by design)', async () => {
    await assertFails(adminMfaDb('admin').doc(`user_consents/${OWNER}`).get());
  });

  test('a client CANNOT create a user_consents doc directly (must go through recordConsent onCall)', async () => {
    await assertFails(
      strangerDb().doc(`user_consents/${STRANGER}`).set({
        uid: STRANGER, privacyVersion: '1.0.0', privacyAction: 'accept',
      }),
    );
  });

  test('a client CANNOT create a records subcollection doc directly', async () => {
    await assertFails(
      strangerDb().doc(`user_consents/${STRANGER}/records/forged`).set({
        uid: STRANGER, policyType: 'privacy', version: '1.0.0', action: 'accept',
      }),
    );
  });

  test('a client CANNOT update or delete a user_consents doc (immutable audit trail)', async () => {
    await assertFails(
      ownerDb().doc(`user_consents/${OWNER}`).update({ privacyVersion: '0.0.0' }),
    );
    await assertFails(
      ownerDb().doc(`user_consents/${OWNER}`).delete(),
    );
  });
});
