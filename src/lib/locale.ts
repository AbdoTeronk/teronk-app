// ============================================================
//  🌍 Teronk Global Engine — لغة وعملة تلقائية لأي دولة في العالم
// ============================================================
//
//  v36 (2025-08): FX fallback redesigned with TTL / freshness /
//  last-known-good + "last updated" display.
//
//  Flow on every read:
//    1. Live FX (Frankfurter API) — 1-day ECB reference rates
//    2. Validated cache (localStorage, TTL 6h)
//    3. Last-known-good rate (from a previous successful fetch,
//       kept indefinitely as long as it has a timestamp)
//    4. Hard fallback (FALLBACK_RATES) — only when ALL of the
//       above fail. The UI MUST surface "fallback mode" so the
//       user never mistakes a stale rate for a live one.
//
//  Consumers MUST use `getRatesWithFreshness()` (not `FALLBACK_RATES`
//  directly) — it returns the rate map + metadata (source, age, ttl)
//  so the UI can show "last updated X minutes ago" or "showing
//  fallback rates — last sync failed".
// ============================================================

import type { Product } from '../types';
import { createLogger } from './logger';

const log = createLogger('lib:locale');

// ---------- 1) كشف اللغة من الدولة ----------
const ARABIC_COUNTRIES = new Set([
  'EG','SA','AE','JO','LB','SY','IQ','YE','OM','BH','QA','KW','PS',
  'DZ','MA','TN','LY','SD','SO','DJ','KM','MR'
]);

export const detectLanguage = (countryCode: string): 'ar' | 'en' =>
  ARABIC_COUNTRIES.has(countryCode) ? 'ar' : 'en';

// ---------- 2) كشف العملة من الدولة ----------
const COUNTRY_CURRENCY: Record<string, string> = {
  // الخليج والشرق الأوسط
  EG:'EGP', SA:'SAR', AE:'AED', QA:'QAR', KW:'KWD', BH:'BHD', OM:'OMR',
  JO:'JOD', LB:'LBP', SY:'SYP', IQ:'IQD', YE:'YER', PS:'ILS',
  // شمال أفريقيا
  MA:'MAD', DZ:'DZD', TN:'TND', LY:'LYD', SD:'SDG',
  // شرق أفريقيا
  KE:'KES', ET:'ETB', TZ:'TZS', UG:'UGX', RW:'RWF', SO:'SOS', DJ:'DJF',
  // غرب أفريقيا
  NG:'NGN', GH:'GHS', SN:'XOF', CI:'XOF', ML:'XOF', BF:'XOF', NE:'XOF',
  // جنوب أفريقيا
  ZA:'ZAR', BW:'BWP', NA:'NAD', MZ:'MZN', ZM:'ZMW', AO:'AOA',
  // أوروبا
  FR:'EUR', DE:'EUR', ES:'EUR', IT:'EUR', PT:'EUR', NL:'EUR', BE:'EUR',
  AT:'EUR', IE:'EUR', FI:'EUR', GR:'EUR', GB:'GBP', CH:'CHF', SE:'SEK',
  NO:'NOK', DK:'DKK', PL:'PLN', CZ:'CZK', HU:'HUF', UA:'UAH', RU:'RUB', TR:'TRY',
  // الأمريكتان
  US:'USD', CA:'CAD', MX:'MXN', BR:'BRL', AR:'ARS', CL:'CLP', CO:'COP', PE:'PEN',
  // آسيا
  IN:'INR', PK:'PKR', BD:'BDT', CN:'CNY', JP:'JPY', KR:'KRW', TH:'THB',
  VN:'VND', PH:'PHP', ID:'IDR', MY:'MYR', SG:'SGD',
  // أوقيانوسيا
  AU:'AUD', NZ:'NZD',
};

export const detectCurrency = (countryCode: string): string =>
  COUNTRY_CURRENCY[countryCode] || 'USD';

