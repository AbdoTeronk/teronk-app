// R12 — the paged export must be COMPLETE for any account size (the old
// callable refused above 500 docs) and its cursor must be tamper-safe.
import { describe, expect, it } from 'vitest';
import {
  buildExportPage, parseExportCursor,
  type ExportSection, type ExportDoc, type ExportCursor,
} from '../../functions/src/compliance/export-pages';

function listSection(name: string, key: string, n: number, prefix = name): ExportSection {
  const all: ExportDoc[] = Array.from({ length: n }, (_, i) => {
    const id = `d${String(i).padStart(5, '0')}`;
    return { path: `${prefix}/${id}`, value: { id, n: i } };
  });
  return {
    name, key,
    accepts: (p) => p.startsWith(`${prefix}/`),
    async fetch(after, limit) {
      const start = after ? all.findIndex((d) => d.path === after) + 1 : 0;
      return all.slice(start, start + limit);
    },
  };
}

async function drain(sections: ExportSection[], opts = {}) {
  const merged: Record<string, unknown[]> = {};
  let cursor: ExportCursor | null = null;
  let pages = 0;
  for (;;) {
    const page = await buildExportPage(sections, cursor, opts);
    pages++;
    for (const [k, v] of Object.entries(page.items)) (merged[k] ??= []).push(...v);
    if (!page.next) return { merged, pages };
    cursor = page.next;
    if (pages > 1000) throw new Error('runaway');
  }
}

describe('buildExportPage', () => {
  it('exports an account far above the old 500-doc cap, completely and without duplicates', async () => {
    const sections = [listSection('products', 'products', 1234), listSection('notifications', 'notifications', 777)];
    const { merged, pages } = await drain(sections, { maxDocs: 300, batchSize: 100 });
    expect(merged.products).toHaveLength(1234);
    expect(merged.notifications).toHaveLength(777);
    expect(new Set((merged.products as Array<{ id: string }>).map((d) => d.id)).size).toBe(1234);
    expect(pages).toBeGreaterThan(5);
  });

  it('paged result equals the one-shot result (resumable cursor loses nothing)', async () => {
    const mk = () => [listSection('a', 'a', 41), listSection('b', 'b', 0), listSection('c', 'c', 59)];
    const one = await drain(mk(), { maxDocs: 10_000 });
    const paged = await drain(mk(), { maxDocs: 7, batchSize: 3 });
    expect(paged.merged).toEqual(one.merged);
  });

  it('honours the byte budget even when the doc budget is not reached', async () => {
    const big: ExportSection = {
      name: 'big', key: 'big', async fetch(after, limit) {
        const start = after ? Number(after.split('/')[1]) + 1 : 0;
        return Array.from({ length: Math.max(0, Math.min(limit, 50 - start)) }, (_, i) => ({
          path: `big/${start + i}`, value: { id: String(start + i), blob: 'x'.repeat(1000) },
        }));
      },
    };
    const first = await buildExportPage([big], null, { maxDocs: 300, maxBytes: 10_000, batchSize: 5 });
    expect(first.docCount).toBeLessThan(50);
    expect(first.next).not.toBeNull();
    const { merged } = await drain([big], { maxDocs: 300, maxBytes: 10_000, batchSize: 5 });
    expect(merged.big).toHaveLength(50);
  });

  it('merges sections that share a key (buyer + seller transactions)', async () => {
    const { merged } = await drain([listSection('buyer', 'tx', 3, 'tx'), listSection('seller', 'tx', 2, 'tx2')]);
    expect(merged.tx).toHaveLength(5);
  });

  it('rejects a cursor position that does not belong to the section', async () => {
    const sections = [listSection('products', 'products', 5)];
    await expect(buildExportPage(sections, { s: 0, a: 'users/someone-else/devices/x' })).rejects.toThrow(RangeError);
  });

  it('a finished export reports next = null and an empty tail page is harmless', async () => {
    const page = await buildExportPage([listSection('a', 'a', 0)], null);
    expect(page).toEqual({ items: {}, next: null, docCount: 0 });
  });
});

describe('parseExportCursor', () => {
  it('accepts null/undefined and valid cursors', () => {
    expect(parseExportCursor(undefined, 3)).toBeNull();
    expect(parseExportCursor({ s: 2, a: 'x/y' }, 3)).toEqual({ s: 2, a: 'x/y' });
    expect(parseExportCursor({ s: 0 }, 3)).toEqual({ s: 0, a: null });
  });
  it.each([
    'str', 5, { s: -1, a: null }, { s: 1.5, a: null }, { s: 99, a: null },
    { s: 0, a: 7 }, { s: 0, a: '' }, { s: 0, a: 'x'.repeat(2000) },
  ])('rejects %j', (bad) => {
    expect(() => parseExportCursor(bad, 3)).toThrow(RangeError);
  });
});
