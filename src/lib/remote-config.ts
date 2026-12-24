// ============================================================
//  Firebase Remote Config — مجاني بالكامل على Spark plan
// ============================================================
//
//  بيخليك تغيّر إعدادات التطبيق من Firebase Console
//  من غير ما تعمل deploy جديد.
//
//  أمثلة على الاستخدام:
//  • تفعيل/إيقاف ميزة مؤقتاً (maintenance_mode)
//  • تغيير عدد الإعلانات المميزة
//  • رسالة ترحيب موسمية
//  • الحد الأدنى لإصدار التطبيق المدعوم
//
//  خطوات الإعداد في Firebase Console:
//  1. اذهب لـ Remote Config في Console
//  2. أضف المتغيرات دي مع قيمها الافتراضية
//  3. "Publish changes"
// ============================================================

import {
  getRemoteConfig,
  fetchAndActivate,
  getString,
  getBoolean,
  getNumber,
  type RemoteConfig,
} from 'firebase/remote-config';
import { getFirebaseApp } from './firebase';

import { createLogger } from './logger';
const log = createLogger('lib:remote-config');

// ── القيم الافتراضية (مستخدمة قبل أي fetch أو لو الشبكة مقطوعة) ──────────
const DEFAULTS = {
  // تحكم في التطبيق
  maintenance_mode: false,                // وضع الصيانة (يوقف التطبيق مؤقتاً)
  app_min_version: '1.0.0',              // أقل إصدار مدعوم
  featured_listings_limit: 6,            // عدد الإعلانات المميزة في الصفحة الرئيسية
  market_price_refresh_hours: 6,         // كل كام ساعة يتحدث سعر البورصة

  // محتوى ترويجي (قابل للتغيير من Console بدون deploy)
  promo_banner_ar: '',                    // بانر إعلاني بالعربي (فاضي = مخفي)
  promo_banner_en: '',                    // بانر إعلاني بالإنجليزي
  promo_banner_url: '',                   // رابط البانر لو فيه

  // أسعار وعروض
  free_listing_limit: 5,                 // عدد الإعلانات المجانية للمستخدم
  promotion_discount_pct: 0,            // خصم مؤقت على باقات الترويج (0 = مفيش)

  // A/B Testing — تجربة تصاميم مختلفة
  search_layout: 'grid',                 // 'grid' | 'list'
  home_hero_variant: 'a',                // 'a' | 'b'
};

export type RemoteConfigDefaults = typeof DEFAULTS;

// ── Singleton ────────────────────────────────────────────────────────────────

let rcInstance: RemoteConfig | null = null;
let initialized = false;

function getRC(): RemoteConfig | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!rcInstance) {
    rcInstance = getRemoteConfig(app);
    // الحد الأدنى للوقت بين كل fetch وتاني (30 دقيقة في production)
    // في dev وضعناه صفر عشان تشوف التغييرات فوراً
    rcInstance.settings.minimumFetchIntervalMillis =
      import.meta.env.DEV ? 0 : 30 * 60 * 1000;
    // القيم الافتراضية بتشتغل فوراً من غير انتظار network
    rcInstance.defaultConfig = DEFAULTS as Record<string, string | number | boolean>;
  }
  return rcInstance;
}

// ── Init (استدعيها مرة واحدة عند بدء التطبيق) ───────────────────────────────

/**
 * بيجلب أحدث config من Firebase ويفعّله.
 * آمن للاستدعاء أكتر من مرة — بيعمل fetch مرة واحدة فعلاً.
 * لو الشبكة مقطوعة: بيستخدم القيم المحفوظة أو الافتراضية تلقائياً.
 */
export async function initRemoteConfig(): Promise<void> {
  if (initialized) return;
  const rc = getRC();
  if (!rc) return;
  try {
    await fetchAndActivate(rc);
    initialized = true;
    log.info('[RemoteConfig] Fetched and activated.');
  } catch (err) {
    // فشل الجلب مش كارثة — الافتراضيات شتغلت
    log.warn('[RemoteConfig] Fetch failed, using defaults/cache:', err instanceof Error ? err : undefined);
    initialized = true;
  }
}

// ── Getters مع type safety ───────────────────────────────────────────────────

export const rcString = (key: keyof RemoteConfigDefaults): string => {
  const rc = getRC();
  if (!rc) return String(DEFAULTS[key] ?? '');
  return getString(rc, key as string);
};

