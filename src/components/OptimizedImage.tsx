// ============================================================
//  V48 — OptimizedImage (drop-in <img> replacement)
// ============================================================
//
//  A drop-in replacement for <img> that:
//    - Generates a `srcset` with 3 breakpoints (400w, 800w, 1200w)
//      for Cloudinary URLs (no-op for non-Cloudinary URLs).
//    - Uses `loading="lazy"` by default (override via `loading="eager"
//      for above-the-fold hero images).
//    - Uses `decoding="async"` so image decoding doesn't block the
//      main thread during scroll.
//    - Shows a blur placeholder while loading (Cloudinary LQIP for
//      Cloudinary URLs; CSS-only shimmer for other URLs).
//    - Handles load error with a fallback SVG (a neutral grey box).
//    - Sets explicit `width` + `height` to prevent CLS (layout shift).
//
//  V48 improvements:
//    - Module-level failed-URL cache: once an image URL returns 404,
//      all subsequent renders for that URL immediately show the
//      fallback SVG without firing another network request. This
//      prevents the console spam of repeated 404s for the same
//      broken Cloudinary public IDs.
//    - Blur placeholder URLs inherit the parent URL's failed status
//      (no point loading a LQIP if the full image already 404'd).
//    - Fixed `fetchPriority` (was lowercase `fetchpriority` which
//      triggered React DOM warnings).
//
//  Props are a strict superset of <img>:
//    src      — image URL (Cloudinary or any other; Cloudinary URLs
//               get the transformation pipeline applied).
//    alt      — REQUIRED. Throws in dev if missing (accessibility:
//               every <img> must have an alt, even if empty).
//    width    — REQUIRED. Pixel width (used for CLS prevention + the
//               aspect-ratio of the blur placeholder).
//    height   — REQUIRED. Pixel height.
//    className — optional, applied to the wrapper div + the <img>.
//    loading  — 'lazy' (default) | 'eager'.
//    sizes    — srcset sizes attribute (default '100vw').
//
//  Why not just <img srcset> directly? The blur placeholder + error
//  fallback + the explicit width/height gate would have to be
//  repeated at every call site. This component encapsulates the V24-B
//  image-optimization policy in one place.
// ============================================================

import React, { useEffect, useState } from 'react';
import {
  isCloudinaryUrl,
  getSrcSet,
  getBlurhashPlaceholder,
  optimizeCloudinaryUrl,
} from '../lib/image-optimization';
import { isSafeMediaUrl, SAFE_MEDIA_FALLBACK_SVG as FALLBACK_SVG } from '../lib/url-safety';

const DEFAULT_WIDTHS = [400, 800, 1200];

// V48: Module-level cache of URLs that have failed to load.
// This survives across component instances and prevents re-fetching
// the same broken URL (e.g. a deleted Cloudinary image) on every
// render. Entries auto-expire after 5 minutes to allow retrying
// if the image is re-uploaded.
const FAILED_URL_CACHE = new Map<string, number>();
const FAILED_URL_TTL_MS = 5 * 60 * 1000; // 5 minutes

function isUrlFailed(url: string): boolean {
  const ts = FAILED_URL_CACHE.get(url);
  if (ts === undefined) return false;
  // Auto-expire old entries
  if (Date.now() - ts > FAILED_URL_TTL_MS) {
    FAILED_URL_CACHE.delete(url);
    return false;
  }
  return true;
}

function markUrlFailed(url: string): void {
  FAILED_URL_CACHE.set(url, Date.now());
  // Prevent unbounded growth — evict oldest entries if cache gets large
  if (FAILED_URL_CACHE.size > 200) {
    const now = Date.now();
    for (const [key, ts] of FAILED_URL_CACHE) {
      if (now - ts > FAILED_URL_TTL_MS) FAILED_URL_CACHE.delete(key);
    }
  }
}

// V48: Extract the base URL (without Cloudinary transforms) for cache lookup.
// This way, if w_800 fails, w_1200 for the same image also uses the fallback.
function getBaseCacheKey(url: string): string {
  try {
    const u = new URL(url);
    // For Cloudinary URLs, the cache key is the pathname after /image/upload/
    // which contains the public ID — the transform params don't matter.
    const marker = '/image/upload/';
    const idx = u.pathname.indexOf(marker);
    if (idx !== -1) {
      const afterMarker = u.pathname.slice(idx + marker.length);
      // Strip transform params (everything before /v{version}/)
      const vIdx = afterMarker.indexOf('/v');
      if (vIdx !== -1) {
        return u.hostname + afterMarker.slice(vIdx);
      }
    }
    return u.hostname + u.pathname;
  } catch {
    return url;
  }
}

interface OptimizedImageProps {
  src: string;
  alt: string;
  width: number;
  height: number;
  className?: string;
  loading?: 'lazy' | 'eager';
  sizes?: string;
  /** Override the default srcset widths (400/800/1200). */
  widths?: number[];
  /** Fetch priority for above-the-fold hero images. */
  fetchPriority?: 'high' | 'low' | 'auto';
  /**
   * 'cover' (default) fills the box and crops anything that doesn't match
   * the box's aspect ratio — right for uniform thumbnails/avatars/cards.
   * 'contain' shows the ENTIRE image with no cropping, letterboxed on a
   * blurred copy of itself so there's no dead space — use this anywhere
   * showing the whole photo matters more than a uniform grid (e.g. the
   * main product/land gallery picture).
   */
  objectFit?: 'cover' | 'contain';
}

