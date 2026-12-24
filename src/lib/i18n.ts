// ============================================================
//  V21 Phase 20 — i18n core (ar / en / fr / tr + V24-C2 es / de / pt / hi / zh)
// ============================================================
//
//  A tiny dependency-free i18n layer. Keeps the existing `lang`
//  ('ar' | 'en') pattern intact for callers that haven't migrated,
//  while exposing a richer `Locale` + `useLocale()` hook for new code.
//
//  Locale storage key is the same `localStorage.lang` the rest of the
//  app already uses, so a user who picked 'en' before V21 keeps it.
//  On change we dispatch a `teronk:locale-change` CustomEvent that
//  `useLocale()` listens to so React components re-render.
//
//  V24-C2 added es / de / pt / hi / zh — 9 locales total. Each new
//  locale mirrors en.ts key-for-key (101 keys) so the locale switcher
//  in Header.tsx picks them up automatically via Object.keys.
// ============================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ar as arDict } from '../locales/ar';
import { en as enDict } from '../locales/en';
import { fr as frDict } from '../locales/fr';
import { tr as trDict } from '../locales/tr';
import { es as esDict } from '../locales/es';
import { de as deDict } from '../locales/de';
import { pt as ptDict } from '../locales/pt';
import { hi as hiDict } from '../locales/hi';
import { zh as zhDict } from '../locales/zh';

export type Locale = 'ar' | 'en' | 'fr' | 'tr' | 'es' | 'de' | 'pt' | 'hi' | 'zh';

export interface LocaleConfig {
  code: Locale;
  label: string;
  dir: 'rtl' | 'ltr';
  currency: string;
  dateFormat: string;
  numberFormat: string;
}

export const LOCALE_CONFIGS: Record<Locale, LocaleConfig> = {
  ar: {
    code: 'ar',
    label: '\u0627\u0644\u0639\u0631\u0628\u064a\u0629',
    dir: 'rtl',
    currency: 'EGP',
    dateFormat: 'dd/MM/yyyy',
    numberFormat: 'ar-EG',
  },
  en: {
    code: 'en',
    label: 'English',
    dir: 'ltr',
    currency: 'USD',
    dateFormat: 'MM/dd/yyyy',
    numberFormat: 'en-US',
  },
  fr: {
    code: 'fr',
    label: 'Fran\u00e7ais',
    dir: 'ltr',
    currency: 'EUR',
    dateFormat: 'dd/MM/yyyy',
    numberFormat: 'fr-FR',
  },
  tr: {
    code: 'tr',
    label: 'T\u00fcrk\u00e7e',
    dir: 'ltr',
    currency: 'TRY',
    dateFormat: 'dd.MM.yyyy',
    numberFormat: 'tr-TR',
  },
  // V24-C2 additions — 5 new locales. Each `label` is the native name
  // (shown in the Header.tsx locale switcher). currency / dateFormat /
  // numberFormat are the locale's defaults — formatCurrency + formatDate
  // + formatNumber pick them up automatically.
  es: {
    code: 'es',
    label: 'Espa\u00f1ol',
    dir: 'ltr',
    currency: 'EUR',
    dateFormat: 'dd/MM/yyyy',
    numberFormat: 'es-ES',
  },
  de: {
    code: 'de',
    label: 'Deutsch',
    dir: 'ltr',
    currency: 'EUR',
    dateFormat: 'dd.MM.yyyy',
    numberFormat: 'de-DE',
  },
  pt: {
    code: 'pt',
    label: 'Portugu\u00eas',
    dir: 'ltr',
    currency: 'BRL',
    dateFormat: 'dd/MM/yyyy',
    numberFormat: 'pt-BR',
  },
  hi: {
    code: 'hi',
    label: '\u0939\u093f\u0928\u094d\u0926\u0940',
    dir: 'ltr',
    currency: 'INR',
    dateFormat: 'dd/MM/yyyy',
    numberFormat: 'hi-IN',
  },
  zh: {
    code: 'zh',
    label: '\u4e2d\u6587',
    dir: 'ltr',
    currency: 'CNY',
    dateFormat: 'yyyy/MM/dd',
    numberFormat: 'zh-CN',
  },
};

const DICTS: Record<Locale, Record<string, string>> = {
  ar: arDict,
  en: enDict,
  fr: frDict,
  tr: trDict,
  es: esDict,
  de: deDict,
  pt: ptDict,
  hi: hiDict,
  zh: zhDict,
};

