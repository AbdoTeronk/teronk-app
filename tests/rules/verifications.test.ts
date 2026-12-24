// ============================================================
//  tests/rules/verifications.test.ts
// ============================================================
//
//  Coverage: /vendor_verifications/{docId} — national-ID image
//  submissions for vendor verification. The most sensitive PII in
//  the system. V20.1 moved reads off the legacy isAdmin() shim onto
//  readAdminData() (MFA required).
//
//  Moved from the legacy tests/firestore.rules.test.ts.
//
//  Test cases:
//   - admin/moderator/super_admin WITHOUT MFA → FAIL (×3)
//   - admin/moderator/super_admin WITH MFA → PASS (×3)
//   - admin with REVOKED MFA → FAIL
//   - the verification OWNER can read their own submission
//   - a different non-admin user CANNOT read someone else's verification
//   - owner cannot create their own verification request directly
//   - forged creates (other uid/docId, extra fields, non-Cloudinary URL,
//     pre-approved status, backdated submittedAt) → FAIL
//   - a client cannot flip status to "approved" on their own verification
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
  adminNoMfaDb,
  revokedMfaDb,
  ADMIN,
  MODERATOR,
  SUPER_ADMIN,
  OWNER,
  STRANGER,
} from './_helpers';

setupTestEnv();

describe('V20.1 MFA matrix — /vendor_verifications reads', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`vendor_verifications/${STRANGER}`).set({
        userId: STRANGER, idImageUrl: 'https://res.cloudinary.com/x/image/upload/a.jpg', status: 'pending',
      });
    });
  });

  test('admin WITHOUT MFA → FAIL (blocks national-ID image harvest)', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`vendor_verifications/${STRANGER}`).get());
  });

  test('admin WITH MFA → PASS', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`vendor_verifications/${STRANGER}`).get());
  });

  test('moderator WITH MFA → PASS', async () => {
    await assertSucceeds(adminMfaDb('moderator').doc(`vendor_verifications/${STRANGER}`).get());
  });

  test('super_admin WITH MFA → PASS', async () => {
    await assertSucceeds(adminMfaDb('super_admin').doc(`vendor_verifications/${STRANGER}`).get());
  });

  test('admin with REVOKED MFA → FAIL', async () => {
    await assertFails(revokedMfaDb('admin').doc(`vendor_verifications/${STRANGER}`).get());
  });

  test('the verification OWNER can read their own submission', async () => {
    await assertSucceeds(strangerDb().doc(`vendor_verifications/${STRANGER}`).get());
  });

  test('a different non-admin user CANNOT read someone else\'s verification', async () => {
    await seed(async (db) => { await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' }); });
    await assertFails(ownerDb().doc(`vendor_verifications/${STRANGER}`).get());
  });
});

// Client writes are now denied entirely. The callable performs ownership,
// authenticated-delivery validation and atomic asset registration.
describe('/vendor_verifications — client-side create (FREE_TIER fallback)', () => {
  const validSubmission = {
    userId: STRANGER, userName: 'Name',
    idImageUrl: 'https://res.cloudinary.com/x/image/upload/a.jpg',
    status: 'pending',
  };

  test('the owner cannot create their own verification request directly', async () => {
    await assertFails(
      strangerDb().doc(`vendor_verifications/${STRANGER}`).set(validSubmission),
    );
  });

  test('a client CANNOT create a verification request under another user\'s doc id', async () => {
    // The create rule forces docId == request.auth.uid (one doc per user).
    await assertFails(
      strangerDb().doc('vendor_verifications/forged-doc-id').set(validSubmission),
    );
  });

  test('a client CANNOT claim a different userId on their verification doc', async () => {
    await assertFails(
      strangerDb().doc(`vendor_verifications/${STRANGER}`).set({ ...validSubmission, userId: OWNER }),
    );
  });

  test('a client CANNOT attach extra/forbidden fields (forged admin decision)', async () => {
    // reviewedBy is admin-set; the field allowlist rejects it outright.
    await assertFails(
      strangerDb().doc(`vendor_verifications/${STRANGER}`).set({ ...validSubmission, reviewedBy: STRANGER }),
    );
  });

  test('a client CANNOT submit a non-Cloudinary ID image URL', async () => {
    await assertFails(
      strangerDb().doc(`vendor_verifications/${STRANGER}`).set({
        ...validSubmission, idImageUrl: 'https://evil-host.example/id.jpg',
      }),
    );
  });

  test('a client CANNOT create a verification with a pre-approved status', async () => {
    await assertFails(
      strangerDb().doc(`vendor_verifications/${STRANGER}`).set({ ...validSubmission, status: 'approved' }),
    );
  });

  test('a client CANNOT backdate submittedAt (must be the server time)', async () => {
    await assertFails(
      strangerDb().doc(`vendor_verifications/${STRANGER}`).set({
        ...validSubmission, submittedAt: new Date('2020-01-01T00:00:00Z'),
      }),
    );
  });

  test('a client cannot flip status to "approved" on their own verification', async () => {
    await seed(async (db) => {
      await db.doc(`vendor_verifications/${STRANGER}`).set({
        userId: STRANGER, status: 'pending',
        idImageUrl: 'https://res.cloudinary.com/x/image/upload/a.jpg',
      });
    });
    await assertFails(
      strangerDb().doc(`vendor_verifications/${STRANGER}`).update({ status: 'approved' }),
    );
  });
});
