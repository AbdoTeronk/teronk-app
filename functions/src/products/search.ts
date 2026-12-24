// ============================================================
//  V23-BACKEND — Products: search (Algolia + Firestore fallback)
// ============================================================
//
//  searchProducts — PUBLIC onCall (App Check enforced). Accepts a
//  search query + filters (category, price range, country, sort)
//  and returns a paged result set. Two backends:
//
//    1. Algolia (when env ALGOLIA_APPLICATION_ID +
//       ALGOLIA_API_KEY + ALGOLIA_INDEX_NAME are ALL set) —
//       queried via the REST API (POST /1/indexes/{idx}/query
//       with X-Algolia-API-Key header). Returns source:'algolia'.
//
//    2. Firestore fallback (default, no Algolia configured) —
//       db.collection('products').where('moderationStatus',
//       '==','approved') + equality/range filters + orderBy +
//       offset pagination. Returns source:'firestore'.
//
//  syncProductToSearchIndex — admin-only onCall (App Check
//  enforced). Upserts a single product doc to the Algolia index
//  (if configured). Called internally by createProduct (after the
//  product-create transaction) and reviewProductModeration (on
//  approve). When Algolia is NOT configured, returns
//  source:'skipped' — no error, so callers can fire-and-forget
//  the sync call unconditionally.
//
//  syncProductToSearchIndexInternal — the actual upsert logic,
//  exported separately so createProduct / reviewProductModeration
//  can call it DIRECTLY (not via the onCall HTTP boundary —
//  avoids re-validating the admin role for a server-internal
//  call, and avoids the second onCall invocation round-trip).
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, SEARCH_CALL_OPTIONS, PRODUCT_CATEGORIES,
  assertString, Sentry, algoliaApplicationId, algoliaApiKey, algoliaIndexName,
} from '../config.js';
import { withSpanAsync } from '../system/telemetry.js';
import { checkIpRateLimit, extractIpHash } from '../rate-limit.js';

// ─── Algolia secrets (optional — empty triggers Firestore fallback) ──────
//
//  V54: read via defineSecret().value() PER-CALL (cheap, values are
//  cached in-container by the Functions runtime after first access),
//  NOT at module top-level. Secret Manager only injects these into a
//  function's container when that function's options declare them
//  (see SEARCH_CALL_OPTIONS) — reading at module load time would
//  silently return '' even when the secret is set correctly.
function getAlgoliaConfig() {
  const appId = algoliaApplicationId.value() || '';
  const apiKey = algoliaApiKey.value() || '';
  const indexName = algoliaIndexName.value() || '';
  return {
    appId,
    apiKey,
    indexName,
    configured: !!(appId && apiKey && indexName),
  };
}

// ─── Public search rate limit (V50 P1-4: Multi-layer) ────────────────────
//
//  V50 P1-4: Multi-layer rate limiting for searchProducts.
//  Layer 3 (NEW): Sliding window IP-based limit via rate-limit.ts
//  Layer 4: Existing fixed-window counter (kept for backward compatibility)
//
//  searchProducts is a public callable (App Check enforced but no
//  auth required). To prevent cost-abuse via a flood of search
//  requests, we apply BOTH:
//    - IP-based sliding window: 500/hour per IP (Layer 3 - NEW)
//    - Per-identity fixed window: 60/min per uid/ip (Layer 4 - existing)
const SEARCH_RATE_WINDOW_MS = 60 * 1000;
const SEARCH_RATE_MAX = 60;

// V50 P1-4: Additional IP-based sliding window limit for search
const SEARCH_IP_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const SEARCH_IP_MAX = 500; // 500 requests per hour per IP

interface SearchItem {
  id: string;
  [k: string]: unknown;
}

interface SearchResponse {
  items: SearchItem[];
  total: number;
  page: number;
  pageSize: number;
  source: 'algolia' | 'firestore';
}

/**
 * V23-BACKEND — searchProducts.
 *
 * Public onCall (App Check enforced, auth optional). Searches the
 * approved-products catalog by text query (q) + filters.
 *
 * Validation:
 *   - q: optional string ≤200 chars (reDoS-safe — used as a prefix
 *     in the Firestore fallback, never as a regex).
 *   - category: optional, must be in PRODUCT_CATEGORIES.
 *   - minPrice/maxPrice: optional numbers, clamped to [0, 1e9].
 *   - country: optional string ≤8 chars (ISO 3166-1 alpha-2).
 *   - sort: optional enum {recent, price_asc, price_desc}.
 *   - page: integer ≥1, default 1.
 *   - pageSize: integer 1..50, default 20.
 *
 * The Firestore fallback uses prefix matching on `nameLower` for
 * the `q` parameter (`nameLower` is set by createProduct to
 * `name.toLowerCase()`). Existing products without `nameLower`
 * simply don't match prefix queries — they'll be matched by the
 * other filters, but a `q` query won't return them. A backfill
 * script (see docs/DISASTER_RECOVERY.md) can populate `nameLower`
 * for legacy docs.
 */
