// ============================================================
//  tests/rules/users-create.test.ts
// ============================================================
//
//  A client creating its own users/{uid} profile must not be able to
//  plant server-maintained reputation / risk / admin fields.
// ============================================================

import { describe, test } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  ownerDb,
  strangerDb,
  unverifiedOwnerDb,
  OWNER,
  STRANGER,
} from './_helpers';

setupTestEnv();

const profile = (over: Record<string, unknown> = {}) => ({
  uid: OWNER,
  name: 'Owner',
  email: 'owner@example.com',
  provider: 'email',
  verified: false,
  ...over,
});

describe('/users create — server-only fields are rejected', () => {
  test('CAN create an ordinary profile', async () => {
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).set(profile()));
  });

  test.each([
    ['vendorRating', 5],
    ['vendorReviewsCount', 999],
    ['riskScore', 0],
    ['riskLevel', 'low'],
    ['adminRole', 'admin'],
    ['vendorVerifiedAt', new Date()],
    ['deletedAt', new Date()],
    ['role', 'admin'],
    ['vendorVerified', true],
  ])('CANNOT create a profile that sets %s', async (field, value) => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).set(profile({ [field]: value })));
  });

  test('CANNOT create a profile for another uid', async () => {
    await assertFails(strangerDb().doc(`users/${OWNER}`).set(profile()));
  });

  test('CANNOT create a profile with a mismatched uid field', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).set(profile({ uid: STRANGER })));
  });

  test('CANNOT inject arbitrary profile fields', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).set(profile({ internalFlags: ['admin'], customClaims: { role: 'admin' } })));
  });

  test('an unverified Auth token CANNOT create a verified profile badge', async () => {
    await assertFails(unverifiedOwnerDb().doc(`users/${OWNER}`).set(profile({ verified: true })));
  });

  test('CANNOT inject backend-owned deletion metadata at profile creation', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).set(profile({ deletedBy: STRANGER, deleteReason: 'fraud', scheduledPermanentDelete: true, originalData: { role: 'admin' } })));
  });
});
