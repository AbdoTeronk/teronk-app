// ============================================================
//  V23-FRONTEND-SEARCH-GEO — Client-side search integration
// ============================================================
//
//  'use client' — this module is safe for client-side use (no
//  server-only imports). All Firebase interactions go through the
//  `searchProductsRemote` wrapper in ./firebase.ts which uses the
//  public `firebase/functions` httpsCallable SDK.
//
//  This module provides THREE layers, from low-level to high-level:
//
//    1. `searchProductsRemote` — re-exported from ./firebase.ts. The
//       raw onCall wrapper. Returns the server's response shape
//       (items as `Array<{ id: string } & Record<string, unknown>>`).
//       Most callers should use the higher-level `searchProducts`
//       helper instead, which maps items to the Product[] shape.
//
//    2. `searchProducts(params)` — high-level helper. Calls the
//       remote, maps items to `Product[]`, returns
//       `{ items, total, page, pageSize, source }`. On ANY error,
//       logs + returns an empty result (so the marketplace never
//       crashes on a search failure — the caller falls back to the
//       client-side filter in MarketplaceView).
//
//    3. `useDebouncedSearch(query, delayMs)` — React hook. Returns a
//       debounced copy of `query` so a server search isn't fired on
//       every keystroke. Default 300ms.
//
//  INTEGRATION CONTRACT:
//  --------------------
//  The `searchProductsRemote` wrapper is defined in ./firebase.ts
//  (matching the existing `*Remote` pattern — `getFunctionsInstance`
//  is module-private in firebase.ts, so callers MUST go through a
//  wrapper defined there). This module re-exports it for convenience
//  so callers can `import { searchProducts, useDebouncedSearch }
//  from '../lib/search'` without reaching into ./firebase directly.
// ============================================================

import { useEffect, useState } from 'react';
import type { Product } from '../types';
import { searchProductsRemote } from './firebase';
import { parseHttpsError } from './errors';

import { createLogger } from './logger';
const log = createLogger('lib:search');

// ─── Public types ───────────────────────────────────────────────────────────

/**
 * High-level search parameters. All fields are optional — the server
 * defaults to an empty query, page 1, pageSize 20.
 *
 * - `query` — the text search query. The server uses prefix matching
 *   on `nameLower` (Firestore fallback) or Algolia's full-text index.
 *   An empty string matches ALL approved products (subject to the
 *   other filters).
 * - `category` — one of the PRODUCT_CATEGORIES enum values (see
 *   functions/src/config.ts). `null` / `undefined` = no category filter.
 * - `minPrice` / `maxPrice` — numeric price range. Both null = no range.
 * - `country` — ISO 3166-1 alpha-2 code (e.g., 'EG', 'SA'). Server
 *   matches against the product's `countryCode` field.
 * - `sort` — server-supported sort: 'recent' (default), 'price_asc',
 *   'price_desc'. Client-only sorts ('rating', 'views') are NOT
 *   supported here — those are applied by MarketplaceView's client-
 *   side filter, not the server search.
 * - `page` / `pageSize` — pagination. pageSize is clamped to [1, 50]
 *   server-side.
 */
export interface SearchProductsParams {
  query?: string;
  category?: string | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  country?: string | null;
  sort?: 'recent' | 'price_asc' | 'price_desc' | null;
  page?: number;
  pageSize?: number;
}

/**
 * High-level search result. `items` is already mapped to `Product[]`
 * (with defensive defaults for fields a legacy doc may be missing).
 * `source` is included for diagnostics — the marketplace UI doesn't
 * need to branch on it, but it's useful for debugging which backend
 * answered (Algolia vs Firestore fallback).
 */
export interface SearchProductsResult {
  items: Product[];
  total: number;
  page: number;
  pageSize: number;
  source: 'algolia' | 'firestore';
  /** True only when the remote endpoint failed; callers should use local results. */
  failed?: boolean;
}

/**
 * Raw server response shape (returned by searchProductsRemote). Items
 * are the unmodified server payload — `Record<string, unknown>` so
 * the caller can map to whatever shape they need.
 */
export interface SearchProductsRemoteResponse {
  items: Array<{ id: string } & Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
  source: 'algolia' | 'firestore';
}

