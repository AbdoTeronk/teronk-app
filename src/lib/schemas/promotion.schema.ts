// ============================================================
//  V21 Phase 33 — Zod schema for submitPromotionRequest input
// ============================================================
//
//  Mirrors functions/src/index.ts submitPromotionRequest (lines 2238-2349).
//  The server-side callable:
//    - Requires auth.
//    - Validates productId as a doc ID owned by the caller.
//    - Validates packageId against the closed enum of promotion packages.
//    - Validates transactionId as a non-empty string (the manual-payment
//      receipt number the user typed in — Vodafone Cash / Instapay / bank).
//    - Validates receiptUrl as a Cloudinary URL owned by the caller
//      (folder = `teronk/promotions/{uid}`).
//    - Rate-limits via RATE_WINDOWS.promotion (3/day per user).
//    - Writes to /promotion_requests/{requestId} with status='pending'.
//
//  The packageId enum matches the PromotionPackage catalog (see
//  src/components/PromotionPackages.tsx). The catalog itself is
//  server-defined; the enum here mirrors the currently-published IDs.
// ============================================================

import { z } from 'zod';
import { DOC_ID_REGEX, CLOUDINARY_URL_REGEX } from './product.schema';

// PromotionPackage IDs published in the catalog today. If you add a
// new package to PromotionPackages.tsx, add its ID here too — the
// zodResolver will reject unknown IDs at form-submit time.
export const PROMOTION_PACKAGE_ENUM = z.enum([
  'basic',
  'standard',
  'premium',
  'featured_week',
  'featured_month',
]);

export const PAYMENT_METHOD_ENUM = z.enum(['vodafone', 'instapay', 'bank']);

export const SubmitPromotionSchema = z.object({
  productId: z.string().regex(DOC_ID_REGEX).max(128),
  packageId: PROMOTION_PACKAGE_ENUM,
  paymentMethod: PAYMENT_METHOD_ENUM,
  transactionId: z.string().min(4).max(200),
  receiptUrl: z.string().regex(CLOUDINARY_URL_REGEX).max(1024),
  senderInfo: z.string().max(200).optional(),
});

export type SubmitPromotionInput = z.infer<typeof SubmitPromotionSchema>;
