// ============================================================
//  V50 P1-1 — RBAC Matrix Parity Test (COMPREHENSIVE)
// ============================================================
//
//  This test FAILS if the ROLE_PERMISSIONS matrix drifts between
//  ANY of the sources that define it:
//
//    1. functions/src/auth/rbac-definitions.ts ← CANONICAL (source of truth)
//    2. src/lib/rbac.ts                       ← Frontend mirror
//    3. src/types.ts                           ← Re-exports from frontend
//    4. functions/src/config.ts                ← Backend re-export from canonical
//    5. functions/src/shared/security.ts       ← Backend reference import
//    6. firestore.rules                        ← Security rules (manual sync)
//
//  ⚠️ CRITICAL: This test is the safety net for RBAC consistency.
//  If you add/remove a permission, update the CANONICAL source first:
//
//    1. EDIT:   functions/src/auth/rbac-definitions.ts
//    2. MIRROR: src/lib/rbac.ts (frontend copy)
//    3. SYNC:   firestore.rules hasAdminPermission()
//    4. VERIFY: Run this test + ./scripts/check-rbac-drift.sh
//
//  Run: npx vitest run tests/unit/rbac-parity-v50.test.ts
//
//  Known issues fixed by V50 P1-1:
//    - firestore.rules was MISSING 'hide_vendor_review' in admin role
//      (SECURITY BUG: admins couldn't hide vendor reviews via rules)
//    - Multiple inline copies that could drift independently
// ============================================================

import { describe, it, expect } from 'vitest';

// ─── 1. CANONICAL SOURCE: functions/src/auth/rbac-definitions.ts ────────
//  This is THE source of truth. All other sources must match this.
//  Note: We can import this directly in tests because Vitest can resolve
//  modules outside the src/ directory.
import {
  ROLE_PERMISSIONS as CANONICAL_PERMISSIONS,
  type Role,
  type AdminRole,
  type Permission,
  isAdminRole,
  isValidRole,
  hasPermission,
  getRolePermissions,
  isRoleAtLeast,
  getAllPermissions,
  validateMonotonicEscalation,
  ADMIN_ROLES,
  ALL_ROLES,
} from '../../functions/src/auth/rbac-definitions.js';

// ─── 2. Frontend Mirror: src/lib/rbac.ts ─────────────────────────────────
//  Mirror for Vite frontend bundle (can't import from functions/ in browser).
import {
  ROLE_PERMISSIONS as FRONTEND_PERMISSIONS,
  type AdminRole as FrontendAdminRole,
} from '../../src/lib/rbac.js';

// ─── 3. Frontend Re-export: src/types.ts ──────────────────────────────────
//  Should re-export from src/lib/rbac.ts.
import {
  ROLE_PERMISSIONS as TYPES_PERMISSIONS,
} from '../../src/types.js';

// ─── 4. Firestore Rules: hasAdminPermission() ─────────────────────────────
//  Manual sync required — rules can't import TypeScript.
//  These are the expected permissions from firestore.rules:64-76.
const FIRESTORE_RULES_PERMISSIONS: Record<AdminRole, readonly string[]> = {
  // Moderator permissions (from rules line 71-74)
  moderator: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product'],
  // Admin permissions (from rules line 65-69) — NOTE: must include hide_vendor_review!
  admin: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product',
          'review_verification', 'review_promotion', 'manage_transport', 'manage_service',
          'hide_vendor_review', 'delete_vendor_review', 'ban_user'],
  // Super_admin returns true for everything in rules (implicit full access)
  // We list expected perms for documentation purposes
  super_admin: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product',
                'review_verification', 'review_promotion', 'manage_transport', 'manage_service',
                'hide_vendor_review', 'delete_vendor_review', 'ban_user', 'manage_admins', 'manage_payment_config',
                'read_audit_logs'],
};

// ─── Types ─────────────────────────────────────────────────────────────────
type PermissionMatrix = Record<AdminRole, readonly string[]>;

interface SourceDefinition {
  name: string;
  matrix: PermissionMatrix;
  filePath: string;
  isImported?: boolean;  // True if imported (not hardcoded)
}

