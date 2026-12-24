// ============================================================
//  tests/rules/assets.test.ts
// ============================================================
//
//  Coverage: /assets/{assetId} — Cloudinary asset registry (V21).
//
//  Every Cloudinary upload (product images, verification docs,
//  promotion receipts, avatars) is registered here by the
//  registerCloudinaryAsset helper inside the createProduct /
//  submitVerificationRequest / submitPromotionRequest callables.
//  Powers the cleanupOrphanAssets sweep + the moderation pipeline's
//  image-moderation check.
//
//  V38 SECURITY FIX: this collection is NOT just product-photo
//  metadata — it also registers identity-verification photos/selfies
//  (teronk/verifications/{uid}) and payment receipts
//  (teronk/promotion-receipts/{uid}). The previous rule
//  ("any signed-in user can read — the URLs are public anyway")
//  assumed all assets were equally low-sensitivity, which is false
//  for verification/receipt uploads, and let any authenticated user
//  enumerate the /assets collection directly via the client SDK
//  (independent of the app's own UI, which never reads this
//  collection at all — every reader is a Cloud Function using the
//  Admin SDK, see functions/src/media/cloudinary.ts,
//  functions/src/products/create.ts,
//  functions/src/compliance/retention.ts). Since nothing legitimate
//  needs client access, read AND write are now both denied
//  unconditionally — Admin SDK bypasses these rules entirely, so
//  Cloud Functions are unaffected.
//
//  Read policy: nobody (client) — Admin SDK / Cloud Functions only.
//  Write policy: nobody (client) — Admin SDK / Cloud Functions only.
//
//  Test cases (6):
//   - signed-in (owner) read → FAIL
//   - anonymous read → FAIL
//   - client create → FAIL
//   - client update → FAIL
//   - client delete → FAIL
//   - admin-with-MFA client read AND write → FAIL (must go through Admin SDK)
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  seed,
  strangerDb,
  adminMfaDb,
  STRANGER,
  ADMIN,
} from './_helpers';

setupTestEnv();

const assetId = 'asset-1';

describe('/assets — Cloudinary registry (Admin-SDK-only, no client read or write)', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`assets/${assetId}`).set({
        ownerId: STRANGER,
        url: 'https://res.cloudinary.com/x/image/upload/v1/verifications/a.jpg',
        publicId: 'verifications/a',
        resourceType: 'image',
        status: 'active',
        linkedResourceId: 'verif-1',
        createdAt: new Date(),
      });
    });
  });

  test('a signed-in user (even the owner) CANNOT read the assets registry directly', async () => {
    await assertFails(strangerDb().doc(`assets/${assetId}`).get());
  });

  test('an anonymous visitor CANNOT read the assets registry', async () => {
    const { anonDb } = await import('./_helpers');
    await assertFails(anonDb().doc(`assets/${assetId}`).get());
  });

  test('a client CANNOT create an asset registry entry directly', async () => {
    await assertFails(
      strangerDb().doc('assets/forged').set({
        ownerId: STRANGER, url: 'https://res.cloudinary.com/x/image/upload/a.jpg',
        publicId: 'forged', status: 'active',
      }),
    );
  });

  test('a client CANNOT update an asset registry entry', async () => {
    await assertFails(
      strangerDb().doc(`assets/${assetId}`).update({ status: 'orphan' }),
    );
  });

  test('a client CANNOT delete an asset registry entry (cleanupOrphanAssets sweep owns this)', async () => {
    await assertFails(
      strangerDb().doc(`assets/${assetId}`).delete(),
    );
  });

  test('an admin WITH MFA CANNOT read or write the registry via the client SDK (must go through Admin SDK)', async () => {
    await assertFails(adminMfaDb('admin').doc(`assets/${assetId}`).get());
    await assertFails(
      adminMfaDb('admin').doc(`assets/${assetId}`).update({ status: 'rejected' }),
    );
  });
});
