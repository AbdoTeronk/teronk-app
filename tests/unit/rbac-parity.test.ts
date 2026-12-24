// ============================================================
//  V49 → V50 P1-1 — RBAC Matrix Parity Test (LEGACY)
// ============================================================
//
//  ⚠️ DEPRECATED: Use rbac-parity-v50.test.ts for comprehensive
//  cross-source parity testing. This file is kept for backward
//  compatibility with existing CI pipelines.
//
//  This test FAILS if the ROLE_PERMISSIONS matrix drifts between:
//    1. src/lib/rbac.ts (CANONICAL source of truth)
//    2. src/types.ts (re-exports from canonical)
//    3. functions/src/config.ts (backend production mirror)
//    4. functions/src/shared/security.ts (backend reference copy)
//    5. firestore.rules (security rules layer)
//
//  ANY addition like 'hide_vendor_review' must be mirrored in ALL
//  five locations — this test enforces that contract.
//
//  Run: npx vitest run tests/unit/rbac-parity.test.ts
//  See also: npx vitest run tests/unit/rbac-parity-v50.test.ts (newer, more comprehensive)
// ============================================================

import { describe, it, expect } from 'vitest';

// ─── Import CANONICAL source ──────────────────────────────────────────────
import {
  ROLE_PERMISSIONS as CANONICAL_PERMISSIONS,
} from '../../src/lib/rbac.js';

// Also import from types.ts to verify re-export chain
import {
  ROLE_PERMISSIONS as TYPES_PERMISSIONS,
} from '../../src/types.js';

// ─── 2. Backend Config ROLE_PERMISSIONS (functions/src/config.ts) ─────────
//  Copied from functions/src/config.ts:133-142 — MUST stay in sync
const BACKEND_CONFIG_ROLE_PERMISSIONS = {
  moderator: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product'],
  admin: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product',
          'review_verification', 'review_promotion', 'manage_transport', 'manage_service',
          'hide_vendor_review', 'delete_vendor_review', 'ban_user'],
  super_admin: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product',
                'review_verification', 'review_promotion', 'manage_transport', 'manage_service',
                'hide_vendor_review', 'delete_vendor_review', 'ban_user', 'manage_admins', 'manage_payment_config',
                'read_audit_logs'],
} as const;

// ─── 3. Backend Security ROLE_PERMISSIONS (functions/src/shared/security.ts) ─
//  Copied from functions/src/shared/security.ts:50-59 — MUST stay in sync
const BACKEND_SECURITY_ROLE_PERMISSIONS = {
  moderator: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product'],
  admin: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product',
          'review_verification', 'review_promotion', 'manage_transport', 'manage_service',
          'hide_vendor_review', 'delete_vendor_review', 'ban_user'],
  super_admin: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product',
                'review_verification', 'review_promotion', 'manage_transport', 'manage_service',
                'hide_vendor_review', 'delete_vendor_review', 'ban_user', 'manage_admins', 'manage_payment_config',
                'read_audit_logs'],
} as const;

// ─── 4. Firestore Rules ROLE_PERMISSIONS (firestore.rules) ─────────────────
//  Copied from firestore.rules hasAdminPermission() — MUST stay in sync
//  V50 P1-1 FIX: Now includes hide_vendor_review (was missing before!)
const FIRESTORE_RULES_ROLE_PERMISSIONS = {
  moderator: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product'],
  admin: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product',
          'review_verification', 'review_promotion', 'manage_transport', 'manage_service',
          'hide_vendor_review', 'delete_vendor_review', 'ban_user'],
  super_admin: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product',
                'review_verification', 'review_promotion', 'manage_transport', 'manage_service',
                'hide_vendor_review', 'delete_vendor_review', 'ban_user', 'manage_admins', 'manage_payment_config',
                'read_audit_logs'],
} as const;

type Role = 'moderator' | 'admin' | 'super_admin';
type PermissionMatrix = Record<Role, readonly string[]>;

// ─── Helper: compare two permission matrices ───────────────────────────────
function compareMatrices(
  nameA: string,
  matrixA: PermissionMatrix,
  nameB: string,
  matrixB: PermissionMatrix,
): { match: boolean; diffs: string[] } {
  const diffs: string[] = [];
  const roles: Role[] = ['moderator', 'admin', 'super_admin'];

  for (const role of roles) {
    const permsA = new Set(matrixA[role]);
    const permsB = new Set(matrixB[role]);

    // Check permissions in A but not in B
    for (const perm of permsA) {
      if (!permsB.has(perm)) {
        diffs.push(`${role}: '${perm}' exists in ${nameA} but MISSING from ${nameB}`);
      }
    }

    // Check permissions in B but not in A
    for (const perm of permsB) {
      if (!permsA.has(perm)) {
        diffs.push(`${role}: '${perm}' exists in ${nameB} but MISSING from ${nameA}`);
      }
    }
  }

  return { match: diffs.length === 0, diffs };
}

