// ============================================================
//  Weather — Open-Meteo integration (V59)
// ============================================================
//
// Open-Meteo (https://open-meteo.com) is a free weather API that needs
// no API key and allows client-side (CORS) requests — a good fit for
// this project's free-tier constraints (see docs/FREE_TIER_MODE.md):
// no server component, no secret to protect, nothing that requires
// Blaze. Used for a lightweight "should I irrigate / is rain coming"
// widget on land/produce listings — not a general weather app.

import { createLogger } from './logger';
const log = createLogger('lib:weather');

export interface DailyForecast {
  date: string; // ISO yyyy-mm-dd
  tempMaxC: number;
  tempMinC: number;
  precipitationProbability: number; // 0-100
}

export interface WeatherSnapshot {
  tempC: number;
  humidityPercent: number;
  windKph: number;
  precipitationMm: number;
  isDay: boolean;
  weatherCode: number;
  daily: DailyForecast[];
}

// Cairo, Egypt — used only as a last-resort fallback when neither a
// listing's own lat/lng nor the browser's geolocation is available, so
// the widget always has something sensible to show for this app's
// primary market rather than rendering nothing.
export const DEFAULT_COORDS = { lat: 30.0444, lng: 31.2357 };

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes — weather doesn't need to be fetched more often than this
const cache = new Map<string, { data: WeatherSnapshot; fetchedAt: number }>();

function cacheKey(lat: number, lng: number): string {
  // Round to ~1km precision so nearby listings share a cache entry
  // instead of each triggering its own request.
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

export async function fetchWeather(lat: number, lng: number): Promise<WeatherSnapshot | null> {
  const key = cacheKey(lat, lng);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', lat.toFixed(4));
    url.searchParams.set('longitude', lng.toFixed(4));
    url.searchParams.set('current', 'temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,is_day,weather_code');
    url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,precipitation_probability_max');
    url.searchParams.set('forecast_days', '3');
    url.searchParams.set('timezone', 'auto');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url.toString(), { signal: controller.signal });
    clearTimeout(timeout);
    if (!res.ok) throw new Error(`Weather API returned ${res.status}`);
    const json = await res.json();

    const daily: DailyForecast[] = (json.daily?.time || []).map((date: string, i: number) => ({
      date,
      tempMaxC: json.daily.temperature_2m_max[i],
      tempMinC: json.daily.temperature_2m_min[i],
      precipitationProbability: json.daily.precipitation_probability_max[i] ?? 0,
    }));

    const snapshot: WeatherSnapshot = {
      tempC: json.current?.temperature_2m ?? 0,
      humidityPercent: json.current?.relative_humidity_2m ?? 0,
      windKph: json.current?.wind_speed_10m ?? 0,
      precipitationMm: json.current?.precipitation ?? 0,
      isDay: json.current?.is_day === 1,
      weatherCode: json.current?.weather_code ?? 0,
      daily,
    };

    cache.set(key, { data: snapshot, fetchedAt: Date.now() });
    return snapshot;
  } catch (err) {
    log.warn('Could not fetch weather:', err instanceof Error ? err : undefined);
    return null;
  }
}

/**
 * WMO weather code → a short Arabic/English description + emoji, for the
 * common codes relevant to farming decisions. Falls back to a generic
 * "variable conditions" label for anything not explicitly listed rather
 * than showing a raw numeric code to the user.
 */
export function describeWeatherCode(code: number, isRtl: boolean): { label: string; emoji: string } {
  const table: Record<number, { ar: string; en: string; emoji: string }> = {
    0: { ar: 'صافية', en: 'Clear sky', emoji: '☀️' },
    1: { ar: 'صافية غالبًا', en: 'Mainly clear', emoji: '🌤️' },
    2: { ar: 'غيوم متفرقة', en: 'Partly cloudy', emoji: '⛅' },
    3: { ar: 'غائم', en: 'Overcast', emoji: '☁️' },
    45: { ar: 'ضباب', en: 'Fog', emoji: '🌫️' },
    48: { ar: 'ضباب متجمد', en: 'Depositing rime fog', emoji: '🌫️' },
    51: { ar: 'رذاذ خفيف', en: 'Light drizzle', emoji: '🌦️' },
    53: { ar: 'رذاذ متوسط', en: 'Moderate drizzle', emoji: '🌦️' },
    55: { ar: 'رذاذ كثيف', en: 'Dense drizzle', emoji: '🌧️' },
    61: { ar: 'مطر خفيف', en: 'Slight rain', emoji: '🌧️' },
    63: { ar: 'مطر متوسط', en: 'Moderate rain', emoji: '🌧️' },
    65: { ar: 'مطر غزير', en: 'Heavy rain', emoji: '⛈️' },
    71: { ar: 'ثلج خفيف', en: 'Slight snow', emoji: '🌨️' },
    80: { ar: 'زخات مطر خفيفة', en: 'Slight rain showers', emoji: '🌦️' },
    81: { ar: 'زخات مطر متوسطة', en: 'Moderate rain showers', emoji: '🌧️' },
    82: { ar: 'زخات مطر عنيفة', en: 'Violent rain showers', emoji: '⛈️' },
    95: { ar: 'عاصفة رعدية', en: 'Thunderstorm', emoji: '⛈️' },
  };
  const entry = table[code] || { ar: 'أحوال جوية متغيرة', en: 'Variable conditions', emoji: '🌡️' };
  return { label: isRtl ? entry.ar : entry.en, emoji: entry.emoji };
}