// Re-export the low-level wrapper so callers can import everything from
// `./search` without reaching into `./firebase` directly. The wrapper
// itself is defined in firebase.ts to match the existing *Remote pattern.
export { searchProductsRemote } from './firebase';

// ─── Item → Product mapper ──────────────────────────────────────────────────

/**
 * Map a raw server response item (Algolia hit or Firestore row) to the
 * Product shape the marketplace grid expects. The server returns the
 * product doc fields as-is (Firestore) or with Algolia's `objectID`
 * replaced by `id` (already done server-side in
 * functions/src/products/search.ts → `searchViaAlgolia`).
 *
 * Defensive defaults are applied for the fields the Product type
 * requires but a legacy doc may be missing (titleEn, unitEn, etc.).
 * A future backfill script (see docs/DISASTER_RECOVERY.md) can
 * populate these on legacy docs to remove the defensive cast.
 *
 * Field-by-field mapping is verbose by design: a blanket
 * `{ ...default, ...item }` would silently coerce unexpected types
 * (e.g., a string-typed `price` from a buggy Algolia record) into
 * the Product shape, breaking the grid render later. The explicit
 * typeof checks fail-safe (null / 0 / empty string) for each field.
 */
export function mapItemToProduct(item: { id: string } & Record<string, unknown>): Product {
  return {
    id: String(item.id ?? ''),
    ownerId: String(item.ownerId ?? ''),
    title: String(item.title ?? item.name ?? ''),
    titleEn: String(item.titleEn ?? item.title ?? item.name ?? ''),
    category: (item.category as Product['category']) ?? 'others',
    listingType: item.listingType as string | undefined,
    price: typeof item.price === 'number' ? item.price : null,
    unit: String(item.unit ?? ''),
    unitEn: String(item.unitEn ?? item.unit ?? ''),
    location: String(item.location ?? ''),
    locationEn: String(item.locationEn ?? item.location ?? ''),
    rating: typeof item.rating === 'number' ? item.rating : 0,
    reviewsCount: typeof item.reviewsCount === 'number' ? item.reviewsCount : 0,
    farmerName: String(item.farmerName ?? ''),
    farmerAvatar: item.farmerAvatar as string | undefined,
    ownerVerified: item.ownerVerified as boolean | undefined,
    farmerRating: typeof item.farmerRating === 'number' ? item.farmerRating : 0,
    farmerReviewsCount: typeof item.farmerReviewsCount === 'number' ? item.farmerReviewsCount : 0,
    quantityAvailable: typeof item.quantityAvailable === 'number' ? item.quantityAvailable : 0,
    quantityUnit: String(item.quantityUnit ?? ''),
    quantityUnitEn: String(item.quantityUnitEn ?? ''),
    harvestDate: String(item.harvestDate ?? ''),
    harvestDateEn: String(item.harvestDateEn ?? ''),
    description: String(item.description ?? ''),
    descriptionEn: String(item.descriptionEn ?? ''),
    images: Array.isArray(item.images) ? (item.images as string[]) : [],
    videoUrl: item.videoUrl as string | undefined,
    phone: item.phone as string | undefined,
    isFeatured: Boolean(item.isFeatured),
    isPromoted: Boolean(item.isPromoted),
    promotedPackage: (item.promotedPackage as string | null | undefined) ?? null,
    isSold: Boolean(item.isSold),
    countryCode: String(item.countryCode ?? ''),
    currency: String(item.currency ?? ''),
    lat: typeof item.lat === 'number' ? item.lat : undefined,
    lng: typeof item.lng === 'number' ? item.lng : undefined,
    likes: typeof item.likes === 'number' ? item.likes : undefined,
    likedBy: Array.isArray(item.likedBy) ? (item.likedBy as string[]) : undefined,
    commentCount: typeof item.commentCount === 'number' ? item.commentCount : undefined,
    moderationStatus: item.moderationStatus as Product['moderationStatus'],
    views: typeof item.views === 'number' ? item.views : undefined,
  };
}

// ─── High-level helper ──────────────────────────────────────────────────────

