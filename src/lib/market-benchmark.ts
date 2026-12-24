import type { MarketPrice } from './price-service';

export type BenchmarkLevel = 'below' | 'fair' | 'above';

export interface MarketBenchmark {
  level: BenchmarkLevel;
  crop: string;
  min: number;
  max: number;
  avg: number;
  labelAr: string;
  labelEn: string;
}

/**
 * Compares a listing's per-unit EGP price against the matching crop in the
 * Borsa (`market_prices/latest`). Returns null when there is no price, currency
 * is not EGP, unit is clearly bulk (ton/feddan/etc.), or no crop matches.
 */
export function getMarketBenchmark(
  input: {
    title: string;
    price: number | null | undefined;
    currency?: string;
    unit?: string;
  },
  prices: MarketPrice[],
): MarketBenchmark | null {
  if (input.price == null || !Number.isFinite(input.price) || input.price <= 0) return null;
  if (input.currency && input.currency.toUpperCase() !== 'EGP') return null;
  const unit = (input.unit || '').toLowerCase();
  // Only compare when unit looks like per-kg (or unspecified). Never compare ton/box prices to per-kg Borsa.
  if (unit && /(طن|فدان|قفص|كرتون|شكارة|شيكارة|ton|feddan|box|crate|bag|sack)/i.test(unit)) {
    return null;
  }

  const title = (input.title || '').trim().toLowerCase();
  if (!title || !prices.length) return null;

  // Prefer the longest matching crop name so "بصل ابيض" beats "بصل".
  const matched = [...prices]
    .filter((p) => p.crop && title.includes(p.crop.trim().toLowerCase()))
    .sort((a, b) => b.crop.length - a.crop.length)[0];

  if (!matched || matched.max <= 0) return null;

  const price = input.price;
  if (price < matched.min * 0.8) {
    return {
      level: 'below',
      crop: matched.crop,
      min: matched.min,
      max: matched.max,
      avg: matched.avg,
      labelAr: `أقل بكثير من متوسط السوق (${matched.min}–${matched.max} ج.م/كجم)`,
      labelEn: `Well below market avg (${matched.min}–${matched.max} EGP/kg)`,
    };
  }
  if (price > matched.max * 1.15) {
    return {
      level: 'above',
      crop: matched.crop,
      min: matched.min,
      max: matched.max,
      avg: matched.avg,
      labelAr: `أعلى من متوسط السوق (${matched.min}–${matched.max} ج.م/كجم)`,
      labelEn: `Above market avg (${matched.min}–${matched.max} EGP/kg)`,
    };
  }
  return {
    level: 'fair',
    crop: matched.crop,
    min: matched.min,
    max: matched.max,
    avg: matched.avg,
    labelAr: `ضمن متوسط السوق (${matched.min}–${matched.max} ج.م/كجم)`,
    labelEn: `Within market range (${matched.min}–${matched.max} EGP/kg)`,
  };
}
