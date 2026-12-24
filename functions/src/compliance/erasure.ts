// ============================================================
//  erasure.ts — fail-closed, resumable batched writes for GDPR erasure
// ============================================================
//  V70.2 R11. The account-deletion flow used to (a) put EVERY doc of a
//  kind into ONE writeBatch (Firestore caps a batch at 500 writes, so
//  accounts with 500+ notifications/products silently failed) and
//  (b) `.catch()` + log each failing step and carry on — so an
//  identity-erasure step could fail while the Auth account was still
//  deleted afterwards, leaving the person's name/avatar/phone behind
//  with no way left to find or fix it.
//
//  commitInChunks():
//    • splits work into chunks of ≤ 450 (hard cap 500),
//    • retries each chunk a few times with a FRESH batch (a failed
//      batch object must not be re-used),
//    • and THROWS if a chunk still fails. Callers must NOT catch it —
//      the deletion aborts before auth.deleteUser(), and a later retry
//      re-runs every (idempotent) step until it all succeeds.
//
//  Pure: depends only on a `{ batch() }` shape, so the unit suite can
//  exercise it with a fake — no Admin SDK, no emulator.
// ============================================================

export const ERASURE_BATCH_SIZE = 450;
const FIRESTORE_BATCH_HARD_CAP = 500;

export interface WriteBatchLike {
  commit(): Promise<unknown>;
}
export interface BatchFactory<B extends WriteBatchLike> {
  batch(): B;
}
export interface ChunkOptions {
  /** Items per batch. Clamped to [1, 500]. Default 450. */
  chunkSize?: number;
  /** Commit attempts per chunk (≥1). Default 3. */
  attempts?: number;
  /** Injectable for tests. Default: real setTimeout back-off. */
  sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Apply `apply(batch, item)` to every item in chunked, retried batches.
 * Resolves with the number of items written; rejects on the first chunk
 * that still fails after all attempts (earlier chunks stay committed —
 * every erasure step is idempotent, so re-running is safe).
 */
export async function commitInChunks<T, B extends WriteBatchLike>(
  db: BatchFactory<B>,
  items: readonly T[],
  apply: (batch: B, item: T) => void,
  opts: ChunkOptions = {},
): Promise<number> {
  const size = Math.max(1, Math.min(opts.chunkSize ?? ERASURE_BATCH_SIZE, FIRESTORE_BATCH_HARD_CAP));
  const attempts = Math.max(1, opts.attempts ?? 3);
  const sleep = opts.sleep ?? realSleep;
  let written = 0;
  for (let i = 0; i < items.length; i += size) {
    const chunk = items.slice(i, i + size);
    let committed = false;
    let lastErr: unknown;
    for (let attempt = 1; attempt <= attempts && !committed; attempt++) {
      const batch = db.batch();
      for (const item of chunk) apply(batch, item);
      try {
        await batch.commit();
        committed = true;
      } catch (err) {
        lastErr = err;
        if (attempt < attempts) await sleep(200 * attempt);
      }
    }
    if (!committed) throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    written += chunk.length;
  }
  return written;
}
