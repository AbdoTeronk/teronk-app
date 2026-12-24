// ============================================================
//  V21 Phase 33 — Zod schema for createProduct input
// ============================================================
//
//  Mirrors the validation logic in functions/src/index.ts createProduct
//  (lines 1749-1816) and functions/src/shared/validation.ts. The schema
//  is used by:
//    - The React form (AddProductView) via react-hook-form + zodResolver
//      to give the user inline validation BEFORE the network call.
//    - The Cloud Function (once V21-BACKEND adopts it) as a defense-
//      in-depth layer — the function's existing inline checks stay.
//
//  IMPORTANT: the schema must MATCH the server-side inline checks. If
//  you change one, update the other. The line numbers above are the
//  source-of-truth at V21-BACKEND commit time.
//
//  Zod v4 (^4.4.3) is in package.json. The `import { z } from 'zod'`
//  form uses the v4 default export (backwards-compatible with the v3
//  API). The inferred type via `z.infer<typeof XSchema>` is the
//  canonical TypeScript type the React form should accept.
// ============================================================

import { z } from 'zod';

// ── Reusable primitives ────────────────────────────────────────────────────

/** Phone regex from functions/src/index.ts (AddProductView + verify). */
export const PHONE_REGEX = /^\+?\d{8,20}$/;

/**
 * Doc ID regex from functions/src/shared/validation.ts assertDocId.
 * Allows [A-Za-z0-9_-] only — rejects `/`, `..`, spaces, dots.
 */
export const DOC_ID_REGEX = /^[A-Za-z0-9_-]+$/;

/**
 * Cloudinary URL validator (V20.1 hardening). Accepts only
 * `https://res.cloudinary.com/.../{image|video}/upload/...`. The
 * folder + uid ownership check (server-side) is NOT enforced here —
 * that requires a server round-trip. The client-side check just
 * catches obvious mistakes (http://, wrong host, raw/upload path).
 */
export const CLOUDINARY_URL_REGEX =
  /^https:\/\/(res\.cloudinary\.com\/[^/]+\/(image|video)\/(upload|authenticated)\/.+|firebasestorage\.googleapis\.com\/v0\/b\/[A-Za-z0-9._-]+\/o\/teronk%2F[^?#]+\?alt=media(&token=[A-Za-z0-9-]+)?)$/;

/** Product categories accepted by createProduct. */
export const PRODUCT_CATEGORY_ENUM = z.enum([
  'fruits', 'vegetables', 'grains', 'equipment', 'irrigation', 'fertilizers',
  'lands', 'transport', 'services', 'others',
]);

// ── Schema ─────────────────────────────────────────────────────────────────

export const CreateProductSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().min(10).max(5000),
  category: PRODUCT_CATEGORY_ENUM,
  price: z.number().min(0).max(1e9).nullable().optional(),
  quantityAvailable: z.number().min(0).max(1e9).optional(),
  unit: z.string().min(1).max(40),
  location: z.string().min(2).max(200),
  farmerName: z.string().min(2).max(100),
  phone: z.string().regex(PHONE_REGEX).max(40),
  images: z.array(z.string().regex(CLOUDINARY_URL_REGEX).max(1024)).max(10).default([]),
  videoUrl: z.string().regex(CLOUDINARY_URL_REGEX).max(1024).optional(),

  // Free-form optional fields the form sends but the server validates
  // ad-hoc (titleEn, unitEn, locationEn, etc.). The schema accepts them
  // as strings; the server re-validates the max lengths.
  titleEn: z.string().max(200).optional(),
  descriptionEn: z.string().max(5000).optional(),
  unitEn: z.string().max(40).optional(),
  locationEn: z.string().max(200).optional(),
  quantityUnit: z.string().max(40).optional(),
  quantityUnitEn: z.string().max(40).optional(),
  harvestDate: z.string().max(40).optional(),
  harvestDateEn: z.string().max(40).optional(),
  listingType: z.string().max(60).optional(),
  countryCode: z.string().max(8).optional(),
  currency: z.string().max(8).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

export type CreateProductInput = z.infer<typeof CreateProductSchema>;
