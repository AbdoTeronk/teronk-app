// Functional tests of the 8 core features against a mocked Firestore.
// These prove the CLIENT logic (payload shape, guards, error mapping). They do NOT
// replace tests against real Firebase (rules + permissions) — see tests/rules/*.
import { describe, test, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  // data-service falls back to bundled sample data only when import.meta.env.DEV; test the PRODUCTION behaviour.
  vi.stubEnv('DEV', false);
  const state = {
    db: {} as unknown,
    user: { uid: 'u1', emailVerified: true, displayName: 'Ali', photoURL: null } as Record<string, unknown> | null,
    sets: [] as Array<{ path: string; data: Record<string, unknown> }>,
    updates: [] as Array<{ path: string; data: Record<string, unknown> }>,
    docs: new Map<string, Record<string, unknown>>(),
    colls: new Map<string, Array<Record<string, unknown> & { id: string }>>(),
    setDocError: null as unknown,
    aggregate: { average: 4.26, count: 3 } as { average: number | null; count: number },
    getDocsError: null as unknown,
    remoteCalls: [] as unknown[],
  };
  return state;
});

const pathOf = (...p: unknown[]) => p.filter((x) => typeof x === 'string').slice(1).join('/');

vi.mock('firebase/firestore', () => {
  let n = 0;
  const mkRef = (path: string, id?: string) => ({ path, id: id ?? path.split('/').pop() });
  return {
    collection: (_db: unknown, ...p: string[]) => ({ __coll: true, path: p.join('/') }),
    collectionGroup: (_db: unknown, p: string) => ({ __coll: true, path: p }),
    doc: (a: { __coll?: boolean; path?: string } | unknown, ...p: string[]) => {
      if (a && (a as { __coll?: boolean }).__coll) return mkRef(`${(a as { path: string }).path}/auto${++n}`, `auto${n}`);
      return mkRef(p.join('/'));
    },
    getDoc: async (ref: { path: string; id: string }) => ({
      exists: () => h.docs.has(ref.path),
      id: ref.id,
      data: () => h.docs.get(ref.path),
    }),
    getDocs: async (q: { path: string }) => {
      if (h.getDocsError) throw h.getDocsError;
      const rows = h.colls.get(q.path) ?? [];
      return { docs: rows.map((r) => ({ id: r.id, data: () => { const { id: _i, ...rest } = r; return rest; } })), empty: rows.length === 0 };
    },
    setDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
      if (h.setDocError) throw h.setDocError;
      h.sets.push({ path: ref.path, data });
    },
    updateDoc: async (ref: { path: string }, data: Record<string, unknown>) => { h.updates.push({ path: ref.path, data }); },
    deleteDoc: async () => undefined,
    serverTimestamp: () => '__ts__',
    writeBatch: () => {
      const ops: Array<() => void> = [];
      return {
        set: (ref: { path: string }, data: Record<string, unknown>) => ops.push(() => { h.sets.push({ path: ref.path, data }); }),
        update: (ref: { path: string }, data: Record<string, unknown>) => ops.push(() => { h.updates.push({ path: ref.path, data }); }),
        commit: async () => { ops.forEach((op) => op()); },
      };
    },
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) => {
      const tx = {
        get: async (ref: { path: string; id: string }) => ({ exists: () => h.docs.has(ref.path), id: ref.id, data: () => h.docs.get(ref.path) }),
        set: (ref: { path: string }, data: Record<string, unknown>) => { h.sets.push({ path: ref.path, data }); },
        update: (ref: { path: string }, data: Record<string, unknown>) => { h.updates.push({ path: ref.path, data }); },
      };
      await fn(tx);
    },
    query: (c: { path: string }) => c,
    where: () => ({}), orderBy: () => ({}), limit: () => ({}), startAfter: () => ({}),
    onSnapshot: () => () => undefined,
    increment: (v: number) => v, arrayUnion: (...v: unknown[]) => v, arrayRemove: (...v: unknown[]) => v,
    getCountFromServer: async () => ({ data: () => ({ count: 0 }) }),
    getAggregateFromServer: async () => ({ data: () => h.aggregate }),
    average: () => ({}), count: () => ({}),
    Timestamp: { now: () => ({ toMillis: () => Date.now() }), fromMillis: (m: number) => ({ toMillis: () => m }) },
  };
});
vi.mock('firebase/auth', () => ({ onAuthStateChanged: () => () => undefined }));
vi.mock('../../src/lib/firebase', () => ({
  getDb: () => h.db,
  getAuthInstance: () => ({ currentUser: h.user }),
}));
vi.mock('../../src/lib/firebase/functions/admin', () => ({
  submitPromotionRequestRemote: async (r: unknown) => { h.remoteCalls.push(r); return { id: 'promo1' }; },
  reviewPromotionRequestRemote: async () => undefined,
}));

import { FirebaseError } from 'firebase/app';
import { dataService } from '../../src/lib/data-service';
import type { Product } from '../../src/types';