/**
 * V23-FRONTEND-SEARCH-GEO — searchProducts.
 *
 * High-level search helper. Calls `searchProductsRemote` (which
 * invokes the `searchProducts` Cloud Function) and maps the raw
 * items to `Product[]` for direct use in the marketplace grid.
 *
 * WHEN TO USE SERVER SEARCH (this helper):
 *   - The query string is >= 2 characters (debounced 300ms by the
 *     `useDebouncedSearch` hook). The server's prefix matching on
 *     `nameLower` (Firestore) or Algolia's full-text index reaches
 *     products the client hasn't loaded yet — the client only has
 *     the first ~30 docs of approved products in memory.
 *   - The user applied a price / category / country filter that
 *     should narrow the FULL catalog, not just the in-memory page.
 *
 * WHEN TO USE CLIENT FILTER (instead of this helper):
 *   - Empty query (or < 2 chars) — the client-side filter in
 *     MarketplaceView already narrows the in-memory page; no need
 *     to hit the server for an empty query.
 *   - Just sorting the current page by 'rating' or 'views' — those
 *     are client-only sorts; the server only supports 'recent',
 *     'price_asc', 'price_desc'.
 *
 * ERROR HANDLING:
 *   - On ANY Firebase Functions error, logs the typed error category
 *     (via `parseHttpsError` from ./errors.ts — for Sentry grouping)
 *     + returns an EMPTY result (`items: []`, `total: 0`). The caller
 *     is responsible for falling back to the client-side filter —
 *     MarketplaceView does this automatically: when `serverResults`
 *     is `null` (no successful response yet) OR empty (the server
 *     returned 0 hits), the grid renders the client-filtered array.
 *   - The function NEVER throws — search failures are non-fatal.
 *
 * @param params  Search parameters (see SearchProductsParams).
 * @returns       Mapped result with `items: Product[]` + paging metadata.
 */
export async function searchProducts(params: SearchProductsParams): Promise<SearchProductsResult> {
  try {
    const res: SearchProductsRemoteResponse = await searchProductsRemote({
      q: params.query?.trim() || undefined,
      category: params.category ?? undefined,
      minPrice: params.minPrice ?? undefined,
      maxPrice: params.maxPrice ?? undefined,
      country: params.country ?? undefined,
      sort: params.sort ?? undefined,
      page: params.page ?? 1,
      pageSize: params.pageSize ?? 20,
    });
    return {
      items: (res.items || []).map(mapItemToProduct),
      total: typeof res.total === 'number' ? res.total : 0,
      page: typeof res.page === 'number' ? res.page : 1,
      pageSize: typeof res.pageSize === 'number' ? res.pageSize : 20,
      source: res.source === 'algolia' ? 'algolia' : 'firestore',
    };
  } catch (err) {
    // Parse to a typed ExpectedError so the console.error includes the
    // category name (UnauthorizedError / RateLimitError / etc.) for
    // faster Sentry triage. The error is logged but NOT re-thrown —
    // search is a non-critical path; the caller falls back to the
    // client-side filter.
    const typed = parseHttpsError(err);
    log.error('[searchProducts] server search failed', { name: typed.name, message: typed.message });
    return {
      items: [],
      total: 0,
      page: 1,
      pageSize: params.pageSize ?? 20,
      source: 'firestore',
      failed: true,
    };
  }
}

// ─── useDebouncedSearch hook ────────────────────────────────────────────────

/**
 * V23-FRONTEND-SEARCH-GEO — useDebouncedSearch.
 *
 * Returns a debounced copy of `query` that only updates after the
 * user stops typing for `delayMs` (default 300ms). Used by
 * MarketplaceView to avoid firing a server search on every keystroke
 * (which would burn the 60/min rate limit + spam the network).
 *
 * Behavior:
 *   - On mount, the initial debounced value = the initial `query`
 *     (no leading-edge delay — if the user lands with a query
 *     already in the box, we don't make them wait 300ms).
 *   - On every `query` change, a timer is set. If `query` changes
 *     again before the timer fires, the previous timer is cleared
 *     (so only the LAST keystroke in a burst triggers the update).
 *   - On unmount, the pending timer is cleared (no setState after
 *     unmount — avoids the React "Can't perform a state update on
 *     an unmounted component" warning).
 *
 * @param query    The raw query string from the search input.
 * @param delayMs  Debounce window in ms (default 300).
 * @returns        The debounced query string.
 */
export function useDebouncedSearch(query: string, delayMs: number = 300): string {
  const [debounced, setDebounced] = useState<string>(query);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), delayMs);
    return () => clearTimeout(timer);
  }, [query, delayMs]);
  return debounced;
}