function OptimizedImageImpl({
  src,
  alt,
  width,
  height,
  className,
  loading = 'lazy',
  sizes = '100vw',
  widths = DEFAULT_WIDTHS,
  fetchPriority = 'auto',
  objectFit = 'cover',
}: OptimizedImageProps): React.ReactElement {
  // Dev-only assertion: every <img> needs an alt (even '') so a
  // screen reader knows whether to announce it. We throw at render
  // time in dev so the missing alt is impossible to miss.
  if (import.meta.env.DEV && alt === undefined) {
    throw new Error('OptimizedImage: alt is required (pass "" for decorative images).');
  }

  // V38 security gate: route every user-controlled URL through the
  // host-allowlist check. If the URL is on a disallowed host (e.g. an
  // attacker-controlled tracker domain a user set as their avatar or a
  // product image), fall back to the grey SVG. This closes the
  // cross-user tracking + bandwidth-abuse gap noted in the security
  // audit (FE-1). The check is cheap (string match against an
  // allowlist) so it runs on every render without memoization concerns.
  const safeSrc = isSafeMediaUrl(src) ? src : FALLBACK_SVG;
  const effectiveSrc = safeSrc;

  // V48: Check the failed-URL cache BEFORE any state or rendering logic.
  // If this image (or any variant of it) has already 404'd, skip
  // everything and go straight to the fallback.
  const baseCacheKey = getBaseCacheKey(effectiveSrc);
  const preFailed = isUrlFailed(effectiveSrc) || isUrlFailed(baseCacheKey);

  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(preFailed);

  // Reset state when src changes (the <img> remounts but React may
  // reuse the same component instance if the key didn't change).
  useEffect(() => {
    // V48: If the new src (or its base key) is already in the failed
    // cache, immediately show fallback without resetting.
    const newPreFailed = isUrlFailed(effectiveSrc) || isUrlFailed(getBaseCacheKey(effectiveSrc));
    if (newPreFailed) {
      setLoaded(true);
      setErrored(true);
    } else {
      setLoaded(false);
      setErrored(false);
    }
  }, [effectiveSrc]);

  const isCloudinary = isCloudinaryUrl(effectiveSrc);
  const srcSet = isCloudinary && !errored ? getSrcSet(effectiveSrc, widths) : undefined;
  // V48: Don't generate blur placeholders for already-failed URLs
  const blurPlaceholder = isCloudinary && !errored && !preFailed ? getBlurhashPlaceholder(effectiveSrc) : null;

  // For non-Cloudinary URLs we still want a decent-quality src (in
  // case the caller passed a full-size raw URL). We can't optimize
  // what we don't control, but we can at least pass it through.
  const finalSrc = isCloudinary
    ? optimizeCloudinaryUrl(effectiveSrc, {
        width: widths[Math.min(widths.length - 1, 1)] || 800,
        quality: 'auto',
        format: 'auto',
        crop: 'limit',
        dpr: 'auto',
      })
    : effectiveSrc;

  const aspectRatio = `${width} / ${height}`;

  // V48: On error, mark the URL (and its base key) as failed in the
  // module-level cache so other instances for the same image skip
  // the network request entirely.
  const handleError = () => {
    setErrored(true);
    setLoaded(true);
    markUrlFailed(effectiveSrc);
    markUrlFailed(baseCacheKey);
    // Also mark each srcset variant as failed
    if (isCloudinary) {
      for (const w of widths) {
        const variant = optimizeCloudinaryUrl(effectiveSrc, {
          width: w, quality: 'auto', format: 'auto', crop: 'limit', dpr: 'auto',
        });
        markUrlFailed(variant);
      }
      // Mark the blur placeholder URL too
      if (blurPlaceholder) markUrlFailed(blurPlaceholder);
    }
  };

  return (
    <div
      className={`relative overflow-hidden ${className || ''}`}
      style={{ aspectRatio, width: '100%', height: 'auto' }}
    >
      {/* Blur placeholder: Cloudinary LQIP if available, otherwise a
          CSS-only shimmer. Sits BEHIND the real <img> so it's hidden
          the moment the real image loads (opacity transition). Also
          doubles as the letterbox backdrop in 'contain' mode, so there's
          no flash of empty space around a non-matching-aspect photo. */}
      {!loaded && !errored && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-surface-container-high animate-pulse"
        />
      )}
      {/* 'contain' mode: a blurred, scaled-up copy of the same image fills
          the box behind the sharp foreground image, so a non-matching
          aspect ratio doesn't leave hard letterbox bars — the full photo
          is still shown edge-to-edge, just not cropped. */}
      {objectFit === 'contain' && !errored && (
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            backgroundImage: `url("${finalSrc}")`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            filter: 'blur(24px) brightness(0.7)',
            transform: 'scale(1.15)',
          }}
        />
      )}

      <img
        src={errored ? FALLBACK_SVG : finalSrc}
        srcSet={errored ? undefined : srcSet}
        sizes={errored ? undefined : sizes}
        alt={alt}
        width={width}
        height={height}
        loading={loading}
        decoding="async"
        fetchPriority={fetchPriority}
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={handleError}
        className={`relative w-full h-full ${objectFit === 'contain' ? 'object-contain' : 'object-cover'} transition-opacity duration-300 ${
          'opacity-100'
        }`}
      />
    </div>
  );
}

// React.memo so re-renders triggered by parent state changes
// (filter typing, favorite toggle, etc.) don't re-render the image.
// The image is the same if src/alt/dimensions/loading/sizes are.
const OptimizedImage = React.memo(OptimizedImageImpl, (prev, next) =>
  prev.src === next.src &&
  prev.alt === next.alt &&
  prev.width === next.width &&
  prev.height === next.height &&
  prev.loading === next.loading &&
  prev.sizes === next.sizes &&
  prev.fetchPriority === next.fetchPriority &&
  prev.className === next.className &&
  prev.objectFit === next.objectFit &&
  prev.widths === next.widths,
);

export default OptimizedImage;
