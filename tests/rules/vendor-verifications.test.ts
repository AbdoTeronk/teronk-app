// ============================================================
//  tests/rules/vendor-verifications.test.ts
// ============================================================
//
//  Coverage: /vendor_verifications/{docId} — vendor ID-verification
//  submissions. All client writes are denied; the callable owns create/review.
//
//  Test cases (5):
//   - owner cannot create their own verification request directly
//   - a user CANNOT create one under another user's uid
//   - a user CANNOT create one with status other than 'pending'
//   - a verified-email user still cannot create directly
//   - an unverified-email user CANNOT create (V70 gate)
// ============================================================

import { describe, test } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  ownerDb,
  strangerDb,
  unverifiedOwnerDb,
  OWNER,
} from './_helpers';

setupTestEnv();

describe('/vendor_verifications/{docId} — create rules', () => {
  const validPayload = { userId: OWNER, idImageUrl: 'https://res.cloudinary.com/teronk/image/upload/id.jpg', status: 'pending' };

  test('the owner cannot create their own verification request directly', async () => {
    await assertFails(ownerDb().doc(`vendor_verifications/${OWNER}`).set(validPayload));
  });

  test('a user CANNOT create a verification request under another user\'s uid', async () => {
    await assertFails(strangerDb().doc(`vendor_verifications/${OWNER}`).set(validPayload));
  });

  test('a user CANNOT create a verification request with status other than "pending"', async () => {
    await assertFails(
      ownerDb().doc(`vendor_verifications/${OWNER}`).set({ ...validPayload, status: 'approved' }),
    );
  });

  test('a user CANNOT create a verification request without an idImageUrl', async () => {
    await assertFails(
      ownerDb().doc(`vendor_verifications/${OWNER}`).set({ userId: OWNER, status: 'pending' }),
    );
  });
});

// V70: email_verified gate (see the "email_verified" condition in the
// /vendor_verifications create rule).
describe('/vendor_verifications/{docId} — email_verified gate (V70)', () => {
  const validPayload = { userId: OWNER, idImageUrl: 'https://res.cloudinary.com/teronk/image/upload/id.jpg', status: 'pending' };

  test('a verified user still cannot write verification records directly', async () => {
    await assertFails(ownerDb().doc(`vendor_verifications/${OWNER}`).set(validPayload));
  });

  test('an unverified user CANNOT submit a verification request', async () => {
    await assertFails(unverifiedOwnerDb().doc(`vendor_verifications/${OWNER}`).set(validPayload));
  });
});
