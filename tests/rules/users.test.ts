// ============================================================
//  tests/rules/users.test.ts
// ============================================================
//
//  Coverage: the /users/{uid} collection + the /users/{uid}/devices
//  subcollection. These are the highest-sensitivity reads in the
//  system (phone + email PII) and the canonical MFA-enforced
//  admin-read surface.
//
//  Moved out of the legacy tests/firestore.rules.test.ts (V20.1
//  suite) and extended with the /devices subcollection tests + the
//  MFA matrix for /users reads.
//
//  Test cases (10):
//   - 9 from the V20.1 MFA-matrix block (admin/moderator/super_admin
//     × MFA / no-MFA / revoked-MFA + owner-self-read).
//   - /users/{uid}/devices — owner read + admin-with-MFA read +
//     stranger-read-denied + admin-without-MFA read-denied.
//
//  Each case asserts a REAL emulator read/write via assertFails /
//  assertSucceeds (not a re-statement of the rule).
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
  OWNER,
  STRANGER,
  ADMIN,
  MODERATOR,
  SUPER_ADMIN,
} from './_helpers';

setupTestEnv();

describe('V20.1 MFA matrix — /users/{uid} reads', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user', phone: '0100000000', email: 'owner@test.com' });
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin', phone: '0100000001', email: 'admin@test.com' });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator', phone: '0100000002', email: 'mod@test.com' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin', phone: '0100000003', email: 'super@test.com' });
    });
  });

  test('admin WITHOUT MFA → FAIL (blocks stolen-password PII dump)', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  test('admin WITH MFA → PASS', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  test('moderator WITH MFA → PASS (moderators triage reports & need user context)', async () => {
    await assertSucceeds(adminMfaDb('moderator').doc(`users/${OWNER}`).get());
  });

  test('super_admin WITH MFA → PASS', async () => {
    await assertSucceeds(adminMfaDb('super_admin').doc(`users/${OWNER}`).get());
  });

  test('admin with REVOKED MFA → FAIL (claim cleared, stale token replay blocked)', async () => {
    await assertFails(revokedMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  test('moderator WITHOUT MFA → FAIL', async () => {
    await assertFails(adminNoMfaDb('moderator').doc(`users/${OWNER}`).get());
  });

  test('super_admin WITHOUT MFA → FAIL', async () => {
    await assertFails(adminNoMfaDb('super_admin').doc(`users/${OWNER}`).get());
  });

  test('a regular user (no admin role, no MFA claim) → FAIL on other user PII', async () => {
    await assertFails(strangerDb().doc(`users/${OWNER}`).get());
  });

  test('owner can still read their OWN profile without MFA (self-service)', async () => {
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).get());
  });

  test('owner CANNOT add arbitrary fields to their profile', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ internalFlags: ['admin'] }));
  });
});

describe('/users — PII exposure (fixed, V20.1)', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user', phone: '0100000000', email: 'owner@test.com' });
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin', phone: '0100000001', email: 'admin@test.com' });
    });
  });

  test('owner can read their own profile', async () => {
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).get());
  });

  test('a stranger CANNOT read another user\'s profile (blocks PII leak)', async () => {
    await assertFails(strangerDb().doc(`users/${OWNER}`).get());
  });

  test('an unauthenticated visitor CANNOT read a user profile', async () => {
    const { anonDb } = await import('./_helpers');
    await assertFails(anonDb().doc(`users/${OWNER}`).get());
  });

  test('a user CAN create their own profile with no role field (normal signup)', async () => {
    await assertSucceeds(
      strangerDb().doc(`users/${STRANGER}`).set({ uid: STRANGER, name: 'New User' }),
    );
  });

  test('a user CAN create their own profile with allowed fields', async () => {
    await assertSucceeds(
      strangerDb().doc(`users/${STRANGER}`).set({ uid: STRANGER, name: 'Stranger' }),
    );
  });

  test('a user cannot self-promote to admin on create', async () => {
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).set({ uid: STRANGER, role: 'admin' }),
    );
  });

  test('a user cannot self-promote to moderator or super_admin on create either', async () => {
    await assertFails(strangerDb().doc(`users/${STRANGER}`).set({ uid: STRANGER, role: 'moderator' }));
    await assertFails(strangerDb().doc(`users/${STRANGER}`).set({ uid: STRANGER, role: 'super_admin' }));
  });

  test('a user cannot flip their own role via update (privilege escalation)', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({ uid: STRANGER, role: 'user' });
    });
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).update({ role: 'admin' }),
    );
  });

  test('a user cannot forge vendor reputation fields', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({
        uid: STRANGER, role: 'user',
        vendorVerified: false, vendorRating: 0, vendorReviewsCount: 0,
      });
    });
    await assertFails(
      ownerDb().doc(`users/${STRANGER}`).update({ vendorRating: 5, vendorReviewsCount: 9999 }),
    );
  });

  test('a user cannot self-set vendorVerified', async () => {
    await seed(async (db) => {
      await db.doc(`users/${STRANGER}`).set({ uid: STRANGER, role: 'user', vendorVerified: false });
    });
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).update({ vendorVerified: true }),
    );
  });
});

describe('/users/{uid}/devices — push-token PII', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`users/${OWNER}/devices/dev-1`).set({
        uid: OWNER,
        token: 'fcm-token-very-long-string-exceeding-twenty-chars',
        enabled: true,
      });
    });
  });

  test('owner CAN read their own device doc', async () => {
    await assertSucceeds(ownerDb().doc(`users/${OWNER}/devices/dev-1`).get());
  });

  test('admin WITH MFA CAN read any user\'s device (push-token forensics)', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`users/${OWNER}/devices/dev-1`).get());
  });

  test('admin WITHOUT MFA CANNOT read device docs (blocks token harvest)', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`users/${OWNER}/devices/dev-1`).get());
  });

  test('a stranger CANNOT read another user\'s device doc', async () => {
    await assertFails(strangerDb().doc(`users/${OWNER}/devices/dev-1`).get());
  });

  test('the owner CAN delete their own device doc', async () => {
    await assertSucceeds(ownerDb().doc(`users/${OWNER}/devices/dev-1`).delete());
  });

  test('a stranger CANNOT create a device doc on someone else\'s account', async () => {
    await assertFails(
      strangerDb().doc(`users/${OWNER}/devices/rogue`).set({
        uid: OWNER,
        token: 'rogue-token-string-longer-than-twenty-chars',
        enabled: true,
      }),
    );
  });
});
