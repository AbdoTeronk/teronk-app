// ============================================================
//  tests/rules/offers-and-notifications.test.ts
// ============================================================
//
//  Coverage: /price_offers/{offerId} (new V59 feature) and the
//  V59 scoped create rule on /notifications/{notifId} (previously
//  create was `if false` — server-only, unreachable under free
//  tier, so the in-app bell feed was permanently empty).
// ============================================================

import { describe, test } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  strangerDb,
  OWNER,
  STRANGER,
} from './_helpers';

setupTestEnv();

const productId = 'prod-offer-1';

describe('/price_offers — create', () => {
  test('a buyer can submit an offer on someone else\'s active listing', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, isSold: false, title: 'قمح' });
    });
    await assertSucceeds(
      strangerDb().collection('price_offers').add({
        productId, productTitle: 'قمح', productTitleEn: 'Wheat',
        buyerId: STRANGER, buyerName: 'Buyer', sellerId: OWNER,
        originalPrice: 100, offerAmount: 80, currency: 'EGP', status: 'pending',
      }),
    );
  });

  test('the product owner cannot submit an offer on their own listing', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, isSold: false, title: 'قمح' });
    });
    await assertFails(
      ownerDb().collection('price_offers').add({
        productId, productTitle: 'قمح', productTitleEn: 'Wheat',
        buyerId: OWNER, buyerName: 'Owner', sellerId: OWNER,
        originalPrice: 100, offerAmount: 80, currency: 'EGP', status: 'pending',
      }),
    );
  });

  test('cannot spoof a different sellerId than the product\'s real owner', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, isSold: false, title: 'قمح' });
    });
    await assertFails(
      strangerDb().collection('price_offers').add({
        productId, productTitle: 'قمح', productTitleEn: 'Wheat',
        buyerId: STRANGER, buyerName: 'Buyer', sellerId: 'someone-else',
        originalPrice: 100, offerAmount: 80, currency: 'EGP', status: 'pending',
      }),
    );
  });

  test('cannot offer on a sold listing', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, isSold: true, title: 'قمح' });
    });
    await assertFails(
      strangerDb().collection('price_offers').add({
        productId, productTitle: 'قمح', productTitleEn: 'Wheat',
        buyerId: STRANGER, buyerName: 'Buyer', sellerId: OWNER,
        originalPrice: 100, offerAmount: 80, currency: 'EGP', status: 'pending',
      }),
    );
  });

  test('cannot submit a non-positive offer amount', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, isSold: false, title: 'قمح' });
    });
    await assertFails(
      strangerDb().collection('price_offers').add({
        productId, productTitle: 'قمح', productTitleEn: 'Wheat',
        buyerId: STRANGER, buyerName: 'Buyer', sellerId: OWNER,
        originalPrice: 100, offerAmount: 0, currency: 'EGP', status: 'pending',
      }),
    );
  });
});

describe('/price_offers — respond / withdraw', () => {
  const offerId = 'offer-1';

  test('the real seller can accept a pending offer', async () => {
    await seed(async (db) => {
      await db.doc(`price_offers/${offerId}`).set({
        productId, buyerId: STRANGER, sellerId: OWNER, offerAmount: 80, status: 'pending',
      });
    });
    await assertSucceeds(
      ownerDb().doc(`price_offers/${offerId}`).update({ status: 'accepted', respondedAt: new Date() }),
    );
  });

  test('a stranger to the offer cannot respond to it', async () => {
    await seed(async (db) => {
      await db.doc(`price_offers/${offerId}`).set({
        productId, buyerId: STRANGER, sellerId: OWNER, offerAmount: 80, status: 'pending',
      });
    });
    await assertFails(
      strangerDb().doc(`price_offers/${offerId}`).update({ status: 'accepted', respondedAt: new Date() }),
    );
  });

  test('the buyer can withdraw their own pending offer', async () => {
    await seed(async (db) => {
      await db.doc(`price_offers/${offerId}`).set({
        productId, buyerId: STRANGER, sellerId: OWNER, offerAmount: 80, status: 'pending',
      });
    });
    await assertSucceeds(
      strangerDb().doc(`price_offers/${offerId}`).update({ status: 'withdrawn', respondedAt: new Date() }),
    );
  });

  test('the seller cannot respond to an already-decided offer', async () => {
    await seed(async (db) => {
      await db.doc(`price_offers/${offerId}`).set({
        productId, buyerId: STRANGER, sellerId: OWNER, offerAmount: 80, status: 'accepted',
      });
    });
    await assertFails(
      ownerDb().doc(`price_offers/${offerId}`).update({ status: 'rejected', respondedAt: new Date() }),
    );
  });
});

describe('/notifications — scoped create (comment / offer)', () => {
  test('a commenter can notify the real product owner', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, title: 'قمح' });
    });
    await assertSucceeds(
      strangerDb().collection('notifications').add({
        uid: OWNER, type: 'comment', titleAr: 't', titleEn: 't', bodyAr: 'b', bodyEn: 'b',
        targetProductId: productId, read: false,
      }),
    );
  });

  test('cannot notify someone who does NOT own the referenced product', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, title: 'قمح' });
    });
    await assertFails(
      strangerDb().collection('notifications').add({
        uid: 'random-uid', type: 'comment', titleAr: 't', titleEn: 't', bodyAr: 'b', bodyEn: 'b',
        targetProductId: productId, read: false,
      }),
    );
  });

  test('a buyer can send an "offer" notification to the real owner', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, title: 'قمح' });
    });
    await assertSucceeds(
      strangerDb().collection('notifications').add({
        uid: OWNER, type: 'offer', titleAr: 't', titleEn: 't', bodyAr: 'b', bodyEn: 'b',
        targetProductId: productId, read: false,
      }),
    );
  });

  test('the real owner can send an "offer" response notification to anyone', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, title: 'قمح' });
    });
    await assertSucceeds(
      ownerDb().collection('notifications').add({
        uid: STRANGER, type: 'offer', titleAr: 't', titleEn: 't', bodyAr: 'b', bodyEn: 'b',
        targetProductId: productId, read: false,
      }),
    );
  });

  test('two strangers with no ownership relation to the product cannot notify each other', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, title: 'قمح' });
    });
    await assertFails(
      strangerDb().collection('notifications').add({
        uid: 'third-party-uid', type: 'offer', titleAr: 't', titleEn: 't', bodyAr: 'b', bodyEn: 'b',
        targetProductId: productId, read: false,
      }),
    );
  });

  test('an arbitrary notification `type` outside the allow-listed set is rejected', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, title: 'قمح' });
    });
    await assertFails(
      strangerDb().collection('notifications').add({
        uid: OWNER, type: 'system', titleAr: 't', titleEn: 't', bodyAr: 'b', bodyEn: 'b',
        targetProductId: productId, read: false,
      }),
    );
  });

  test('cannot self-notify', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({ ownerId: OWNER, title: 'قمح' });
    });
    await assertFails(
      ownerDb().collection('notifications').add({
        uid: OWNER, type: 'comment', titleAr: 't', titleEn: 't', bodyAr: 'b', bodyEn: 'b',
        targetProductId: productId, read: false,
      }),
    );
  });
});
