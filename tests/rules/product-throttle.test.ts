// ============================================================
//  tests/rules/product-throttle.test.ts
// ============================================================
//
//  Covers the FREE_TIER_MODE product-create throttle:
//   - the create is only valid when the SAME batch/transaction stamps
//     users/{uid}.lastProductAt with the server time (atomic, via getAfter)
//   - a client can never back-date / delete / forge lastProductAt
//   - the 2-minute window is enforced
//   - unverified e-mail accounts cannot publish
//
//  Run with: npm run test:rules   (needs the Firestore emulator)
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  unverifiedOwnerDb,
  OWNER,
} from './_helpers';

setupTestEnv();

const { FieldValue, Timestamp } = firebase.firestore;

const validProduct = (over: Record<string, unknown> = {}) => ({
  ownerId: OWNER,
  title: 'Tomatoes',
  description: 'Fresh',
  images: [],
  price: 50,
  moderationStatus: 'approved',
  hidden: false,
  isFeatured: false,
  isPromoted: false,
  isSold: false,
  rating: 0,
  reviewsCount: 0,
  likes: 0,
  likedBy: [],
  views: 0,
  commentCount: 0,
  ...over,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const createWithStamp = (db: any, productOver: Record<string, unknown> = {}) => {
  const batch = db.batch();
  batch.set(db.doc('products/new-prod'), validProduct(productOver));
  batch.set(db.doc(`users/${OWNER}`), { lastProductAt: FieldValue.serverTimestamp() }, { merge: true });
  return batch.commit();
};

describe('/products create — atomic throttle (lastProductAt)', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, name: 'Owner' });
    });
  });

  test('CAN create a product when the same batch stamps lastProductAt', async () => {
    await assertSucceeds(createWithStamp(ownerDb()));
  });

  test('CANNOT create a product WITHOUT stamping lastProductAt (throttle skip)', async () => {
    await assertFails(ownerDb().doc('products/new-prod').set(validProduct()));
  });

  test('CANNOT create a product while stamping lastProductAt with a forged past time', async () => {
    const db = ownerDb();
    const batch = db.batch();
    batch.set(db.doc('products/new-prod'), validProduct());
    batch.set(db.doc(`users/${OWNER}`), { lastProductAt: Timestamp.fromMillis(Date.now() - 3_600_000) }, { merge: true });
    await assertFails(batch.commit());
  });

  test('CANNOT create a second product inside the 2-minute window', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, lastProductAt: Timestamp.now() });
    });
    await assertFails(createWithStamp(ownerDb()));
  });

  test('CAN create again once the 2-minute window has passed', async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        lastProductAt: Timestamp.fromMillis(Date.now() - 10 * 60_000),
      });
    });
    await assertSucceeds(createWithStamp(ownerDb()));
  });

  test('CANNOT create with an unverified e-mail', async () => {
    await assertFails(createWithStamp(unverifiedOwnerDb()));
  });

  test('CANNOT create with isFeatured / promoted / fake rating injected', async () => {
    await assertFails(createWithStamp(ownerDb(), { isFeatured: true }));
    await assertFails(createWithStamp(ownerDb(), { rating: 5 }));
  });
});

describe('/users — lastProductAt cannot be tampered with', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        lastProductAt: Timestamp.now(),
      });
    });
  });

  test('owner CANNOT back-date lastProductAt', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ lastProductAt: Timestamp.fromMillis(0) }),
    );
  });

  test('owner CANNOT delete lastProductAt', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ lastProductAt: FieldValue.delete() }),
    );
  });

  test('owner CAN stamp lastProductAt with the server time', async () => {
    await assertSucceeds(
      ownerDb().doc(`users/${OWNER}`).update({ lastProductAt: FieldValue.serverTimestamp() }),
    );
  });

  test('owner can still edit ordinary profile fields', async () => {
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).update({ name: 'New name' }));
  });
});