// ---------- 3) بيانات العملات (الرمز + الكسور العشرية) ----------
export const CURRENCY_INFO: Record<string, { ar: string; en: string; decimals: number }> = {
  EGP:{ar:'ج.م',en:'EGP',decimals:2}, SAR:{ar:'ر.س',en:'SAR',decimals:2},
  AED:{ar:'د.إ',en:'AED',decimals:2}, QAR:{ar:'ر.ق',en:'QAR',decimals:2},
  KWD:{ar:'د.ك',en:'KWD',decimals:3}, BHD:{ar:'د.ب',en:'BHD',decimals:3},
  OMR:{ar:'ر.ع',en:'OMR',decimals:3}, JOD:{ar:'د.أ',en:'JOD',decimals:3},
  LBP:{ar:'ل.ل',en:'LBP',decimals:0}, IQD:{ar:'د.ع',en:'IQD',decimals:0},
  MAD:{ar:'د.م',en:'MAD',decimals:2}, DZD:{ar:'د.ج',en:'DZD',decimals:2},
  TND:{ar:'د.ت',en:'TND',decimals:3}, KES:{ar:'ش.ك',en:'KES',decimals:2},
  NGN:{ar:'₦',en:'NGN',decimals:2}, ZAR:{ar:'ر.ج',en:'ZAR',decimals:2},
  GHS:{ar:'س.غ',en:'GHS',decimals:2}, ETB:{ar:'ب.إ',en:'ETB',decimals:2},
  USD:{ar:'$',en:'$',decimals:2},   EUR:{ar:'€',en:'€',decimals:2},
  GBP:{ar:'£',en:'£',decimals:2},   CHF:{ar:'ف.س',en:'CHF',decimals:2},
  TRY:{ar:'ل.ت',en:'TRY',decimals:2}, INR:{ar:'₹',en:'INR',decimals:2},
  PKR:{ar:'ر.ب',en:'PKR',decimals:0}, BDT:{ar:'৳',en:'BDT',decimals:0},
  CNY:{ar:'ي.ص',en:'CNY',decimals:2}, JPY:{ar:'¥',en:'JPY',decimals:0},
  KRW:{ar:'و.ك',en:'KRW',decimals:0}, IDR:{ar:'ر.إ',en:'IDR',decimals:0},
  MYR:{ar:'ر.م',en:'MYR',decimals:2}, SGD:{ar:'د.س',en:'SGD',decimals:2},
  AUD:{ar:'د.أ',en:'AUD',decimals:2}, CAD:{ar:'د.ك',en:'CAD',decimals:2},
  BRL:{ar:'ر.ب',en:'BRL',decimals:2}, MXN:{ar:'ب.م',en:'MXN',decimals:2},
  RUB:{ar:'ر.ر',en:'RUB',decimals:2}, UAH:{ar:'هـ.أ',en:'UAH',decimals:2},
  PLN:{ar:'ز.ب',en:'PLN',decimals:2}, SEK:{ar:'ك.س',en:'SEK',decimals:2},
  NOK:{ar:'ك.ن',en:'NOK',decimals:2}, DKK:{ar:'ك.د',en:'DKK',decimals:2},
  NZD:{ar:'د.ن',en:'NZD',decimals:2}, ILS:{ar:'ش.ج',en:'ILS',decimals:2},
  XOF:{ar:'ف.س',en:'XOF',decimals:0},
};

// ---------- 4) أسعار الصرف (1 دولار = كم؟) — HARDCODED FALLBACK ONLY ----------
//
// ⚠️  This is the EMERGENCY-ONLY fallback used when:
//      - Frankfurter API is unreachable AND
//      - No previously-cached rate exists in localStorage
//
//    Values reflect approximate August 2025 rates and WILL drift.
//    Consumers MUST use `getRatesWithFreshness()` so the UI shows
//    "fallback mode" — never display these as if they were live.
//
export const FALLBACK_RATES: Record<string, number> = {
  USD:1, EGP:48.5, SAR:3.75, AED:3.67, QAR:3.64, KWD:0.31, BHD:0.376,
  OMR:0.385, JOD:0.71, LBP:89500, IQD:1310, MAD:10.0, DZD:134, TND:3.1,
  KES:129, NGN:1520, ZAR:18.4, GHS:15.6, ETB:58, EUR:0.92, GBP:0.79,
  CHF:0.88, TRY:34, INR:83.5, PKR:278, BDT:117, CNY:7.2, JPY:150, KRW:1330,
  IDR:15800, MYR:4.4, SGD:1.34, AUD:1.5, CAD:1.36, BRL:5.4, MXN:17.2,
  RUB:92, UAH:41, PLN:3.9, SEK:10.4, NOK:10.6, DKK:6.9, NZD:1.63, ILS:3.7, XOF:600,
};

// ---------- 5) Typed freshness metadata + cache TTL ----------
//
//  Every rate map now carries provenance metadata so the UI can:
//    - Show "last updated X minutes ago" (live source)
//    - Show "showing cached rates — last sync failed" (cached source)
//    - Show "fallback rates — check your connection" (fallback source)
//
//  TTL strategy:
//    - Live cache: 6 hours (Frankfurter publishes once per business day
//      around 16:00 CET; 6h is conservative)
//    - Last-known-good: kept indefinitely (still has a timestamp) until
//      a fresh live fetch succeeds
//    - Fallback: never expires (but always marks source='fallback')

export type RateSource = 'live' | 'cached' | 'last-known-good' | 'fallback';

