// ============================================================
//  export-merge.ts — client side of the paged data export (R12)
// ============================================================
//  The server (functions/src/compliance/export-pages.ts) serves the
//  GDPR Art. 20 export in bounded pages. This pure module follows the
//  cursor until the server says there is nothing left and merges the
//  pages into ONE document with the same shape the user always got —
//  plus `schemaVersion: 2` and `complete: true`. `complete` is only set
//  when the final page (next === null) was actually received, so a
//  truncated download can never be mistaken for a full export.
// ============================================================

export interface ExportCursor { s: number; a: string | null }

export interface ExportPageResponse {
  schemaVersion: number;
  uid: string;
  exportedAt: string;
  items: Record<string, unknown[]>;
  next: ExportCursor | null;
  docCount: number;
}

/** Hard stop against a misbehaving server looping forever (300 docs/page → 150k docs). */
export const MAX_EXPORT_PAGES = 500;

/** Keys that are always present in the merged export (empty array when the user has none). */
export const EXPORT_ARRAY_KEYS = [
  'devices',
  'products',
  'communityQuestions',
  'communityAnswers',
  'productComments',
  'productReviews',
  'vendorVerifications',
  'vendorReviews',
  'verifiedTransactions',
  'promotionRequests',
  'reports',
  'notifications',
] as const;

function identity(item: unknown): string | null {
  if (typeof item !== 'object' || item === null) return null;
  const o = item as Record<string, unknown>;
  if (typeof o.id !== 'string') return null;
  const parent = (typeof o.parentProductId === 'string' && o.parentProductId)
    || (typeof o.parentQuestionId === 'string' && o.parentQuestionId)
    || '';
  return `${parent}/${o.id}`;
}

export function mergeExportPages(pages: readonly ExportPageResponse[]): Record<string, unknown> {
  if (pages.length === 0) throw new Error('empty export');
  const first = pages[0]!;
  const merged: Record<string, unknown[]> = {};
  const seen: Record<string, Set<string>> = {};
  for (const page of pages) {
    for (const [key, list] of Object.entries(page.items ?? {})) {
      const bucket = (merged[key] ??= []);
      const ids = (seen[key] ??= new Set());
      for (const item of list) {
        const id = identity(item);
        if (id !== null) {
          if (ids.has(id)) continue; // same doc seen twice (buyer==seller, or a re-requested page)
          ids.add(id);
        }
        bucket.push(item);
      }
    }
  }
  const out: Record<string, unknown> = {
    exportedAt: first.exportedAt,
    uid: first.uid,
    schemaVersion: 2,
    complete: true,
    profile: merged.profile?.[0] ?? null,
  };
  for (const key of EXPORT_ARRAY_KEYS) out[key] = merged[key] ?? [];
  return out;
}

/**
 * Follow the server cursor until it ends. `fetchPage` performs one callable
 * request. Throws if the server never finishes within MAX_EXPORT_PAGES.
 */
export async function collectExportPages(
  fetchPage: (cursor: ExportCursor | undefined) => Promise<ExportPageResponse>,
): Promise<Record<string, unknown>> {
  const pages: ExportPageResponse[] = [];
  let cursor: ExportCursor | undefined;
  for (let i = 0; i < MAX_EXPORT_PAGES; i++) {
    const page = await fetchPage(cursor);
    pages.push(page);
    if (!page.next) return mergeExportPages(pages);
    cursor = page.next;
  }
  throw new Error('تعذّر إكمال التصدير: عدد الصفحات تجاوز الحد المسموح');
}
