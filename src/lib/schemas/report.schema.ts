// ============================================================
//  V21 Phase 33 — Zod schema for createReport input
// ============================================================
//
//  Mirrors functions/src/index.ts createReport (lines 1057-1094).
//  The server-side callable:
//    - Requires auth.
//    - Validates productId as a doc ID.
//    - Validates reason against the closed enum
//      (spam, fraud, inappropriate, wrong_info, sold_elsewhere, other).
//    - Accepts an optional details string, max 1000 chars.
//    - Rate-limits via RATE_WINDOWS.report (5/hour per user).
//    - Writes a doc to /reports/{reportId} with the reporter's uid +
//      name (server-derived, never trusted from the client).
//
//  The schema here is the client-side pre-flight check.
// ============================================================

import { z } from 'zod';
import { DOC_ID_REGEX } from './product.schema';

export const REPORT_REASON_ENUM = z.enum([
  'spam',
  'fraud',
  'inappropriate',
  'wrong_info',
  'sold_elsewhere',
  'other',
]);

export const CreateReportSchema = z.object({
  productId: z.string().regex(DOC_ID_REGEX).max(128),
  reason: REPORT_REASON_ENUM,
  details: z.string().max(1000).optional(),
});

export type CreateReportInput = z.infer<typeof CreateReportSchema>;
