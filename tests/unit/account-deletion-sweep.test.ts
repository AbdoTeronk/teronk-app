// ============================================================
//  tests/unit/account-deletion-sweep.test.ts
// ============================================================
//  V70.2 R10 — Spark-path account deletion: the product hide/de-phone
//  sweep (hideAllOwnedProducts) and its use on the idempotent
//  "already deleted" retry path. Firestore + Auth are mocked: this
//  verifies WHAT is written and in WHAT ORDER, not rules semantics
//  (those live in tests/rules/r10-*.test.ts, which need the emulator).
// ============================================================
import { beforeEach, describe, expect, it, vi } from 'vitest';

const commits: Array<Array<{ ref: unknown; data: Record<string, unknown> }>> = [];
const events: string[] = [];

const firestore = vi.hoisted(() => ({
  getDoc: vi.fn(),
  getDocs: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn((..._a: unknown[]) => ({ __doc: true })),
  getDoc: firestore.getDoc,
  getDocs: firestore.getDocs,
  query: vi.fn((...a: unknown[]) => a),
  where: vi.fn(),
  collection: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  setDoc: vi.fn(async () => { events.push('profile-setDoc'); }),
  writeBatch: vi.fn(() => {
    const ops: Array<{ ref: unknown; data: Record<string, unknown> }> = [];
    return {
      update: (ref: unknown, data: Record<string, unknown>) => { ops.push({ ref, data }); },
      commit: async () => { commits.push(ops); events.push('batch-commit'); },
    };
  }),
}));

const authMocks = vi.hoisted(() => ({ deleteUser: vi.fn(), signOut: vi.fn() }));
vi.mock('firebase/auth', () => authMocks);

vi.mock('../../src/lib/firebase/app', () => ({
  getDb: vi.fn(() => ({ __db: true })),
  getAuthInstance: vi.fn(() => ({ currentUser: { uid: 'u1' } })),
}));
vi.mock('../../src/lib/firebase/messaging', () => ({ deleteFcmToken: vi.fn(async () => undefined) }));

import { hideAllOwnedProducts, deleteMyAccountFreeTier } from '../../src/lib/firebase/account-deletion';

function productDocs(list: Array<Record<string, unknown>>) {
  return {
    docs: list.map((v, i) => ({ ref: { id: `p${i}` }, data: () => v })),
  };
}

beforeEach(() => {
  commits.length = 0;
  events.length = 0;
  vi.clearAllMocks();
  authMocks.deleteUser.mockImplementation(async () => { events.push('auth-delete'); });
  authMocks.signOut.mockResolvedValue(undefined);
});

describe('hideAllOwnedProducts', () => {
  it('hides visible products and de-phones hidden ones that still carry a phone; skips clean ones', async () => {
    firestore.getDocs.mockResolvedValueOnce(productDocs([
      { hidden: false, phone: '010' },          // visible → write
      { hidden: true, phone: '011' },           // hidden but phone left → write
      { hidden: true, phone: null },            // already clean → skip
      { phone: undefined },                     // legacy doc, no hidden field → write (not hidden!==true)
    ]));
    const n = await hideAllOwnedProducts('u1');
    expect(n).toBe(3);
    expect(commits).toHaveLength(1);
    expect(commits[0]).toHaveLength(3);
    for (const op of commits[0]) {
      expect(op.data).toEqual({ phone: null, hidden: true, hiddenBy: 'u1', hiddenAt: 'SERVER_TS' });
    }
  });

  it('is idempotent: nothing to do → no commit at all', async () => {
    firestore.getDocs.mockResolvedValueOnce(productDocs([{ hidden: true, phone: null }]));
    expect(await hideAllOwnedProducts('u1')).toBe(0);
    expect(commits).toHaveLength(0);
  });

  it.each([500, 501, 1000])('Spark client sweep handles %i products without exceeding the batch cap', async (n) => {
    firestore.getDocs.mockResolvedValueOnce(productDocs(Array.from({ length: n }, () => ({ hidden: false, phone: '010' }))));
    expect(await hideAllOwnedProducts('u1')).toBe(n);
    expect(commits.reduce((a, c) => a + c.length, 0)).toBe(n);
    expect(Math.max(...commits.map((c) => c.length))).toBeLessThanOrEqual(450);
    expect(commits).toHaveLength(Math.ceil(n / 450));
  });

  it('batches at 450 (Firestore cap is 500)', async () => {
    firestore.getDocs.mockResolvedValueOnce(productDocs(Array.from({ length: 451 }, () => ({ hidden: false }))));
    expect(await hideAllOwnedProducts('u1')).toBe(451);
    expect(commits.map((c) => c.length)).toEqual([450, 1]);
  });
});

describe('deleteMyAccountFreeTier — already-deleted retry path (Guard 0)', () => {
  it('re-runs the product sweep BEFORE removing the Auth user', async () => {
    firestore.getDoc.mockResolvedValueOnce({ exists: () => true, data: () => ({ deletedAt: 1 }) });
    firestore.getDocs.mockResolvedValueOnce(productDocs([{ hidden: false, phone: '010' }]));
    await deleteMyAccountFreeTier('u1');
    expect(events).toEqual(['batch-commit', 'auth-delete']);
  });

  it('keeps the Auth user (throws) when the sweep fails, so a later retry can finish', async () => {
    firestore.getDoc.mockResolvedValueOnce({ exists: () => true, data: () => ({ deletedAt: 1 }) });
    firestore.getDocs.mockRejectedValueOnce(new Error('permission-denied'));
    await expect(deleteMyAccountFreeTier('u1')).rejects.toThrow();
    expect(authMocks.deleteUser).not.toHaveBeenCalled();
  });
});
