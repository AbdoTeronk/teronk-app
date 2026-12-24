// ============================================================
//  Saved searches / price alerts
//  ("بلغني لما حد ينزل قمح بسعر أقل من X")
// ============================================================
//
//  New, additive feature — no existing collection or field is
//  touched. A buyer saves a (query text, category, max price)
//  filter; whenever a NEW product is approved that matches it,
//  the buyer gets an in-app + push notification via the existing
//  notifyUser() primitive (functions/src/config.ts).
//
//  createSavedSearch  — onCall. Validates + writes
//    saved_searches/{id}. Rate-limited (RATE_WINDOWS.savedSearch)
//    and capped at MAX_SAVED_SEARCHES_PER_USER active alerts per
//    user so the matching trigger's fan-out stays bounded.
//
//  deleteSavedSearch  — onCall. Owner-only hard delete.
//
//  matchSavedSearchesOnProductApproved — onDocumentWritten on
//    products/{productId}. Fires the moment a product's
//    moderationStatus TRANSITIONS to 'approved' (covers both
//    auto-approved-on-create and manually-approved-later product
//    docs — see products/create.ts + products/moderation.ts).
//    Reads up to MATCH_SCAN_LIMIT active saved searches (narrowed
//    by category equality when the alert has one, to cut reads),
//    filters the rest (text prefix on nameLower, max-price
//    threshold) in memory, and notifies each matching owner AT
//    MOST ONCE per (savedSearch, product) via an idempotent
//    marker doc — saved_searches/{id}/notified_products/{productId}.
//
//  SCALE NOTE: this is a straightforward v1 — fine for a
//  marketplace with up to a few thousand active saved searches per
//  category. Beyond that, matching should move to the same
//  Algolia index used by searchProducts (Algolia supports rule-
//  based/percolator-style alerting) instead of scanning Firestore
//  docs in the trigger.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, assertString, assertDocId,
  readRateLimit, writeRateLimit, notifyUser, PRODUCT_CATEGORIES, Sentry,
} from '../config.js';

const MAX_SAVED_SEARCHES_PER_USER = 20;
// V58: bounded PAGE size per Firestore read (not a total cap — see
// scanActiveSavedSearches below, which pages through ALL active saved
// searches up to MATCH_SCAN_HARD_CAP instead of silently dropping
// anything past the first N).
const MATCH_SCAN_PAGE_SIZE = 500;
// Absolute safety ceiling across ALL pages for one product-approval
// event, so a runaway saved-searches collection can't turn a single
// Firestore write into an unbounded read fan-out. If this is ever hit,
// it's logged + Sentry-captured LOUDLY (unlike the old silent .limit())
// as a signal that it's time to migrate to Algolia (see SCALE NOTE above).
const MATCH_SCAN_HARD_CAP = 5000;

/**
 * V58 — pages through every document matching `query` in batches of
 * MATCH_SCAN_PAGE_SIZE (ordered + cursored by document ID, so no extra
 * composite index is needed beyond what the equality filters already
 * require), up to MATCH_SCAN_HARD_CAP documents total. Replaces the
 * previous single `.limit(500)` read, which silently dropped every
 * active saved search past the 500th with no error and no log line —
 * those buyers simply stopped receiving alerts, forever, invisibly.
 */
async function* scanActiveSavedSearches(
  query: FirebaseFirestore.Query,
): AsyncGenerator<FirebaseFirestore.QueryDocumentSnapshot> {
  let scanned = 0;
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  while (scanned < MATCH_SCAN_HARD_CAP) {
    const remaining = MATCH_SCAN_HARD_CAP - scanned;
    let page = query.orderBy(FirebaseFirestore.FieldPath.documentId()).limit(Math.min(MATCH_SCAN_PAGE_SIZE, remaining));
    if (cursor) page = page.startAfter(cursor);
    const snap = await page.get();
    if (snap.empty) return;
    for (const doc of snap.docs) yield doc;
    scanned += snap.docs.length;
    cursor = snap.docs[snap.docs.length - 1];
    if (snap.docs.length < MATCH_SCAN_PAGE_SIZE) return; // last page
  }
}

export const createSavedSearch = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;

  const q = assertString(req.data?.query, 'query', 100);
  const category = assertString(req.data?.category, 'category', 40);
  if (category && !PRODUCT_CATEGORIES.has(category)) {
    throw new HttpsError('invalid-argument', 'تصنيف غير صالح');
  }
  const maxPriceRaw = req.data?.maxPrice;
  const maxPrice = maxPriceRaw === null || maxPriceRaw === undefined
    ? null
    : Number(maxPriceRaw);
  if (maxPrice !== null && (!Number.isFinite(maxPrice) || maxPrice < 0 || maxPrice > 10_000_000)) {
    throw new HttpsError('invalid-argument', 'الحد الأقصى للسعر غير صالح');
  }
  if (!q && !category && maxPrice === null) {
    throw new HttpsError('invalid-argument', 'أضف كلمة بحث أو تصنيف أو سعر على الأقل');
  }

  const savedSearchesRef = db.collection('saved_searches');
  const id = await db.runTransaction(async (tx) => {
    const rateState = await readRateLimit(tx, uid, 'savedSearch');
    const existingSnap = await tx.get(
      savedSearchesRef.where('uid', '==', uid).where('active', '==', true).limit(MAX_SAVED_SEARCHES_PER_USER),
    );
    if (existingSnap.size >= MAX_SAVED_SEARCHES_PER_USER) {
      throw new HttpsError(
        'resource-exhausted',
        `أقصى عدد تنبيهات محفوظة هو ${MAX_SAVED_SEARCHES_PER_USER} — احذف تنبيه قديم عشان تضيف جديد`,
      );
    }
    writeRateLimit(tx, rateState);
    const ref = savedSearchesRef.doc();
    tx.create(ref, {
      uid,
      query: q || null,
      queryLower: q ? q.toLowerCase() : null,
      category: category || null,
      maxPrice,
      active: true,
      createdAt: FieldValue.serverTimestamp(),
    });
    return ref.id;
  });

  return { id };
});

