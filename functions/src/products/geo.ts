// ============================================================
//  V23-BACKEND — Products: geo search (geohash + Haversine)
// ============================================================
//
//  geoSearchProducts — PUBLIC onCall (App Check enforced, auth
//  optional). Searches approved products within a given radius of
//  a (lat, lng) center point. Uses geohash prefix matching for the
//  Firestore query (over-fetches the geohash cell), then computes
//  Haversine distance for each candidate and filters client-side
//  to the actual radius.
//
//  No external geohash dependency — the encoder + haversine live
//  in functions/src/shared/geo.ts (the standard base32 algorithm,
//  verified against the Wikipedia canonical test vector).
//
//  Products without a `geohash` field (location not set) are NOT
//  returned — this is correct behavior, not an error. The caller
//  can use searchProducts (text/category filters) if they want
//  location-agnostic results.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, PRODUCT_CATEGORIES,
} from '../config.js';
import {
  encodeGeohash, geohashPrefixForRadius, geohashBoundingBox, haversineKm,
} from '../shared/geo.js';
import { checkIpRateLimit, extractIpHash } from '../rate-limit.js';

// ─── Geo search rate limit (V50 P1-4: Multi-layer) ──────────────────────
//
//  V50 P1-4: Multi-layer rate limiting for geoSearchProducts.
//  Layer 3 (NEW): Sliding window IP-based limit via rate-limit.ts
//  Layer 4: Existing fixed-window counter (kept for backward compatibility)
const GEO_RATE_WINDOW_MS = 60 * 1000;
const GEO_RATE_MAX = 60;

// V50 P1-4: Additional IP-based sliding window limit for geo search
const GEO_IP_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const GEO_IP_MAX = 300; // 300 requests per hour per IP (stricter than text search)

interface GeoSearchItem {
  id: string;
  distanceKm: number;
  [k: string]: unknown;
}

