// ============================================================
//  V21 Phase 32 → V50 P1-1 — Extracted security helpers (REFERENCE module)
// ============================================================
//
//  This module provides security-related type definitions and
//  signatures for testing purposes. The actual implementations
//  live in:
//    - functions/src/config.ts (production runtime)
//    - functions/src/auth/rbac-definitions.ts (CANONICAL RBAC source)
//    - functions/src/index.ts (RBAC + rate-limit helpers)
//
//  ⚠️ V50 P1-1 UPDATED: CANONICAL RBAC SOURCE is now
//  functions/src/auth/rbac-definitions.ts
//
//  This file now IMPORTS (not copies) RBAC definitions from the
//  canonical source to prevent drift.
//
//  Production source of truth hierarchy:
//    1. functions/src/auth/rbac-definitions.ts (CANONICAL — update FIRST!)
//    2. functions/src/config.ts (re-exports from canonical)
//    3. functions/src/shared/security.ts (this file — imports from #2)
//    4. src/lib/rbac.ts (frontend mirror for Vite bundle)
//    5. src/types.ts (re-exports from src/lib/rbac.ts)
//    6. firestore.rules:33-85 (manual sync — hasAdminPermission)
//
//  Run parity test after any changes:
//    npx vitest run tests/unit/rbac-parity-v50.test.ts
//    ./scripts/check-rbac-drift.sh
// ============================================================

import type { HttpsError } from 'firebase-functions/v2/https';
import type { CallableRequest } from 'firebase-functions/v2/https';
import type { Timestamp } from 'firebase-admin/firestore';
import type { AdminRole } from './types.js';

// ── ROLE_PERMISSIONS ───────────────────────────────────────────────────────
//
//  ⚠️ V50 P1-1: Now IMPORTS from CANONICAL source at auth/rbac-definitions.ts
//  No more inline copy that can drift!
//
//  The canonical three-tier RBAC permission matrix is defined in:
//    functions/src/auth/rbac-definitions.ts
//
//  We re-export it here for backward compatibility with existing imports.
//  All RBAC types and helpers are available from this module.
// V50 P1-1: Import from CANONICAL RBAC source (auth/rbac-definitions.ts)
// Re-export with legacy aliases for backward compatibility.
// Re-export canonical types and functions
export { type AdminRole, type AdminPermission, type Role, type Permission } from '../auth/rbac-definitions.js';
export { ADMIN_ROLES, ALL_ROLES, ROLE_PERMISSIONS, isAdminRole, isValidRole, isRoleAtLeast } from '../auth/rbac-definitions.js';
export { hasPermission as hasPermissionFn } from '../auth/rbac-definitions.js';
export { getPermissions as getRolePermissions, getAllPermissions, validateMonotonicEscalation } from '../auth/rbac-definitions.js';

// ── RATE_WINDOWS ───────────────────────────────────────────────────────────
//
//  Per-(user, action) rate-limit configuration. Each entry is a
//  sliding window: `windowMs` is the window length, `max` is the max
//  number of calls allowed inside that window. readRateLimit() reads
//  the counter doc; writeRateLimit() increments it inside the same
//  transaction as the actual mutation (so a race between two
//  concurrent calls can't double-decrement the budget).
//
//  Mirrors functions/src/index.ts:199-243.
export interface RateWindow {
  windowMs: number;
  max: number;
}