const baseProduct = { title: 'طماطم', description: 'طماطم طازجة للبيع', category: 'vegetables', price: 10 } as unknown as Product;

beforeEach(() => {
  h.db = {};
  h.user = { uid: 'u1', emailVerified: true, displayName: 'Ali', photoURL: null };
  h.sets.length = 0; h.updates.length = 0; h.docs.clear(); h.colls.clear();
  h.setDocError = null; h.getDocsError = null; h.remoteCalls.length = 0;
  h.aggregate = { average: 4.26, count: 3 };
});

describe('1. Add product', () => {
  test('writes a server-controlled payload; client cannot self-promote / self-approve / fake counters', async () => {
    const forged = { ...baseProduct, id: 'x', isFeatured: true, isPromoted: true, moderationStatus: 'approved', rating: 5, likes: 999, views: 999, ownerId: 'someone-else', extra: undefined } as unknown as Product;
    const id = await dataService.addProduct(forged);
    const created = h.sets.find((s) => s.path.startsWith('products/'))!;
    expect(id).toMatch(/^auto/);
    expect(created.data).toMatchObject({
      ownerId: 'u1', moderationStatus: 'approved', isFeatured: false, isPromoted: false, isSold: false,
      hidden: false, rating: 0, reviewsCount: 0, likes: 0, views: 0, commentCount: 0, likedBy: [], createdAt: '__ts__',
    });
    expect(created.data).not.toHaveProperty('id');
    expect(created.data).not.toHaveProperty('extra');
    expect(h.sets.find((s) => s.path === 'users/u1')!.data).toMatchObject({ lastProductAt: '__ts__' });
  });
  test('rejects anonymous users', async () => {
    h.user = null;
    await expect(dataService.addProduct(baseProduct)).rejects.toThrow('تسجيل الدخول');
  });
  test('rejects unverified e-mail', async () => {
    h.user = { uid: 'u1', emailVerified: false };
    await expect(dataService.addProduct(baseProduct)).rejects.toThrow('بريدك');
  });
  test('enforces the 2-minute listing cool-down', async () => {
    h.docs.set('users/u1', { lastProductAt: { toMillis: () => Date.now() - 30_000 } });
    await expect(dataService.addProduct(baseProduct)).rejects.toThrow('الانتظار');
    expect(h.sets.length).toBe(0);
  });
  test('allows a new listing once the cool-down has passed', async () => {
    h.docs.set('users/u1', { lastProductAt: { toMillis: () => Date.now() - 3 * 60_000 } });
    await expect(dataService.addProduct(baseProduct)).resolves.toBeTruthy();
  });
});

describe('3/4. Services & transport providers', () => {
  test('returns live providers', async () => {
    h.colls.set('service_providers', [{ id: 's1', name: 'مهندس' }]);
    h.colls.set('transport_providers', [{ id: 't1', name: 'نقل' }]);
    expect((await dataService.getServiceProviders())[0]).toMatchObject({ id: 's1', name: 'مهندس' });
    expect((await dataService.getTransportProviders())[0]).toMatchObject({ id: 't1' });
  });
  test('production: empty or failed fetch is an EMPTY list, never fake sample data', async () => {
    expect(await dataService.getServiceProviders()).toEqual([]);
    h.getDocsError = new Error('boom');
    expect(await dataService.getTransportProviders()).toEqual([]);
  });
});

describe('5. Ratings & reviews', () => {
  const review = { productId: 'p1', rating: 5, comment: 'ممتاز' };
  test('rejects out-of-range / non-integer ratings', async () => {
    for (const rating of [0, 6, 3.5, NaN]) await expect(dataService.submitProductReview({ ...review, rating })).rejects.toThrow('1 إلى 5');
  });
  test('rejects empty text and text over 1000 UTF-8 BYTES (Arabic = 2 bytes/char)', async () => {
    await expect(dataService.submitProductReview({ ...review, comment: '   ' })).rejects.toThrow('غير صالح');
    await expect(dataService.submitProductReview({ ...review, comment: 'م'.repeat(501) })).rejects.toThrow('غير صالح');
  });
  test('blocks reviewing own listing, duplicates, and non-contacted buyers', async () => {
    await expect(dataService.submitProductReview(review)).rejects.toThrow('غير موجود');
    h.docs.set('products/p1', { ownerId: 'u1' });
    await expect(dataService.submitProductReview(review)).rejects.toThrow('إعلانك');
    h.docs.set('products/p1', { ownerId: 'seller' });
    await expect(dataService.submitProductReview(review)).rejects.toThrow('التواصل');
    h.docs.set('verified_transactions/p1_u1', { status: 'initiated' });
    h.docs.set('products/p1/reviews/p1_u1', {});
    await expect(dataService.submitProductReview(review)).rejects.toThrow('من قبل');
  });
  test('verified buyer: review written once and the contact is consumed', async () => {
    h.docs.set('products/p1', { ownerId: 'seller' });
    h.docs.set('verified_transactions/p1_u1', { status: 'initiated' });
    await expect(dataService.submitProductReview(review)).resolves.toEqual({ id: 'p1_u1' });
    expect(h.sets[0]).toMatchObject({ path: 'products/p1/reviews/p1_u1', data: { rating: 5, reviewerId: 'u1', hidden: false } });
    expect(h.updates[0]).toMatchObject({ path: 'verified_transactions/p1_u1', data: { status: 'consumed' } });
  });
  test('rating summary rounds to 1 decimal and degrades to zeros on null', async () => {
    expect(await dataService.getProductRatingSummary('p1')).toEqual({ average: 4.3, count: 3 });
    h.aggregate = { average: null, count: 0 };
    expect(await dataService.getProductRatingSummary('p1')).toEqual({ average: 0, count: 0 });
  });
});

