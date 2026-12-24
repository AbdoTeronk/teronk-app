import { useEffect, useState } from 'react';
import { Droplets, Wind, Loader2, CloudOff, MapPin } from 'lucide-react';
import { fetchWeather, describeWeatherCode, DEFAULT_COORDS, type WeatherSnapshot } from '../lib/weather';

interface Props {
  lang: 'ar' | 'en';
  /** Optional fixed coordinates (e.g. a listing's own lat/lng). When
   * omitted, falls back to the browser's geolocation, then to Cairo. */
  lat?: number;
  lng?: number;
  className?: string;
}

export default function WeatherWidget({ lang, lat, lng, className = '' }: Props) {
  const isRtl = lang === 'ar';
  const [snapshot, setSnapshot] = useState<WeatherSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // V70 AUDIT FIX (store-review): track whether the user may still opt in
  // to precise location (permission never granted nor denied).
  const [canOptIn, setCanOptIn] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load(coords: { lat: number; lng: number }) {
      const data = await fetchWeather(coords.lat, coords.lng);
      if (cancelled) return;
      if (data) setSnapshot(data); else setFailed(true);
      setLoading(false);
    }

    if (lat != null && lng != null) {
      void load({ lat, lng });
      return () => { cancelled = true; };
    }

    // V70 AUDIT FIX (store-review friction): this widget used to call
    // navigator.geolocation.getCurrentPosition() SILENTLY on mount —
    // popping the browser/OS permission dialog with no user gesture and
    // no explanation, on any visit to LandsView or a product page. That
    // is (a) a Play Data-Safety flag and (b) exactly the behaviour store
    // reviewers mark down. Now: the Permissions API is consulted FIRST —
    // precise location is only used when already granted; otherwise the
    // widget loads with Cairo and offers an explicit opt-in button.
    async function boot() {
      let state: PermissionState | 'unsupported' = 'unsupported';
      try {
        if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
          const status = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
          state = status.state;
          // Re-evaluate when the user flips the site setting mid-session.
          status.onchange = () => { if (!cancelled) setCanOptIn(status.state === 'prompt'); };
        }
      } catch { /* Permissions API unavailable (Safari <16, some WebViews) */ }
      if (cancelled) return;

      if (state === 'granted' && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => { if (!cancelled) void load({ lat: pos.coords.latitude, lng: pos.coords.longitude }); },
          () => { if (!cancelled) void load(DEFAULT_COORDS); },
          { timeout: 5000, maximumAge: 10 * 60 * 1000 },
        );
      } else {
        if (state === 'prompt') setCanOptIn(true);
        void load(DEFAULT_COORDS);
      }
    }
    void boot();

    return () => { cancelled = true; };
  }, [lat, lng]);

  // Explicit user opt-in — the ONLY path that may open the permission
  // dialog, always from a real click with a visual label.
  const handleUseMyLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    setCanOptIn(false);
    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void fetchWeather(pos.coords.latitude, pos.coords.longitude)
          .then(d => { if (d) setSnapshot(d); else setFailed(true); })
          .finally(() => setLoading(false));
      },
      () => {
        void fetchWeather(DEFAULT_COORDS.lat, DEFAULT_COORDS.lng)
          .then(d => { if (d) setSnapshot(d); else setFailed(true); })
          .finally(() => setLoading(false));
      },
      { timeout: 5000, maximumAge: 10 * 60 * 1000 },
    );
  };

  if (loading) {
    return (
      <div className={`flex items-center gap-2 text-xs text-on-surface-variant ${className}`}>
        <Loader2 className="w-4 h-4 animate-spin" />
        {isRtl ? 'جارِ تحميل حالة الطقس...' : 'Loading weather...'}
      </div>
    );
  }

  if (failed || !snapshot) {
    return (
      <div className={`flex items-center gap-2 text-xs text-on-surface-variant ${className}`}>
        <CloudOff className="w-4 h-4" />
        {isRtl ? 'تعذّر تحميل حالة الطقس حاليًا' : 'Weather is unavailable right now'}
      </div>
    );
  }

  const { label, emoji } = describeWeatherCode(snapshot.weatherCode, isRtl);
  const tomorrow = snapshot.daily[1];
  const rainComingSoon = snapshot.daily.slice(0, 2).some(d => d.precipitationProbability >= 50);

  return (
    <div className={`bg-[var(--color-surface-container-lowest)] border border-outline-variant/50 rounded-2xl p-4 ${className}`} dir={isRtl ? 'rtl' : 'ltr'}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-2xl leading-none" aria-hidden="true">{emoji}</span>
          <div>
            <div className="text-lg font-bold text-on-surface">{Math.round(snapshot.tempC)}°C</div>
            <div className="text-3xs text-on-surface-variant">{label}</div>
          </div>
        </div>
        <div className="flex flex-col gap-1 text-3xs text-on-surface-variant">
          <span className="flex items-center gap-1">
            <Droplets className="w-3 h-3" />
            {Math.round(snapshot.humidityPercent)}%
          </span>
          <span className="flex items-center gap-1">
            <Wind className="w-3 h-3" />
            {Math.round(snapshot.windKph)} {isRtl ? 'كم/س' : 'km/h'}
          </span>
        </div>
      </div>

      {tomorrow && (
        <p className="mt-2 text-3xs text-on-surface-variant border-t border-outline-variant/30 pt-2">
          {rainComingSoon
            ? (isRtl
                ? `⚠️ احتمال أمطار خلال اليومين القادمين (${Math.max(snapshot.daily[0]?.precipitationProbability ?? 0, tomorrow.precipitationProbability)}%) — قد يكون من الأفضل تأجيل الري أو الحصاد.`
                : `⚠️ Rain is likely in the next 2 days (${Math.max(snapshot.daily[0]?.precipitationProbability ?? 0, tomorrow.precipitationProbability)}%) — consider delaying irrigation or harvest.`)
            : (isRtl
                ? `غدًا: ${Math.round(tomorrow.tempMinC)}° - ${Math.round(tomorrow.tempMaxC)}°C، احتمال أمطار ${tomorrow.precipitationProbability}%`
                : `Tomorrow: ${Math.round(tomorrow.tempMinC)}° - ${Math.round(tomorrow.tempMaxC)}°C, ${tomorrow.precipitationProbability}% chance of rain`)}
        </p>
      )}

      {/* V70 AUDIT FIX: explicit opt-in for precise location — replaces
          the old silent mount-time geolocation prompt. */}
      {canOptIn && lat == null && (
        <button
          type="button"
          onClick={handleUseMyLocation}
          className="mt-2 flex items-center justify-center gap-1.5 w-full text-3xs font-semibold text-primary bg-primary/5 hover:bg-primary/10 border border-primary/20 rounded-lg px-2 py-1.5 transition-colors cursor-pointer"
        >
          <MapPin className="w-3 h-3" aria-hidden="true" />
          {isRtl ? 'استخدم موقعي للحصول على طقس منطقتك' : 'Use my location for local weather'}
        </button>
      )}
    </div>
  );
}