const LOCALE_EVENT = 'teronk:locale-change';
const STORAGE_KEY = 'lang';

// ── Stored-locale get/set ──────────────────────────────────────────────────

/**
 * Reads the persisted locale from `localStorage.lang`. Validates the value
 * against LOCALE_CONFIGS; falls back to 'ar' (the app's default) on any
 * unknown value or browser/storage failure. Backward-compatible with the
 * pre-V21 'ar'/'en'-only values — anything else is ignored.
 */
export function getStoredLocale(): Locale {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw && Object.prototype.hasOwnProperty.call(LOCALE_CONFIGS, raw)) {
      return raw as Locale;
    }
  } catch {
    /* localStorage blocked (private mode / sandbox) — fall through */
  }
  return 'ar';
}

/**
 * Persists `locale` to `localStorage.lang`, sets `document.documentElement`
 * `lang` + `dir` attributes, and dispatches the `teronk:locale-change`
 * CustomEvent so `useLocale()` subscribers re-render.
 */
export function setStoredLocale(locale: Locale): void {
  const cfg = LOCALE_CONFIGS[locale];
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    /* non-fatal — in-memory state still updates */
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
    document.documentElement.dir = cfg.dir;
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<Locale>(LOCALE_EVENT, { detail: locale }));
  }
}

// ── Translate / format helpers ─────────────────────────────────────────────

/**
 * Looks up `key` in the current locale's dictionary, falling back to `en`,
 * then to the key itself (so a missing translation is visible but never
 * crashes the render). Supports ICU-like `{param}` interpolation, e.g.
 * `t('errors.rateLimit', { max: 10 })`.
 */
export function t(key: string, params?: Record<string, string | number>): string {
  return translateFor(getStoredLocale(), key, params);
}

function translateFor(
  locale: Locale,
  key: string,
  params?: Record<string, string | number>,
): string {
  // getStoredLocale() only ever returns a key that exists in LOCALE_CONFIGS
  // (and therefore DICTS, which mirrors it 1:1), and the exported callers
  // (t(), the useLocale() hook) only ever pass that validated value through
  // — so `locale` is never actually a key missing from DICTS today. This
  // fallback guards against a future locale being added to LOCALE_CONFIGS
  // without a matching DICTS entry.
  /* v8 ignore next */
  const dict = DICTS[locale] || {};
  const raw = dict[key] ?? DICTS.en[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = params[name];
    return v === undefined || v === null ? `{${name}}` : String(v);
  });
}

/** Intl.NumberFormat for a locale, with optional options passthrough. */
export function formatNumber(n: number, locale: Locale = getStoredLocale(), options?: Intl.NumberFormatOptions): string {
  try {
    return new Intl.NumberFormat(LOCALE_CONFIGS[locale].numberFormat, options).format(n);
  } catch {
    return String(n);
  }
}

/** Currency-formatted number using the locale's default currency. */
export function formatCurrency(n: number, locale: Locale = getStoredLocale(), options?: Intl.NumberFormatOptions): string {
  const cfg = LOCALE_CONFIGS[locale];
  try {
    return new Intl.NumberFormat(cfg.numberFormat, {
      style: 'currency',
      currency: cfg.currency,
      ...options,
    }).format(n);
  } catch {
    return `${n} ${cfg.currency}`;
  }
}

/** Intl.DateTimeFormat for a locale. */
export function formatDate(date: Date | number, locale: Locale = getStoredLocale(), options?: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat(LOCALE_CONFIGS[locale].numberFormat, options).format(date);
  } catch {
    return new Date(date).toISOString();
  }
}

/**
 * Intl.RelativeTimeFormat-based "x minutes ago" helper. Falls back to a
 * plain-language string for locales without a recent-enough ICU data set.
 */
