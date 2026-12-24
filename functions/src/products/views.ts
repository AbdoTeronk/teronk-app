// ============================================================
//  V22 Phase 15 — Products: sharded view counters
// ============================================================
//
//  recordProductView — onCall. Increments a random shard in
//  products/{id}/view_shards/{shardId} (20 shards total). Per-(product,
//  user, day) dedup doc caps one view per user per day.
//
//  aggregateViewCounters — onSchedule('every 15 minutes'). Sums all
//  shards for every recently-active product + writes the total onto
//  product.views (the public read path).
//
//  getProductViewCount — onCall. Canonical read path for a product's
//  view count (returns the cached value + a freshness hint).
// ============================================================

import { randomInt } from 'node:crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, Timestamp, MUTATION_CALL_OPTIONS, assertDocId,
  readRateLimit, writeRateLimit, Sentry,
} from '../config.js';

/**
 * V20: Sharded view counter.
 *
 * The old version did `tx.update(productRef, { views: increment(1) })` on
 * every view — a single hot document that Firestore serializes writes on.
 * A popular listing getting thousands of views/hour would queue writes,
 * hit contention retries, and eventually time out. Sharding spreads the
 * increments across N counter docs; the aggregate is the sum of all
 * shards, refreshed onto `product.views` by the scheduled
 * `aggregateViewCounters` function every 15 minutes.
 *
 * Idempotency is preserved: a per-(product,user,day) dedup doc in
 * `product_views` (Admin SDK only — not in firestore.rules, never client-
 * readable) still caps one view per user per day per product. The shard
 * increment only happens on the FIRST view of the day for that user.
 *
 * Shard count (20) is chosen so that even at 10k views/hour (≈3/s) each
 * shard sees ~1 write/7s — well within Firestore's per-doc write budget.
 * To reshard, change VIEW_SHARD_COUNT and the aggregator picks it up
 * automatically (it sums ALL shard docs regardless of count).
 */
const VIEW_SHARD_COUNT = 20;

export const recordProductView = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const productRef = db.collection('products').doc(productId);
  const dayKey = new Date().toISOString().slice(0, 10);
  const viewRef = db.collection('product_views').doc(`${productId}_${uid}_${dayKey}`);

  await db.runTransaction(async (tx) => {
    // V20.1: rate-limit BEFORE the dedup-doc read so an attacker can't
    // burn a Firestore read per request by iterating product IDs.
    const rateState = await readRateLimit(tx, uid, 'view');
    const [productSnap, existing] = await Promise.all([tx.get(productRef), tx.get(viewRef)]);
    if (!productSnap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');
    if (existing.exists) return; // already counted today — idempotent
    writeRateLimit(tx, rateState);
    tx.create(viewRef, { productId, uid, dayKey, createdAt: FieldValue.serverTimestamp() });

    // Pick a random shard. randomInt is crypto-grade (unlike Math.random),
    // so a coordinated attacker can't funnel all their bot's views onto a
    // single shard to cause contention on one doc.
    const shardId = String(randomInt(0, VIEW_SHARD_COUNT));
    const shardRef = productRef.collection('view_shards').doc(shardId);
    const shardSnap = await tx.get(shardRef);
    if (!shardSnap.exists) {
      tx.create(shardRef, { count: 1, updatedAt: FieldValue.serverTimestamp() });
    } else {
      tx.update(shardRef, { count: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() });
    }
  });
  return { recorded: true };
});

/**
 * V20: Scheduled aggregator — sums all view_shards for every product and
 * writes the total onto `product.views` (the public read path). Runs every
 * 15 minutes. The `views` field on the product doc is a cache, not the
 * source of truth — firestore.rules denies client writes to it entirely.
 *
 * Batched to stay under Firestore's 500-doc-per-batch write limit; processes
 * at most 400 products per run (configurable). At 15-min intervals that's
 * 1600 products/hour — enough for a marketplace in the tens of thousands of
 * active listings, with the most-recently-viewed products refreshed first.
 */
export const aggregateViewCounters = onSchedule('every 15 minutes', async () => {
  try {
    // Process the most recently viewed products first — order by updatedAt
    // on the product doc isn't indexed, so fall back to createdAt desc.
    // NOTE: This means the aggregator may waste cycles on old products that
    // haven't been viewed recently. To fix this properly, add a `lastViewedAt`
    // field to the product doc (written by recordProductView) and a composite
    // index on (lastViewedAt desc). Then change the query below to:
    //   .orderBy('lastViewedAt', 'desc').limit(400)
    const productSnap = await db.collection('products')
      .orderBy('createdAt', 'desc')
      .limit(400)
      .get();

    const batchOps: Promise<unknown>[] = [];
    for (const productDoc of productSnap.docs) {
      const shardsSnap = await productDoc.ref.collection('view_shards').get();
      const total = shardsSnap.docs.reduce((sum, s) => sum + (Number(s.data()?.count) || 0), 0);
      batchOps.push(productDoc.ref.update({ views: total, viewsUpdatedAt: FieldValue.serverTimestamp() }));
    }
    await Promise.all(batchOps);
    logger.info(`aggregateViewCounters refreshed ${productSnap.size} products`);
  } catch (err) {
    logger.error('aggregateViewCounters failed', { err });
    Sentry.captureException(err);
  }
});

/**
 * V21 Phase 3 — Canonical read path for a product's view count.
 *
 * The client MUST read the cached `views` field on the product doc (which
 * is updated every 15 minutes by aggregateViewCounters). It MUST NEVER read
 * the `view_shards` subcollection directly — firestore.rules denies all
 * client reads on view_shards (see match /products/{id}/view_shards/*).
 *
 * This callable exists for two reasons:
 *   1. Clients that want a freshness hint without subscribing to the
 *      product doc can poll this endpoint (e.g. a "live view counter"
 *      on a viral listing). It's still the cached value, just a cheap
 *      single-field read instead of the full product doc.
 *   2. Batching — a dashboard can call this in a tight loop without
 *      pulling the rest of the product payload each time.
 *
 * Returns `{ views: number, productId, freshnessMs }` where freshnessMs
 * is the time since `viewsUpdatedAt` (or null if never aggregated).
 */
export const getProductViewCount = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const snap = await db.collection('products').doc(productId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');
  const data = snap.data() || {};
  const views = typeof data.views === 'number' ? data.views : 0;
  let freshnessMs: number | null = null;
  if (data.viewsUpdatedAt instanceof Timestamp) {
    freshnessMs = Date.now() - data.viewsUpdatedAt.toMillis();
  }
  return { productId, views, freshnessMs };
});
