// R12 — client side of the paged export: follows the cursor to the end and
// merges into one document; `complete` is only true when the last page arrived.
import { describe, expect, it } from 'vitest';
import {
  collectExportPages, mergeExportPages, EXPORT_ARRAY_KEYS, MAX_EXPORT_PAGES,
  type ExportPageResponse,
} from '../../src/lib/export-merge';

const page = (items: Record<string, unknown[]>, next: ExportPageResponse['next'] = null): ExportPageResponse =>
  ({ schemaVersion: 2, uid: 'u1', exportedAt: '2026-11-28T00:00:00.000Z', items, next, docCount: 0 });

describe('mergeExportPages', () => {
  it('always exposes every array key, profile unwrapped, complete:true', () => {
    const out = mergeExportPages([page({ profile: [{ name: 'A' }] })]);
    expect(out.profile).toEqual({ name: 'A' });
    expect(out.complete).toBe(true);
    expect(out.schemaVersion).toBe(2);
    for (const k of EXPORT_ARRAY_KEYS) expect(out[k]).toEqual([]);
  });

  it('includes comments + product reviews written on OTHER users’ pages (with their parent product)', () => {
    const out = mergeExportPages([page({
      productComments: [{ id: 'c1', parentProductId: 'p9', text: 'hello' }],
      productReviews: [{ id: 'r1', parentProductId: 'p9', rating: 5 }],
    })]);
    expect(out.productComments).toEqual([{ id: 'c1', parentProductId: 'p9', text: 'hello' }]);
    expect(out.productReviews).toEqual([{ id: 'r1', parentProductId: 'p9', rating: 5 }]);
  });

  it('de-duplicates by parent+id, but keeps same id under different parents', () => {
    const out = mergeExportPages([
      page({ verifiedTransactions: [{ id: 't1' }], productComments: [{ id: 'x', parentProductId: 'a' }] }),
      page({ verifiedTransactions: [{ id: 't1' }, { id: 't2' }], productComments: [{ id: 'x', parentProductId: 'b' }] }),
    ]);
    expect(out.verifiedTransactions).toHaveLength(2);
    expect(out.productComments).toHaveLength(2);
  });

  it('refuses an empty page list', () => {
    expect(() => mergeExportPages([])).toThrow();
  });
});

describe('collectExportPages', () => {
  it('follows the cursor until next is null and passes it back verbatim', async () => {
    const seen: Array<unknown> = [];
    const out = await collectExportPages(async (cursor) => {
      seen.push(cursor);
      if (!cursor) return page({ products: [{ id: 'a' }] }, { s: 2, a: 'products/a' });
      if (cursor.s === 2) return page({ products: [{ id: 'b' }] }, { s: 5, a: null });
      return page({ notifications: [{ id: 'n' }] });
    });
    expect(seen).toEqual([undefined, { s: 2, a: 'products/a' }, { s: 5, a: null }]);
    expect(out.products).toHaveLength(2);
    expect(out.notifications).toHaveLength(1);
    expect(out.complete).toBe(true);
  });

  it('rejects (never returns a partial file) when a page fails midway', async () => {
    let n = 0;
    await expect(collectExportPages(async () => {
      if (++n === 3) throw new Error('network');
      return page({}, { s: n, a: null });
    })).rejects.toThrow('network');
  });

  it('stops a server that never finishes', async () => {
    let calls = 0;
    await expect(collectExportPages(async () => { calls++; return page({}, { s: 0, a: 'x/y' }); })).rejects.toThrow();
    expect(calls).toBe(MAX_EXPORT_PAGES);
  });
});
