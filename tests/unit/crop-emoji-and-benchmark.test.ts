import { describe, it, expect } from 'vitest';
import { getCropEmoji } from '../../src/lib/crop-emoji';
import { getMarketBenchmark } from '../../src/lib/market-benchmark';

const SAMPLE_PRICES = [
  { crop: 'طماطم', min: 7, max: 15, avg: 11 },
  { crop: 'بصل', min: 10, max: 14, avg: 12 },
  { crop: 'بصل ابيض', min: 18, max: 21, avg: 19.5 },
  { crop: 'كوسة', min: 15, max: 25, avg: 20 },
  { crop: 'بامية', min: 50, max: 65, avg: 57.5 },
];

describe('getCropEmoji', () => {
  it('maps كوسة and بامية and common crops to specific emojis', () => {
    expect(getCropEmoji('كوسة')).toBe('🥒');
    expect(getCropEmoji('بامية')).toBe('🫛');
    expect(getCropEmoji('طماطم')).toBe('🍅');
    expect(getCropEmoji('بصل ابيض')).toBe('🧅');
    expect(getCropEmoji('فلفل حامي')).toBe('🌶️');
  });

  it('falls back to leaf emoji for unknown crops', () => {
    expect(getCropEmoji('صنف غير معروف')).toBe('🌿');
    expect(getCropEmoji('')).toBe('🌿');
  });
});

describe('getMarketBenchmark', () => {
  it('detects fair, below, and above market range for EGP/kg listings', () => {
    expect(getMarketBenchmark({ title: 'طماطم بلدي طازجة', price: 10, currency: 'EGP', unit: 'ج.م / كجم' }, SAMPLE_PRICES)?.level).toBe('fair');
    expect(getMarketBenchmark({ title: 'طماطم بلدي', price: 4, currency: 'EGP', unit: 'ج.م / كجم' }, SAMPLE_PRICES)?.level).toBe('below');
    expect(getMarketBenchmark({ title: 'طماطم بلدي', price: 25, currency: 'EGP', unit: 'ج.م / كجم' }, SAMPLE_PRICES)?.level).toBe('above');
  });

  it('prefers the longest matching crop name', () => {
    const res = getMarketBenchmark({ title: 'بصل ابيض جيزة', price: 19, currency: 'EGP', unit: 'ج.م / كجم' }, SAMPLE_PRICES);
    expect(res?.crop).toBe('بصل ابيض');
    expect(res?.level).toBe('fair');
  });

  it('returns null for bulk units (ton/box), non-EGP, or unmatched titles', () => {
    expect(getMarketBenchmark({ title: 'طماطم طازجة', price: 12000, currency: 'EGP', unit: 'ج.م / طن' }, SAMPLE_PRICES)).toBeNull();
    expect(getMarketBenchmark({ title: 'طماطم طازجة', price: 10, currency: 'USD', unit: 'USD / kg' }, SAMPLE_PRICES)).toBeNull();
    expect(getMarketBenchmark({ title: 'جرار زراعي', price: 250000, currency: 'EGP', unit: 'ج.م / قطعة' }, SAMPLE_PRICES)).toBeNull();
  });
});
