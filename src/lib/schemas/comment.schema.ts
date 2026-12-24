// ============================================================
//  V21 Phase 33 — Zod schema for createComment input
// ============================================================
//
//  Mirrors functions/src/index.ts createComment (lines 1999-2066).
//  The server-side callable:
//    - Requires auth.
//    - Validates productId as a doc ID (assertDocId).
//    - Validates text as a non-empty string, max 500 chars.
//    - Rate-limits (RATE_WINDOWS.question is 5/hour — wait, the
//      comment rate limit is RATE_WINDOWS.answer for community answers;
//      product comments don't have a specific rate window today, the
//      500-char cap is the only hard limit).
//
//  The schema here is the CLIENT-SIDE pre-flight check. The server's
//  inline check stays authoritative.
// ============================================================

import { z } from 'zod';
import { DOC_ID_REGEX } from './product.schema';

export const CreateCommentSchema = z.object({
  productId: z.string().regex(DOC_ID_REGEX).max(128),
  text: z.string().min(1).max(500),
});

export type CreateCommentInput = z.infer<typeof CreateCommentSchema>;
