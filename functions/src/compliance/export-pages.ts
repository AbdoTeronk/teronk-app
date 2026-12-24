// ============================================================
//  export-pages.ts — paged, COMPLETE data-portability export (R12)
// ============================================================
//  GDPR Art. 20 asks for the user's data, all of it. The old exportMyData
//  loaded everything into one response and refused (`failed-precondition`)
//  above 500 documents — so exactly the heaviest users could not exercise
//  the right, while the policy promised it to everyone.
//
//  The export is now served in PAGES. Each call returns a bounded slice
//  (≤ maxDocs documents / ≈ maxBytes of JSON) plus an opaque cursor; the
//  client keeps calling until `next` is null and merges the pages. There
//  is no account size that cannot be exported.
//
//  This module is PURE (no firebase imports): section readers are
//  injected, so the unit suite drives it with fakes and no emulator.
// ============================================================

export interface ExportDoc {
  /** Full Firestore document path — the cursor position. */
  path: string;
  /** Output object (already contains `id` and any parent ids). */
  value: Record<string, unknown>;
}

export interface ExportSection {
  /** Stable name — also the cursor index owner. */
  name: string;
  /** Key in the merged export. Several sections may share one key. */
  key: string;
  /** Optional: true when a cursor path legitimately belongs to this section. */
  accepts?(path: string): boolean;
  /** Read up to `limit` docs strictly after `afterPath` (null = from start), ordered by path. */
  fetch(afterPath: string | null, limit: number): Promise<ExportDoc[]>;
}

export interface ExportCursor {
  /** Section index. */
  s: number;
  /** Last returned doc path inside that section, or null. */
  a: string | null;
}

export interface ExportPage {
  items: Record<string, unknown[]>;
  next: ExportCursor | null;
  /** Documents in THIS page (server-computed). */
  docCount: number;
}

export interface ExportPageOptions {
  maxDocs?: number;
  maxBytes?: number;
  batchSize?: number;
}

export const EXPORT_MAX_DOCS_PER_PAGE = 300;
/** Callable responses are capped at 10 MB; stay well under it (one doc ≤ 1 MB). */
export const EXPORT_MAX_BYTES_PER_PAGE = 4 * 1024 * 1024;
const EXPORT_BATCH = 100;
const MAX_CURSOR_PATH = 1500;

/** Returns a validated cursor, `null` for "start", or throws a RangeError. */
export function parseExportCursor(raw: unknown, sectionCount: number): ExportCursor | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object') throw new RangeError('bad cursor');
  const { s, a } = raw as { s?: unknown; a?: unknown };
  if (typeof s !== 'number' || !Number.isInteger(s) || s < 0 || s > sectionCount) throw new RangeError('bad cursor section');
  if (a !== null && a !== undefined && (typeof a !== 'string' || a.length === 0 || a.length > MAX_CURSOR_PATH)) {
    throw new RangeError('bad cursor position');
  }
  return { s, a: typeof a === 'string' ? a : null };
}

function sizeOf(value: unknown): number {
  try { return JSON.stringify(value).length; } catch { return 1024; }
}

export async function buildExportPage(
  sections: readonly ExportSection[],
  cursor: ExportCursor | null,
  opts: ExportPageOptions = {},
): Promise<ExportPage> {
  const maxDocs = Math.max(1, opts.maxDocs ?? EXPORT_MAX_DOCS_PER_PAGE);
  const maxBytes = Math.max(1, opts.maxBytes ?? EXPORT_MAX_BYTES_PER_PAGE);
  const batchSize = Math.max(1, opts.batchSize ?? EXPORT_BATCH);

  const items: Record<string, unknown[]> = {};
  let s = cursor?.s ?? 0;
  let after: string | null = cursor?.a ?? null;
  let docCount = 0;
  let bytes = 0;

  while (s < sections.length) {
    const section = sections[s]!;
    if (after !== null && section.accepts && !section.accepts(after)) {
      throw new RangeError('cursor position does not belong to this section');
    }
    for (;;) {
      if (docCount >= maxDocs || bytes >= maxBytes) {
        // Budget spent — hand back the exact position to resume from.
        return { items, next: { s, a: after }, docCount };
      }
      const limit = Math.min(batchSize, maxDocs - docCount);
      const batch = await section.fetch(after, limit);
      for (const doc of batch) {
        (items[section.key] ??= []).push(doc.value);
        docCount++;
        bytes += sizeOf(doc.value);
        after = doc.path;
      }
      if (batch.length < limit) break; // section exhausted
    }
    s++;
    after = null;
  }
  return { items, next: null, docCount };
}