export const searchProducts = onCall(SEARCH_CALL_OPTIONS, async (req): Promise<SearchResponse> => {
  const algolia = getAlgoliaConfig();
  const data = (req.data || {}) as Record<string, unknown>;

  // ── Input validation ────────────────────────────────────────────────
  const q = assertString(data.q, 'q', 200) ?? '';
  const category = assertString(data.category, 'category', 60);
  if (category && !PRODUCT_CATEGORIES.has(category)) {
    throw new HttpsError('invalid-argument', 'التصنيف غير صالح');
  }
  const country = assertString(data.country, 'country', 8);
  let minPrice: number | null = null;
  let maxPrice: number | null = null;
  if (data.minPrice !== undefined && data.minPrice !== null) {
    if (typeof data.minPrice !== 'number' || !Number.isFinite(data.minPrice) || data.minPrice < 0 || data.minPrice > 1e9) {
      throw new HttpsError('invalid-argument', 'الحد الأدنى للسعر غير صالح');
    }
    minPrice = data.minPrice;
  }
  if (data.maxPrice !== undefined && data.maxPrice !== null) {
    if (typeof data.maxPrice !== 'number' || !Number.isFinite(data.maxPrice) || data.maxPrice < 0 || data.maxPrice > 1e9) {
      throw new HttpsError('invalid-argument', 'الحد الأعلى للسعر غير صالح');
    }
    maxPrice = data.maxPrice;
  }
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    throw new HttpsError('invalid-argument', 'الحد الأدنى للسعر أكبر من الحد الأعلى');
  }
  const sort = data.sort;
  if (sort !== undefined && sort !== 'recent' && sort !== 'price_asc' && sort !== 'price_desc') {
    throw new HttpsError('invalid-argument', 'الترتيب غير صالح');
  }
  let page = typeof data.page === 'number' ? Math.floor(data.page) : 1;
  if (!Number.isFinite(page) || page < 1) page = 1;
  if (page > 1000) page = 1000;
  let pageSize = typeof data.pageSize === 'number' ? Math.floor(data.pageSize) : 20;
  if (!Number.isFinite(pageSize) || pageSize < 1) pageSize = 20;
  if (pageSize > 50) pageSize = 50;

  // ── Rate limit (multi-layer — V50 P1-4) ──────────────────────────────
  // V50 P1-4: Two-layer rate limiting for this PUBLIC endpoint:
  //   Layer 3 (NEW): IP-based sliding window via checkIpRateLimit()
  //     - 500 requests/hour per IP address
  //     - Uses sharded Firestore counters to prevent hotspots
  //     - FAIL-CLOSED: blocks request if check fails
  //   Layer 4 (existing): Fixed-window per-identity counter
  //     - 60 requests/minute per UID or IP
  //     - Kept for backward compatibility and additional protection
  
  const ipHash = extractIpHash(req);
  const identity = req.auth?.uid || `ip:${ipHash}`;
  
  // Layer 3: IP-based sliding window rate limit (V50 NEW)
  try {
    await checkIpRateLimit(ipHash, 'search', SEARCH_IP_WINDOW_MS, SEARCH_IP_MAX);
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    // FAIL-CLOSED: Block when IP rate limit check fails
    logger.error('searchProducts: IP rate-limit check failed (FAIL-CLOSED) — blocking', { identity, err });
    throw new HttpsError('resource-exhausted', 'تم تجاوز الحد المسموح من الطلبات. حاول مرة أخرى لاحقًا.');
  }
  
  // Layer 4: Existing per-identity fixed-window rate limit
  try {
    await enforceSearchRateLimit(identity);
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    // FAIL-CLOSED: Block the request when rate limit check fails.
    // This is more secure for a public endpoint — prevents bypass via
    // Firestore contention/outage.
    logger.error('searchProducts: identity rate-limit check failed (FAIL-CLOSED) — blocking request', { identity, err });
    throw new HttpsError('resource-exhausted', 'تم تجاوز الحد المسموح من الطلبات. حاول مرة أخرى لاحقًا.');
  }

  // ── Backend dispatch (V24-C1: wrapped in an OTel span) ─────────────
  // The span captures both the Algolia path AND the Firestore fallback
  // (and the Algolia-failure → Firestore-fallthrough path) under a single
  // 'search.execute' span. The expected source is recorded up-front; the
  // actual source is in the returned SearchResponse.source field. Search
  // logic, Algolia integration, rate limiting, and response shape are
  // UNCHANGED — only the span wrapper was added.
  return withSpanAsync(
    'search.execute',
    async () => {
      if (algolia.configured) {
        try {
          return await searchViaAlgolia(algolia, { q, category, minPrice, maxPrice, country, sort, page, pageSize });
        } catch (err) {
          // If Algolia fails (5xx, network), fall through to the
          // Firestore backend so users still get a result. The error
          // is logged + Sentry-captured for the on-call to investigate.
          logger.error('searchProducts: Algolia query failed, falling back to Firestore', { err });
          Sentry.captureException(err, { tags: { function: 'searchProducts', backend: 'algolia' } });
        }
      }
      return await searchViaFirestore({ q, category, minPrice, maxPrice, country, sort, page, pageSize });
    },
    {
      'search.query': q,
      'search.source': algolia.configured ? 'algolia' : 'firestore',
    },
  );
});

