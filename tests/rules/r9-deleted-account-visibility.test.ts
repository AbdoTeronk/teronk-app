// ============================================================
//  tests/rules/r9-deleted-account-visibility.test.ts
// ============================================================
//  V70.2 R9 regression suite for the two critical owner-review
//  findings + the products-visibility hardening discovered while
//  verifying them on the Firestore emulator:
//
//  1. deletedAt WRITE GUARD — an account whose profile carries
//     deletedAt (the "deletion in progress" window: profile wiped,
//     Auth user not yet gone, ID token still valid up to 1h) could
//     previously KEEP creating content — a brand-new public listing
//     seconds after deletion. Every content-creation path now requires
//     ownerAccountActive() (firestore.rules), and the ordinary profile
//     self-update can no longer refresh lastProductAt /
//     lastPromotionRequestAt for a deleted account.
//
//  2. products VISIBILITY — the public read branch now requires
//     moderationStatus approved AND hidden != true. Previously a
//     hidden product (moderator hide / owner hide / GDPR sweep) stayed
//     publicly readable, including by direct-ID get. The list-query
//     contract (equality constraints required for rules-provable
//     queries) is exercised here with REAL list queries — the one
//     coverage area the pre-R9 795-test suite never touched.
//
//  3. SELLER-PII ERASURE on deletion (gdpr.ts / account-deletion.ts)
//     is enforced by the same visibility change: hidden listings are
//     no longer publicly readable, so the Spark client path's
//     hide-everything sweep fully removes seller identity from public
//     reach even though clients can never write the protected
//     farmerName/farmerAvatar fields.
// ============================================================

import { describe, it, expect } from 'vitest';
import {
  collection, doc, getDoc, getDocs, query, where, orderBy, limit,
  serverTimestamp, setDoc, updateDoc, writeBatch,
} from 'firebase/firestore';
import {
  setupTestEnv, seed, assertSucceeds, assertFails,
  anonDb, strangerDb, ownerDb, customDb, OWNER,
} from './_helpers';

function productData(over: Record<string, unknown> = {}) {
  return {
    ownerId: OWNER,
    title: 'منتج تجريبي',
    category: 'crops',
    listingType: 'sell',
    price: 100,
    unit: 'kg',
    location: 'القاهرة',
    description: 'وصف',
    images: [],
    phone: '01000000000',
    farmerName: 'فلاح',
    farmerAvatar: null,
    moderationStatus: 'approved',
    isFeatured: false,
    isPromoted: false,
    isSold: false,
    rating: 0,
    reviewsCount: 0,
    likes: 0,
    likedBy: [],
    views: 0,
    commentCount: 0,
    createdAt: new Date('2025-01-01'),
    hidden: false,
    ...over,
  };
}

/** Profile doc of an account mid-deletion (post-anonymization shape). */
function deletedProfile() {
  return {
    uid: 'deleted-uid',
    deletedAt: new Date(),
    name: null, email: null, avatar: null, governorate: null,
    displayName: null, phone: null, photoURL: null,
    vendorVerified: false, role: null, adminRole: null,
    mfaEnrolledAt: null, vendorBusinessName: null, vendorLocation: null,
  };
}

/** Authenticated context whose ACCOUNT carries deletedAt. */
const deletedDb = () => customDb('deleted-uid', { email_verified: true });

async function seedBase() {
  await seed(async (db) => {
    await db.collection('products').doc('approved1').set(productData({ createdAt: new Date('2025-01-01') }));
    await db.collection('products').doc('approved2').set(productData({ createdAt: new Date('2025-01-02') }));
    await db.collection('products').doc('pending1').set(productData({ moderationStatus: 'pending' }));
    await db.collection('products').doc('hidden1').set(productData({ hidden: true, hiddenBy: OWNER, hiddenAt: new Date() }));
    await db.collection('products').doc('sold1').set(productData({ isSold: true }));
    await db.collection('users').doc('deleted-uid').set(deletedProfile());
    await db.collection('users').doc(OWNER).set({ uid: OWNER, deletedAt: null });
  });
}

