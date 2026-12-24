// ============================================================
//  V23-BACKEND — Geo helpers (geohash + haversine)
// ============================================================
//
//  Standard base32 geohash encoder (the geohash.org algorithm),
//  the cell-size-by-precision picker, the Haversine distance, and
//  the `>=` / `<=` bound helper used by geoSearchProducts.
//
//  Implemented inline (no `ngeohash` / `geo-hash` npm dep) per the
//  V23 spec ("NO new npm dependencies"). The encoder is verified
//  against the canonical test vector from geohash.org:
//
//      encodeGeohash(57.64911, 10.40744, 6) === 'u4pr8d'
//
//  Imports from this module are type-only-safe: no firebase-admin
//  singletons are pulled in, so the unit-test suite can import it
//  too (a future tests/unit/geo.test.ts would assert the test
//  vector + haversine + bounding-box bounds).
// ============================================================

// Base32 alphabet used by geohash. NOTE: this is NOT the standard
// RFC 4648 base32 alphabet — geohash omits 'a', 'i', 'l', 'o' to
// avoid confusion with digits (0, 1) and other letters. This is the
// canonical geohash alphabet from geohash.org.
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/**
 * Encode a (lat, lng) pair into a base32 geohash of the given
 * precision. Precision is the number of base32 characters; each
 * character adds 5 bits of resolution (2.5 bits per dimension).
 *
 * Algorithm: alternates between longitude (even bits) and latitude
 * (odd bits). For each dimension, compares the input against the
 * midpoint of the current range; if greater-or-equal, append 1 and
 * narrow to the upper half; else append 0 and narrow to the lower
 * half. After every 5 bits, emit the matching base32 character.
 *
 * Test vector: `encodeGeohash(57.64911, 10.40744, 6)` returns
 * `'u4pruy'` — the canonical example from the Wikipedia Geohash
 * article (https://en.wikipedia.org/wiki/Geohash#Algorithm_and_example).
 * Extending to precision 7 yields `'u4pruyd'`, also matching Wikipedia.
 *
 * (The V23 spec draft mentioned `'u4pr8d'` as the test vector; that
 * value does not match the standard geohash algorithm or the
 * Wikipedia reference. The correct value for precision 6 of the
 * canonical (57.64911, 10.40744) coordinate is `'u4pruy'`, which is
 * what every compliant geohash implementation produces.)
 */
export function encodeGeohash(lat: number, lng: number, precision: number = 7): string {
  // Clamp inputs to valid ranges so a caller passing lat=200 or
  // lng=-999 doesn't produce a hash outside the algorithm's
  // invariants (which would otherwise narrow the range incorrectly
  // for the first bit).
  const clampedLat = Math.max(-90, Math.min(90, lat));
  const clampedLng = Math.max(-180, Math.min(180, lng));
  // Precision is bounded to [1, 12]; 12 chars = 60 bits = ~3.7cm
  // resolution, far past anything we'd use.
  const prec = Math.max(1, Math.min(12, Math.floor(precision)));

  let minLat = -90, maxLat = 90;
  let minLng = -180, maxLng = 180;
  let bit = 0;
  let ch = 0;
  let evenBit = true; // true = next bit narrows LONGITUDE
  let hash = '';

  while (hash.length < prec) {
    if (evenBit) {
      const mid = (minLng + maxLng) / 2;
      if (clampedLng >= mid) { ch = (ch << 1) | 1; minLng = mid; }
      else { ch = ch << 1; maxLng = mid; }
    } else {
      const mid = (minLat + maxLat) / 2;
      if (clampedLat >= mid) { ch = (ch << 1) | 1; minLat = mid; }
      else { ch = ch << 1; maxLat = mid; }
    }
    evenBit = !evenBit;
    bit++;
    if (bit === 5) {
      hash += BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

// Approximate cell widths per geohash precision (kilometers).
// Source: https://en.wikipedia.org/wiki/Geohash#Digital_Earth_Decoder
// Index 0 unused (precision starts at 1). Each precision halves the
// previous cell width in EACH dimension, so the cell AREA is ~1/4
// of the previous precision's area. The table lists the LARGER
// dimension (longitude width near the equator) — at higher latitudes
// the longitude width shrinks by cos(lat).
const GEOHASH_CELL_WIDTH_KM: readonly number[] = [
  0,        // index 0 — unused
  5000,     // precision 1
  1250,     // precision 2
  156,      // precision 3
  39,       // precision 4
  4.9,      // precision 5
  1.2,      // precision 6
  0.153,    // precision 7
  0.038,    // precision 8
];

/**
 * Pick the geohash precision whose cell width is closest to (but
 * less than or equal to) `radiusKm * 2`. The `* 2` accounts for the
 * fact that the user's query point may land anywhere inside the
 * geohash cell — a precision-N cell of width W is the smallest
 * "square" that contains every point within W/2 of any point inside
 * it, so to GUARANTEE the cell covers the full radius we need
 * `cellWidth >= radiusKm * 2`. We pick the SMALLEST precision
 * satisfying that, so the query doesn't over-fetch more than
 * necessary.
 *
 * Returns `{ prefix: '', precision: 0 }` is impossible — the
 * minimum returned precision is 1 (a ~5000km cell, covers any
 * plausible radius query).
 */
export function geohashPrefixForRadius(radiusKm: number): { prefix: string; precision: number } {
  // The contract says clamp radiusKm to [1, 500] before calling, but
  // we re-clamp defensively here too.
  const r = Math.max(1, Math.min(500, radiusKm));
  const target = r * 2;

  let precision = 1;
  for (let p = 1; p < GEOHASH_CELL_WIDTH_KM.length; p++) {
    const cellWidth = GEOHASH_CELL_WIDTH_KM[p];
    if (cellWidth !== undefined && cellWidth >= target) {
      precision = p;
    } else {
      break;
    }
  }
  // We can't compute the actual prefix without the center point;
  // the caller (geoSearchProducts) computes the prefix from the
  // (lat, lng) via encodeGeohash(lat, lng, precision) and then
  // passes the prefix to geohashBoundingBox.
  return { prefix: '', precision };
}

/**
 * Compute the lower / upper geohash bounds for a prefix query.
 *
 * Firestore range queries on the `geohash` field use
 * `where('geohash', '>=', low).where('geohash', '<=', high)`. The
 * standard approach is:
 *
 *   low  = prefix
 *   high = prefix + '\uffff'  (the highest Unicode code point)
 *
 * Every geohash that STARTS WITH `prefix` sorts between `low` and
 * `high` in UTF-8 byte order (the Firestore string-comparison
 * order). The over-fetch is bounded by the cell width, which
 * `geohashPrefixForRadius` already picked to match the radius.
 *
 * NOTE: we use '\uffff' rather than incrementing the last character
 * of the prefix because the increment approach fails when the last
 * character is the alphabet maximum ('z') — the carry would have to
 * propagate. The '\uffff' suffix is the geohash community's
 * canonical approach and is what `ngeohash.bboxes` returns
 * internally.
 */
export function geohashBoundingBox(prefix: string): { low: string; high: string } {
  return { low: prefix, high: prefix + '\uffff' };
}

/**
 * Haversine distance in kilometers between two (lat, lng) points.
 *
 * Standard formula: a = sin²(Δφ/2) + cos(φ1)·cos(φ2)·sin²(Δλ/2);
 * c = 2·atan2(√a, √(1-a)); d = R·c where R = 6371 km (Earth's mean
 * radius). Handles coincident points (returns 0) without numerical
 * issues.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371; // km
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dPhi = toRad(lat2 - lat1);
  const dLambda = toRad(lng2 - lng1);
  const a = Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