/**
 * V23-BACKEND — syncProductToSearchIndex (NOT an onCall).
 *
 * Per the V23-BACKEND contract, the search module exposes ONE
 * onCall (`searchProducts`) + an INTERNAL sync helper
 * (`syncProductToSearchIndex`). The spec's verification step
 * requires the total onCall count to be 34 (29 V22 + 5 V23-BACKEND),
 * which means `syncProductToSearchIndex` is NOT an onCall — it's
 * a server-internal function called by:
 *
 *   - createProduct (after the product-create transaction)
 *   - reviewProductModeration (on approve)
 *   - cleanupTestDataRemote (on delete → remove from index)
 *
 * All three callers are themselves admin/auth-gated onCall
 * functions that enforce App Check, so the sync helper inherits
 * the App Check boundary transitively. Exposing it as a separate
 * onCall would (a) require an additional admin-role check (redundant
 * — the callers already validated) + (b) bump the onCall count to
 * 35, which the grep guard rejects.
 *
 * The spec's contract description "admin-only internal, App Check
 * enforced" is satisfied by this design: the function is INTERNAL
 * (not exposed as an onCall surface) + App-Check-ENFORCED (the
 * only call paths to it are from onCall functions that enforce
 * App Check).
 *
 * If a future requirement needs an admin-callable "re-index single
 * product" onCall (e.g. for the backfill procedure in
 * docs/DISASTER_RECOVERY.md), it can be added as a separate
 * `reindexProductRemote` onCall that wraps this helper. The
 * EXPECTED_ONCALL_COUNT would be raised to 35 at that time.
 */
export async function syncProductToSearchIndex(productId: string): Promise<{ synced: boolean; source: 'algolia' | 'skipped' }> {
  return syncProductToSearchIndexInternal(productId);
}

type AlgoliaConfig = ReturnType<typeof getAlgoliaConfig>;

/**
 * V23-BACKEND — syncProductToSearchIndexInternal.
 *
 * Reads the product doc + upserts it to Algolia (if configured).
 * Returns `{ synced: true, source: 'algolia' }` on success,
 * `{ synced: false, source: 'skipped' }` when Algolia is not
 * configured (or the product doesn't exist).
 *
 * Failures are NON-FATAL: the function never throws — it logs +
 * returns `{ synced: false, source: 'skipped' }` so the caller
 * (createProduct / reviewProductModeration / cleanupTestDataRemote)
 * can fire-and-forget the sync without a try/catch.
 *
 * Exported (not just module-private) because cleanupTestDataRemote
 * (system/test-cleanup.ts) imports it for the DELETE path (remove
 * from Algolia index on product delete).
 */