export function formatTimeAgo(date: Date | number, locale: Locale = getStoredLocale()): string {
  const ms = typeof date === 'number' ? date : date.getTime();
  const diffSeconds = Math.round((ms - Date.now()) / 1000);
  const abs = Math.abs(diffSeconds);
  const rtf = (() => {
    try {
      return new Intl.RelativeTimeFormat(LOCALE_CONFIGS[locale].numberFormat, { numeric: 'auto' });
    } catch {
      return null;
    }
  })();
  if (!rtf) {
    if (abs < 60) return `${abs}s`;
    if (abs < 3600) return `${Math.round(abs / 60)}m`;
    if (abs < 86400) return `${Math.round(abs / 3600)}h`;
    return `${Math.round(abs / 86400)}d`;
  }
  if (abs < 60) return rtf.format(diffSeconds, 'second');
  if (abs < 3600) return rtf.format(Math.round(diffSeconds / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diffSeconds / 3600), 'hour');
  if (abs < 2592000) return rtf.format(Math.round(diffSeconds / 86400), 'day');
  if (abs < 31536000) return rtf.format(Math.round(diffSeconds / 2592000), 'month');
  return rtf.format(Math.round(diffSeconds / 31536000), 'year');
}

// ── React hook ─────────────────────────────────────────────────────────────

export interface UseLocale {
  locale: Locale;
  t: (key: string, params?: Record<string, string | number>) => string;
  setLocale: (locale: Locale) => void;
  dir: 'rtl' | 'ltr';
  formatNumber: (n: number, options?: Intl.NumberFormatOptions) => string;
  formatCurrency: (n: number, options?: Intl.NumberFormatOptions) => string;
  formatDate: (date: Date | number, options?: Intl.DateTimeFormatOptions) => string;
  formatTimeAgo: (date: Date | number) => string;
}

/**
 * React hook that re-renders the calling component on locale change.
 * `setLocale` here is `setStoredLocale` — persists + dispatches the event
 * that all other `useLocale()` subscribers react to. Use this in any new
 * component; for the `lang: 'ar' | 'en'` legacy pattern, keep the existing
 * prop-drilled `lang` and migrate opportunistically (see V21-FRONTEND
 * worklog follow-up note).
 */
export function useLocale(): UseLocale {
  const [locale, setLocaleState] = useState<Locale>(() => getStoredLocale());

  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<Locale>).detail;
      setLocaleState(detail || getStoredLocale());
    };
    window.addEventListener(LOCALE_EVENT, onChange);
    return () => window.removeEventListener(LOCALE_EVENT, onChange);
  }, []);

  // On cold start, sync <html lang/dir> to the stored value (the rest of
  // the app already did this for 'ar'/'en' in App.tsx — this generalizes
  // it to all four locales).
  useEffect(() => {
    const cfg = LOCALE_CONFIGS[locale];
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
      document.documentElement.dir = cfg.dir;
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setStoredLocale(next);
    // setStoredLocale dispatches the event that flips our state above.
  }, []);

  const cfg = LOCALE_CONFIGS[locale];

  // V38 perf: memoize the individual callbacks + the return object so
  // consumers that aren't React.memo'd still get a stable reference
  // between locale changes. Without this, every parent render created
  // a fresh object → cascading re-renders in 15+ call sites.
  // Note: the local consts shadow the module-level exports intentionally —
  // we want the bound version (locale pre-applied) inside the memo.
  const t = useCallback((key: string, params?: Record<string, string | number>) => translateFor(locale, key, params), [locale]);
  const boundFormatNumber = useCallback((n: number, options?: Intl.NumberFormatOptions) => formatNumber(n, locale, options), [locale]);
  const boundFormatCurrency = useCallback((n: number, options?: Intl.NumberFormatOptions) => formatCurrency(n, locale, options), [locale]);
  const boundFormatDate = useCallback((date: Date | number, options?: Intl.DateTimeFormatOptions) => formatDate(date, locale, options), [locale]);
  const boundFormatTimeAgo = useCallback((date: Date | number) => formatTimeAgo(date, locale), [locale]);

  return useMemo(() => ({
    locale,
    t,
    setLocale,
    dir: cfg.dir,
    formatNumber: boundFormatNumber,
    formatCurrency: boundFormatCurrency,
    formatDate: boundFormatDate,
    formatTimeAgo: boundFormatTimeAgo,
  }), [locale, t, setLocale, cfg.dir, boundFormatNumber, boundFormatCurrency, boundFormatDate, boundFormatTimeAgo]);
}

/**
 * Adapter for components that still take the legacy `lang: 'ar' | 'en'`
 * prop. Maps a Locale to the closest 'ar' | 'en' (Arabic stays 'ar',
 * everything else collapses to 'en' for the old isRtl branches). Lets
 * the new i18n layer coexist with the old pattern without a big-bang
 * rewrite.
 */
export function localeToLegacyLang(locale: Locale): 'ar' | 'en' {
  return locale === 'ar' ? 'ar' : 'en';
}