describe('7. Reports (user-facing moderation path)', () => {
  const r = { productId: 'p1', productTitle: 'ت'.repeat(300), productOwnerId: 'o', reporterName: 'Ali', reason: 'spam', details: 'd'.repeat(900) } as never;
  test('writes pending report with bounded fields and NO pre-read', async () => {
    await dataService.submitReport(r);
    const w = h.sets[0];
    expect(w.path).toBe('reports/p1_u1');
    expect(w.data).toMatchObject({ status: 'pending', reporterId: 'u1' });
    expect((w.data.productTitle as string).length).toBe(200);
    expect((w.data.details as string).length).toBe(500);
  });
  test('second report (permission-denied on update) maps to ALREADY_REPORTED; other errors propagate', async () => {
    h.setDocError = new FirebaseError('permission-denied', 'denied');
    await expect(dataService.submitReport(r)).rejects.toThrow('ALREADY_REPORTED');
    h.setDocError = new Error('network');
    await expect(dataService.submitReport(r)).rejects.toThrow('network');
  });
});

describe('8. Ads (promotion) — Spark direct path is validated client-side before any write', () => {
  const validProof = 'https://firebasestorage.googleapis.com/v0/b/proj.firebasestorage.app/o/teronk%2Fpromotion-receipts%2Fu1%2Frec.jpg?alt=media&token=1111';

  test('rejects a request without a receipt, with no Firestore write and no callable', async () => {
    await expect(dataService.submitPromotionRequest({ productId: 'p1', packageId: 'vip', paymentMethod: 'vodafone', transactionId: 'T12345' }))
      .rejects.toThrow();
    expect(h.remoteCalls).toHaveLength(0);
    expect(h.sets).toHaveLength(0);
  });

  test('rejects unverified email, foreign receipt URL, missing/sold product, and non-owner', async () => {
    h.user = { uid: 'u1', emailVerified: false };
    await expect(dataService.submitPromotionRequest({ productId: 'p1', packageId: 'basic', paymentMethod: 'vodafone', transactionId: 'T12345', paymentProofUrl: validProof }))
      .rejects.toThrow('تفعيل');

    h.user = { uid: 'u1', emailVerified: true };
    await expect(dataService.submitPromotionRequest({ productId: 'p1', packageId: 'basic', paymentMethod: 'vodafone', transactionId: 'T12345', paymentProofUrl: validProof.replace('%2Fu1%2F', '%2Fu2%2F') }))
      .rejects.toThrow('إثبات الدفع');

    await expect(dataService.submitPromotionRequest({ productId: 'missing', packageId: 'basic', paymentMethod: 'vodafone', transactionId: 'T12345', paymentProofUrl: validProof }))
      .rejects.toThrow('غير موجود');

    h.docs.set('products/p1', { ownerId: 'other', title: 'T', isSold: false });
    await expect(dataService.submitPromotionRequest({ productId: 'p1', packageId: 'basic', paymentMethod: 'vodafone', transactionId: 'T12345', paymentProofUrl: validProof }))
      .rejects.toThrow('لا تملكه');

    h.docs.set('products/p1', { ownerId: 'u1', title: 'T', isSold: true });
    await expect(dataService.submitPromotionRequest({ productId: 'p1', packageId: 'basic', paymentMethod: 'vodafone', transactionId: 'T12345', paymentProofUrl: validProof }))
      .rejects.toThrow('بيعه');
  });

  test('writes promotion_requests + payment_transaction_locks atomically for valid owner request', async () => {
    h.docs.set('products/p1', { ownerId: 'u1', title: 'طماطم', isSold: false });
    const reqId = await dataService.submitPromotionRequest({
      productId: 'p1', packageId: 'basic', paymentMethod: 'vodafone', transactionId: 'TX-12345', paymentProofUrl: validProof,
    });
    expect(reqId).toBeTruthy();
    expect(h.remoteCalls).toHaveLength(0);
    expect(h.sets).toHaveLength(2);
    expect(h.sets[0].path).toMatch(/^promotion_requests\//);
    expect(h.sets[0].data).toMatchObject({ uid: 'u1', productId: 'p1', packageId: 'basic', amount: 200, status: 'pending' });
    expect(h.sets[1].path).toBe('payment_transaction_locks/vodafone_tx-12345');
  });
});
