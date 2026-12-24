// ============================================================
//  V21 Phase 33 — Zod schema for submitVerificationRequest input
// ============================================================
//
//  Mirrors functions/src/index.ts submitVerificationRequest (lines 956-1015).
//  The server-side callable:
//    - Requires auth.
//    - Validates selfieUrl + idFrontUrl + idBackUrl as Cloudinary
//      URLs owned by the caller (folder = `teronk/verifications/{uid}`).
//    - Accepts optional businessName + businessLocation strings.
//    - Rate-limits via RATE_WINDOWS.verification (2/day per user).
//    - Writes to /vendor_verifications/{docId} with status='pending'.
//
//  Cloudinary ownership (uid in the folder path) is enforced
//  server-side; the client-side schema only checks the URL shape.
// ============================================================

import { z } from 'zod';
import { CLOUDINARY_URL_REGEX } from './product.schema';

export const SubmitVerificationSchema = z.object({
  selfieUrl: z.string().regex(CLOUDINARY_URL_REGEX).max(1024),
  idFrontUrl: z.string().regex(CLOUDINARY_URL_REGEX).max(1024),
  idBackUrl: z.string().regex(CLOUDINARY_URL_REGEX).max(1024).optional(),
  businessName: z.string().min(2).max(200).optional(),
  businessLocation: z.string().min(2).max(200).optional(),
});

export type SubmitVerificationInput = z.infer<typeof SubmitVerificationSchema>;
