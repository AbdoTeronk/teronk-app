import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Search, Star,
  Wheat, Apple, Carrot, Tractor, Droplets, FlaskConical, LandPlot, Package, LayoutGrid,
  Crown, Radio, SlidersHorizontal, X, ArrowUpDown, ShieldCheck,
  TrendingUp, TrendingDown, MapPin, Loader2, Sparkles, Bell
} from 'lucide-react';
import type { Product } from '../types';
import type { UserData } from '../types';
import type { MarketPrice } from '../lib/price-service';
import { fetchMarketPricesCached } from '../lib/price-service';
import { getCropEmoji } from '../lib/crop-emoji';
import { timeAgo } from '../lib/time-ago';
import ProductCard from './ProductCard';
import VipBannerCarousel from './VipBannerCarousel';
import landSunriseBanner from '../assets/land-field-hero.jpg';
// V21 Phase 20 — localized marketplace headings + counts.
import { useLocale } from '../lib/i18n';
// V57: gate saving a new search — createSavedSearchRemote has no
// free-tier fallback (see docs/FREE_TIER_MODE.md).
import { FREE_TIER_UNAVAILABLE } from '../lib/free-tier-flags';
// V23-FRONTEND-SEARCH-GEO — server-side search + geo search integration.
// `searchProducts` calls the searchProducts onCall (Algolia + Firestore
// fallback); `useDebouncedSearch` debounces the query input (300ms).
// `geoSearchProducts` calls the geoSearchProducts onCall (geohash +
// Haversine); `useUserLocation` wraps navigator.geolocation.
// getCurrentPosition with permission-denial handling + localized error.
import { searchProducts, useDebouncedSearch } from '../lib/search';
import { geoSearchProducts, useUserLocation } from '../lib/geo';
import { dataService } from '../lib/data-service';
import { comparePromotionTier, showsHomepageProminence, isPromotionActive } from '../lib/promotion-tiers';