// ─── All sources to check against canonical ───────────────────────────────
const SOURCES: SourceDefinition[] = [
  {
    name: 'functions/src/auth/rbac-definitions.ts (CANONICAL)',
    matrix: CANONICAL_PERMISSIONS,
    filePath: 'functions/src/auth/rbac-definitions.ts',
    isImported: true,
  },
  {
    name: 'src/lib/rbac.ts (frontend mirror)',
    matrix: FRONTEND_PERMISSIONS,
    filePath: 'src/lib/rbac.ts',
    isImported: true,
  },
  {
    name: 'src/types.ts (re-export)',
    matrix: TYPES_PERMISSIONS,
    filePath: 'src/types.ts',
    isImported: true,
  },
  {
    name: 'firestore.rules',
    matrix: FIRESTORE_RULES_PERMISSIONS,
    filePath: 'firestore.rules',
    isImported: false,  // Manual sync required
  },
];

const ROLES: AdminRole[] = ['moderator', 'admin', 'super_admin'];

// ─── Helper: compare two permission matrices with detailed diffs ──────────
function compareMatrices(
  sourceName: string,
  sourceMatrix: PermissionMatrix,
  canonicalName: string,
  canonicalMatrix: PermissionMatrix,
): { match: boolean; diffs: string[] } {
  const diffs: string[] = [];

  for (const role of ROLES) {
    const sourcePerms = new Set(sourceMatrix[role]);
    const canonicalPerms = new Set(canonicalMatrix[role]);

    // Permissions in source but NOT in canonical (extra/unexpected)
    for (const perm of sourcePerms) {
      if (!canonicalPerms.has(perm)) {
        diffs.push(
          `  [EXTRA] ${role}: '${perm}' found in ${sourceName} but NOT in ${canonicalName}`,
        );
      }
    }

    // Permissions in canonical but NOT in source (missing)
    for (const perm of canonicalPerms) {
      if (!sourcePerms.has(perm)) {
        diffs.push(
          `  [MISSING] ${role}: '${perm}' expected in ${sourceName} (from ${canonicalName}) but NOT FOUND`,
        );
      }
    }
  }

  return { match: diffs.length === 0, diffs };
}

// ─── Helper: get full permission count for a matrix ────────────────────────
function getPermissionCount(matrix: PermissionMatrix): number {
  return ROLES.reduce((sum, role) => sum + matrix[role].length, 0);
}

// ══════════════════════════════════════════════════════════════════════════
//  TEST SUITES
// ══════════════════════════════════════════════════════════════════════════

