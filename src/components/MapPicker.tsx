import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { MapPin, LocateFixed, Loader2, Check } from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
// V70.2 R9: marker icons are bundled LOCALLY through Vite (hashed,
// same-origin assets) instead of being fetched from unpkg.com at
// runtime — removes a third-party runtime dependency, removes
// https://unpkg.com from the CSP img-src allowlist, and keeps the pin
// rendering offline/CDN-independent. Resolved from the leaflet package
// already in node_modules; no new dependency.
import markerIconUrl from 'leaflet/dist/images/marker-icon.png';
import markerIcon2xUrl from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadowUrl from 'leaflet/dist/images/marker-shadow.png';

const pinIcon = L.icon({
  iconUrl: markerIconUrl,
  iconRetinaUrl: markerIcon2xUrl,
  shadowUrl: markerShadowUrl,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  shadowSize: [41, 41],
});

interface Props {
  lang: 'ar' | 'en';
  lat?: number | null;
  lng?: number | null;
  onSelect?: (lat: number, lng: number) => void;
  readonly?: boolean;
  height?: string;
}

export default function MapPicker({ lang, lat, lng, onSelect, readonly = false, height = 'h-44 sm:h-72' }: Props) {
  const isRtl = lang === 'ar';
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const [selected, setSelected] = useState<{ lat: number; lng: number } | null>(lat != null && lng != null ? { lat, lng } : null);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  const placeMarker = (la: number, ln: number) => {
    if (!mapRef.current) return;
    if (markerRef.current) {
      markerRef.current.setLatLng([la, ln]);
    } else {
      markerRef.current = L.marker([la, ln], { icon: pinIcon }).addTo(mapRef.current);
    }
  };

  useEffect(() => {
    if (!mapEl.current || mapRef.current) return;

    const initLat = lat ?? 26.8206;
    const initLng = lng ?? 30.8025;
    const initZoom = lat != null && lng != null ? 14 : 6;

    const map = L.map(mapEl.current, { maxBounds: [[21.8, 24.5], [31.9, 37.2]], maxBoundsViscosity: 1.0, minZoom: 5 }).setView([initLat, initLng], initZoom);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;
    if (lat != null && lng != null) placeMarker(lat, lng);

    if (!readonly) {
      map.on('click', (e: L.LeafletMouseEvent) => {
        const { lat: la, lng: ln } = e.latlng;
        placeMarker(la, ln);
        setSelected({ lat: la, lng: ln });
        onSelect?.(la, ln);
      });
    }

    return () => { map.remove(); mapRef.current = null; markerRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyCoords = (latitude: number, longitude: number) => {
    mapRef.current?.setView([latitude, longitude], 15);
    placeMarker(latitude, longitude);
    setSelected({ lat: latitude, lng: longitude });
    onSelect?.(latitude, longitude);
    setGeoError(null);
    setLocating(false);
  };

  const handleGeoError = (err: GeolocationPositionError) => {
    setLocating(false);
    if (err.code === 1) {
      setGeoError(isRtl ? 'تم رفض إذن الموقع من المتصفح — اسمح بالموقع من أيقونة القفل جنب الرابط.' : 'Location permission denied — allow it from the browser address bar.');
    } else if (err.code === 3) {
      setGeoError(isRtl ? 'انتهى وقت تحديد الموقع — جرّب تضغط مباشرة على الخريطة.' : 'Location timed out — try tapping the map directly.');
    } else {
      setGeoError(isRtl ? 'تعذّر تحديد موقعك حاليًا — يمكنك الضغط مباشرة على الخريطة.' : 'Could not determine your location — tap the map directly.');
    }
  };

  const locateMe = () => {
    if (readonly) return;
    if (!navigator.geolocation) {
      setGeoError(isRtl ? 'متصفحك لا يدعم تحديد الموقع.' : 'Geolocation is not supported by this browser.');
      return;
    }
    setGeoError(null);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => applyCoords(pos.coords.latitude, pos.coords.longitude),
      () => {
        navigator.geolocation.getCurrentPosition(
          (pos) => applyCoords(pos.coords.latitude, pos.coords.longitude),
          handleGeoError,
          { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-on-surface">
          <MapPin className="w-4 h-4 text-primary" />
          {readonly
            ? (isRtl ? 'موقع الأرض على الخريطة' : 'Land location on the map')
            : (isRtl ? 'اضغط على الخريطة لتحديد موقع الأرض 📍' : 'Tap the map to mark the land 📍')}
        </span>
        {!readonly && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            onClick={locateMe}
            disabled={locating}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-primary/10 text-primary text-xs font-medium hover:bg-primary/20 transition-colors disabled:opacity-60"
          >
            {locating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LocateFixed className="w-3.5 h-3.5" />}
            {isRtl ? 'موقعي الحالي' : 'My location'}
          </motion.button>
        )}
      </div>

      <div className={`relative ${height} rounded-xl overflow-hidden border border-outline-variant shadow-sm z-0`} role="application" aria-label={isRtl ? 'خريطة تفاعلية لاختيار الموقع' : 'Interactive map for location selection'}>
        <div ref={mapEl} className="absolute inset-0" />
      </div>

      {geoError && (
        <p className="text-xs font-medium text-error bg-error/10 px-3 py-2 rounded-lg">
          {geoError}
        </p>
      )}

      {selected && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex items-center gap-1.5 text-xs font-medium text-on-secondary-container bg-secondary-container px-3 py-2 rounded-lg w-max">
          <Check className="w-3.5 h-3.5" />
          <span dir="ltr">{selected.lat.toFixed(5)}, {selected.lng.toFixed(5)}</span>
        </motion.div>
      )}
    </div>
  );
}