// ============================================================
//  V23-FRONTEND-SEARCH-GEO — Client-side geo search integration
// ============================================================
//
//  'use client' — this module is safe for client-side use (no
//  server-only imports). All Firebase interactions go through the
//  `geoSearchProductsRemote` wrapper in ./firebase.ts which uses
//  the public `firebase/functions` httpsCallable SDK. Geolocation
//  access uses the standard `navigator.geolocation.getCurrentPosition`
//  browser API (no new dependency).
//
//  This module provides THREE layers, from low-level to high-level:
//
//    1. `geoSearchProductsRemote` — re-exported from ./firebase.ts.
//       The raw onCall wrapper. Returns the server's response shape
//       (items as `Array<{ id: string; distanceKm: number } &
//       Record<string, unknown>>`).
//
//    2. `geoSearchProducts(params)` — high-level helper. Calls the
//       remote, maps items to `GeoProduct[]` (Product + `distanceKm`),
//       returns `{ items, total, page, pageSize }`. On ANY error,
//       logs + returns an empty result (the marketplace falls back
//       to the client-side filter).
//
//    3. `useUserLocation()` — React hook wrapping
//       `navigator.geolocation.getCurrentPosition`. Returns
//       `{ position, loading, error, request }` so the caller can
//       drive a "Use my location" button: `request` triggers the OS
//       prompt, `loading` flips to true while waiting, `position`
//       is set on success (or `error` is set with a localized
//       message on denial/failure).
//
//  INTEGRATION CONTRACT (same as src/lib/search.ts):
//  -----------------------------------------------
//  `geoSearchProductsRemote` is defined in ./firebase.ts (matching
//  the existing `*Remote` pattern — `getFunctionsInstance` is
//  module-private there). This module re-exports it for convenience.
// ============================================================

import { useCallback, useState } from 'react';
import type { Product } from '../types';
import { geoSearchProductsRemote } from './firebase';
import { parseHttpsError } from './errors';
import { mapItemToProduct } from './search';
import { useLocale } from './i18n';

import { createLogger } from './logger';
const log = createLogger('lib:geo');

// ─── Public types ───────────────────────────────────────────────────────────

/**
 * Geo search parameters. `lat` / `lng` / `radiusKm` are required
 * (the server clamps radiusKm to [1, 500]). `category` is optional
 * — when provided, the server filters candidates by both geohash
 * cell AND category equality (the composite index exists in
 * firestore.indexes.json).
 */
export interface GeoSearchProductsParams {
  lat: number;
  lng: number;
  radiusKm: number;
  category?: string | null;
  page?: number;
  pageSize?: number;
}

/**
 * A Product augmented with the `distanceKm` field returned by the
 * geo search endpoint. The distance is computed server-side via
 * Haversine (1 decimal place — sufficient for a "X km away" badge
 * without implying false precision).
 */
export interface GeoProduct extends Product {
  distanceKm: number;
}

/**
 * High-level geo search result. `items` is already mapped to
 * `GeoProduct[]` with defensive defaults for fields a legacy doc
 * may be missing.
 */
