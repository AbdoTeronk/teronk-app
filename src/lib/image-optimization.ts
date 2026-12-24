// ============================================================
//  V24-B — Cloudinary image optimization (URL transforms)
// ============================================================
//
//  Drop-in helpers that insert Cloudinary transformation params
//  into a Cloudinary asset URL. The Cloudinary URL syntax is:
//
//    https://res.cloudinary.com/{cloud}/image/upload/[transforms]/v{version}/{public_id}
//
//  e.g. https://res.cloudinary.com/foo/image/upload/v123/photo.jpg
//    -> https://res.cloudinary.com/foo/image/upload/c_fill,w_400,h_300,q_auto,f_auto,dpr_auto/v123/photo.jpg
//
//  Why `f_auto` + `q_auto` are the most impactful:
//    - `f_auto` serves WebP/AVIF to capable browsers (Chrome, Firefox,
//      Safari 16+). AVIF is ~50% smaller than JPEG at the same visual
//      quality; WebP is ~30% smaller. For a marketplace grid with 30
//      product cards, that's a real bandwidth saving on rural 3G.
//    - `q_auto` lets Cloudinary pick the optimal quality per-image
//      (a photo of a single orange can be compressed harder than a
//      detailed tractor photo without visible artifacts).
//
//  These helpers are PURE STRING OPERATIONS — no Cloudinary SDK
//  dependency, no network calls, no async. The transformation is
//  applied by Cloudinary's CDN at request time.
//
//  If the input URL is NOT a Cloudinary URL (e.g. a data: URI, a
//  same-origin avatar, an external Unsplash URL), every function
//  returns the URL unchanged — the caller can pass any image src.
// ============================================================

const CLOUDINARY_HOST = 'res.cloudinary.com';
const UPLOAD_MARKER = '/image/upload/';

export interface OptimizeOptions {
  width?: number;
  height?: number;
  quality?: 'auto' | 'auto:low' | 'auto:best' | number;
  format?: 'auto' | 'webp' | 'avif';
  blur?: number;
  gravity?: 'auto' | 'face' | 'center';
  crop?: 'fill' | 'fit' | 'limit';
  dpr?: 'auto' | number;
}

export function isCloudinaryUrl(url: string): boolean {
  if (typeof url !== 'string' || url.length === 0) return false;
  try {
    const u = new URL(url);
    return u.hostname === CLOUDINARY_HOST && u.pathname.includes(UPLOAD_MARKER);
  } catch {
    return false;
  }
}

/**
 * Builds the Cloudinary transformation string from the options.
 * e.g. {width: 400, height: 300, quality: 'auto', format: 'auto',
 * crop: 'fill', dpr: 'auto'} -> 'c_fill,w_400,h_300,q_auto,f_auto,dpr_auto'
 *
 * Order matters for cache-key stability — Cloudinary caches by the
 * exact transform string, so we always emit params in a fixed order
 * to maximize CDN hits across calls.
 */
function buildTransformString(opts: OptimizeOptions): string {
  const parts: string[] = [];
  if (opts.crop) parts.push(`c_${opts.crop}`);
  if (opts.gravity) parts.push(`g_${opts.gravity}`);
  if (opts.width) parts.push(`w_${opts.width}`);
  if (opts.height) parts.push(`h_${opts.height}`);
  if (opts.quality !== undefined) parts.push(`q_${opts.quality}`);
  if (opts.format) parts.push(`f_${opts.format}`);
  if (opts.dpr !== undefined) parts.push(`dpr_${opts.dpr}`);
  if (opts.blur !== undefined) parts.push(`e_blur:${opts.blur}`);
  return parts.join(',');
}

/**
 * Inserts Cloudinary transformation params into a Cloudinary URL.
 *
 * Example:
 *   optimizeCloudinaryUrl(
 *     'https://res.cloudinary.com/foo/image/upload/v123/photo.jpg',
 *     { width: 400, height: 300, quality: 'auto', format: 'auto', crop: 'fill' }
 *   )
 *   -> 'https://res.cloudinary.com/foo/image/upload/c_fill,w_400,h_300,q_auto,f_auto/v123/photo.jpg'
 *
 * If the URL isn't a Cloudinary URL, returns it unchanged (so the
 * caller can pass any image src without an isCloudinary check).
 *
 * If the URL already contains transforms (e.g. `.../upload/c_thumb,w_50/v123/...`),
 * the new transforms are PREPENDED — Cloudinary applies transforms
 * left-to-right, so the new (sharper, larger) transform takes
 * precedence. (This is a deliberate choice for V24-B: we never want
 * to silently downgrade a URL the caller already optimized for a
 * specific use case.)
 */
