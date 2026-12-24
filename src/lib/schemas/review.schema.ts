// ============================================================
//  V21 Phase 33 — Zod schemas for product + vendor reviews
// ============================================================
//
//  Mirrors functions/src/index.ts:
//    - createProductReview (lines 2761-2828) — verified-transaction-gated.
//    - createVendorReview (lines 918-955) — vendor review, no tx-gate
//      but rate-limited via RATE_WINDOWS.vendorReview (5/day).
//
//  Server-side callable invariants the schema encodes:
//    - rating is 1-5 (integer; .int() rejects 3.5).
//    - text is 10-1000 chars for product reviews, 1-500 for vendor.
//    - verifiedTransactionId is a doc ID referencing a
//      ProductContact with status='initiated' AND buyerId=caller.
//      That check is server-only (requires a Firestore read); the
//      schema here just checks the ID shape.
// ============================================================

import { z } from 'zod';
import { DOC_ID_REGEX } from './product.schema';

// ── createProductReview ────────────────────────────────────────────────────

export const CreateProductReviewSchema = z.object({
  productId: z.string().regex(DOC_ID_REGEX).max(128),
  verifiedTransactionId: z.string().regex(DOC_ID_REGEX).max(128),
  rating: z.number().int().min(1).max(5),
  text: z.string().min(10).max(1000),
});

export type CreateProductReviewInput = z.infer<typeof CreateProductReviewSchema>;

// ── createVendorReview ─────────────────────────────────────────────────────

export const CreateVendorReviewSchema = z.object({
  vendorId: z.string().regex(DOC_ID_REGEX).max(128),
  rating: z.number().int().min(1).max(5),
  text: z.string().min(1).max(500),
});

export type CreateVendorReviewInput = z.infer<typeof CreateVendorReviewSchema>;