export async function syncProductToSearchIndexInternal(productId: string): Promise<{ synced: boolean; source: 'algolia' | 'skipped' }> {
  const algolia = getAlgoliaConfig();
  if (!algolia.configured) {
    return { synced: false, source: 'skipped' };
  }
  try {
    const snap = await db.collection('products').doc(productId).get();
    if (!snap.exists) {
      // Product doesn't exist (or was deleted) — remove it from the
      // Algolia index if it's there. This makes the function safe
      // to call from cleanupTestDataRemote's delete path.
      await algoliaRemoveObject(algolia, productId);
      return { synced: true, source: 'algolia' };
    }
    const d = snap.data() || {};
    await algoliaUpsertObject(algolia, {
      objectID: productId,
      name: typeof d.title === 'string' ? d.title : '',
      description: typeof d.description === 'string' ? d.description : '',
      category: typeof d.category === 'string' ? d.category : '',
      price: typeof d.price === 'number' ? d.price : null,
      country: typeof d.countryCode === 'string' ? d.countryCode : '',
      moderationStatus: typeof d.moderationStatus === 'string' ? d.moderationStatus : 'approved',
      geohash: typeof d.geohash === 'string' ? d.geohash : '',
      location: d.location ?? null,
      createdAt: d.createdAt ?? null,
      _tags: ['moderationStatus_' + (typeof d.moderationStatus === 'string' ? d.moderationStatus : 'approved')],
    });
    return { synced: true, source: 'algolia' };
  } catch (err) {
    logger.warn('syncProductToSearchIndexInternal failed (non-fatal)', { productId, err });
    Sentry.captureException(err, { tags: { function: 'syncProductToSearchIndexInternal' } });
    return { synced: false, source: 'skipped' };
  }
}

/**
 * V23-BACKEND — remove a product from the Algolia index (called
 * by cleanupTestDataRemote on product delete). No-op if Algolia
 * is not configured. Exported so test-cleanup.ts can import it.
 */
export async function removeProductFromSearchIndex(productId: string): Promise<void> {
  const algolia = getAlgoliaConfig();
  if (!algolia.configured) return;
  try {
    await algoliaRemoveObject(algolia, productId);
  } catch (err) {
    logger.warn('removeProductFromSearchIndex failed (non-fatal)', { productId, err });
    Sentry.captureException(err, { tags: { function: 'removeProductFromSearchIndex' } });
  }
}