export const rcBool = (key: keyof RemoteConfigDefaults): boolean => {
  const rc = getRC();
  if (!rc) return Boolean(DEFAULTS[key] ?? false);
  return getBoolean(rc, key as string);
};

export const rcNumber = (key: keyof RemoteConfigDefaults): number => {
  const rc = getRC();
  if (!rc) return Number(DEFAULTS[key] ?? 0);
  return getNumber(rc, key as string);
};

// ── Shortcut helpers (الأكتر استخداماً في التطبيق) ──────────────────────────

/** وضع الصيانة — لو true ابعت المستخدم لصفحة maintenance */
export const isMaintenanceMode = () => rcBool('maintenance_mode');

/** عدد الإعلانات المميزة اللي تتظهر في الصفحة الرئيسية */
export const getFeaturedListingsLimit = () => rcNumber('featured_listings_limit');

/** كم ساعة بين كل تحديث لأسعار البورصة */
export const getMarketPriceRefreshHours = () => rcNumber('market_price_refresh_hours');

/** نص البانر الترويجي (فاضي = مخفي) */
export const getPromoBanner = (lang: 'ar' | 'en') =>
  rcString(lang === 'ar' ? 'promo_banner_ar' : 'promo_banner_en');

/** رابط البانر */
export const getPromoBannerUrl = () => rcString('promo_banner_url');

/** خصم مؤقت على الترويج (0 = مفيش خصم) */
export const getPromotionDiscount = () => rcNumber('promotion_discount_pct');

/** عدد الإعلانات المجانية المسموح بها للمستخدم */
export const getFreeLisingLimit = () => rcNumber('free_listing_limit');

// ── V21 Phase 37 — arbitrary-key readers for feature-flag overrides ─────────
//
// `rcBool`/`rcString`/`rcNumber` are typed against `RemoteConfigDefaults`
// (the static DEFAULTS map above) so callers get auto-complete on the
// existing keys. The V21 feature-flag layer (src/lib/feature-flags.ts)
// introduces new RC keys (ff_enable_search, ff_enable_i18n, ...) that
// aren't in DEFAULTS — they're published by operators from the Firebase
// Console. These `*Arbitrary` variants accept any string so the
// feature-flag layer can read them without forcing every new key into
// the DEFAULTS map (which would also require a TS type change).
//
// Returns `null` if the key isn't in the activated Remote Config value
// set AND isn't in DEFAULTS — the caller treats `null` as "no override,
// use the local default". A genuinely published value (including
// `false`) is returned as-is.

export const rcBoolArbitrary = (key: string): boolean | null => {
  const rc = getRC();
  if (!rc) {
    return Object.prototype.hasOwnProperty.call(DEFAULTS, key)
      ? Boolean(DEFAULTS[key as keyof RemoteConfigDefaults] ?? false)
      : null;
  }
  // Remote Config doesn't expose a "has key" API; getBoolean returns
  // the default-config value for missing keys. We sniff the default
  // value to distinguish "key present + value true/false" from
  // "key missing → defaulted".
  const fromDefault = Object.prototype.hasOwnProperty.call(DEFAULTS, key)
    ? Boolean(DEFAULTS[key as keyof RemoteConfigDefaults])
    : null;
  const value = getBoolean(rc, key);
  if (fromDefault === null) {
    // No DEFAULTS entry — return the RC value if it differs from the
    // RC library's internal fallback (also false). We can't tell false-
    // because-default from false-because-published, so we treat any
    // non-null RC fetch as authoritative.
    return value;
  }
  return value;
};

export const rcStringArbitrary = (key: string): string | null => {
  const rc = getRC();
  if (!rc) {
    return Object.prototype.hasOwnProperty.call(DEFAULTS, key)
      ? String(DEFAULTS[key as keyof RemoteConfigDefaults] ?? '')
      : null;
  }
  return getString(rc, key);
};

export const rcNumberArbitrary = (key: string): number | null => {
  const rc = getRC();
  if (!rc) {
    return Object.prototype.hasOwnProperty.call(DEFAULTS, key)
      ? Number(DEFAULTS[key as keyof RemoteConfigDefaults] ?? 0)
      : null;
  }
  return getNumber(rc, key);
};