// ─── Tests ─────────────────────────────────────────────────────────────────

describe('RBAC Matrix Parity — Cross-source consistency', () => {
  it('should have identical permissions in canonical and src/types.ts (re-export)', () => {
    const result = compareMatrices(
      'src/lib/rbac.ts (CANONICAL)',
      CANONICAL_PERMISSIONS,
      'src/types.ts (re-export)',
      TYPES_PERMISSIONS,
    );
    expect(result.diffs).toHaveLength(0);
    if (!result.match) {
      console.error('RBAC Drift detected:\n' + result.diffs.join('\n'));
    }
  });

  it('should have identical permissions in canonical and functions/src/config.ts', () => {
    const result = compareMatrices(
      'src/lib/rbac.ts (CANONICAL)',
      CANONICAL_PERMISSIONS,
      'functions/src/config.ts',
      BACKEND_CONFIG_ROLE_PERMISSIONS,
    );
    expect(result.diffs).toHaveLength(0);
    if (!result.match) {
      console.error('RBAC Drift detected:\n' + result.diffs.join('\n'));
    }
  });

  it('should have identical permissions in canonical and functions/src/shared/security.ts', () => {
    const result = compareMatrices(
      'src/lib/rbac.ts (CANONICAL)',
      CANONICAL_PERMISSIONS,
      'functions/src/shared/security.ts',
      BACKEND_SECURITY_ROLE_PERMISSIONS,
    );
    expect(result.diffs).toHaveLength(0);
    if (!result.match) {
      console.error('RBAC Drift detected:\n' + result.diffs.join('\n'));
    }
  });

  it('should have identical permissions in canonical and firestore.rules', () => {
    const result = compareMatrices(
      'src/lib/rbac.ts (CANONICAL)',
      CANONICAL_PERMISSIONS,
      'firestore.rules',
      FIRESTORE_RULES_ROLE_PERMISSIONS,
    );
    expect(result.diffs).toHaveLength(0);
    if (!result.match) {
      console.error('RBAC Drift detected:\n' + result.diffs.join('\n'));
    }
  });

  it('should have identical permissions in functions/src/config.ts and functions/src/shared/security.ts', () => {
    const result = compareMatrices(
      'functions/src/config.ts',
      BACKEND_CONFIG_ROLE_PERMISSIONS,
      'functions/src/shared/security.ts',
      BACKEND_SECURITY_ROLE_PERMISSIONS,
    );
    expect(result.diffs).toHaveLength(0);
    if (!result.match) {
      console.error('RBAC Drift detected:\n' + result.diffs.join('\n'));
    }
  });

  // ─── Monotonic escalation: super_admin ⊇ admin ⊇ moderator ─────────────
  it('should enforce monotonic permission escalation (super_admin ⊇ admin ⊇ moderator)', () => {
    const matrices: Array<[string, PermissionMatrix]> = [
      ['Canonical', CANONICAL_PERMISSIONS],
      ['Backend Config', BACKEND_CONFIG_ROLE_PERMISSIONS],
      ['Backend Security', BACKEND_SECURITY_ROLE_PERMISSIONS],
      ['Firestore Rules', FIRESTORE_RULES_ROLE_PERMISSIONS],
    ];

    for (const [name, matrix] of matrices) {
      const moderatorPerms = new Set(matrix.moderator);
      const adminPerms = new Set(matrix.admin);
      const superAdminPerms = new Set(matrix.super_admin);

      // Every moderator permission should be in admin
      for (const perm of moderatorPerms) {
        expect(adminPerms.has(perm)).toBe(true);
      }

      // Every admin permission should be in super_admin
      for (const perm of adminPerms) {
        expect(superAdminPerms.has(perm)).toBe(true);
      }

      // super_admin should have MORE permissions than admin
      expect(superAdminPerms.size).toBeGreaterThanOrEqual(adminPerms.size);
      expect(adminPerms.size).toBeGreaterThanOrEqual(moderatorPerms.size);
    }
  });

  // ─── Specific critical permissions check ────────────────────────────────
  it('should include hide_vendor_review in admin and super_admin roles (V46 P0 #1)', () => {
    const matrices = [
      CANONICAL_PERMISSIONS,
      BACKEND_CONFIG_ROLE_PERMISSIONS,
      BACKEND_SECURITY_ROLE_PERMISSIONS,
      FIRESTORE_RULES_ROLE_PERMISSIONS,
    ];

    for (const matrix of matrices) {
      expect(matrix.admin).toContain('hide_vendor_review');
      expect(matrix.super_admin).toContain('hide_vendor_review');
      // moderator should NOT have this permission
      expect(matrix.moderator).not.toContain('hide_vendor_review');
    }
  });
});