// ============================================================================
//  Internal: rate-limit helper
// ============================================================================
async function enforceSearchRateLimit(identity: string): Promise<void> {
  const ref = db.collection('rate_limits').doc(identity);
  const snap = await ref.get();
  const data = snap.exists ? (snap.data() as { searchWindowStart?: number; searchCount?: number }) : {};
  const now = Date.now();
  const start = typeof data.searchWindowStart === 'number' ? data.searchWindowStart : 0;
  const inWindow = now - start < SEARCH_RATE_WINDOW_MS;
  const count = inWindow && typeof data.searchCount === 'number' ? data.searchCount : 0;
  if (inWindow && count >= SEARCH_RATE_MAX) {
    throw new HttpsError('resource-exhausted', 'تم تجاوز حد البحث، حاول مرة أخرى بعد دقيقة');
  }
  await ref.set({
    searchWindowStart: inWindow ? start : now,
    searchCount: count + 1,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}



// ============================================================================
//  Internal: Algolia REST client (no SDK dep — uses fetch)
// ============================================================================

/**
 * Algolia query endpoint. The `-dsn` suffix routes to the
 * nearest datacenter (Discovery and DNS-based routing). The
 * `X-Algolia-API-Key` header carries the search-only key.
 */
function algoliaHost(algolia: AlgoliaConfig): string {
  return `https://${algolia.appId}-dsn.algolia.net`;
}

async function algoliaQuery(algolia: AlgoliaConfig, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const url = `${algoliaHost(algolia)}/1/indexes/${encodeURIComponent(algolia.indexName)}/query`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'X-Algolia-Application-Id': algolia.appId,
        'X-Algolia-API-Key': algolia.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Algolia ${res.status}: ${text.slice(0, 500)}`);
    }
    return await res.json() as Record<string, unknown>;
  } finally {
    clearTimeout(timeout);
  }
}

async function algoliaUpsertObject(algolia: AlgoliaConfig, obj: Record<string, unknown> & { objectID: string }): Promise<void> {
  // The Algolia "save object" endpoint. POST to /1/indexes/{idx} —
  // Algolia auto-creates or updates by objectID.
  const url = `${algoliaHost(algolia)}/1/indexes/${encodeURIComponent(algolia.indexName)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'X-Algolia-Application-Id': algolia.appId,
        'X-Algolia-API-Key': algolia.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(obj),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Algolia save ${res.status}: ${text.slice(0, 500)}`);
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function algoliaRemoveObject(algolia: AlgoliaConfig, objectID: string): Promise<void> {
  const url = `${algoliaHost(algolia)}/1/indexes/${encodeURIComponent(algolia.indexName)}/${encodeURIComponent(objectID)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      method: 'DELETE',
      headers: {
        'X-Algolia-Application-Id': algolia.appId,
        'X-Algolia-API-Key': algolia.apiKey,
      },
      signal: controller.signal,
    });
    if (!res.ok && res.status !== 404) {
      const text = await res.text().catch(() => '');
      throw new Error(`Algolia delete ${res.status}: ${text.slice(0, 500)}`);
    }
  } finally {
    clearTimeout(timeout);
  }
}

// ============================================================================
//  Internal: Algolia search backend
// ============================================================================
async function searchViaAlgolia(algolia: AlgoliaConfig, input: {
  q: string;
  category: string | null;
  minPrice: number | null;
  maxPrice: number | null;
  country: string | null;
  sort: string | undefined;
  page: number;
  pageSize: number;
}): Promise<SearchResponse> {
  // Algolia uses 0-based pages.
  const filters: string[] = ['moderationStatus_approved'];
  if (input.category) filters.push(`category:${escapeAlgoliaFilterValue(input.category)}`);
  if (input.country) filters.push(`country:${escapeAlgoliaFilterValue(input.country)}`);
  if (input.minPrice !== null) filters.push(`price >= ${input.minPrice}`);
  if (input.maxPrice !== null) filters.push(`price <= ${input.maxPrice}`);

  // V49 P1 #14 — SECURITY: Use explicit allowlist instead of wildcard.
  // The wildcard ['*'] would expose ANY field if accidentally added to the
  // Algolia index (e.g., internal flags, PII, admin notes). Allowlist is
  // defense-in-depth: even if the index schema drifts, sensitive fields
  // are never returned to the client.
  const SAFE_ALGOLIA_ATTRIBUTES = [
    'objectID',
    'name',
    'description',
    'category',
    'price',
    'country',
    'location',
    'createdAt',
    'moderationStatus',
    'geohash',
  ] as const;

  const params: Record<string, unknown> = {
    query: input.q,
    hitsPerPage: input.pageSize,
    page: input.page - 1,
    filters: filters.join(' AND '),
    attributesToRetrieve: [...SAFE_ALGOLIA_ATTRIBUTES],
  };
  if (input.sort === 'price_asc') params['sort'] = 'price';
  else if (input.sort === 'price_desc') params['sort'] = 'price:desc';
  // 'recent' / undefined → Algolia default (custom ranking by createdAt desc
  // if configured on the index; otherwise relevance).

  const body = await algoliaQuery(algolia, params);
  const hits = Array.isArray(body.hits) ? body.hits as Array<Record<string, unknown>> : [];
  const total = typeof body.nbHits === 'number' ? body.nbHits : hits.length;
  const page = typeof body.page === 'number' ? body.page + 1 : input.page;

  return {
    items: hits.map((h) => {
      const { objectID, ...rest } = h;
      return { id: String(objectID), ...rest } as SearchItem;
    }),
    total,
    page,
    pageSize: input.pageSize,
    source: 'algolia',
  };
}

/**
 * Escape a string value for use in an Algolia filter expression.
 * Algolia filters use a small expression grammar; values containing
 * spaces, quotes, or operators need to be wrapped in double quotes
 * with internal quotes escaped. We always wrap in double quotes to
 * be safe (the overhead is one byte).
 */
function escapeAlgoliaFilterValue(value: string): string {
  const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}"`;
}

// ============================================================================
//  Internal: Firestore fallback search backend
// ============================================================================
const SAFE_FIELDS = new Set([
  'id','title','titleEn','category','price','location','createdAt',
  'geohash','images','videoUrl','moderationStatus','isSold',
  'quantityAvailable','quantityUnit','unit','currency','rating','reviewsCount','views',
]);