export function optimizeCloudinaryUrl(url: string, options: OptimizeOptions): string {
  if (!isCloudinaryUrl(url)) return url;
  const transformStr = buildTransformString(options);
  if (!transformStr) return url;
  // Insert the transform string right after the '/image/upload/'
  // marker. If the URL already has transforms there, prepend the
  // new ones separated by a comma (same transform GROUP). If the
  // URL has NO existing transform — i.e. the segment right after
  // the marker is the version, "v<digits>/..." — we must join with
  // a '/' instead: a comma there would glue our transform string
  // directly onto "v123", corrupting the URL (Cloudinary would then
  // try to parse "v123" as part of the transform list, not the
  // version segment). This was a real bug — every URL WITHOUT a
  // pre-existing transform (the common case for a freshly uploaded
  // asset) was silently corrupted; only URLs that already had a
  // transform (the "prepend" case) happened to work.
  const markerIndex = url.indexOf(UPLOAD_MARKER);
  const afterMarker = url.slice(markerIndex + UPLOAD_MARKER.length);
  const hasNoExistingTransform = /^v\d+\//.test(afterMarker);
  const separator = hasNoExistingTransform ? '/' : ',';
  return url.replace(UPLOAD_MARKER, `${UPLOAD_MARKER}${transformStr}${separator}`);
}

export interface ResponsiveBreakpoints {
  mobile: number;
  tablet: number;
  desktop: number;
}

/**
 * Generates three optimized variants (mobile, tablet, desktop) of a
 * Cloudinary URL for use with responsive `srcset`. Each variant has
 * `c_fill, q_auto, f_auto, dpr_auto` so it's pixel-perfect at the
 * target width + auto-formatted for the browser.
 *
 * If the URL isn't a Cloudinary URL, all three variants are the
 * original URL (so the caller can use the same shape regardless).
 */
export function getResponsiveImageUrl(
  url: string,
  breakpoints: ResponsiveBreakpoints,
): { mobile: string; tablet: string; desktop: string } {
  const base: OptimizeOptions = { quality: 'auto', format: 'auto', crop: 'fill', dpr: 'auto' };
  return {
    mobile: optimizeCloudinaryUrl(url, { ...base, width: breakpoints.mobile }),
    tablet: optimizeCloudinaryUrl(url, { ...base, width: breakpoints.tablet }),
    desktop: optimizeCloudinaryUrl(url, { ...base, width: breakpoints.desktop }),
  };
}

/**
 * Generates a full `srcset` string for a Cloudinary URL.
 *
 * e.g. getSrcSet(url, [400, 800, 1200])
 *   -> 'https://res.cloudinary.com/.../w_400,q_auto,f_auto/... 400w, https://.../w_800,... 800w, ...'
 *
 * The browser picks the closest variant based on the rendered size +
 * device pixel ratio. Each variant has `c_limit` (so it never
 * upscale-crops a small image to a larger size — `limit` keeps the
 * aspect ratio + doesn't enlarge).
 *
 * If the URL isn't a Cloudinary URL, returns an empty string (the
 * caller should fall back to a plain `src` without srcset).
 */
export function getSrcSet(url: string, widths: number[]): string {
  if (!isCloudinaryUrl(url)) return '';
  return widths
    .map((w) => {
      const optimized = optimizeCloudinaryUrl(url, {
        width: w,
        quality: 'auto',
        format: 'auto',
        crop: 'limit',
        dpr: 'auto',
      });
      return `${optimized} ${w}w`;
    })
    .join(', ');
}

/**
 * Generates a low-quality blur placeholder URL for a Cloudinary image.
 * Uses `q_auto:low, w_20, e_blur:1000` — a tiny (20px wide) + heavily
 * blurred image that's typically <1KB. Used as the `src` of an <img>
 * that fades out when the real image loads (the OptimizedImage
 * component does this automatically).
 *
 * If the URL isn't a Cloudinary URL, returns the original URL (the
 * blur placeholder technique only works for Cloudinary — for other
 * URLs the OptimizedImage component falls back to a CSS-only
 * shimmer placeholder).
 */
export function getBlurhashPlaceholder(url: string): string {
  return optimizeCloudinaryUrl(url, {
    width: 20,
    quality: 'auto:low',
    format: 'auto',
    blur: 1000,
    crop: 'limit',
  });
}