export interface RatesWithFreshness {
  rates: Record<string, number>;
  source: RateSource;
  /** When the rates were originally fetched (ms since epoch). Null only
   *  for the pure FALLBACK_RATES with no prior cache. */
  fetchedAt: number | null;
  /** TTL in ms for cache validity. After this, the source flips from
   *  'cached' to 'last-known-good'. */
  ttlMs: number;
  /** Convenience: age in ms (Date.now() - fetchedAt). Null if fetchedAt is null. */
  ageMs: number | null;
  /** True if the UI should show a "rates may be stale" warning. */
  isStale: boolean;
}

const CACHE_KEY = 'teronk_fx_cache_v2';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const LAST_KNOWN_GOOD_KEY = 'teronk_fx_last_known_good_v2';

interface CachePayload {
  rates: Record<string, number>;
  fetchedAt: number;
  source: 'live' | 'cached';
}

// ---------- 6) Live FX fetch (Frankfurter — ECB daily reference rates) ----------
//
//  Frankfurter is a free open-source API (no key, no rate limit for
//  reasonable use) that proxies the European Central Bank's daily
//  reference rates. The base is EUR by default; we request `?from=USD`
//  so the returned `rates` are already "1 USD = X currency".

export const fetchLiveRates = async (): Promise<Record<string, number>> => {
  try {
    const res = await fetch('https://api.frankfurter.app/latest?from=USD', {
      // Cache: the browser will reuse the response for the duration of
      // its Cache-Control max-age (Frankfurter sends 1 day).
      cache: 'default',
    });
    if (!res.ok) {
      throw new Error(`Frankfurter HTTP ${res.status}`);
    }
    const data = await res.json();
    if (!data || typeof data.rates !== 'object' || data.rates === null) {
      throw new Error('Frankfurter returned malformed payload');
    }
    // Merge: Frankfurter doesn't include USD (the base) — add it.
    const rates: Record<string, number> = { USD: 1, ...data.rates };
    // Validate each rate is a finite positive number
    for (const [code, value] of Object.entries(rates)) {
      if (typeof value !== 'number' || !isFinite(value) || value <= 0) {
        throw new Error(`Frankfurter returned invalid rate for ${code}: ${value}`);
      }
    }
    return rates;
  } catch (err) {
    log.warn('Live FX fetch failed', err instanceof Error ? err : undefined);
    throw err; // re-throw so the caller can fall back to cache
  }
};

// ---------- 7) Cache read/write helpers ----------

function readCache(key: string): CachePayload | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachePayload;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || typeof parsed.rates !== 'object') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(key: string, payload: CachePayload): void {
  try {
    localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // localStorage might be full or blocked — non-fatal, the next fetch
    // will try again.
  }
}

// ---------- 8) The main entry point for consumers ----------
//
//  Returns the best-available rate map + provenance. Always tries:
//    1. Live fetch (if cache is older than TTL or missing)
//    2. Cached rates (within TTL)
//    3. Last-known-good (older than TTL but still has a timestamp)
//    4. Hardcoded FALLBACK_RATES (no timestamp — UI should warn)
//
//  This function NEVER throws — it always returns a usable rate map.

export async function getRatesWithFreshness(): Promise<RatesWithFreshness> {
  const cached = readCache(CACHE_KEY);
  const lastKnownGood = readCache(LAST_KNOWN_GOOD_KEY);
  const now = Date.now();

  // Step 1: try a fresh live fetch (always — Frankfurter is cheap + the
  // browser cache handles deduplication).
  try {
    const rates = await fetchLiveRates();
    const payload: CachePayload = { rates, fetchedAt: now, source: 'live' };
    writeCache(CACHE_KEY, payload);
    // Also persist as last-known-good (overwrites the previous one).
    writeCache(LAST_KNOWN_GOOD_KEY, payload);
    log.info('Live FX rates fetched + cached', { count: Object.keys(rates).length });
    return {
      rates,
      source: 'live',
      fetchedAt: now,
      ttlMs: CACHE_TTL_MS,
      ageMs: 0,
      isStale: false,
    };
  } catch {
    // Fall through to cache strategy
  }

  // Step 2: use the cached rates if still within TTL.
  if (cached && (now - cached.fetchedAt) < CACHE_TTL_MS) {
    const ageMs = now - cached.fetchedAt;
    log.info('Using cached FX rates', { ageMs });
    return {
      rates: cached.rates,
      source: 'cached',
      fetchedAt: cached.fetchedAt,
      ttlMs: CACHE_TTL_MS,
      ageMs,
      isStale: false,
    };
  }

  // Step 3: use the last-known-good rates (older than TTL but still real).
  // Promote the cache entry to last-known-good if it expired.
  const lkg = lastKnownGood ?? cached;
  if (lkg) {
    const ageMs = now - lkg.fetchedAt;
    log.warn('Using last-known-good FX rates (stale)', { ageMs });
    return {
      rates: lkg.rates,
      source: 'last-known-good',
      fetchedAt: lkg.fetchedAt,
      ttlMs: CACHE_TTL_MS,
      ageMs,
      isStale: true, // older than TTL — UI should warn
    };
  }

  // Step 4: hard fallback. No timestamp — these are the static emergency rates.
  log.warn('Using hardcoded FALLBACK_RATES — no live/cache/last-known-good available');
  return {
    rates: FALLBACK_RATES,
    source: 'fallback',
    fetchedAt: null,
    ttlMs: CACHE_TTL_MS,
    ageMs: null,
    isStale: true, // always warn — these will drift over time
  };
}