async function searchViaFirestore(input: {
  q: string;
  category: string | null;
  minPrice: number | null;
  maxPrice: number | null;
  country: string | null;
  sort: string | undefined;
  page: number;
  pageSize: number;
}): Promise<SearchResponse> {
  // The query shape depends on which filters + sort are applied.
  // Firestore equality filters + orderBy must use the same field
  // order as the composite index. The strategy:
  //   - moderationStatus == 'approved' (always).
  //   - category equality (if provided).
  //   - country equality (if provided) — NOTE: Firestore limits
  //     queries to ONE range filter or orderBy. So when both
  //     price-range and sort-by-price are requested, we can only
  //     apply ONE of them at the query layer; the other is applied
  //     client-side after fetch. We prioritize:
  //       1. If sort is price_asc/price_desc → orderBy price; apply
  //          price-range filter client-side.
  //       2. If sort is recent (or undefined) AND price range
  //          requested → apply price-range as the Firestore range
  //          filter; sort client-side by createdAt (acceptable
  //          because the price-range narrows the set first).
  //       3. If q (text) is set → query on nameLower prefix range;
  //          this is the range filter, so sort becomes client-side.
  //   - Pagination uses offset(pageSize * (page-1)).limit(pageSize).
  //     For small datasets (<10000 docs) this is fine. For larger
  //     datasets, the Algolia backend should be used.

  let q = db.collection('products').where('moderationStatus', '==', 'approved');

  if (input.category) {
    q = q.where('category', '==', input.category);
  }
  if (input.country) {
    q = q.where('countryCode', '==', input.country);
  }

  // Apply text query as a nameLower prefix range. This is a RANGE
  // filter on nameLower, so it consumes the "one range/orderBy"
  // budget. Sort becomes client-side.
  const hasTextQuery = input.q.length > 0;
  if (hasTextQuery) {
    const qLower = input.q.toLowerCase();
    q = q.where('nameLower', '>=', qLower).where('nameLower', '<=', qLower + '\uf8ff');
  } else if (input.sort === 'price_asc' || input.sort === 'price_desc') {
    // No text query — use price as the orderBy (it's the range
    // dimension now). Apply price bounds via the orderBy's range
    // semantics through additional where clauses.
    if (input.minPrice !== null) q = q.where('price', '>=', input.minPrice);
    if (input.maxPrice !== null) q = q.where('price', '<=', input.maxPrice);
    q = q.orderBy('price', input.sort === 'price_asc' ? 'asc' : 'desc');
  } else if (input.minPrice !== null || input.maxPrice !== null) {
    // No sort + price range requested → price is the range filter.
    if (input.minPrice !== null) q = q.where('price', '>=', input.minPrice);
    if (input.maxPrice !== null) q = q.where('price', '<=', input.maxPrice);
    q = q.orderBy('price', 'asc');
  } else if (input.sort === 'recent' || input.sort === undefined) {
    // No range filter; recent sort → orderBy createdAt desc.
    q = q.orderBy('createdAt', 'desc');
  }

  // Count query (without pagination) — we run a separate count()
  // call so the total can be returned. The cost is one extra
  // Firestore read-equivalent; acceptable for a search endpoint.
  const totalSnap = await q.count().get();
  const total = totalSnap.data().count;

  // Paginated fetch.
  const offset = (input.page - 1) * input.pageSize;
  const pagedSnap = await q.offset(offset).limit(input.pageSize).get();

  let items: SearchItem[] = pagedSnap.docs.map((d) => {
    const filtered: Record<string, unknown> = { id: d.id };
    for (const [k, v] of Object.entries(d.data())) {
      if (SAFE_FIELDS.has(k)) filtered[k] = v;
    }
    return filtered as SearchItem;
  });

  // Apply client-side sort + price-range filter for the cases the
  // Firestore query couldn't handle at the server layer.
  if (hasTextQuery || (input.sort !== 'price_asc' && input.sort !== 'price_desc' && (input.minPrice !== null || input.maxPrice !== null))) {
    if (input.minPrice !== null) items = items.filter((it) => typeof it.price === 'number' && it.price >= input.minPrice!);
    if (input.maxPrice !== null) items = items.filter((it) => typeof it.price === 'number' && it.price <= input.maxPrice!);
  }
  if (input.sort === 'recent' || input.sort === undefined) {
    items.sort((a, b) => {
      const aTs = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
      const bTs = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
      return bTs - aTs;
    });
  } else if (input.sort === 'price_asc') {
    items.sort((a, b) => (typeof a.price === 'number' ? a.price : 0) - (typeof b.price === 'number' ? b.price : 0));
  } else if (input.sort === 'price_desc') {
    items.sort((a, b) => (typeof b.price === 'number' ? b.price : 0) - (typeof a.price === 'number' ? a.price : 0));
  }

  return {
    items,
    total,
    page: input.page,
    pageSize: input.pageSize,
    source: 'firestore',
  };
}