describe('V70.2 R9 — deleted-account write guard', () => {
  setupTestEnv();

  it('deleted account CAN still read its own product (reads stay open)', async () => {
    await seedBase();
    await seed(async (db) => {
      await db.collection('products').doc('deletedOwned').set(productData({ ownerId: 'deleted-uid' }));
    });
    const snap = await assertSucceeds(getDoc(doc(deletedDb(), 'products', 'deletedOwned')));
    expect(snap.exists()).toBe(true);
  });

  it('deleted account CANNOT create a new product (even with the throttle stamp)', async () => {
    await seedBase();
    await seed(async (db) => {
      await db.collection('users').doc('deleted-uid').update({ lastProductAt: new Date(Date.now() - 10 * 60 * 1000) });
    });
    const ddb = deletedDb();
    const batch = writeBatch(ddb);
    const newRef = doc(collection(ddb, 'products'));
    batch.set(newRef, productData({ ownerId: 'deleted-uid', createdAt: serverTimestamp() }));
    batch.update(doc(ddb, 'users', 'deleted-uid'), { lastProductAt: serverTimestamp() });
    await assertFails(batch.commit());
  });

  it('deleted account CANNOT update its own product', async () => {
    await seedBase();
    await seed(async (db) => {
      await db.collection('products').doc('deletedOwned').set(productData({ ownerId: 'deleted-uid' }));
    });
    await assertFails(updateDoc(doc(deletedDb(), 'products', 'deletedOwned'), { price: 555 }));
  });

  it('ACTIVE account product create + throttle stamp still succeeds (no regression)', async () => {
    await seedBase();
    // Same atomic shape the real client uses (addProduct runTransaction /
    // batch): the create rule's getAfter contract requires the
    // lastProductAt stamp in the SAME atomic write — a standalone
    // create throws an evaluation error on getAfter by design.
    const odb = ownerDb();
    const newRef = doc(collection(odb, 'products'));
    const batch = writeBatch(odb);
    batch.set(newRef, productData({ ownerId: OWNER, moderationStatus: 'approved', createdAt: serverTimestamp() }));
    batch.update(doc(odb, 'users', OWNER), { lastProductAt: serverTimestamp() });
    await assertSucceeds(batch.commit());
    const saved = await getDoc(newRef);
    expect(saved.exists()).toBe(true);
  });

  it('deleted account CANNOT stamp lastProductAt via ordinary profile self-update', async () => {
    await seedBase();
    await assertFails(updateDoc(doc(deletedDb(), 'users', 'deleted-uid'), { lastProductAt: serverTimestamp() }));
  });

  it('deleted account CANNOT post a comment / review / price offer / question', async () => {
    await seedBase();
    const ddb = deletedDb();

    await assertFails(setDoc(doc(collection(ddb, 'products', 'approved1', 'comments')), {
      uid: 'deleted-uid', name: 'محذوف', avatar: null, text: 'تعليق',
      date: '2025-01-01', createdAt: serverTimestamp(), hidden: false,
    }));

    await assertFails(setDoc(doc(collection(ddb, 'products', 'approved1', 'reviews'), 'approved1_deleted-uid'), {
      reviewerId: 'deleted-uid', productId: 'approved1', rating: 5, text: '',
      createdAt: serverTimestamp(), hidden: false,
    }));

    await assertFails(setDoc(doc(collection(ddb, 'price_offers')), {
      buyerId: 'deleted-uid', sellerId: OWNER, productId: 'approved1',
      offerAmount: 50, status: 'pending', createdAt: serverTimestamp(),
    }));

    await assertFails(setDoc(doc(collection(ddb, 'community_questions')), {
      authorId: 'deleted-uid', title: 'سؤال', text: 'نص', answersCount: 0,
      createdAt: serverTimestamp(),
    }));
  });

  it('deleted account CANNOT submit a report or a promotion request', async () => {
    await seedBase();
    const ddb = deletedDb();

    await assertFails(setDoc(doc(ddb, 'reports', `approved1_deleted-uid`), {
      reporterId: 'deleted-uid', productOwnerId: OWNER, productId: 'approved1',
      reason: 'spam', details: '', status: 'pending', createdAt: serverTimestamp(),
    }));

    await assertFails(setDoc(doc(collection(ddb, 'promotion_requests')), {
      uid: 'deleted-uid', productId: 'approved1', package: 'week',
      paymentMethod: 'vodafone_cash', requestId: 'req_deleted', status: 'pending',
      createdAt: serverTimestamp(),
    }));
  });

  it('the isSelfDelete anonymization path STILL works (deletedAt absent → set)', async () => {
    await seed(async (db) => {
      // A live profile WITHOUT deletedAt yet — the pre-deletion state.
      await db.collection('users').doc('leaving-uid').set({
        uid: 'leaving-uid', name: 'فلاح', email: 'f@x.com', avatar: null,
        governorate: 'القاهرة', displayName: 'فلاح', phone: '010', photoURL: null,
        vendorVerified: true, role: null, adminRole: null, mfaEnrolledAt: null,
        vendorBusinessName: 'مزرعة', vendorLocation: 'القاهرة',
      });
    });
    const leaving = customDb('leaving-uid', { email_verified: true });
    await assertSucceeds(setDoc(doc(leaving, 'users', 'leaving-uid'), {
      deletedAt: serverTimestamp(),
      displayName: null, phone: null, photoURL: null,
      vendorVerified: false, role: null, adminRole: null, mfaEnrolledAt: null,
      vendorBusinessName: null, vendorLocation: null,
      name: null, email: null, avatar: null, governorate: null,
    }, { merge: true }));
  });
});

