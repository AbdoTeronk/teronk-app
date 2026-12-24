// ============================================================
//  V21 Phase 33 — Zod schemas for deleteMyAccount + exportMyData
// ============================================================
//
//  Mirrors functions/src/index.ts:
//    - deleteMyAccount (lines 3520-3748) — GDPR Art. 17 right to erasure.
//    - exportMyData (lines 3375-3519) — GDPR Art. 20 right to portability.
//
//  Server-side callable invariants the schema encodes:
//    - deleteMyAccount requires the literal string 'DELETE' as the
//      `confirm` field — a typed confirmation that the user understands
//      the action is irreversible. The React form (ProfileView) shows a
//      text input where the user must type "DELETE" before the submit
//      button is enabled.
//    - exportMyData takes no input (the user's uid is read from req.auth).
//
//  Rate limits (enforced server-side):
//    - deleteAccount: 3/day (idempotent — re-runs skip already-anonymized
//      fields; 3 retries cover a transient Auth failure).
//    - export: 1/day (the user has no legitimate reason to pull their
//      full dataset more than once a day; each export is a full Firestore
//      scan).
// ============================================================

import { z } from 'zod';

export const DeleteMyAccountSchema = z.object({
  confirm: z.literal('DELETE'),
});

export type DeleteMyAccountInput = z.infer<typeof DeleteMyAccountSchema>;

export const ExportMyDataSchema = z.object({}).strict();

export type ExportMyDataInput = z.infer<typeof ExportMyDataSchema>;
