// ============================================================
//  tests/rules/push-tokens.test.ts
// ============================================================
//
//  Coverage: /push_tokens/{uid} — FCM device-token registry for
//  V24-B push notifications.
//
//  V24-A owns the firestore.rules entry for this collection (it's
//  listed in the spec as "for V24-B but you add the rule since you
//  own firestore.rules"). The collection is written by the
//  registerPushToken onCall (V24-B) via the Admin SDK; clients
//  get read-own only so the app can show "this device is
//  registered" in the profile UI.
//
//  Read policy: owner-only. A push token identifies a specific
//  install — knowing someone else's token would let an attacker
//  send them targeted push via the Firebase Admin SDK (if they
//  had a stolen service-account key) OR enumerate active installs
//  for a user-correlation attack.
//
//  Write policy: Admin-SDK-only. The registerPushToken onCall
//  validates the token with messaging.send() (a dry-run check)
//  before writing — a client write would skip that validation.
//
//  Test cases (6):
//   - owner CAN read own push_tokens doc
//   - stranger CANNOT read another user's push_tokens doc
//   - admin WITH MFA CANNOT read another user's push_tokens (owner-only)
//   - client create → FAIL
//   - client update → FAIL
//   - client delete → FAIL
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
  ADMIN,
} from './_helpers';

setupTestEnv();

describe('/push_tokens/{uid} — owner read + admin-SDK-only write', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`push_tokens/${OWNER}`).set({
        uid: OWNER,
        token: 'fcm-token-very-long-string-exceeding-twenty-chars',
        platform: 'web',
        updatedAt: new Date(),
      });
    });
  });

  test('the owner CAN read their own push_tokens doc', async () => {
    await assertSucceeds(ownerDb().doc(`push_tokens/${OWNER}`).get());
  });

  test('a stranger CANNOT read another user\'s push_tokens doc', async () => {
    await assertFails(strangerDb().doc(`push_tokens/${OWNER}`).get());
  });

  test('an admin WITH MFA CANNOT read another user\'s push_tokens doc (owner-only by design)', async () => {
    await assertFails(adminMfaDb('admin').doc(`push_tokens/${OWNER}`).get());
  });

  test('a client CANNOT create a push_tokens doc directly (must go through registerPushToken onCall)', async () => {
    await assertFails(
      strangerDb().doc('push_tokens/stranger-uid').set({
        uid: 'stranger-uid',
        token: 'rogue-fcm-token-longer-than-twenty-chars',
        platform: 'web',
      }),
    );
  });

  test('a client CANNOT update a push_tokens doc (token rotation is server-side only)', async () => {
    await assertFails(
      ownerDb().doc(`push_tokens/${OWNER}`).update({ token: 'swapped-token-longer-than-twenty-chars' }),
    );
  });

  test('a client CANNOT delete a push_tokens doc (must go through unregisterPushToken onCall)', async () => {
    await assertFails(
      ownerDb().doc(`push_tokens/${OWNER}`).delete(),
    );
  });
});