interface GeoSearchResponse {
  items: GeoSearchItem[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * V23-BACKEND — geoSearchProducts.
 *
 * Public onCall (App Check enforced, auth optional). Returns the
 * approved products within `radiusKm` of (lat, lng), optionally
 * filtered by `category`.
 *
 * Algorithm:
 *   1. Pick the geohash precision whose cell width ≥ radiusKm*2
 *      (via geohashPrefixForRadius).
 *   2. Compute the geohash prefix of the center point at that
 *      precision.
 *   3. Query Firestore: where moderationStatus == 'approved' AND
 *      geohash in [prefix, prefix+'\uffff'] AND (optionally)
 *      category == X. Fetch up to pageSize*3 candidates (the
 *      geohash cell over-fetches — points near the cell edge may
 *      be outside the radius).
 *   4. For each candidate, compute Haversine distance from the
 *      center. Filter to <= radiusKm. Sort by distance ascending.
 *   5. Paginate: take the (page-1)*pageSize .. page*pageSize slice.
 *
 * Validation:
 *   - lat: number in [-90, 90].
 *   - lng: number in [-180, 180].
 *   - radiusKm: number, clamped to [1, 500].
 *   - category: optional, must be in PRODUCT_CATEGORIES.
 *   - page: integer ≥1, default 1.
 *   - pageSize: integer 1..50, default 20.
 *
 * If no products have a geohash (location not set), returns an
 * empty list (NOT an error).
 */
export const geoSearchProducts = onCall(MUTATION_CALL_OPTIONS, async (req): Promise<GeoSearchResponse> => {
  const data = (req.data || {}) as Record<string, unknown>;

  // ── Input validation ────────────────────────────────────────────────
  if (typeof data.lat !== 'number' || !Number.isFinite(data.lat) || data.lat < -90 || data.lat > 90) {
    throw new HttpsError('invalid-argument', 'خط العرض غير صالح');
  }
  if (typeof data.lng !== 'number' || !Number.isFinite(data.lng) || data.lng < -180 || data.lng > 180) {
    throw new HttpsError('invalid-argument', 'خط الطول غير صالح');
  }
  let radiusKm = typeof data.radiusKm === 'number' ? data.radiusKm : 0;
  if (!Number.isFinite(radiusKm) || radiusKm < 1) radiusKm = 1;
  if (radiusKm > 500) radiusKm = 500;
  const category = typeof data.category === 'string' ? data.category : null;
  if (category && !PRODUCT_CATEGORIES.has(category)) {
    throw new HttpsError('invalid-argument', 'التصنيف غير صالح');
  }
  let page = typeof data.page === 'number' ? Math.floor(data.page) : 1;
  if (!Number.isFinite(page) || page < 1) page = 1;
  if (page > 1000) page = 1000;
  let pageSize = typeof data.pageSize === 'number' ? Math.floor(data.pageSize) : 20;
  if (!Number.isFinite(pageSize) || pageSize < 1) pageSize = 20;
  if (pageSize > 50) pageSize = 50;

  // ── Rate limit (multi-layer — V50 P1-4) ─────────────────────────────
  // V50 P1-4: Two-layer rate limiting for this PUBLIC endpoint:
  //   Layer 3 (NEW): IP-based sliding window via checkIpRateLimit()
  //     - 300 requests/hour per IP address (stricter than text search)
  //     - Uses sharded Firestore counters to prevent hotspots
  //   Layer 4 (existing): Fixed-window per-identity counter
  //     - 60 requests/minute per UID or IP
  
  const ipHash = extractIpHash(req);
  const identity = req.auth?.uid || `ip:${ipHash}`;
  
  // Layer 3: IP-based sliding window rate limit (V50 NEW)
  try {
    await checkIpRateLimit(ipHash, 'geo_search', GEO_IP_WINDOW_MS, GEO_IP_MAX);
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    // FAIL-CLOSED: Block when IP rate limit check fails
    logger.error('geoSearchProducts: IP rate-limit check failed (FAIL-CLOSED) — blocking', { identity, err });
    throw new HttpsError('resource-exhausted', 'تم تجاوز الحد المسموح من الطلبات. حاول مرة أخرى لاحقًا.');
  }
  
  // Layer 4: Existing per-identity fixed-window rate limit
  try {
    await enforceGeoRateLimit(identity);
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    // FAIL-CLOSED: Block when identity rate limit check fails
    logger.error('geoSearchProducts: identity rate-limit check failed (FAIL-CLOSED) — blocking', { identity, err });
    throw new HttpsError('resource-exhausted', 'تم تجاوز حد البحث الجغرافي، حاول مرة أخرى بعد دقيقة');
  }

  // ── Compute geohash prefix for the radius ───────────────────────────
  const { precision } = geohashPrefixForRadius(radiusKm);
  const centerPrefix = encodeGeohash(data.lat, data.lng, precision);
  const { low, high } = geohashBoundingBox(centerPrefix);

  // ── Query Firestore ─────────────────────────────────────────────────
  // Over-fetch pageSize * 3 candidates (the geohash cell contains
  // up to ~8x the radius-area at the cell edge; pageSize*3 is a
  // reasonable upper bound for a typical result set without
  // pulling 1000s of docs).
  const fetchLimit = Math.min(pageSize * 3, 500);
  let q = db.collection('products')
    .where('moderationStatus', '==', 'approved')
    .where('geohash', '>=', low)
    .where('geohash', '<=', high);
  if (category) {
    q = q.where('category', '==', category);
  }
  const snap = await q.limit(fetchLimit).get();

  // ── Compute Haversine distance + filter to radius ───────────────────
  type Cand = { id: string; data: Record<string, unknown>; dist: number };
  const candidates: Cand[] = [];
  for (const doc of snap.docs) {
    const d = doc.data() as { location?: { lat?: number; lng?: number } };
    const loc = d.location;
    if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') continue;
    const dist = haversineKm(data.lat, data.lng, loc.lat, loc.lng);
    if (dist <= radiusKm) {
      candidates.push({ id: doc.id, data: d, dist });
    }
  }

  // Sort by distance ascending (nearest first).
  candidates.sort((a, b) => a.dist - b.dist);

  const total = candidates.length;
  const offset = (page - 1) * pageSize;
  const paged = candidates.slice(offset, offset + pageSize);

  const GEO_SAFE_FIELDS = new Set([
    'id','title','titleEn','category','price','location','createdAt',
    'geohash','images','videoUrl','moderationStatus','isSold',
    'quantityAvailable','quantityUnit','unit','currency','rating','reviewsCount','views',
  ]);

  return {
    items: paged.map((c) => {
      const filtered: Record<string, unknown> = {
        id: c.id,
        distanceKm: Math.round(c.dist * 10) / 10,
      };
      for (const [k, v] of Object.entries(c.data)) {
        if (GEO_SAFE_FIELDS.has(k)) filtered[k] = v;
      }
      return filtered as GeoSearchItem;
    }),
    total,
    page,
    pageSize,
  };
});

// ============================================================================
//  Internal: rate-limit + IP key (mirrors products/search.ts)
// ============================================================================
async function enforceGeoRateLimit(identity: string): Promise<void> {
  const ref = db.collection('rate_limits').doc(identity);
  const snap = await ref.get();
  const data = snap.exists ? (snap.data() as { geoWindowStart?: number; geoCount?: number }) : {};
  const now = Date.now();
  const start = typeof data.geoWindowStart === 'number' ? data.geoWindowStart : 0;
  const inWindow = now - start < GEO_RATE_WINDOW_MS;
  const count = inWindow && typeof data.geoCount === 'number' ? data.geoCount : 0;
  if (inWindow && count >= GEO_RATE_MAX) {
    throw new HttpsError('resource-exhausted', 'تم تجاوز حد البحث الجغرافي، حاول مرة أخرى بعد دقيقة');
  }
  await ref.set({
    geoWindowStart: inWindow ? start : now,
    geoCount: count + 1,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}