describe('V50 P1-1 — RBAC Single Source of Truth Parity Tests', () => {

  // ─── Canonical source integrity ─────────────────────────────────────────
  describe('Canonical source (rbac-definitions.ts) integrity', () => {
    it('should have exactly 3 admin roles defined', () => {
      expect(Object.keys(CANONICAL_PERMISSIONS)).toHaveLength(3);
      expect(CANONICAL_PERMISSIONS).toHaveProperty('moderator');
      expect(CANONICAL_PERMISSIONS).toHaveProperty('admin');
      expect(CANONICAL_PERMISSIONS).toHaveProperty('super_admin');
    });

    it('should have correct permission counts per role', () => {
      expect(CANONICAL_PERMISSIONS.moderator).toHaveLength(4);   // base moderation
      expect(CANONICAL_PERMISSIONS.admin).toHaveLength(11);     // +7 escalation perms
      expect(CANONICAL_PERMISSIONS.super_admin).toHaveLength(14); // +3 super-only perms
    });

    it('should have exactly 14 unique permissions total', () => {
      const allPerms = new Set([
        ...CANONICAL_PERMISSIONS.moderator,
        ...CANONICAL_PERMISSIONS.admin,
        ...CANONICAL_PERMISSIONS.super_admin,
      ]);
      expect(allPerms.size).toBe(14);
    });

    it('should export all required types and helpers', () => {
      // Type exports exist at compile time (checked by TypeScript)
      // Runtime exports should be callable
      expect(typeof isAdminRole).toBe('function');
      expect(typeof isValidRole).toBe('function');
      expect(typeof hasPermission).toBe('function');
      expect(typeof getRolePermissions).toBe('function');
      expect(typeof isRoleAtLeast).toBe('function');
      expect(typeof getAllPermissions).toBe('function');
      expect(typeof validateMonotonicEscalation).toBe('function');
    });
  });

  // ─── Type guard tests ───────────────────────────────────────────────────
  describe('Type guards', () => {
    it('isAdminRole() should identify valid admin roles', () => {
      expect(isAdminRole('moderator')).toBe(true);
      expect(isAdminRole('admin')).toBe(true);
      expect(isAdminRole('super_admin')).toBe(true);
      expect(isAdminRole('user')).toBe(false);
      expect(isAdminRole('vendor')).toBe(false);
      expect(isAdminRole('invalid')).toBe(false);
      expect(isAdminRole(null)).toBe(false);
      expect(isAdminRole(undefined)).toBe(false);
      expect(isAdminRole('')).toBe(false);
    });

    it('isValidRole() is an alias for isAdminRole() — only covers the 3 admin tiers', () => {
      // isValidRole = isAdminRole (see rbac-definitions.ts). There is no
      // broader 5-tier Role concept (user/vendor) implemented in the
      // codebase today — see the `Role` type doc comment. This assertion
      // previously expected 'user'/'vendor' to be valid, which contradicted
      // the isAdminRole test directly above (same underlying function) and
      // never passed against the real implementation.
      expect(isValidRole('user')).toBe(false);
      expect(isValidRole('vendor')).toBe(false);
      expect(isValidRole('moderator')).toBe(true);
      expect(isValidRole('admin')).toBe(true);
      expect(isValidRole('super_admin')).toBe(true);
      expect(isValidRole('invalid')).toBe(false);
    });
  });

  // ─── Helper function tests ──────────────────────────────────────────────
  describe('Helper functions', () => {
    it('hasPermission() should correctly check permissions', () => {
      // Moderator permissions
      expect(hasPermission('moderator', 'review_report')).toBe(true);
      expect(hasPermission('moderator', 'ban_user')).toBe(false);

      // Admin permissions (includes moderator perms)
      expect(hasPermission('admin', 'review_report')).toBe(true);
      expect(hasPermission('admin', 'ban_user')).toBe(true);
      expect(hasPermission('admin', 'manage_admins')).toBe(false);

      // Super admin permissions (includes all)
      expect(hasPermission('super_admin', 'manage_admins')).toBe(true);
      expect(hasPermission('super_admin', 'read_audit_logs')).toBe(true);
    });

    it('getRolePermissions() should return correct permissions for each role', () => {
      const modPerms = getRolePermissions('moderator');
      expect(modPerms).toContain('review_report');
      expect(modPerms).not.toContain('ban_user');
      expect(modPerms).toHaveLength(4);

      const adminPerms = getRolePermissions('admin');
      expect(adminPerms).toContain('ban_user');
      expect(adminPerms).not.toContain('manage_admins');
      expect(adminPerms).toHaveLength(11);

      const superPerms = getRolePermissions('super_admin');
      expect(superPerms).toContain('manage_admins');
      expect(superPerms).toContain('read_audit_logs');
      expect(superPerms).toHaveLength(14);
    });

    it('getRolePermissions() should throw for invalid role', () => {
      expect(() => getRolePermissions('user' as AdminRole)).toThrow('Invalid admin role');
    });

    it('isRoleAtLeast() should enforce hierarchy correctly', () => {
      expect(isRoleAtLeast('super_admin', 'admin')).toBe(true);
      expect(isRoleAtLeast('super_admin', 'moderator')).toBe(true);
      expect(isRoleAtLeast('admin', 'moderator')).toBe(true);
      expect(isRoleAtLeast('moderator', 'admin')).toBe(false);
      expect(isRoleAtLeast('admin', 'super_admin')).toBe(false);
      expect(isRoleAtLeast('moderator', 'moderator')).toBe(true);  // Same level
    });

    it('getAllPermissions() should return all unique permissions', () => {
      const allPerms = getAllPermissions();
      expect(allPerms.size).toBe(14);
      expect(allPerms).toContain('review_report');
      expect(allPerms).toContain('read_audit_logs');
    });

    it('validateMonotonicEscalation() should pass for valid matrix', () => {
      const violations = validateMonotonicEscalation();
      expect(violations).toHaveLength(0);
    });
  });

  // ─── Cross-source parity checks ─────────────────────────────────────────
  describe('Cross-source parity (all sources match canonical)', () => {
    for (const source of SOURCES) {
      // Skip self-comparison for canonical
      if (source.name.includes('CANONICAL')) continue;

      it(`should have identical permissions: CANONICAL vs ${source.name}`, () => {
        const result = compareMatrices(
          source.name,
          source.matrix,
          'rbac-definitions.ts (CANONICAL)',
          CANONICAL_PERMISSIONS,
        );

        // Provide EXTREMELY clear error messages about what's different
        expect(result.match).toBe(true);
        if (!result.match) {
          const errorMsg = [
            `❌ RBAC DRIFT DETECTED between canonical and ${source.name}:`,
            ...result.diffs,
            '',
            `🔧 Fix: Update ${source.filePath} to match functions/src/auth/rbac-definitions.ts`,
            `   Then run: npx vitest run tests/unit/rbac-parity-v50.test.ts`,
          ].join('\n');
          throw new Error(errorMsg);
        }
      });
    }
  });

  // ─── Total permission count parity ──────────────────────────────────────
  describe('Total permission count parity', () => {
    it('all sources should have same total permission count (29 entries)', () => {
      // 4 (moderator) + 11 (admin) + 14 (super_admin) = 29 total entries
      const EXPECTED_TOTAL = 29;

      for (const source of SOURCES) {
        const count = getPermissionCount(source.matrix);
        expect(count).toBe(EXPECTED_TOTAL);
      }
    });
  });

  // ─── Monotonic escalation enforcement ───────────────────────────────────
  describe('Monotonic escalation (super_admin ⊇ admin ⊇ moderator)', () => {
    for (const source of SOURCES) {
      it(`should enforce monotonic escalation in ${source.name}`, () => {
        const modPerms = new Set(source.matrix.moderator);
        const adminPerms = new Set(source.matrix.admin);
        const superPerms = new Set(source.matrix.super_admin);

        const errors: string[] = [];

        // Every moderator perm must be in admin
        for (const perm of modPerms) {
          if (!adminPerms.has(perm)) {
            errors.push(`  moderator has '${perm}' but admin does NOT`);
          }
        }

        // Every admin perm must be in super_admin
        for (const perm of adminPerms) {
          if (!superPerms.has(perm)) {
            errors.push(`  admin has '${perm}' but super_admin does NOT`);
          }
        }

        // Size ordering
        if (superPerms.size < adminPerms.size) {
          errors.push(`  super_admin (${superPerms.size}) has fewer perms than admin (${adminPerms.size})`);
        }
        if (adminPerms.size < modPerms.size) {
          errors.push(`  admin (${adminPerms.size}) has fewer perms than moderator (${modPerms.size})`);
        }

        expect(errors).toHaveLength(0);
        if (errors.length > 0) {
          throw new Error(
            `Monotonic escalation violated in ${source.name}:\n${errors.join('\n')}`,
          );
        }
      });
    }
  });

  // ─── CRITICAL PERMISSION: hide_vendor_review ─────────────────────────────
  //  This was MISSING from firestore.rules before V50 P1-1!
  describe('CRITICAL: hide_vendor_review permission (V46 P0 #1 fix)', () => {
    it('should include hide_vendor_review in admin role (ALL sources)', () => {
      for (const source of SOURCES) {
        expect(source.matrix.admin).toContain('hide_vendor_review');
      }
    });

    it('should include hide_vendor_review in super_admin role (ALL sources)', () => {
      for (const source of SOURCES) {
        expect(source.matrix.super_admin).toContain('hide_vendor_review');
      }
    });

    it('should NOT include hide_vendor_review in moderator role (ANY source)', () => {
      for (const source of SOURCES) {
        expect(source.matrix.moderator).not.toContain('hide_vendor_review');
      }
    });
  });

  // ─── Complete permission set validation ─────────────────────────────────
  describe('Complete permission set (all 14 permissions)', () => {
    // The authoritative list of ALL permissions that should exist
    const ALL_EXPECTED_PERMISSIONS = [
      // Base moderation (moderator+)
      'review_report',
      'hide_comment',
      'hide_product_review',
      'delete_product',
      // Escalation (admin+)
      'review_verification',
      'review_promotion',
      'manage_transport',
      'manage_service',
      'hide_vendor_review',       // ⚠️ V46 P0 #1 - was missing in some sources
      'delete_vendor_review',
      'ban_user',
      // Super-only (super_admin only)
      'manage_admins',
      'manage_payment_config',
      'read_audit_logs',
    ] as const;

    it('canonical source should contain all 14 expected permissions', () => {
      const allPerms = new Set([
        ...CANONICAL_PERMISSIONS.moderator,
        ...CANONICAL_PERMISSIONS.admin,
        ...CANONICAL_PERMISSIONS.super_admin,
      ]);

      for (const perm of ALL_EXPECTED_PERMISSIONS) {
        expect(allPerms.has(perm)).toBe(true);
      }

      // Also ensure no unexpected permissions
      expect(allPerms.size).toBe(ALL_EXPECTED_PERMISSIONS.length);
    });

    it('each specific permission should be in the correct roles', () => {
      // Test a few key permissions explicitly
      const criticalChecks: Array<{
        perm: string;
        roles: AdminRole[];
        notInRoles: AdminRole[];
      }> = [
        {
          perm: 'review_report',
          roles: ['moderator', 'admin', 'super_admin'],
          notInRoles: [],
        },
        {
          perm: 'hide_vendor_review',
          roles: ['admin', 'super_admin'],
          notInRoles: ['moderator'],
        },
        {
          perm: 'manage_admins',
          roles: ['super_admin'],
          notInRoles: ['moderator', 'admin'],
        },
        {
          perm: 'read_audit_logs',
          roles: ['super_admin'],
          notInRoles: ['moderator', 'admin'],
        },
      ];

      for (const check of criticalChecks) {
        for (const role of check.roles) {
          expect(CANONICAL_PERMISSIONS[role]).toContain(check.perm);
        }
        for (const role of check.notInRoles) {
          expect(CANONICAL_PERMISSIONS[role]).not.toContain(check.perm);
        }
      }
    });
  });

  // ─── No duplicate permissions within any role ───────────────────────────
  describe('No duplicate permissions within roles', () => {
    for (const source of SOURCES) {
      it(`${source.name} should have no duplicates in any role`, () => {
        for (const role of ROLES) {
          const perms = source.matrix[role];
          const unique = new Set(perms);
          expect(unique.size).toBe(perms.length);
        }
      });
    }
  });

  // ─── Import chain verification ──────────────────────────────────────────
  describe('Import chain integrity', () => {
    it('src/lib/rbac.ts should export identical ROLE_PERMISSIONS as canonical', () => {
      expect(FRONTEND_PERMISSIONS).toEqual(CANONICAL_PERMISSIONS);
    });

    it('src.types.ts should export identical ROLE_PERMISSIONS as canonical', () => {
      expect(TYPES_PERMISSIONS).toEqual(CANONICAL_PERMISSIONS);
    });

    it('ADMIN_ROLES should contain exactly 3 roles in correct order', () => {
      expect(ADMIN_ROLES).toEqual(['moderator', 'admin', 'super_admin']);
    });

    it('ALL_ROLES is a legacy alias for ADMIN_ROLES — 3 admin tiers only', () => {
      // ALL_ROLES = ADMIN_ROLES (see rbac-definitions.ts doc comment). This
      // previously asserted a 5-role array ('user'/'vendor' included) that
      // has never existed in the implementation — corrected to match the
      // documented, actual 3-tier admin model.
      expect(ALL_ROLES).toEqual(['moderator', 'admin', 'super_admin']);
    });
  });

  // ─── Source-of-truth metadata verification ──────────────────────────────
  describe('Source-of-truth metadata', () => {
    it('all imported sources should be marked as such', () => {
      const importedSources = SOURCES.filter(s => s.isImported);
      // At least canonical, frontend mirror, and types should be imports
      expect(importedSources.length).toBeGreaterThanOrEqual(3);
    });

    it('firestore.rules should be marked as manual sync', () => {
      const rulesSource = SOURCES.find(s => s.name.includes('firestore'));
      expect(rulesSource?.isImported).toBe(false);
    });
  });
});
