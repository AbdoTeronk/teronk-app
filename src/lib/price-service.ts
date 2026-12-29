import { doc, getDoc } from 'firebase/firestore';
import { getDb } from './firebase';
import { createLogger } from './logger';
import { createAsyncKeyedCache } from './async-cache';

const log = createLogger('price-service');

export interface MarketPrice {
  crop: string;
  min: number;
  max: number;
  avg: number;
  change?: number; // موجب = ارتفع، سالب = انخفض (نسبة مئوية)
}

const CACHE_KEY = 'teronk_market_prices';
const CACHE_TIME_KEY = 'teronk_market_prices_time';
const STALE_AFTER_MS = 6 * 60 * 60 * 1000; // 6 ساعات — بعدها الكاش يتحسب "قديم"


function safeStorageGet(key: string): string | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(key); }
  catch { return null; }
}
function safeStorageSet(key: string, value: string): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, value); }
  catch { /* Storage can be disabled, quota-limited, or unavailable in private contexts. */ }
}
function isValidMarketPrice(value: unknown): value is MarketPrice {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return typeof p.crop === 'string' && p.crop.trim().length > 0 &&
    Number.isFinite(p.min) && Number.isFinite(p.max) && Number.isFinite(p.avg) &&
    (p.min as number) >= 0 && (p.max as number) >= (p.min as number) &&
    (p.avg as number) >= (p.min as number) && (p.avg as number) <= (p.max as number) &&
    (p.change === undefined || Number.isFinite(p.change));
}
function parseMarketPrices(value: unknown): MarketPrice[] | null {
  if (!Array.isArray(value) || value.length < 5 || !value.every(isValidMarketPrice)) return null;
  return value.map((p) => ({
    crop: p.crop.trim(), min: p.min, max: p.max, avg: p.avg,
    ...(typeof p.change === 'number' ? { change: p.change } : {}),
  }));
}

/* أسعار احتياطية للعرض فقط عند تعذر المصدر. لا نضع نسب تغير مصطنعة؛
 * لا يجوز عرض بيانات احتياطية على أنها حركة سوق فعلية. */
export const DEFAULT_PRICES: MarketPrice[] = [
  { crop: 'طماطم',        min: 5,   max: 11,  avg: 8 },
  { crop: 'بطاطس',        min: 12.5, max: 18,  avg: 15.25 },
  { crop: 'بصل ابيض',    min: 7,   max: 10,  avg: 8.5 },
  { crop: 'بصل احمر',    min: 6,   max: 8,   avg: 7 },
  { crop: 'كوسة',         min: 6,   max: 12,  avg: 9 },
  { crop: 'جزر',          min: 10,  max: 20,  avg: 15 },
  { crop: 'فاصولياء',    min: 25,  max: 40,  avg: 32.5 },
  { crop: 'باذنجان بلدي', min: 3,  max: 5.5, avg: 4.25 },
  { crop: 'فلفل رومي',   min: 5,   max: 11,  avg: 8 },
  { crop: 'ملوخية',      min: 5,   max: 10,  avg: 7.5 },
  { crop: 'خيار',         min: 7,   max: 11,  avg: 9 },
  { crop: 'بامية',        min: 20,  max: 40,  avg: 30 },
];

