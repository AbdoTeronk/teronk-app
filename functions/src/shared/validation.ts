// ============================================================
//  V21 Phase 32 — Extracted input validators (REFERENCE module)
// ============================================================
//
//  This module COPIES the assertion helpers that today live inline in
//  functions/src/index.ts (lines 270-348). The intent is to document
//  the canonical validation contract so:
//
//    - The Zod schemas in src/lib/schemas/ (Phase 33) can mirror the
//      exact same constraints (max length, regex, allowed hosts) and
//      stay in sync.
//    - A future refactor of index.ts can import these helpers instead
//      of re-declaring them, reducing the index.ts line count without
//      changing behavior.
//
//  IMPORTANT: index.ts is NOT modified (V21-BACKEND owns it). The
//  copies here are the reference; if you change one, update the other.
//  Production source of truth: functions/src/index.ts:270-348.
//
//  Each validator either returns the cleaned value (string) or throws
//  an HttpsError. The HttpsError import is from `firebase-functions/v2`,
//  the same module index.ts uses.
// ============================================================

import { HttpsError } from 'firebase-functions/v2/https';

// ── assertString ───────────────────────────────────────────────────────────
//
//  Returns the trimmed string, or `null` if the value is undefined/null
//  AND `required` is false. Throws `invalid-argument` if:
//    - the value is missing and `required` is true.
//    - the value isn't a string, is empty after trim, or exceeds `max`.
//
//  Mirrors functions/src/index.ts:270-279.
export function assertString(
  value: unknown,
  field: string,
  max: number,
  required = false,
): string | null {
  if (value === undefined || value === null) {
    if (required) throw new HttpsError('invalid-argument', `${field} مطلوب`);
    return null;
  }
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  return value.trim();
}

// ── assertDocId ────────────────────────────────────────────────────────────
//
//  Same as assertString but also rejects any character outside
//  [A-Za-z0-9_-]. This prevents path traversal through Admin SDK calls
//  like `db.collection('x').doc(id)` where an `id` containing `/` would
//  be interpreted as multiple path segments.
//
//  Mirrors functions/src/index.ts:281-296.
export function assertDocId(
  value: unknown,
  field: string,
  max = 128,
  required = false,
): string | null {
  const s = assertString(value, field, max, required);
  if (s && !/^[A-Za-z0-9_-]+$/.test(s)) {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  return s;
}

// ── assertUrl ──────────────────────────────────────────────────────────────
//
//  Validates an HTTPS URL, optionally restricted to an allowlist of
//  hosts (subdomains allowed via `endsWith(`.${host}`)`).
//
//  Mirrors functions/src/index.ts:304-312 (isValidHttpUrl) — extracted
//  here as a guard that throws, with the same host-allowlist semantics.
export function assertUrl(
  value: unknown,
  field: string,
  allowedHosts?: string[],
): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  if (u.protocol !== 'https:') {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  if (allowedHosts && allowedHosts.length > 0) {
    const ok = allowedHosts.some(
      (host) => u.hostname === host || u.hostname.endsWith(`.${host}`),
    );
    if (!ok) {
      throw new HttpsError('invalid-argument', `${field} غير صالح`);
    }
  }
  return value;
}

// ── assertEnum ─────────────────────────────────────────────────────────────
//
//  Validates that `value` is a string and a member of `allowedValues`.
//  Case-sensitive (callers pass lowercased values).
//
//  Mirrors the inline `if (!PRODUCT_CATEGORIES.has(...))` pattern used
//  throughout index.ts (e.g. createProduct's category check at line 1780).
export function assertEnum<T extends string>(
  value: unknown,
  field: string,
  allowedValues: readonly T[],
): T {
  if (typeof value !== 'string' || !allowedValues.includes(value as T)) {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  return value as T;
}

// ── assertNumber ───────────────────────────────────────────────────────────
//
//  Validates a finite number in the inclusive range [min, max].
//  Mirrors the inline price/quantity/lat/lng checks in createProduct
//  (index.ts:1772-1779).
export function assertNumber(
  value: unknown,
  field: string,
  min = -Infinity,
  max = Infinity,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  return value;
}

// ── assertBoolean ──────────────────────────────────────────────────────────
//
//  Strict boolean check (rejects truthy/falsy values like 0/1/"true").
export function assertBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  return value;
}

// ── assertArray ────────────────────────────────────────────────────────────
//
//  Validates an array, optionally bounded by `maxItems`. Does NOT
//  validate the element type — callers chain with a per-element check
//  (e.g. `for (const u of arr) assertUrl(u, 'image', ['res.cloudinary.com'])`).
//
//  Mirrors the inline `if (Array.isArray(data.images) && data.images.length > 10)`
//  pattern in createProduct (index.ts:1760-1762).
export function assertArray<T = unknown>(
  value: unknown,
  field: string,
  maxItems?: number,
): T[] {
  if (!Array.isArray(value)) {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  if (maxItems !== undefined && value.length > maxItems) {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  return value as T[];
}

// ── isCloudinaryOwnedUrl ───────────────────────────────────────────────────
//
//  Cloudinary URL validator (V20.1 hardening). Tightened against two
//  V20 gaps:
//    1. resource_type is NOT part of Cloudinary's signed string, so a
//       client could upload to /raw/upload/ and submit the result. We
//       require /image/upload/ or /video/upload/ as a real path segment.
//    2. The V20 host allowlist accepted any *.cloudinary.com subdomain
//       and used `pathname.includes(marker)` (a substring check) — a
//       malicious query string could fake the marker. We now require
//       exactly res.cloudinary.com and check the folder as a real
//       path segment via regex.
//
//  Mirrors functions/src/index.ts:329-348.
export function isCloudinaryOwnedUrl(
  value: string,
  uid: string,
  folder: string,
  resourceType: 'image' | 'video' = 'image',
): boolean {
  if (typeof value !== 'string' || value.length > 1024) return false;
  // Inline HTTPS + host check (avoid a double URL parse).
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.hostname !== 'res.cloudinary.com') return false;
  const expectedSeg = `/${resourceType}/upload/`;
  if (!u.pathname.includes(expectedSeg)) return false;
  // Folder must appear as a real path segment, not a substring of a
  // query string or filename. Escape regex metacharacters in the folder.
  const folderEsc = folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`/${folderEsc}/`).test(u.pathname);
  // `uid` is accepted for parity with the production signature; the
  // folder parameter typically embeds the uid (e.g. `teronk/products/{uid}`),
  // so the folder check transitively enforces uid ownership.
  void uid;
}