export const deleteSavedSearch = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const id = assertDocId(req.data?.id, 'id', 128, true)!;
  const ref = db.collection('saved_searches').doc(id);
  const snap = await ref.get();
  if (!snap.exists) return { deleted: false };
  if (snap.data()?.uid !== req.auth.uid) {
    // Same response shape whether it's someone else's doc or already
    // gone — don't leak existence of other users' saved searches.
    throw new HttpsError('permission-denied', 'غير مسموح');
  }
  await ref.delete();
  return { deleted: true };
});

/**
 * Fires on EVERY write to a product doc, but only does work the moment
 * moderationStatus transitions INTO 'approved' — i.e. exactly the point
 * the listing becomes publicly visible (create.ts auto-approves clean
 * listings immediately; moderation.ts approves flagged ones later —
 * this trigger covers both paths identically).
 */
export const matchSavedSearchesOnProductApproved = onDocumentWritten('products/{productId}', async (event) => {
  const before = event.data?.before.exists ? event.data.before.data() : null;
  const after = event.data?.after.exists ? event.data.after.data() : null;
  if (!after) return; // deleted — nothing to match
  if (after.moderationStatus !== 'approved') return;
  if (before?.moderationStatus === 'approved') return; // already handled on a prior write

  const productId = event.params.productId;
  const nameLower: string = typeof after.nameLower === 'string' ? after.nameLower : '';
  const category: string = typeof after.category === 'string' ? after.category : '';
  const price: number | null = typeof after.price === 'number' ? after.price : null;
  const ownerId: string = typeof after.ownerId === 'string' ? after.ownerId : '';
  const title: string = typeof after.title === 'string' ? after.title : (typeof after.titleEn === 'string' ? after.titleEn : '');

  try {
    // Narrow with a category filter server-side when possible (cuts reads);
    // category-less alerts (text/price-only) still require a broader scan.
    // V58: paginated (not a single .limit()) — see scanActiveSavedSearches.
    const base = db.collection('saved_searches').where('active', '==', true);
    const baseQueries = category
      ? [base.where('category', '==', category), base.where('category', '==', null)]
      : [base];

    const seen = new Set<string>();
    const matches: Array<{ id: string; uid: string }> = [];
    let totalScanned = 0;

    for (const q of baseQueries) {
      for await (const doc of scanActiveSavedSearches(q)) {
        totalScanned++;
        if (seen.has(doc.id)) continue;
        seen.add(doc.id);
        const data = doc.data();
        if (data.uid === ownerId) continue; // don't notify sellers about their own listing
        if (data.category && data.category !== category) continue;
        if (data.queryLower && !(nameLower && nameLower.includes(String(data.queryLower)))) continue;
        if (typeof data.maxPrice === 'number' && (price === null || price > data.maxPrice)) continue;
        matches.push({ id: doc.id, uid: data.uid });
      }
    }

    if (totalScanned >= MATCH_SCAN_HARD_CAP) {
      // V58: this used to be silent (a plain .limit(500) that just
      // stopped returning docs, with no signal to anyone). Any alerts
      // past the cap were NEVER matched, forever, with zero visibility.
      // Now it's loud: this fires the moment the active saved-searches
      // collection has genuinely outgrown a Firestore scan-per-write
      // model, which is the documented trigger to migrate matching to
      // the Algolia index (see SCALE NOTE at the top of this file).
      logger.error('matchSavedSearchesOnProductApproved: hit MATCH_SCAN_HARD_CAP — some active saved searches were NOT evaluated for this product. Time to migrate to Algolia-based matching.', {
        productId, totalScanned, cap: MATCH_SCAN_HARD_CAP,
      });
      Sentry.captureMessage('matchSavedSearchesOnProductApproved hit MATCH_SCAN_HARD_CAP', {
        level: 'error', tags: { function: 'matchSavedSearchesOnProductApproved' }, extra: { productId, totalScanned },
      });
    }

    for (const m of matches) {
      // Idempotency marker — one notification per (savedSearch, product)
      // ever, even if this trigger somehow re-runs for the same event.
      const markerRef = db.collection('saved_searches').doc(m.id).collection('notified_products').doc(productId);
      const created = await db.runTransaction(async (tx) => {
        const existing = await tx.get(markerRef);
        if (existing.exists) return false;
        tx.create(markerRef, { productId, notifiedAt: FieldValue.serverTimestamp() });
        return true;
      });
      if (!created) continue;

      await notifyUser({
        uid: m.uid,
        type: 'saved_search_match',
        titleAr: 'إعلان جديد يطابق بحثك المحفوظ',
        titleEn: 'A new listing matches your saved search',
        bodyAr: title ? `في إعلان جديد: ${title}` : 'في إعلان جديد يطابق التنبيه اللي عملته',
        bodyEn: title ? `New listing: ${title}` : 'A new listing matches your saved alert',
        targetTab: 'products',
        targetProductId: productId,
      });
    }
  } catch (err) {
    // Non-fatal — a missed alert is far better than blocking the product
    // write path. Logged + reported so it can be investigated.
    logger.error('matchSavedSearchesOnProductApproved failed', { productId, err });
    Sentry.captureException(err);
  }
});