describe('V70.2 R9 — products visibility (hidden read guard + query contract)', () => {
  setupTestEnv();

  it('anon CANNOT direct-get a HIDDEN product (was the leak)', async () => {
    await seedBase();
    await assertFails(getDoc(doc(anonDb(), 'products', 'hidden1')));
  });

  it('stranger CANNOT direct-get a hidden product; OWNER still can', async () => {
    await seedBase();
    await assertFails(getDoc(doc(strangerDb(), 'products', 'hidden1')));
    const snap = await assertSucceeds(getDoc(doc(ownerDb(), 'products', 'hidden1')));
    expect(snap.data()?.hidden).toBe(true);
  });

  it('anon CANNOT direct-get a pending product (unchanged)', async () => {
    await seedBase();
    await assertFails(getDoc(doc(anonDb(), 'products', 'pending1')));
  });

  it('rules-provable feed query returns EXACTLY approved+visible (sold included)', async () => {
    await seedBase();
    const q = query(
      collection(anonDb(), 'products'),
      where('moderationStatus', '==', 'approved'),
      where('hidden', '==', false),
      orderBy('createdAt', 'desc'),
      limit(30),
    );
    const snap = await assertSucceeds(getDocs(q));
    const ids = snap.docs.map((d) => d.id).sort();
    // hidden1 + pending1 excluded; sold1 included (sold but approved+visible)
    expect(ids).toEqual(['approved1', 'approved2', 'sold1']);
  });

  it('backfilled legacy docs (fields written by the R9 script) appear in the feed query', async () => {
    await seed(async (db) => {
      // pre-R9 doc with NO hidden / moderationStatus fields
      await db.collection('products').doc('legacyRaw').set(productData());
      // the exact patch scripts/backfill-product-visibility.mjs writes
      await db.collection('products').doc('legacyRaw').update({ moderationStatus: 'approved', hidden: false });
    });
    const q = query(
      collection(anonDb(), 'products'),
      where('moderationStatus', '==', 'approved'),
      where('hidden', '==', false),
      limit(30),
    );
    const snap = await assertSucceeds(getDocs(q));
    expect(snap.docs.map((d) => d.id)).toContain('legacyRaw');
  });

  it('client create contract: hidden:false is accepted at create (allowlist)', async () => {
    await seedBase();
    const odb = ownerDb();
    const newRef = doc(collection(odb, 'products'));
    const batch = writeBatch(odb);
    batch.set(newRef, productData({ ownerId: OWNER, moderationStatus: 'approved', createdAt: serverTimestamp() }));
    batch.update(doc(odb, 'users', OWNER), { lastProductAt: serverTimestamp() });
    await assertSucceeds(batch.commit());
    const saved = await getDoc(newRef);
    expect(saved.data()?.hidden).toBe(false);
  });
});
