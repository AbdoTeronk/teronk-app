// V20.1: URL safety helpers — defense-in-depth against javascript:/data: URI
// injection in user-controlled URLs that get rendered as <a href> or <img src>.
//
// All user-uploaded media URLs (product images, verification docs, payment
// receipts, avatars) are validated server-side by the createCloudinaryUploadSignature
// + isCloudinaryOwnedUrl Cloud Function gate, so a `javascript:` URL can never
// legitimately land in Firestore through the normal upload path. But a single
// future refactor that forgets to validate (or a server-side bug) would turn
// any <a href={userUrl}> into a stored-XSS vector against the admin panel.
// These helpers are the client-side belt-and-suspenders.
//
// V46 COMPLIANCE CHECK — this module blocks:
//   • javascript: URLs  — SAFE_URL_RE requires https:// prefix
//   • data: URLs       — SAFE_URL_RE requires https:// prefix
//                        (data: images use SAFE_MEDIA_FALLBACK_SVG or
//                         separate <img src> gating, not isSafeMediaUrl)
//   • vbscript: URLs   — SAFE_URL_RE requires https:// prefix
//   • non-https protos — SAFE_URL_RE is anchored to ^https://
// No changes needed; defense is already complete.

const CLOUDINARY_HOST = 'res.cloudinary.com';
const FIREBASE_STORAGE_HOST = 'firebasestorage.googleapis.com';

const SAFE_MEDIA_HOSTS = [
  CLOUDINARY_HOST,              // Cloudinary CDN (product images, verification docs, payment receipts)
  FIREBASE_STORAGE_HOST,        // Firebase Storage fallback (legacy / direct uploads)
  'lh3.googleusercontent.com',  // Google Auth profile avatars
] as const;

const SAFE_URL_RE = /^https:\/\/([a-z0-9.-]+\.[a-z]{2,})(?::\d+)?\//i;
// Cloudinary cloud names and GCS bucket names never contain anything outside this set.
const SAFE_SEGMENT_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const CONTROL_OR_BACKSLASH_RE = /[\u0000-\u001f\u007f\\]/;

export interface MediaUrlPolicy {
  /** This app's Cloudinary cloud name. When set, ONLY /<cloudName>/... is accepted on Cloudinary hosts. */
  cloudName?: string;
  /** This app's Firebase Storage bucket. When set, ONLY /v0/b/<bucket>/... is accepted. */
  storageBucket?: string;
}

const cleanSegment = (v: unknown): string => {
  const t = String(v ?? '').trim();
  return SAFE_SEGMENT_RE.test(t) ? t : '';
};

/**
 * Builds a media-URL validator for a given policy.
 *
 * Accepts: https only, default port, no credentials, allowlisted host (exact
 * or genuine subdomain), and — when the policy names this app's Cloudinary
 * cloud / Storage bucket — a path whose FIRST SEGMENT equals it exactly.
 * Rejects: look-alike hosts (res.cloudinary.com.evil.io, evilres.cloudinary.com),
 * `user@host` tricks, other customers' Cloudinary clouds, prefix look-alikes
 * (<cloud>-evil), encoded/dot-segment traversal, backslashes, control chars.
 */
export const createMediaUrlValidator = (policy: MediaUrlPolicy = {}) => {
  const cloudName = cleanSegment(policy.cloudName);
  const storageBucket = String(policy.storageBucket ?? '').trim();
  return (u: unknown): u is string => {
    if (typeof u !== 'string' || u.length === 0 || u.length > 2048) return false;
    if (CONTROL_OR_BACKSLASH_RE.test(u)) return false;
    if (!SAFE_URL_RE.test(u)) return false;
    try {
      const parsed = new URL(u);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return false;
      const host = parsed.hostname.toLowerCase();
      const hostAllowed = (SAFE_MEDIA_HOSTS as readonly string[]).some(
        (h) => host === h || host.endsWith(`.${h}`),
      );
      if (!hostAllowed) return false;
      // URL() has already normalised dot-segments (incl. %2e%2e), so the first
      // segment below is the real one the CDN will resolve.
      const firstSegment = parsed.pathname.split('/')[1] ?? '';
      if (cloudName && (host === CLOUDINARY_HOST || host.endsWith(`.${CLOUDINARY_HOST}`))) {
        return firstSegment === cloudName;
      }
      if (storageBucket && host === FIREBASE_STORAGE_HOST) {
        return parsed.pathname.startsWith(`/v0/b/${storageBucket}/`);
      }
      return true;
    } catch {
      return false;
    }
  };
};

// Cloudinary URLs look like https://res.cloudinary.com/<cloud_name>/... — the
// host alone is shared by EVERY Cloudinary customer, so an attacker could point
// a document at media hosted in their own cloud. In production the cloud name
// is pinned (vite.config.ts warns loudly if it is missing from a production
// build). Unset in tests/local dev → host-only check, unchanged behaviour.
const env = (import.meta.env ?? {}) as Record<string, string | undefined>;

/**
 * Returns true iff `u` is a string, starts with `https://`, and points at
 * one of the allowlisted media hosts (pinned to this app's cloud/bucket when
 * configured). Use this to gate every user-controlled URL before passing it
 * to <a href> or <img src>.
 */
export const isSafeMediaUrl = createMediaUrlValidator({
  cloudName: env.VITE_CLOUDINARY_CLOUD_NAME,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
});

/**
 * Same allowlist, but returns the original string (or null) so it can be
 * used inline in JSX without an extra ternary.
 */
export const safeMediaUrl = (u: unknown): string | null =>
  isSafeMediaUrl(u) ? u : null;

/**
 * Neutral grey placeholder (4:3 SVG data URI) shared by every call site
 * that gates a user-controlled URL through isSafeMediaUrl/safeMediaUrl.
 * Kept here (not duplicated per-component) so OptimizedImage and any raw
 * <img src={...}> call site render the exact same fallback.
 */
export const SAFE_MEDIA_FALLBACK_SVG =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%23e2e8f0"/></svg>';