export async function fetchMarketPrices(): Promise<{ prices: MarketPrice[]; time: number; live: boolean; stale?: boolean }> {
  // المصدر الوحيد: Firestore market_prices/latest — بتتحدّث كل 6 ساعات
  // بواسطة Cloud Function سيرفر-سايد (refreshMarketPrices) اللي بتكلّم
  // bashaier.net مباشرة من السيرفر (من غير مشكلة CORS أصلًا). العميل هنا
  // بيقرأ من Firestore بس — مفيش أي اتصال من المتصفح لأي بروكسي CORS عام
  // (allorigins/corsproxy/codetabs)، وده قلّل الـattack surface وخلّى
  // connect-src في الـ CSP أضيق (شايف firebase.json). لو Firestore
  // فاضي/مش متاح، بننزل على آخر كاش محفوظ محليًا، وبعدين على قائمة
  // أسعار احتياطية ثابتة — الميزة نفسها فضلت شغالة في كل الحالات.
  try {
    const db = getDb();
    if (db) {
      const snap = await Promise.race([
        getDoc(doc(db, 'market_prices', 'latest')),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('price-timeout')), 4000)),
      ]);
      if (snap.exists()) {
        const data = snap.data();
        const prices = parseMarketPrices(data.prices);
        if (prices) {
          const rawUpdatedAt = data.updatedAt?.toMillis ? data.updatedAt.toMillis() : NaN;
          const hasValidTimestamp = Number.isFinite(rawUpdatedAt) && rawUpdatedAt > 0;
          const updatedAtMs = hasValidTimestamp ? rawUpdatedAt : 0;
          const ageMs = updatedAtMs > 0 ? Date.now() - updatedAtMs : Number.POSITIVE_INFINITY;
          // Missing/future timestamps are stale; never label undated data as live.
          const stale = !hasValidTimestamp || ageMs < 0 || ageMs > STALE_AFTER_MS;
          safeStorageSet(CACHE_KEY, JSON.stringify(prices));
          safeStorageSet(CACHE_TIME_KEY, updatedAtMs.toString());
          return { prices, time: updatedAtMs, live: !stale, stale };
        }
      }
    }
  } catch {
    /* Firestore غير متاح (offline، إلخ) — انتقل لآخر كاش محفوظ محليًا أدناه */
  }

  const cached = safeStorageGet(CACHE_KEY);
  const parsedTime = Number(safeStorageGet(CACHE_TIME_KEY) || 0);
  const cachedTime = Number.isFinite(parsedTime) && parsedTime > 0 ? parsedTime : 0;
  if (cached) {
    try {
      const prices = parseMarketPrices(JSON.parse(cached));
      if (prices) {
        const ageMs = Date.now() - cachedTime;
        const stale = !cachedTime || ageMs < 0 || ageMs > STALE_AFTER_MS;
        return { prices, time: cachedTime || Date.now(), live: false, stale };
      }
    } catch { /* Corrupt local cache: safely fall through to defaults. */ }
  }
  return { prices: DEFAULT_PRICES, time: 0, live: false, stale: true };
}

// ─── Cached version with in-flight de-duplication ────────────────────
// Use this instead of fetchMarketPrices() when multiple components
// (Header, MarketplaceView) might call it simultaneously on mount.
// Concurrent callers share ONE in-flight Firestore read, and the result is
// then served from memory for 5 minutes. (The previous implementation only
// cached FINISHED results, so callers in the same tick each did their own
// read, and MarketplaceView bypassed the cache entirely.)
type PriceResult = { prices: MarketPrice[]; time: number; live: boolean; stale?: boolean };

const PRICE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 دقائق
const PRICE_CACHE_KEY = 'latest';

const priceCache = createAsyncKeyedCache<PriceResult>(
  async () => {
    const data = await fetchMarketPrices();
    log.debug('Fetched and cached market prices', {
      pricesCount: data.prices.length,
      live: data.live,
      stale: data.stale,
    });
    return data;
  },
  {
    ttlMs: PRICE_CACHE_TTL_MS,
    // fetchMarketPrices() already degrades to local cache / defaults on its own;
    // this fallback only covers an unexpected throw (e.g. localStorage blocked).
    fallback: () => ({ prices: DEFAULT_PRICES, time: 0, live: false, stale: true }),
    onError: (err) => log.warn('Market price load failed; using default prices', err instanceof Error ? err : undefined),
  },
);

export function fetchMarketPricesCached(): Promise<PriceResult> {
  return priceCache.get(PRICE_CACHE_KEY);
}

// ─── Manual cache invalidation (for testing or force-refresh) ───────
export function invalidateMarketPriceCache(): void {
  priceCache.invalidate(PRICE_CACHE_KEY);
  log.debug('Market price cache invalidated');
}
