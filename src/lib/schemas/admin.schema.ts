// ============================================================
//  V21 Phase 33 — Zod schemas for admin callables
// ============================================================
//
//  Mirrors functions/src/index.ts:
//    - reviewProductModeration (lines 4049+) — V21 Phase 16 admin
//      decision on a pending/rejected product. Approve → product
//      becomes visible immediately; reject → owner is notified with
//      the reason, product stays hidden from everyone except the owner.
//    - refreshRiskScore (lines 3925-3989) — V21 Phase 15 admin trigger
//      to recompute one user's risk score (targetUid) OR all users'
//      scores (no targetUid — the bulk path runs in batches of 500).
//
//  Permission requirements (enforced server-side by requireAdminRole):
//    - reviewProductModeration: 'delete_product' (moderator + admin +
//      super_admin — reuses the existing permission to avoid adding a
//      new one to ROLE_PERMISSIONS).
//    - refreshRiskScore: 'read_audit_logs' (super_admin only — the
//      callable writes admin_audit_logs entries, which require that
//      permission per firestore.rules).
// ============================================================

import { z } from 'zod';
import { DOC_ID_REGEX } from './product.schema';

// ── reviewProductModeration ────────────────────────────────────────────────

export const MODERATION_DECISION_ENUM = z.enum(['approve', 'reject']);

export const ReviewProductModerationSchema = z.object({
  productId: z.string().regex(DOC_ID_REGEX).max(128),
  decision: MODERATION_DECISION_ENUM,
  reason: z.string().max(500).optional(),
});

export type ReviewProductModerationInput = z.infer<typeof ReviewProductModerationSchema>;

// ── refreshRiskScore ───────────────────────────────────────────────────────
//
//  targetUid is OPTIONAL — when omitted, the callable recomputes the
//  risk score for ALL users (in batches of 500). The bulk path is
//  scheduled nightly by enforceRiskScoring; the callable variant is
//  for on-demand refreshes from the admin panel.
export const RefreshRiskScoreSchema = z.object({
  targetUid: z.string().regex(DOC_ID_REGEX).max(128).optional(),
});

export type RefreshRiskScoreInput = z.infer<typeof RefreshRiskScoreSchema>;
