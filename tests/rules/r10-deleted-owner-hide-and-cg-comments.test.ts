// ============================================================
//  tests/rules/r10-deleted-owner-hide-and-cg-comments.test.ts
// ============================================================
//  V70.2 R10 regression suite (REQUIRES the Firestore emulator —
//  run with `npm run test:rules`; it was written without being able
//  to execute it, so a first run may need small fixes):
//
//  1. HIDE-ONLY exception for deleted accounts. R9's
//     ownerAccountActive() blocked every owner product write once
//     deletedAt landed, so a listing created in the window between
//     the deletion client's hide-sweep and the deletedAt write could
//     no longer be hidden. R10 allows the owner of a deleted account
//     exactly: hidden:true (+hiddenBy/hiddenAt) and phone → null.
//
//  2. Admin collection-group read of `comments` (moderation queue).
//     Without a {path=**}/comments rule the AdminPanel feed was
//     denied for everyone, including MFA admins.
// ============================================================

import { describe, it } from 'vitest';
import {
  collectionGroup, doc, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where,
} from 'firebase/firestore';
import {
  setupTestEnv, seed, assertSucceeds, assertFails,
  anonDb, strangerDb, ownerDb, customDb, adminMfaDb, adminNoMfaDb, OWNER,
} from './_helpers';

const DELETED = 'deleted-uid';
const deletedDb = () => customDb(DELETED, { email_verified: true });

function product(ownerId: string, over: Record<string, unknown> = {}) {
  return {
    ownerId, title: 'منتج', category: 'crops', listingType: 'sell', price: 100, unit: 'kg',
    location: 'القاهرة', description: 'وصف', images: [], phone: '01000000000',
    farmerName: 'فلاح', farmerAvatar: null, moderationStatus: 'approved',
    isFeatured: false, isPromoted: false, isSold: false, rating: 0, reviewsCount: 0,
    likes: 0, likedBy: [], views: 0, commentCount: 0,
    createdAt: new Date('2025-01-01'), hidden: false, ...over,
  };
}

async function seedDeleted() {
  await seed(async (db) => {
    await db.collection('users').doc(DELETED).set({
      uid: DELETED, deletedAt: new Date(), name: null, email: null,
    });
    await db.collection('users').doc(OWNER).set({ uid: OWNER, deletedAt: null });
    await db.collection('products').doc('late-listing').set(product(DELETED));
    await db.collection('products').doc('someone-elses').set(product(OWNER));
  });
}

describe('V70.2 R10 — deleted owner may ONLY hide / de-phone own products', () => {
  setupTestEnv();

  it('can hide own product (hidden + hiddenBy + hiddenAt + phone:null)', async () => {
    await seedDeleted();
    await assertSucceeds(updateDoc(doc(deletedDb(), 'products', 'late-listing'), {
      hidden: true, hiddenBy: DELETED, hiddenAt: serverTimestamp(), phone: null,
    }));
  });

  it('can hide own product with the bare minimum (hidden:true only)', async () => {
    await seedDeleted();
    await assertSucceeds(updateDoc(doc(deletedDb(), 'products', 'late-listing'), { hidden: true }));
  });

  it('CANNOT un-hide (hidden:false)', async () => {
    await seedDeleted();
    await seed(async (db) => { await db.collection('products').doc('late-listing').update({ hidden: true }); });
    await assertFails(updateDoc(doc(deletedDb(), 'products', 'late-listing'), { hidden: false }));
  });

  it('CANNOT change any other field alongside the hide (price, title, isSold)', async () => {
    await seedDeleted();
    await assertFails(updateDoc(doc(deletedDb(), 'products', 'late-listing'), { hidden: true, price: 1 }));
    await assertFails(updateDoc(doc(deletedDb(), 'products', 'late-listing'), { hidden: true, title: 'x' }));
    await assertFails(updateDoc(doc(deletedDb(), 'products', 'late-listing'), { hidden: true, isSold: true }));
  });

  it('CANNOT set a non-null phone', async () => {
    await seedDeleted();
    await assertFails(updateDoc(doc(deletedDb(), 'products', 'late-listing'), { hidden: true, phone: '01111111111' }));
  });

  it('CANNOT spoof hiddenBy as another uid', async () => {
    await seedDeleted();
    await assertFails(updateDoc(doc(deletedDb(), 'products', 'late-listing'), { hidden: true, hiddenBy: OWNER }));
  });

  it("CANNOT hide someone else's product", async () => {
    await seedDeleted();
    await assertFails(updateDoc(doc(deletedDb(), 'products', 'someone-elses'), { hidden: true }));
  });

  it('still CANNOT edit other fields without hiding (R9 guard intact)', async () => {
    await seedDeleted();
    await assertFails(updateDoc(doc(deletedDb(), 'products', 'late-listing'), { price: 555 }));
  });

  it('an ACTIVE account gets no new power from the exception (stranger still denied)', async () => {
    await seedDeleted();
    await assertFails(updateDoc(doc(strangerDb(), 'products', 'late-listing'), { hidden: true }));
  });

  it('an ACTIVE owner can still hide their own product (no regression)', async () => {
    await seedDeleted();
    await assertSucceeds(updateDoc(doc(ownerDb(), 'products', 'someone-elses'), {
      hidden: true, hiddenBy: OWNER, hiddenAt: serverTimestamp(),
    }));
  });
});

describe('V70.2 R10 — admin collection-group read of comments', () => {
  setupTestEnv();

  async function seedComments() {
    await seed(async (db) => {
      await db.collection('products').doc('p1').set(product(OWNER));
      await db.collection('products').doc('p1').collection('comments').doc('c1').set({
        id: 'c1', uid: 'a', name: 'a', avatar: null, text: 'hi', createdAt: new Date('2025-02-01'), hidden: false,
      });
    });
  }
  const feed = (db: ReturnType<typeof anonDb>) => getDocs(query(
    collectionGroup(db, 'comments'),
    where('hidden', '==', false), orderBy('createdAt', 'desc'), limit(50),
  ));

  it('MFA-verified admin can run the moderation-queue query', async () => {
    await seedComments();
    await assertSucceeds(feed(adminMfaDb('admin')));
  });
  it('admin WITHOUT MFA is denied', async () => {
    await seedComments();
    await assertFails(feed(adminNoMfaDb('admin')));
  });
  it('ordinary signed-in user is denied', async () => {
    await seedComments();
    await assertFails(feed(strangerDb()));
  });
  it('anonymous is denied', async () => {
    await seedComments();
    await assertFails(feed(anonDb()));
  });
});