export interface GeoSearchProductsResult {
  items: GeoProduct[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Raw server response shape (returned by geoSearchProductsRemote).
 * Items include the `distanceKm` field alongside the product's
 * raw doc fields.
 */
export interface GeoSearchProductsRemoteResponse {
  items: Array<{ id: string; distanceKm: number } & Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
}

/**
 * State returned by the `useUserLocation` hook. The caller drives
 * the flow: `request()` triggers the OS permission prompt, then
 * either `position` is set (success) or `error` is set (denied /
 * timed out / unavailable).
 */
export interface UserLocationState {
  /** The current position, or null if not yet acquired / denied / errored. */
  position: { lat: number; lng: number } | null;
  /** True while the browser is prompting the user or fetching the position. */
  loading: boolean;
  /** Localized error message if the position couldn't be acquired. */
  error: string | null;
  /** Call to (re)request the user's location. Idempotent + safe to spam. */
  request: () => void;
}

// Re-export the low-level wrapper so callers can import everything from
// `./geo` without reaching into `./firebase` directly. The wrapper itself
// is defined in firebase.ts to match the existing *Remote pattern.
export { geoSearchProductsRemote } from './firebase';

// ─── Item → GeoProduct mapper ───────────────────────────────────────────────

/**
 * Map a raw server response item (with `distanceKm`) to the GeoProduct
 * shape. Mirrors the `mapItemToProduct` helper in ./search.ts but adds
 * the `distanceKm` field that the geo endpoint includes on every item.
 *
 * Same defensive-defaults philosophy as `mapItemToProduct`: explicit
 * typeof checks per field fail-safe for legacy docs / unexpected
 * Algolia coercion. See `mapItemToProduct` JSDoc for details.
 */
function mapItemToGeoProduct(
  item: { id: string; distanceKm: number } & Record<string, unknown>,
): GeoProduct {
  const base = mapItemToProduct(item);
  return {
    ...base,
    distanceKm: typeof item.distanceKm === 'number' ? item.distanceKm : 0,
  };
}

// ─── High-level helper ──────────────────────────────────────────────────────

/**
 * V23-FRONTEND-SEARCH-GEO — geoSearchProducts.
 *
 * High-level geo search helper. Calls `geoSearchProductsRemote`
 * (which invokes the `geoSearchProducts` Cloud Function) and maps
 * the raw items to `GeoProduct[]` (Product + `distanceKm`).
 *
 * ALGORITHM (server-side, see functions/src/products/geo.ts):
 *   1. Pick the geohash precision whose cell width >= radiusKm * 2
 *      (via `geohashPrefixForRadius` in functions/src/shared/geo.ts).
 *   2. Compute the geohash prefix of the center point at that
 *      precision.
 *   3. Query Firestore: `where moderationStatus == 'approved' AND
 *      geohash in [prefix, prefix+'\uffff']` + optional category
 *      equality. Over-fetch up to `pageSize * 3` candidates (the
 *      geohash cell over-fetches — points near the cell edge may be
 *      outside the radius).
 *   4. For each candidate, compute Haversine distance from the
 *      center. Filter to <= radiusKm. Sort by distance ascending
 *      (nearest first).
 *   5. Paginate: take the (page-1)*pageSize .. page*pageSize slice.
 *
 * Products WITHOUT a `geohash` field (location not set) are
 * excluded — this is correct behavior, not an error. The caller
 * can use `searchProducts` for location-agnostic results.
 *
 * ERROR HANDLING: on ANY Firebase Functions error, logs + returns
 * an EMPTY result. The marketplace falls back to the client-side
 * filter when geo results are empty. The function NEVER throws.
 *
 * @param params  Geo search parameters (see GeoSearchProductsParams).
 * @returns       Mapped result with `items: GeoProduct[]` + paging.
 */
export async function geoSearchProducts(
  params: GeoSearchProductsParams,
): Promise<GeoSearchProductsResult> {
  try {
    const res: GeoSearchProductsRemoteResponse = await geoSearchProductsRemote({
      lat: params.lat,
      lng: params.lng,
      radiusKm: params.radiusKm,
      category: params.category ?? undefined,
      page: params.page ?? 1,
      pageSize: params.pageSize ?? 20,
    });
    return {
      items: (res.items || []).map(mapItemToGeoProduct),
      total: typeof res.total === 'number' ? res.total : 0,
      page: typeof res.page === 'number' ? res.page : 1,
      pageSize: typeof res.pageSize === 'number' ? res.pageSize : 20,
    };
  } catch (err) {
    const typed = parseHttpsError(err);
    log.error('[geoSearchProducts] server geo search failed', { name: typed.name, message: typed.message });
    return { items: [], total: 0, page: 1, pageSize: params.pageSize ?? 20 };
  }
}

// ─── useUserLocation hook ───────────────────────────────────────────────────

/**
 * V23-FRONTEND-SEARCH-GEO — useUserLocation.
 *
 * React hook wrapping `navigator.geolocation.getCurrentPosition`.
 * Returns `{ position, loading, error, request }` so the caller can
 * drive a "Use my location" button: `request` triggers the OS prompt,
 * `loading` flips to true while waiting, `position` is set on
 * success (or `error` is set with a localized message on denial).
 *
 * PERMISSION DENIAL:
 *   If the user denies the OS-level permission (error code 1) OR
 *   geolocation is unavailable in the browser (no
 *   `navigator.geolocation`) OR the position can't be acquired
 *   (code 2) OR the request times out (code 3), `error` is set to
 *   the localized `search.locationDenied` string. The caller can
 *   surface it in a toast or inline error message. The raw error
 *   code/message is logged for Sentry triage.
 *
 * The hook does NOT auto-request on mount — the caller MUST call
 * `request()` from a user gesture (a button click). This is
 * required by modern browsers (Chrome / Safari / Firefox all
 * reject getCurrentPosition calls not triggered by a user gesture,
 * silently OR with error code 1 — both surface as the localized
 * "permission denied" message via this hook).
 *
 * OPTIONS:
 *   enableHighAccuracy: false — we don't need sub-block GPS
 *     precision for a 50km radius search; the coarse IP-based
 *     position is good enough + saves battery.
 *   timeout: 10s — if the OS doesn't respond in 10s (rare; usually
 *     a stuck permission prompt), we surface the localized error.
 *   maximumAge: 5min — accept a cached position up to 5min old to
 *     avoid re-prompting on rapid re-toggles of the geo button.
 */
export function useUserLocation(): UserLocationState {
  const { t } = useLocale();
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const request = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      // SSR safety + browsers with geolocation disabled (rare, but
      // possible via Permissions Policy on an embedded iframe).
      setError(t('search.locationDenied'));
      return;
    }
    setLoading(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPosition({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLoading(false);
      },
      (err) => {
        // err.code: 1=PERMISSION_DENIED, 2=POSITION_UNAVAILABLE, 3=TIMEOUT.
        // For all error types, surface the localized "permission denied"
        // message — the user-facing recovery action is the same (check
        // OS settings / retry). The raw err.code + err.message are
        // logged for Sentry triage.
        log.warn('[useUserLocation] geolocation failed', { code: err.code, message: err.message });
        setError(t('search.locationDenied'));
        setLoading(false);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  }, [t]);

  return { position, loading, error, request };
}