// ---------- 9) Sync helper for callers that don't need freshness metadata ----------
//
//  Backward-compat: the original `fetchLiveRates` returned a plain
//  Record<string, number>. Callers that don't care about provenance
//  can still call this — it merges live rates over FALLBACK_RATES so
//  any currency Frankfurter doesn't list is still converted using the
//  fallback value.

export async function fetchRatesMerged(): Promise<Record<string, number>> {
  const { rates } = await getRatesWithFreshness();
  return { ...FALLBACK_RATES, ...rates };
}

// ---------- 10) Human-readable freshness label for UI ----------
//
//  Returns a localized string like "آخر تحديث: منذ 5 دقائق" or
//  "أسعار احتياطية — تحقق من اتصالك". The caller passes the current
//  locale + the RatesWithFreshness object.

export function freshnessLabel(
  freshness: RatesWithFreshness,
  lang: 'ar' | 'en',
): string {
  if (freshness.source === 'fallback' || freshness.fetchedAt === null) {
    return lang === 'ar'
      ? 'أسعار احتياطية — تحقق من اتصالك بالإنترنت'
      : 'Fallback rates — check your connection';
  }
  if (freshness.source === 'last-known-good') {
    return lang === 'ar'
      ? 'أسعار قديمة — آخر تحديث فشل'
      : 'Stale rates — last sync failed';
  }
  const ageMin = Math.max(0, Math.round((freshness.ageMs ?? 0) / 60000));
  if (ageMin < 1) {
    return lang === 'ar' ? 'آخر تحديث: الآن' : 'Last updated: just now';
  }
  if (ageMin < 60) {
    return lang === 'ar'
      ? `آخر تحديث: منذ ${ageMin} دقيقة`
      : `Last updated: ${ageMin} min ago`;
  }
  const ageHr = Math.round(ageMin / 60);
  if (ageHr < 24) {
    return lang === 'ar'
      ? `آخر تحديث: منذ ${ageHr} ساعة`
      : `Last updated: ${ageHr}h ago`;
  }
  const ageDay = Math.round(ageHr / 24);
  return lang === 'ar'
    ? `آخر تحديث: منذ ${ageDay} يوم`
    : `Last updated: ${ageDay}d ago`;
}

// ---------- 11) التحويل والتنسيق ----------
const DEFAULT_CURRENCY_INFO = { ar: '$', en: '$', decimals: 2 };


export const convertPrice = (
  amount: number, from: string, to: string, rates: Record<string, number>
): number => {
  const fromRate = rates[from] ?? 1;
  const toRate = rates[to] ?? 1;
  return (amount / fromRate) * toRate;
};

export const formatPrice = (amount: number, currency: string, lang: 'ar' | 'en'): string => {
  const info = CURRENCY_INFO[currency] ?? DEFAULT_CURRENCY_INFO;
  const num = amount.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US', {
    maximumFractionDigits: info.decimals,
  });
  return lang === 'ar' ? `${num} ${info.ar}` : `${info.en} ${num}`;
};

// تحويل منتج كامل (السعر + وحدة العملة) لعملة الزائر
export const localizeProduct = (
  product: Product, targetCurrency: string, rates: Record<string, number>
): Product => {
  if (!targetCurrency || product.currency === targetCurrency) return product;
  const info = CURRENCY_INFO[targetCurrency] ?? DEFAULT_CURRENCY_INFO;
  // "Price on request" listings have price: null — nothing to convert.
  if (product.price === null) {
    return { ...product, currency: targetCurrency };
  }
  const converted = convertPrice(product.price, product.currency, targetCurrency, rates);
  const price = converted >= 100 ? Math.round(converted) : Math.round(converted * 100) / 100;

  const arParts = product.unit.split('/');
  const enParts = product.unitEn.split('/');
  const unit = arParts.length > 1 ? `${info.ar} / ${arParts.slice(1).join('/').trim()}` : info.ar;
  const unitEn = enParts.length > 1 ? `${info.en} / ${enParts.slice(1).join('/').trim()}` : info.en;

  return { ...product, price, currency: targetCurrency, unit, unitEn };
};
