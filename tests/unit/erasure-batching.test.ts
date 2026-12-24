// ============================================================
//  tests/unit/erasure-batching.test.ts
// ============================================================
//  V70.2 R11 — commitInChunks(): the fail-closed batch writer used by
//  the Blaze account-deletion flow. Covers the Firestore 500-write cap
//  boundaries (500 / 501 / 1000 products or notifications), retry with
//  a fresh batch, and — most importantly — that a permanently failing
//  chunk REJECTS instead of being swallowed (the old code logged the
//  error and went on to delete the Auth account).
// ============================================================
import { describe, expect, it } from 'vitest';
import { commitInChunks, ERASURE_BATCH_SIZE } from '../../functions/src/compliance/erasure';

class FakeBatch {
  ops = 0;
  constructor(private readonly onCommit: (n: number) => Promise<void>) {}
  op(): void { this.ops += 1; }
  async commit(): Promise<void> { await this.onCommit(this.ops); }
}

function makeDb(opts: { failCommits?: Set<number>; alwaysFail?: boolean } = {}) {
  const committed: number[] = [];
  let commitCalls = 0;
  let batchesCreated = 0;
  const db = {
    batch: () => {
      batchesCreated += 1;
      return new FakeBatch(async (n) => {
        commitCalls += 1;
        if (opts.alwaysFail || opts.failCommits?.has(commitCalls)) throw new Error(`commit #${commitCalls} failed`);
        committed.push(n);
      });
    },
  };
  return { db, committed, get commitCalls() { return commitCalls; }, get batchesCreated() { return batchesCreated; } };
}
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i }));
const noSleep = async (): Promise<void> => undefined;

describe('commitInChunks — Firestore 500-write cap boundaries', () => {
  it.each([0, 1, 449, 450, 451, 500, 501, 900, 1000])('writes every item exactly once for %i docs, never >450 per batch', async (n) => {
    const h = makeDb();
    const written = await commitInChunks(h.db, items(n), (b: FakeBatch) => b.op(), { sleep: noSleep });
    expect(written).toBe(n);
    expect(h.committed.reduce((a, b) => a + b, 0)).toBe(n);
    expect(Math.max(0, ...h.committed)).toBeLessThanOrEqual(ERASURE_BATCH_SIZE);
    expect(h.committed.length).toBe(Math.ceil(n / ERASURE_BATCH_SIZE));
  });

  it('501 docs → two batches (450 + 51), not one oversized batch', async () => {
    const h = makeDb();
    await commitInChunks(h.db, items(501), (b: FakeBatch) => b.op(), { sleep: noSleep });
    expect(h.committed).toEqual([450, 51]);
  });

  it('clamps an oversized chunkSize to the Firestore hard cap of 500', async () => {
    const h = makeDb();
    await commitInChunks(h.db, items(1000), (b: FakeBatch) => b.op(), { chunkSize: 10_000, sleep: noSleep });
    expect(Math.max(...h.committed)).toBe(500);
  });
});

describe('commitInChunks — fail closed', () => {
  it('retries a transient failure with a FRESH batch and then succeeds', async () => {
    const h = makeDb({ failCommits: new Set([1]) });
    const written = await commitInChunks(h.db, items(10), (b: FakeBatch) => b.op(), { sleep: noSleep });
    expect(written).toBe(10);
    expect(h.commitCalls).toBe(2);
    expect(h.batchesCreated).toBe(2); // a failed batch object is never reused
    expect(h.committed).toEqual([10]); // the retry re-applied all 10 ops to the new batch
  });

  it('REJECTS when a chunk keeps failing (never swallowed) — so the caller aborts before auth.deleteUser', async () => {
    const h = makeDb({ alwaysFail: true });
    await expect(commitInChunks(h.db, items(10), (b: FakeBatch) => b.op(), { attempts: 3, sleep: noSleep }))
      .rejects.toThrow(/commit #3 failed/);
    expect(h.commitCalls).toBe(3);
  });

  it('stops at the failing chunk: later chunks are not attempted; earlier ones stay committed', async () => {
    // chunk 1 (450) ok on commit #1; chunk 2 fails on commits #2,#3,#4
    const h = makeDb({ failCommits: new Set([2, 3, 4]) });
    await expect(commitInChunks(h.db, items(1000), (b: FakeBatch) => b.op(), { attempts: 3, sleep: noSleep }))
      .rejects.toThrow();
    expect(h.committed).toEqual([450]);
  });

  it('a later full re-run (resume) completes the remaining work', async () => {
    const h = makeDb();
    expect(await commitInChunks(h.db, items(1000), (b: FakeBatch) => b.op(), { sleep: noSleep })).toBe(1000);
  });
});