interface MarketplaceViewProps {
  products: Product[];
  toggleFavorite: (id: string) => void;
  onProductSelect: (product: Product) => void;
  onAddProductClick: () => void;
  onLoadMore?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  /** Saved-search alerts ("بلغني لما ينزل قمح أرخص من X") need to know who
   *  to save the alert for, and a way to surface a success/error toast.
   *  Both optional — the button + logic just won't render/run without them
   *  (e.g. an anonymous visitor), same fallback pattern as the rest of the
   *  app's optional callback props. */
  currentUser?: UserData | null;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const CATEGORIES = [
  { id: 'all', ar: 'الكل', en: 'All', icon: LayoutGrid },
  { id: 'fruits', ar: 'فواكه', en: 'Fruits', icon: Apple },
  { id: 'vegetables', ar: 'خضروات', en: 'Vegetables', icon: Carrot },
  { id: 'grains', ar: 'حبوب', en: 'Grains', icon: Wheat },
  { id: 'equipment', ar: 'معدات', en: 'Equipment', icon: Tractor },
  { id: 'irrigation', ar: 'ري', en: 'Irrigation', icon: Droplets },
  { id: 'fertilizers', ar: 'مبيدات', en: 'Fertilizers', icon: FlaskConical },
  { id: 'lands', ar: 'أراضي', en: 'Lands', icon: LandPlot },
  { id: 'others', ar: 'أخرى', en: 'Others', icon: Package },
];

const MAJOR_CROPS = ['طماطم', 'بطاطس', 'بصل', 'خيار', 'فلفل رومي', 'باذنجان بلدي', 'كوسة', 'جزر', 'فاصولياء', 'بامية', 'ملوخية', 'ثوم', 'قلقاس', 'بطاطا'];

type SortOption = 'newest' | 'price_asc' | 'price_desc' | 'rating' | 'views';

const SORT_OPTIONS: { id: SortOption; ar: string; en: string }[] = [
  { id: 'newest', ar: 'الأحدث', en: 'Newest' },
  { id: 'price_asc', ar: 'السعر: من الأقل', en: 'Price: Low to High' },
  { id: 'price_desc', ar: 'السعر: من الأعلى', en: 'Price: High to Low' },
  { id: 'rating', ar: 'الأعلى تقييماً', en: 'Top Rated' },
  { id: 'views', ar: 'الأكثر مشاهدة', en: 'Most Viewed' },
];

const RATING_OPTIONS = [0, 3, 4, 4.5];

function MarketplaceView({
  products, toggleFavorite, onProductSelect, onAddProductClick,
  onLoadMore, hasMore, loadingMore, currentUser, showToast,
}: MarketplaceViewProps) {
  const { t, dir } = useLocale();
  const isRtl = dir === 'rtl';
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('all');
  const [locationFilter, setLocationFilter] = useState('all');
  const [ticker, setTicker] = useState<MarketPrice[]>([]);
  const [priceMeta, setPriceMeta] = useState<{ time: number; live: boolean; stale?: boolean } | null>(null);
  const [savingSearch, setSavingSearch] = useState(false);

  // ── Advanced search / filters ─────────────────────────────────────────
  const [showFilters, setShowFilters] = useState(false);
  const [priceMin, setPriceMin] = useState<string>('');
  const [priceMax, setPriceMax] = useState<string>('');
  const [minRating, setMinRating] = useState<number>(0);
  const [featuredOnly, setFeaturedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('newest');

  const activeFilterCount =
    (priceMin ? 1 : 0) + (priceMax ? 1 : 0) + (minRating > 0 ? 1 : 0) + (featuredOnly ? 1 : 0) + (sortBy !== 'newest' ? 1 : 0);



  // V48 PERF: useCallback to prevent unnecessary child re-renders
  const resetFilters = useCallback(() => {
    setPriceMin(''); setPriceMax(''); setMinRating(0); setFeaturedOnly(false); setSortBy('newest');
  }, []);

  // "بلغني لما ينزل قمح أرخص من X" — saves the CURRENT query/category/max-price
  // as a server-side alert (createSavedSearch). Only offered when there's
  // actually something to save (a text query, a specific category, or a max
  // price) — an unfiltered "alert me about everything" isn't useful and
  // would just spam the user on every new approved listing.
  const canSaveSearch = Boolean(query.trim() || cat !== 'all' || priceMax);
  const handleSaveSearch = useCallback(async () => {
    if (FREE_TIER_UNAVAILABLE.savedSearchCreate) {
      showToast?.(isRtl ? 'حفظ بحث جديد غير متاح مؤقتًا' : 'Saving a new search is temporarily unavailable', 'info');
      return;
    }
    if (!currentUser?.uid) {
      showToast?.(isRtl ? 'سجّل دخولك الأول عشان تحفظ البحث ده' : 'Sign in to save this search', 'info');
      return;
    }
    if (!canSaveSearch || savingSearch) return;
    setSavingSearch(true);
    try {
      await dataService.createSavedSearch({
        query: query.trim() || null,
        category: cat !== 'all' ? cat : null,
        maxPrice: priceMax ? Number(priceMax) : null,
      });
      showToast?.(isRtl ? 'تم حفظ البحث — هنبلغك أول ما يظهر إعلان مطابق' : 'Search saved — we\u2019ll notify you when a match appears', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : (isRtl ? 'تعذّر حفظ البحث' : 'Could not save search');
      showToast?.(message, 'error');
    } finally {
      setSavingSearch(false);
    }
  }, [currentUser?.uid, canSaveSearch, savingSearch, query, cat, priceMax, isRtl, showToast]);

  useEffect(() => {
    let mounted = true;
    void fetchMarketPricesCached().then(({ prices, time, live, stale }) => {
      if (!mounted) return;
      const major = prices.filter(p => MAJOR_CROPS.some(c => p.crop.includes(c)));
      setTicker((major.length >= 6 ? major : prices).slice(0, 18));
      setPriceMeta({ time, live, stale });
    });
    return () => { mounted = false; };
  }, []);

  // ── V23-FRONTEND-SEARCH-GEO — server-side search state ───────────────
  //
  //  `debouncedQuery` — the search input value, debounced 300ms via the
  //  `useDebouncedSearch` hook in src/lib/search.ts. Used as the trigger
  //  for the server search effect (we don't fire on every keystroke —
  //  would burn the 60/min rate limit + spam the network).
  //
  //  `serverResults` — null when no successful search has run yet (the
  //  grid falls back to client `filtered` array). Set to a Product[]
  //  (possibly empty) when the server responds. The displayed grid uses
  //  `serverResults` only when `debouncedQuery.trim().length >= 2` AND
  //  we have a response.
  //
  //  `serverSource` — 'algolia' / 'firestore' / null. Returned by the
  //  server for diagnostics (Algolia configured vs Firestore fallback).
  //  Not surfaced in the UI (would be dev-only diagnostic noise for
  //  regular users) — kept for future debugging/log tooling.
  const debouncedQuery = useDebouncedSearch(query, 300);
  const [serverResults, setServerResults] = useState<Product[] | null>(null);
  const [serverSearching, setServerSearching] = useState(false);
  const [, setServerSource] = useState<'algolia' | 'firestore' | null>(null);

  // ── V23-FRONTEND-SEARCH-GEO — geo search state ───────────────────────
  //
  //  `useUserLocation()` returns `{ position, loading, error, request }`.
  //  The caller drives the flow via `request()` (called from the geo
  //  toggle button onClick), then either `position` is set or `error`
  //  is set with the localized `search.locationDenied` message.
  //
  //  `geoActive` — toggled by the geo button. When true, the geo search
  //  effect fires (after `userPosition` is acquired) and the displayed
  //  grid switches to geo results (overriding server text search).
  //
  //  `geoRadiusKm` — default 50. User-adjustable via a dropdown that
  //  appears when geo is active. Server clamps to [1, 500].
  //
  //  `geoResults` — null when geo isn't active OR position not yet
  //  acquired. Set to a Product[] (possibly empty) when the server
  //  responds. The server returns GeoProduct[] (Product + distanceKm)
  //  but ProductCard doesn't currently accept a `distanceKm` prop, so
  //  we cast to Product[] and skip the distance badge (per the spec's
  //  "if ProductCard already accepts an optional distanceKm prop; if
  //  not, skip the badge and just filter" guidance).
  const { position: userPosition, loading: locationLoading, error: locationError, request: requestLocation } = useUserLocation();
  const [geoActive, setGeoActive] = useState(false);
  const [geoRadiusKm, setGeoRadiusKm] = useState(50);
  const [geoResults, setGeoResults] = useState<Product[] | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);

  // ── V23-FRONTEND-SEARCH-GEO — server search effect ──────────────────
  //
  //  Fires when `debouncedQuery` is >= 2 chars (the server's prefix
  //  matching on `nameLower` is too noisy for 1-char queries). When
  //  the query is empty / short, `serverResults` is cleared so the
  //  grid falls back to the client `filtered` array.
  //
  //  The effect is SKIPPED entirely when `geoActive` is true — geo
  //  mode overrides text search (the geo endpoint doesn't accept a
  //  text query, so firing both would waste a network call). When
  //  geo turns off, the effect re-runs with the current `debouncedQuery`.
  useEffect(() => {
    // Geo mode overrides text search — skip the server call entirely.
    if (geoActive) return;
    const q = debouncedQuery.trim();
    if (q.length < 2) {
      setServerResults(null);
      setServerSource(null);
      setServerSearching(false);
      return;
    }
    let cancelled = false;
    setServerSearching(true);
    // Map the client `SortOption` to the server's sort enum. The server
    // supports 'recent' / 'price_asc' / 'price_desc' only — 'rating' /
    // 'views' are client-only sorts (the server has no index for them).
    // For those, we pass 'recent' (server default); the client `filtered`
    // array's sort still applies if the user falls back to client mode.
    const sortMap: Record<SortOption, 'recent' | 'price_asc' | 'price_desc'> = {
      newest: 'recent',
      price_asc: 'price_asc',
      price_desc: 'price_desc',
      rating: 'recent',
      views: 'recent',
    };
    const min = priceMin.trim() !== '' ? Number(priceMin) : null;
    const max = priceMax.trim() !== '' ? Number(priceMax) : null;
    searchProducts({
      query: q,
      category: cat === 'all' ? null : cat,
      minPrice: min,
      maxPrice: max,
      sort: sortMap[sortBy] ?? 'recent',
      page: 1,
      pageSize: 30,
    }).then((res) => {
      if (cancelled) return;
      // Cloud Functions are unavailable on Firebase Spark. If the remote
      // search endpoint fails, preserve the working local catalog filters
      // instead of replacing the grid with a misleading empty result.
      setServerResults(res.failed ? null : res.items);
      setServerSource(res.failed ? null : res.source);
      setServerSearching(false);
    }).catch(() => {
      // searchProducts already swallows errors + returns an empty result,
      // so this catch is belt-and-suspenders. Reset to fallback state.
      if (cancelled) return;
      setServerResults(null);
      setServerSource(null);
      setServerSearching(false);
    });
    return () => { cancelled = true; };
  }, [debouncedQuery, cat, priceMin, priceMax, sortBy, geoActive]);

  // ── V23-FRONTEND-SEARCH-GEO — geo search effect ──────────────────────
  //
  //  Fires when `geoActive` is true AND `userPosition` is acquired.
  //  Calls `geoSearchProducts` with the current radius + category.
  //  Re-runs when the user adjusts the radius dropdown OR the category
  //  filter (so the user can narrow geo results to a specific category).
  useEffect(() => {
    if (!geoActive) {
      setGeoResults(null);
      return;
    }
    if (!userPosition) return; // waiting for useUserLocation to acquire
    let cancelled = false;
    setGeoLoading(true);
    geoSearchProducts({
      lat: userPosition.lat,
      lng: userPosition.lng,
      radiusKm: geoRadiusKm,
      category: cat === 'all' ? null : cat,
      page: 1,
      pageSize: 30,
    }).then((res) => {
      if (cancelled) return;
      setGeoResults(res.items);
      setGeoLoading(false);
    }).catch(() => {
      if (cancelled) return;
      setGeoResults(null);
      setGeoLoading(false);
    });
    return () => { cancelled = true; };
  }, [geoActive, userPosition, geoRadiusKm, cat]);

  // V23-FRONTEND-SEARCH-GEO — geo toggle click handler. Flips `geoActive`
  // and, if turning on AND we don't yet have a position, triggers the OS
  // permission prompt via `requestLocation()`. The geo search effect
  // above will fire once `userPosition` is set.
  const handleToggleGeo = useCallback(() => {
    setGeoActive((prev) => {
      const next = !prev;
      if (next && !userPosition && !locationLoading) {
        requestLocation();
      }
      return next;
    });
  }, [userPosition, locationLoading, requestLocation]);

  const availableLocations = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of products) {
      if (p.moderationStatus && p.moderationStatus !== 'approved') continue;
      if ((p as { hidden?: boolean }).hidden) continue;
      const loc = (isRtl ? p.location : p.locationEn).trim();
      if (!loc) continue;
      counts.set(loc, (counts.get(loc) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([loc]) => loc);
  }, [products, isRtl]);

  const filtered = useMemo(() => {
    const min = priceMin.trim() !== '' ? Number(priceMin) : null;
    const max = priceMax.trim() !== '' ? Number(priceMax) : null;
    const q = debouncedQuery.trim().toLowerCase();

    // V21 Phase 16 follow-up — only 'approved' products should appear in
    // the public marketplace. firestore.rules already silently filter
    // pending/rejected at the source (products read rule = owner || approved
    // || admin), so this is a defense-in-depth + efficiency filter — it
    // prevents a stale-cached or admin-passed pending product from ever
    // rendering in a shopper's grid. The data-service.ts query should
    // ALSO add `.where('moderationStatus', '==', 'approved')` server-side
    // to use the (moderationStatus, createdAt) composite index added in
    // V21-BACKEND; that change is owned by the data-service flow and is
    // documented here as a follow-up. The client filter below is the
    // safety net for any product that slips through either path.
    const result = products.filter(p => {
      const pm = p.moderationStatus;
      const matchModeration = !pm || pm === 'approved';
      const matchCat = cat === 'all' || p.category === cat;
      const itemLoc = (isRtl ? p.location : p.locationEn).trim();
      const matchLoc = locationFilter === 'all' || itemLoc === locationFilter;
      const matchQ = !q ||
        (isRtl ? p.title : p.titleEn).toLowerCase().includes(q) ||
        (isRtl ? p.location : p.locationEn).toLowerCase().includes(q) ||
        p.farmerName.toLowerCase().includes(q);
      const matchMin = min === null || p.price === null || p.price >= min;
      const matchMax = max === null || p.price === null || p.price <= max;
      const matchRating = p.rating >= minRating;
      const matchFeatured = !featuredOnly || isPromotionActive(p);
      return matchModeration && matchCat && matchLoc && matchQ && matchMin && matchMax && matchRating && matchFeatured;
    });

    const sorted = [...result];
    switch (sortBy) {
      case 'price_asc':
        sorted.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
        break;
      case 'price_desc':
        sorted.sort((a, b) => (b.price ?? -Infinity) - (a.price ?? -Infinity));
        break;
      case 'rating':
        sorted.sort((a, b) => b.rating - a.rating);
        break;
      case 'views':
        sorted.sort((a, b) => (b.views ?? 0) - (a.views ?? 0));
        break;
      default:
        break; // 'newest' — keep the incoming (already newest-first) order
    }
    return sorted;
  }, [products, cat, debouncedQuery, isRtl, priceMin, priceMax, minRating, featuredOnly, sortBy]);

  // V23-FRONTEND-SEARCH-GEO — derived `displayed` array.
  //
  //  Priority:
  //    1. Geo results (when `geoActive` and we have results OR are loading).
  //       Geo overrides text search because the geo endpoint doesn't accept
  //       a text query — they're mutually exclusive search modes.
  //    2. Server text-search results (when `debouncedQuery` >= 2 chars and
  //       we have a successful response). Falls back to client `filtered`
  //       on error or empty query.
  //    3. Client `filtered` array (existing behavior — preserves the
  //       category filter, sort dropdown, rating filter, etc.).
  //
  //  `usingServer` / `usingGeo` are also used to:
  //    - Toggle the "Searching…" loading badge above the grid.
  //    - Toggle the "Showing server results" status note.
  //    - Hide the "Load more" pagination button (server/geo results are
  //      first-page-only with a "Showing top N results" note — per the
  //      spec's "Pick the simpler one (just first page + note)" guidance).
  const usingGeo = geoActive && (geoLoading || geoResults !== null);
  const usingServer = !geoActive && debouncedQuery.trim().length >= 2 && (serverSearching || serverResults !== null);
  const displayed: Product[] = usingGeo
    ? (geoResults ?? [])
    : usingServer
      ? (serverResults ?? [])
      : filtered;

  // V60 — Sponsored banner pool: vip-tier only, independent of the
  // current search/filter (`displayed`) since this is a fixed promo
  // slot, not a search result — a vip listing should still show here
  // even while the visitor is searching for something else. Capped at
  // 4 (per the vip package's own promised scope — this isn't meant to
  // become an unbounded ad queue).
  const vipBannerProducts = useMemo(
    () => products.filter(p => isPromotionActive(p) && p.promotedPackage === 'vip').slice(0, 4),
    [products],
  );

  // V54 — Separate featured (VIP/promoted) products from regular ones
  const featuredProducts = displayed.filter(p => isPromotionActive(p)).sort(comparePromotionTier);
  const regularProducts = displayed.filter(p => !isPromotionActive(p));

  const isLoading = products.length === 0;

  return (
    <div className="space-y-3 sm:space-y-6">
      {/* V21 Phase 21 — h1 anchor for the marketplace tab. Skipped-before
          this tab had no top-level heading, so screen-reader users had no
          way to jump to "what is this page". */}
      <h1 className="sr-only">
        {isRtl ? 'سوق تيرونك الزراعي' : 'Teronk Agricultural Market'}
      </h1>

      {/* ===== بورصة أسعار سوق العبور (LIVE) - محسّنة ===== */}
      <div>
        <div className="flex items-stretch overflow-hidden rounded-xl border border-outline-variant/70 bg-surface shadow-sm">
          {/* شارة LIVE - محسّنة */}
          <div className="flex items-center gap-0.5 sm:gap-1.5 px-1.5 sm:px-4 bg-gradient-to-r from-primary to-primary/90 text-white font-semibold text-[9px] sm:text-xs shrink-0 z-10">
            <Radio className={`w-2.5 h-2.5 sm:w-4 sm:h-4 ${priceMeta?.live ? 'animate-pulse' : 'opacity-60'}`} />
            <span>{isRtl ? (priceMeta?.live ? 'مباشر' : 'البورصة') : (priceMeta?.live ? 'Live' : 'Prices')}</span>
          </div>
          {/* شريط التمرير - محسّن */}
          <div dir="ltr" className="relative flex-1 overflow-hidden py-1.5 min-h-[36px]">
            {ticker.length > 0 ? (
              <div key={`ticker-${ticker.length}`} className="teronk-marquee-track py-1">
                {[...ticker, ...ticker].map((t, i) => {
                  const up = (t.change ?? 0) > 0;
                  const flat = (t.change ?? 0) === 0;
                  const cropLower = t.crop.toLowerCase();
                  const isZucchini = t.crop.includes('كوسة') || t.crop.includes('كوسه') || cropLower.includes('zucchini') || cropLower.includes('courgette');
                  const isOkra = t.crop.includes('بامية') || t.crop.includes('باميه') || cropLower.includes('okra');
                  const emoji = isZucchini || isOkra ? '' : getCropEmoji(t.crop);
                  return (
                    <span key={i} className="inline-flex items-center gap-1 sm:gap-2 px-2 sm:px-5 text-xs sm:text-sm whitespace-nowrap border-r border-outline-variant/30 last:border-r-0">
                      {/* إيموجي المحصول — الكوسة مالهاش إيموجي رسمي في اليونيكود
                          (كانت بتاخد ورقة 🌿 عامة)، فبنعرض شكل كوسة حقيقي
                          كـ SVG صغير بدل الإيموجي هنا. */}
                      {isZucchini ? (
                        <svg width="20" height="20" viewBox="0 0 24 24" role="img" aria-label={t.crop} className="shrink-0">
                          <rect x="3" y="9.5" width="16" height="6.5" rx="3.25" fill="#3f7d20" transform="rotate(-18 11 12.75)" />
                          <rect x="3.6" y="10.6" width="14.5" height="1.6" rx="0.8" fill="#5fa032" opacity="0.7" transform="rotate(-18 11 12.75)" />
                          <path d="M17.5 6.2c.9-.6 2-.7 2.9-.2-.1 1-.6 1.9-1.5 2.5-.9.6-2 .7-2.9.2.1-1 .6-1.9 1.5-2.5Z" fill="#2f5c17" />
                        </svg>
                      ) : isOkra ? (
                        // البامية زي الكوسة، مالهاش إيموجي رسمي في اليونيكود —
                        // بنعرض قرون بامية كـ SVG بدل ما تاخد ورقة 🌿 عامة.
                        <svg width="20" height="20" viewBox="0 0 24 24" role="img" aria-label={t.crop} className="shrink-0">
                          <path d="M9 4.5c3.2.3 5.8 3 6.3 6.3.6 4-1.7 8.4-5.3 10.7-.6-4.3-.9-9-.9-11.8 0-1.9-.1-3.7-.1-5.2Z" fill="#4c7d1e" transform="rotate(8 10 12)" />
                          <path d="M9.3 5.2c1.9.4 3.6 1.8 4.4 3.7" stroke="#79ab3e" strokeWidth="1" strokeLinecap="round" fill="none" opacity="0.8" transform="rotate(8 10 12)" />
                          <path d="M7.5 3.3c.7-.5 1.6-.6 2.3-.2-.1.8-.5 1.5-1.2 2-.7.5-1.6.6-2.3.2.1-.8.5-1.5 1.2-2Z" fill="#3a5f16" />
                        </svg>
                      ) : (
                        <span className="text-sm sm:text-xl" role="img" aria-label={t.crop}>{emoji}</span>
                      )}
                      {/* اسم المحصول */}
                      <span className="font-semibold text-primary text-xs sm:text-sm">{t.crop}</span>
                      {/* السعر المتوسط + العملة سوا في شارة واحدة - أوضح وأحسن شكلاً */}
                      <span className="inline-flex items-baseline gap-1 bg-primary-container/40 rounded-full px-1.5 sm:px-2.5 py-0.5">
                        <span className="font-bold text-on-surface text-xs sm:text-base tabular-nums">{t.avg}</span>
                        <span className="text-on-surface-variant text-[9px] sm:text-3xs font-medium opacity-80">{isRtl ? 'ج.م/كجم' : 'EGP/kg'}</span>
                      </span>
                      {/* نسبة التغيير + أيقونة - محسّنة بشكل كبير */}
                      {!flat && (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold ${up
                          ? 'text-primary'
                          : 'text-error'}`}>
                          {up
                            ? <TrendingUp className="w-4.5 h-4.5 shrink-0 stroke-[2.5]" strokeWidth={2.5} />
                            : <TrendingDown className="w-4.5 h-4.5 shrink-0 stroke-[2.5]" strokeWidth={2.5} />}
                          <span className="tabular-nums">{Math.abs(t.change ?? 0).toFixed(1)}%</span>
                        </span>
                      )}
                      {flat && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-surface-container text-on-surface-variant">
                          <span className="w-4.5 h-4.5 flex items-center justify-center text-sm">→</span>
                          <span>0%</span>
                        </span>
                      )}
                      {/* النطاق */}
                      <span className="text-on-surface-variant text-xs font-medium opacity-75">({t.min}–{t.max})</span>
                    </span>
                  );
                })}
              </div>
            ) : (
              <div className="py-3 px-4 text-sm text-on-surface-variant flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                {isRtl ? 'جاري تحميل الأسعار...' : 'Loading prices...'}
              </div>
            )}
            <div className="absolute inset-y-0 left-0 w-4 sm:w-14 bg-gradient-to-r from-surface to-transparent pointer-events-none" />
            <div className="absolute inset-y-0 right-0 w-4 sm:w-14 bg-gradient-to-l from-surface to-transparent pointer-events-none" />
          </div>
        </div>
        {/* V54.1 — was toggling flex-row / flex-row-reverse by language on
            top of a physical `ml-auto`. `document.documentElement.dir` is
            already set globally (see lib/i18n.ts), so plain `flex` already
            flows correctly per direction on its own — the manual reversal
            fought that and, combined with the physical `ml-auto` (which
            never flips), pinned the Up/Down legend to the wrong side in
            RTL. Dropped the reversal and switched to the logical `ms-auto`
            so this follows text direction automatically in both languages. */}
        <div className="flex items-center gap-2 mt-1.5 px-1.5 text-3xs sm:text-xs text-on-surface-variant whitespace-nowrap overflow-x-auto hide-scroll">
          <span className="font-bold text-primary">📊 {isRtl ? <><span className="hidden sm:inline">الأسعار من </span>سوق العبور</> : <><span className="hidden sm:inline">Abour Market </span>Prices</>}</span>
          {priceMeta && priceMeta.time > 0 && <span className="opacity-75">· <span className="hidden sm:inline">{isRtl ? 'آخر تحديث: ' : 'Updated: '}</span>{timeAgo(priceMeta.time, isRtl)}</span>}
          <span className="flex items-center gap-2 ms-auto">
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-3xs font-semibold text-primary shrink-0">
              <TrendingUp className="w-3.5 h-3.5" /> {isRtl ? 'ارتفع ↑' : 'Up ↑'}
            </span>
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-3xs font-semibold text-error shrink-0">
              <TrendingDown className="w-3.5 h-3.5" /> {isRtl ? 'انخفض ↓' : 'Down ↓'}
            </span>
          </span>
        </div>
      </div>

      {/* ===== VIP Corporate Package Banner ===== */}
      {vipBannerProducts.length > 0 ? (
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        >
          <VipBannerCarousel isRtl={isRtl} products={vipBannerProducts} onSelect={onProductSelect} />
        </motion.div>
      ) : (
      <motion.section
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        className="relative overflow-hidden rounded-2xl"
      >
        {/* Land + sunrise banner artwork — this is the promotional banner
            for the home page, using the same visual as the Lands header. */}
        <div
          className="absolute inset-0 bg-cover"
          style={{ backgroundImage: `url(${landSunriseBanner})`, backgroundPosition: 'center 70%' }}
        />
        <div className="absolute inset-0" style={{ background: 'var(--color-vip-gradient)', opacity: 0.82 }} />
        <div className="absolute -top-20 -left-20 w-72 h-72 rounded-full bg-[var(--color-primary)]/40 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-16 -right-16 w-64 h-64 rounded-full bg-[var(--color-gold-light)]/15 blur-3xl pointer-events-none" />
        <div className="absolute inset-0 opacity-[0.04] pointer-events-none"
          style={{ backgroundImage: 'radial-gradient(#ffffff 1px, transparent 1px)', backgroundSize: '24px 24px' }} />

        <div className="relative flex flex-row items-center justify-between gap-2.5 sm:gap-4 px-3.5 py-3 sm:px-6 sm:py-5 md:px-8 md:py-7">
          <div className="flex items-center gap-4 flex-1 min-w-0">
            <div className="w-10 h-10 sm:w-12 sm:h-12 md:w-16 md:h-16 rounded-xl sm:rounded-2xl flex items-center justify-center shadow-lg shrink-0"
              style={{
                background: 'var(--color-gold-gradient)',
                boxShadow: '0 4px 20px rgba(var(--color-gold-rgb), 0.35)',
              }}
            >
              <Crown className="w-7 h-7 md:w-8 md:h-8 text-[var(--color-gold-text)]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className="inline-flex items-center gap-1 text-3xs font-semibold px-2.5 py-0.5 rounded-full uppercase tracking-wider"
                  style={{
                    background: 'rgba(var(--color-gold-rgb), 0.2)',
                    color: 'var(--color-gold-light)',
                    border: '1px solid rgba(var(--color-gold-rgb), 0.3)',
                  }}
                >
                  <Crown className="w-3 h-3" />
                  {isRtl ? 'مميز' : 'Premium'}
                </span>
              </div>
              <h2 className="font-display text-base sm:text-xl md:text-2xl lg:text-[1.7rem] font-extrabold text-white leading-tight">
                {t('vip.title')}
              </h2>
              <p className="text-white/75 text-3xs sm:text-xs md:text-sm mt-0.5 sm:mt-1 leading-snug line-clamp-1 sm:line-clamp-none">
                {t('vip.features')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => onAddProductClick()}
              className="flex items-center gap-2 font-semibold text-xs sm:text-sm px-5 py-2.5 sm:px-6 sm:py-3 rounded-full shadow-lg transition-all shrink-0"
              style={{
                background: 'var(--color-gold-gradient)',
                color: 'var(--color-gold-text)',
                boxShadow: '0 4px 16px rgba(var(--color-gold-rgb), 0.4)',
              }}
            >
              <Crown className="w-4 h-4" />
              {t('vip.cta')}
            </motion.button>
          </div>
        </div>
      </motion.section>
      )}



      {/* ===== بحث الإعلانات (السوق) ===== */}
      <section>
        <div className="flex items-end justify-between mb-2 sm:mb-4">
          <h2 className="font-display text-2xl font-extrabold text-on-surface">
            {isRtl ? 'أحدث الإعلانات' : 'Latest Listings'}
          </h2>
          <span className="text-xs font-medium text-on-surface-variant bg-surface-container-low px-3 py-1.5 rounded-full">
            {/* a11y: contrast review needed — text-on-surface-variant on
                surface-container-low measures ~5.5:1 in light mode (passes
                AA for normal text); keep but revisit if the surface
                lightens further. */}
            {t('market.adsCount', { count: displayed.length })}
          </span>
        </div>

        <div className="space-y-2 sm:space-y-4 mb-2.5 sm:mb-5">
          <div className="flex items-center gap-2 w-full md:w-auto">
            <div className="relative flex-1 md:w-96">
              <Search className={`absolute top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-variant ${isRtl ? 'right-3.5' : 'left-3.5'}`} />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={t('product.search')}
                aria-label={t('product.search')}
                className={`w-full bg-surface border border-outline-variant rounded-full py-2 sm:py-2.5 ${isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'} text-sm outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/15 transition-all placeholder:text-on-surface-variant/60 shadow-sm`}
              />
            </div>
            <button
              onClick={() => setShowFilters(v => !v)}
              className={`relative flex items-center gap-1.5 px-3.5 py-2.5 rounded-full text-xs font-medium border transition-all shrink-0 ${
                showFilters || activeFilterCount > 0
                  ? 'bg-primary text-on-primary border-primary shadow-sm'
                  : 'bg-surface text-on-surface-variant border-outline-variant hover:border-secondary/50 hover:text-primary'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span className="hidden sm:inline">{isRtl ? 'فلاتر' : 'Filters'}</span>
              {activeFilterCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 w-4.5 h-4.5 flex items-center justify-center rounded-full bg-tertiary text-on-tertiary-container text-3xs font-semibold">
                  {activeFilterCount}
                </span>
              )}
            </button>
            {canSaveSearch && (
              <button
                type="button"
                onClick={handleSaveSearch}
                disabled={savingSearch || FREE_TIER_UNAVAILABLE.savedSearchCreate}
                title={
                  FREE_TIER_UNAVAILABLE.savedSearchCreate
                    ? (isRtl ? 'حفظ بحث جديد غير متاح مؤقتًا' : 'Saving a new search is temporarily unavailable')
                    : (isRtl ? 'بلغني لما يظهر إعلان مطابق' : 'Notify me about matching listings')
                }
                className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-full text-xs font-medium border transition-all shrink-0 bg-surface text-on-surface-variant border-outline-variant hover:border-secondary/50 hover:text-primary disabled:opacity-60"
              >
                {savingSearch ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}
                <span className="hidden sm:inline">{isRtl ? 'احفظ البحث' : 'Save search'}</span>
              </button>
            )}
            {/* V23-FRONTEND-SEARCH-GEO — geo toggle button. Calls useUserLocation
                (via handleToggleGeo) on first activation to trigger the OS
                permission prompt, then geoSearchProducts once the position is
                acquired. When active, the displayed grid switches to geo
                results (overriding server text search). The radius dropdown
                lets the user widen/narrow the search cell. */}
            <button
              onClick={handleToggleGeo}
              aria-pressed={geoActive}
              aria-label={t('search.useLocation')}
              className={`flex items-center gap-1.5 px-3.5 py-2.5 rounded-full text-xs font-medium border transition-all shrink-0 ${
                geoActive
                  ? 'bg-primary text-on-primary border-primary shadow-sm'
                  : 'bg-surface text-on-surface-variant border-outline-variant hover:border-secondary/50 hover:text-primary'
              }`}
            >
              {locationLoading || geoLoading
                ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                : <MapPin className="w-4 h-4" aria-hidden="true" />}
              <span className="hidden sm:inline">{t('search.useLocation')}</span>
              {geoActive && (
                <span className="text-3xs opacity-80">· {geoRadiusKm} {isRtl ? "كم" : "km"}</span>
              )}
            </button>
            {geoActive && (
              <select
                value={geoRadiusKm}
                onChange={e => setGeoRadiusKm(Number(e.target.value))}
                aria-label={t('search.radius')}
                className="bg-surface border border-outline-variant rounded-full px-3 py-2 text-xs font-medium text-on-surface-variant shrink-0 outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/15"
              >
                {[10, 25, 50, 100, 250].map(km => (
                  <option key={km} value={km}>{km} {isRtl ? "كم" : "km"}</option>
                ))}
              </select>
            )}
          </div>
          {/* V23-FRONTEND-SEARCH-GEO — inline error message shown when the
              user denies the OS-level location permission (or geolocation
              is unavailable / timed out). Surfaced via the i18n
              `search.locationDenied` string from useUserLocation. */}
          {geoActive && locationError && (
            <p className="text-3xs sm:text-xs font-medium text-on-surface-variant bg-surface-container-low border border-outline-variant/50 rounded-xl px-3 py-1.5 -mt-1">{isRtl ? "يمكنك اختيار المحافظة من الفلاتر أدناه بدل تحديد الموقع التلقائي." : locationError}</p>
          )}

          <AnimatePresence>
            {showFilters && (
              <>
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setShowFilters(false)}
                  className="fixed inset-0 bg-black/40 backdrop-blur-[1px] z-[125] sm:hidden"
                  aria-hidden="true"
                />
                <motion.div
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 24 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  className="fixed inset-x-0 bottom-0 z-[130] max-h-[82dvh] overflow-y-auto overscroll-contain sm:static sm:z-auto sm:max-h-none sm:overflow-visible"
                >
                  <div className="bg-surface sm:bg-surface-container-low border-t sm:border border-outline-variant/70 rounded-t-3xl sm:rounded-2xl p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-4 space-y-3.5 shadow-2xl sm:shadow-none">
                    <div className="flex items-center justify-between sm:hidden pb-1">
                      <div className="w-10 h-1 rounded-full bg-outline-variant/80 mx-auto" />
                      <button
                        type="button"
                        onClick={() => setShowFilters(false)}
                        className="absolute top-3 end-3 p-1.5 rounded-full bg-surface-container text-on-surface-variant"
                        aria-label={isRtl ? 'إغلاق الفلاتر' : 'Close filters'}
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-end gap-3 sm:gap-4">
                    <div className="min-w-0 sm:min-w-[140px]">
                      <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                        {isRtl ? 'أقل سعر' : 'Min price'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={priceMin}
                        onChange={e => setPriceMin(e.target.value)}
                        placeholder="0"
                        className="w-full bg-surface border border-outline-variant rounded-lg px-3 py-2 text-sm outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/15"
                      />
                    </div>
                    <div className="min-w-0 sm:min-w-[140px]">
                      <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                        {isRtl ? 'أعلى سعر' : 'Max price'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={priceMax}
                        onChange={e => setPriceMax(e.target.value)}
                        placeholder={isRtl ? 'بدون حد' : 'No limit'}
                        className="w-full bg-surface border border-outline-variant rounded-lg px-3 py-2 text-sm outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/15"
                      />
                    </div>
                    <div className="min-w-[160px]">
                      <label className="flex items-center gap-1 text-xs font-medium text-on-surface-variant mb-1.5">
                        <ArrowUpDown className="w-3 h-3" />
                        {isRtl ? 'الترتيب' : 'Sort by'}
                      </label>
                      <select
                        value={sortBy}
                        onChange={e => setSortBy(e.target.value as SortOption)}
                        className="w-full bg-surface border border-outline-variant rounded-lg px-3 py-2 text-sm outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/15"
                      >
                        {SORT_OPTIONS.map(s => (
                          <option key={s.id} value={s.id}>{isRtl ? s.ar : s.en}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      onClick={() => setFeaturedOnly(v => !v)}
                      className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border transition-all ${
                        featuredOnly
                          ? 'bg-tertiary text-on-tertiary-container border-tertiary'
                          : 'bg-surface text-on-surface-variant border-outline-variant hover:border-tertiary/50'
                      }`}
                    >
                      <ShieldCheck className="w-4 h-4" />
                      {isRtl ? 'مميز فقط' : 'Featured only'}
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-on-surface-variant mb-1.5">
                      {isRtl ? 'أقل تقييم' : 'Minimum rating'}
                    </label>
                    <div className="flex gap-2 flex-wrap">
                      {RATING_OPTIONS.map(r => (
                        <button
                          key={r}
                          onClick={() => setMinRating(r)}
                          className={`flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                            minRating === r
                              ? 'bg-primary text-on-primary border-primary'
                              : 'bg-surface text-on-surface-variant border-outline-variant hover:border-secondary/50'
                          }`}
                        >
                          {r === 0 ? (isRtl ? 'الكل' : 'Any') : <>{r}<Star className="w-3 h-3 fill-current" />+</>}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    {activeFilterCount > 0 ? (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="flex items-center gap-1 text-xs font-medium text-on-surface-variant hover:text-primary transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                        {isRtl ? 'إعادة تعيين' : 'Reset'}
                      </button>
                    ) : <span />}
                    <button
                      type="button"
                      onClick={() => setShowFilters(false)}
                      className="sm:hidden px-5 py-2 bg-primary text-on-primary rounded-full text-xs font-semibold active:scale-95 transition-transform"
                    >
                      {isRtl ? 'تطبيق الفلاتر' : 'Apply filters'}
                    </button>
                  </div>
                </div>
              </motion.div>
              </>
            )}
          </AnimatePresence>

          <div className="flex gap-2 overflow-x-auto hide-scroll pb-1">
            {CATEGORIES.map(c => {
              const active = cat === c.id;
              return (
                <button
                  key={c.id}
                  onClick={() => setCat(c.id)}
                  aria-pressed={active}
                  className={`flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium whitespace-nowrap border transition-all duration-200 ${
                    active
                      ? 'bg-primary text-on-primary border-primary shadow-sm scale-[1.03]'
                      : 'bg-surface text-on-surface-variant border-outline-variant hover:border-secondary/50 hover:text-primary'
                  }`}
                >
                  <c.icon className="w-4 h-4" />
                  {isRtl ? c.ar : c.en}
                </button>
              );
            })}
          </div>

          {availableLocations.length >= 2 && (
            <div className="flex items-center gap-1.5 overflow-x-auto hide-scroll pt-1">
              <button
                type="button"
                onClick={() => setLocationFilter('all')}
                aria-pressed={locationFilter === 'all'}
                className={`px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold whitespace-nowrap border transition-colors active:scale-95 ${
                  locationFilter === 'all'
                    ? 'bg-secondary/20 text-secondary border-secondary/40'
                    : 'bg-surface text-on-surface-variant border-outline-variant hover:border-secondary/40'
                }`}
              >
                {isRtl ? 'كل المحافظات' : 'All Locations'}
              </button>
              {availableLocations.map((loc) => {
                const active = locationFilter === loc;
                return (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => setLocationFilter(active ? 'all' : loc)}
                    aria-pressed={active}
                    className={`px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold whitespace-nowrap border transition-colors active:scale-95 ${
                      active
                        ? 'bg-secondary/20 text-secondary border-secondary/40'
                        : 'bg-surface text-on-surface-variant border-outline-variant hover:border-secondary/40'
                    }`}
                  >
                    {loc}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* V23-FRONTEND-SEARCH-GEO — "Searching…" loading badge. Shown while
            a server search OR geo search OR location acquisition is in flight.
            Renders ABOVE the grid (the existing grid stays visible underneath
            — better UX than unmounting the existing results). */}
        <AnimatePresence>
          {(serverSearching || geoLoading || locationLoading) && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="flex items-center gap-2 mb-3 px-3 py-2 rounded-lg bg-surface-container-low border border-outline-variant/60 text-xs font-medium text-on-surface-variant"
              role="status"
              aria-live="polite"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" aria-hidden="true" />
              {t('search.searching')}
            </motion.div>
          )}
        </AnimatePresence>

        {/* V23-FRONTEND-SEARCH-GEO — status note. Shown when the grid is
            displaying server results OR geo results (not the client
            `filtered` array). Per the spec's "Pick the simpler one (just
            first page + note)" guidance, server/geo results are first-page
            only; the note tells the user the result set is server-curated. */}
        {(usingServer || usingGeo) && !isLoading && displayed.length > 0 && (
          <p className="text-xs font-medium text-on-surface-variant mb-3">
            {t('search.serverResults')}
            {usingGeo && userPosition ? ` · ${geoRadiusKm} ${isRtl ? 'كم' : 'km'}` : ''}
          </p>
        )}

        {isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-4 md:gap-5">
            {[...Array(8)].map((_, i) => (
              <div key={i} className="bg-surface rounded-2xl border border-outline-variant/50 overflow-hidden shadow-sm animate-pulse">
                <div className="aspect-[4/3] sm:aspect-square bg-surface-container" />
                <div className="p-2.5 sm:p-4 space-y-2">
                  <div className="h-4 bg-surface-container rounded w-3/4" />
                  <div className="h-3 bg-surface-container rounded w-1/2" />
                  <div className="h-6 bg-surface-container rounded w-1/3" />
                </div>
              </div>
            ))}
          </div>
        ) : displayed.length === 0 ? (
          <div className="text-center py-10 px-4 bg-surface rounded-2xl border border-outline-variant/50 shadow-xs my-2">
            <div className="text-5xl mb-3">🌱</div>
            <p className="font-bold text-on-surface-variant">
              {/* V23-FRONTEND-SEARCH-GEO: when server/geo search returned 0
                  hits, use the more specific `search.noResults` message;
                  otherwise (client-filter empty) keep the legacy wording. */}
              {(usingServer || usingGeo)
                ? t('search.noResults')
                : (isRtl ? 'لا توجد إعلانات مطابقة' : 'No matching listings')}
            </p>
            {(activeFilterCount > 0 || query || geoActive) && (
              <button
                onClick={() => { resetFilters(); setQuery(''); setGeoActive(false); }}
                className="mt-3 text-xs font-medium text-primary hover:underline"
              >
                {isRtl ? 'مسح البحث والفلاتر' : 'Clear search & filters'}
              </button>
            )}
          </div>
        ) : (
          <>
            {/* V54 — Featured Products Section (VIP/Promoted Ads) */}
            {featuredProducts.length > 0 && (
              <div className="mb-8">
                {/* Featured Section Header */}
                <div className="flex items-center gap-3 mb-4">
                  <div 
                    className="w-10 h-10 rounded-xl flex items-center justify-center vip-glow"
                    style={{ background: 'var(--color-gold-gradient)' }}
                  >
                    <Crown className="w-5 h-5 text-[var(--color-gold-text)] crown-float" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-bold text-vip-gold" style={{ 
                      backgroundImage: 'var(--color-gold-gradient)',
                      WebkitBackgroundClip: 'text',
                      backgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                    }}>
                      {isRtl ? 'إعلانات مميزة' : 'Featured Listings'}
                    </h2>
                    <p className="text-xs text-on-surface-variant">
                      {isRtl ? `${featuredProducts.length} إعلان مميز في الصدارة` : `${featuredProducts.length} featured ads at the top`}
                    </p>
                  </div>
                  <div className="ml-auto flex items-center gap-1 px-3 py-1 rounded-full text-3xs font-semibold uppercase tracking-wider"
                    style={{ 
                      background: 'var(--color-secondary-container)',
                      color: 'var(--color-secondary)',
                    }}
                  >
                    <Sparkles className="w-3 h-3" />
                    {isRtl ? 'مميز' : 'VIP'}
                  </div>
                </div>

                {/* Featured Products — horizontal snap-scroll carousel (not a
                    static grid) when there's more than one, for a smoother
                    "flowing" feel between promoted products; single-item
                    case still just centers/fills naturally. */}
                <div className="flex overflow-x-auto snap-x snap-mandatory gap-4 md:gap-5 pb-2 -mx-1 px-1 scrollbar-hide">
                  {featuredProducts.map((p, i) => {
                    // BUG FIX (V59): this used to apply the gold-crown/
                    // homepage-prominent treatment to EVERY isFeatured
                    // product regardless of which package they paid for —
                    // a 200 EGP basic listing looked identical to a
                    // 10,000 EGP vip one. Per AD_PACKAGES' own promised
                    // features, "ظهور بارز في الصفحة الرئيسية" (prominent
                    // homepage placement) is a golden/vip-only feature.
                    const isProminent = showsHomepageProminence(p.promotedPackage);
                    return (
                    <div
                      key={p.id}
                      className="relative group shrink-0 snap-start w-[78%] xs:w-[62%] sm:w-[45%] lg:w-[31%] xl:w-[23%]"
                    >
                      {isProminent && (
                        <>
                          {/* Gold border glow effect on hover */}
                          <div className="absolute -inset-0.5 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                            style={{
                              background: 'var(--color-gold-gradient)',
                              zIndex: -1,
                              filter: 'blur(8px)',
                            }}
                          />
                          {/* Crown badge on card */}
                          <div className="absolute top-2 left-2 z-10 w-7 h-7 rounded-full flex items-center justify-center shadow-lg crown-float"
                            style={{
                              background: 'var(--color-gold-gradient)',
                              boxShadow: '0 2px 10px rgba(var(--color-gold-rgb), 0.4)',
                            }}
                          >
                            <Crown className="w-3.5 h-3.5 text-[var(--color-gold-text)]" />
                          </div>
                        </>
                      )}
                      <ProductCard
                        product={p}
                        index={i}
                        onSelect={onProductSelect}
                        onToggleFavorite={toggleFavorite}
                        isFeaturedCard={isProminent}
                      />
                    </div>
                    );
                  })}
                </div>

                {/* Visual Separator between Featured and Regular products */}
                {regularProducts.length > 0 && (
                  <div className="flex items-center gap-4 mt-8 mb-6">
                    <div className="flex-1 h-px bg-gradient-to-r from-transparent via-[var(--color-gold-light)]/40 to-transparent" />
                    <div className="flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-medium text-on-surface-variant"
                      style={{ 
                        background: 'var(--color-surface-container)',
                        border: '1px solid var(--color-outline-variant)',
                      }}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                      {isRtl ? 'جميع الإعلانات' : 'All Listings'}
                    </div>
                    <div className="flex-1 h-px bg-gradient-to-r from-transparent via-[var(--color-gold-light)]/40 to-transparent" />
                  </div>
                )}
              </div>
            )}

            {/* Regular Products Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-4 md:gap-5">
              {regularProducts.map((p, i) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  index={i}
                  onSelect={onProductSelect}
                  onToggleFavorite={toggleFavorite}
                />
              ))}
            </div>
          </>
        )}

        {/* BUG FIX: previously there was no way to reach anything past the
            first 30 listings fetched from Firestore — this button pages in
            more via App.tsx's handleLoadMoreProducts.
            V23-FRONTEND-SEARCH-GEO: hidden when server/geo search is active
            (server results are first-page-only with a status note above —
            per the spec's "Pick the simpler one (just first page + note)").
            The button re-appears when the user clears the search query /
            toggles geo off, returning to the client-filtered grid. */}
        {hasMore && !usingServer && !usingGeo && (
          <div className="flex justify-center mt-6">
            <button
              onClick={onLoadMore}
              disabled={loadingMore}
              className="px-6 py-2.5 rounded-xl bg-primary text-white text-sm font-medium shadow-md hover:opacity-90 disabled:opacity-60 transition-opacity"
            >
              {loadingMore
                ? (isRtl ? 'جاري التحميل...' : 'Loading...')
                : (isRtl ? 'تحميل المزيد' : 'Load more')}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
// === END ===

// V48 PERF: Wrap in React.memo — MarketplaceView is a 794-line component
// that re-renders on every parent state change (locale, toast, dark mode toggle).
// Only re-render when the props that actually affect the output change.
const MarketplaceViewMemo = React.memo(MarketplaceView, (prev, next) =>
  prev.products === next.products &&
  prev.toggleFavorite === next.toggleFavorite &&
  prev.onProductSelect === next.onProductSelect &&
  prev.onAddProductClick === next.onAddProductClick &&
  prev.hasMore === next.hasMore &&
  prev.loadingMore === next.loadingMore
);
export default MarketplaceViewMemo;