export const RATE_WINDOWS: Record<string, RateWindow> = {
  question: { windowMs: 60 * 60 * 1000, max: 5 },
  answer: { windowMs: 60 * 60 * 1000, max: 20 },
  report: { windowMs: 60 * 60 * 1000, max: 5 },
  vendorReview: { windowMs: 24 * 60 * 60 * 1000, max: 5 },
  productReview: { windowMs: 24 * 60 * 60 * 1000, max: 10 },
  verifiedTransaction: { windowMs: 24 * 60 * 60 * 1000, max: 30 },
  promotion: { windowMs: 24 * 60 * 60 * 1000, max: 3 },
  verification: { windowMs: 24 * 60 * 60 * 1000, max: 2 },
  mediaUpload: { windowMs: 24 * 60 * 60 * 1000, max: 40 },
  view: { windowMs: 60 * 1000, max: 60 },
  mfaCheck: { windowMs: 60 * 1000, max: 5 },
  revoke: { windowMs: 60 * 1000, max: 10 },
  export: { windowMs: 24 * 60 * 60 * 1000, max: 1 },
  deleteAccount: { windowMs: 24 * 60 * 60 * 1000, max: 3 },
  aiGateway: { windowMs: 24 * 60 * 60 * 1000, max: 20 },
};

// ── readRateLimit / writeRateLimit signatures ──────────────────────────────
//
//  The actual implementations live in index.ts (lines 245-268) and
//  depend on the module-level `db` Firestore singleton, which isn't
//  available outside the Cloud Functions runtime. We document the
//  SIGNATURE here so a future refactor that extracts them into a
//  shared module knows the contract.
//
//  Real implementation: functions/src/index.ts:245-268.
export interface RateLimitState {
  ref: unknown; // DocumentReference
  now: number;
  startField: string;
  countField: string;
  start: number;
  count: number;
}

export type ReadRateLimitFn = (
  tx: unknown, // Transaction
  uid: string,
  key: keyof typeof RATE_WINDOWS,
) => Promise<RateLimitState>;

export type WriteRateLimitFn = (
  tx: unknown, // Transaction
  state: RateLimitState,
) => void;

// ── requireAdminRole signature ─────────────────────────────────────────────
//
//  V20.1 RBAC + MFA enforcement for admin-gated callables. The actual
//  implementation (index.ts:134-194) does:
//    1. Resolve the caller's role from the custom claim first (fast
//       path, no DB read), falling back to users/{uid}.role for the
//       token-refresh-lag window.
//    2. Reject if no admin role.
//    3. AUTHORITATIVELY verify MFA by reading auth.getUser(uid)
//       .multiFactor.enrolledFactors (the live server truth, not the
//       cached `mfaEnabled` claim — that claim is a cache, not a
//       source of truth, and V20.1 added the un-enroll-clear path).
//    4. Reject if the role lacks the requested permission.
//
//  We document the SIGNATURE here so callables can adopt it via a
//  typed import once index.ts is refactored.
export type RequireAdminRoleFn = (
  req: Pick<CallableRequest<unknown>, 'auth'>,
  permission: string,
) => Promise<{ uid: string; role: AdminRole }>;

// ── isCloudinaryOwnedUrl signature ─────────────────────────────────────────
//
//  See validation.ts for the full implementation — re-listed here so
//  security-related helpers are clustered in one module.
export type IsCloudinaryOwnedUrlFn = (
  value: string,
  uid: string,
  folder: string,
  resourceType?: 'image' | 'video',
) => boolean;

// ── writeAuditLog signature ────────────────────────────────────────────────
//
//  Writes a single admin_audit_logs/{logId} entry. Used by every
//  admin callable to leave a tamper-evident trace (clients can NEVER
//  write to admin_audit_logs per firestore.rules).
//
//  Real implementation: functions/src/index.ts:356-375.
export interface AuditLogInput {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
}

export type WriteAuditLogFn = (input: AuditLogInput) => Promise<void>;

// ── Audit log entry type (mirrors admin_audit_logs doc shape) ──────────────
export interface AuditLogEntry {
  id: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
  createdAt: Timestamp;
}

// ── Type-only re-export to avoid pulling HttpsError at runtime ─────────────
//
//  This module is imported by both the Cloud Functions source AND by
//  tests (via tests/unit). Importing HttpsError/CallableRequest at the
//  top of the file is fine for the functions bundle; for tests we rely
//  on `import type` (which is erased at compile time) for the ones we
//  only use as types.
export type { HttpsError };
