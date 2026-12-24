// ============================================================
//  V21 Phase 8 -> V50 P1-1 -- Unit tests for RBAC permission matrix
// ============================================================
//
//  ROLE_PERMISSIONS is the canonical three-tier RBAC matrix used by
//  both `functions/src/index.ts` (requireAdminRole) and
//  `firestore.rules` (hasAdminPermission).
//
//  V50 P1-1: The CANONICAL source is now src/lib/rbac.ts.
//  This test imports from the canonical source to ensure we're
//  testing the real thing, not a copy that can drift.
//
//  This test asserts:
//    - Monotonic escalation: no permission in a lower role is missing
//      from a higher role
//    - Exact permission lists per role
//    - Closed-set of permission names (14 total)
//    - No duplicates within any role
//
//  Run: `npx vitest run tests/unit/rbac.test.ts`
//  See also: tests/unit/rbac-parity-v50.test.ts (cross-source parity)
// ============================================================

import { describe, expect, test } from 'vitest';

// Import from CANONICAL source (V50 P1-1)
import {
  ROLE_PERMISSIONS,
  type AdminRole,
} from '../../src/lib/rbac.js';

const ROLES_LOW_TO_HIGH: AdminRole[] = ['moderator', 'admin', 'super_admin'];

describe('ROLE_PERMISSIONS -- per-role exact contents', () => {
  test('moderator has exactly the 4 moderation-only permissions', () => {
    expect(ROLE_PERMISSIONS.moderator).toEqual([
      'review_report',
      'hide_comment',
      'hide_product_review',
      'delete_product',
    ]);
  });

  test('admin has moderator perms + 7 escalation perms (including hide_vendor_review)', () => {
    // V50 P1-1 NOTE: hide_vendor_review was added in V46 but was MISSING
    // from firestore.rules and this test until now!
    const adminExtra = [
      'review_verification', 'review_promotion', 'manage_transport',
      'manage_service', 'hide_vendor_review', 'delete_vendor_review', 'ban_user',
    ];
    expect(ROLE_PERMISSIONS.admin).toEqual([
      ...ROLE_PERMISSIONS.moderator,
      ...adminExtra,
    ]);
  });

  test('super_admin has admin perms + 3 super-only perms', () => {
    const superExtra = ['manage_admins', 'manage_payment_config', 'read_audit_logs'];
    expect(ROLE_PERMISSIONS.super_admin).toEqual([
      ...ROLE_PERMISSIONS.admin,
      ...superExtra,
    ]);
  });
});

describe('ROLE_PERMISSIONS -- monotonic escalation', () => {
  test('every moderator permission is also granted to admin', () => {
    for (const perm of ROLE_PERMISSIONS.moderator) {
      expect(ROLE_PERMISSIONS.admin).toContain(perm);
    }
  });

  test('every admin permission is also granted to super_admin', () => {
    for (const perm of ROLE_PERMISSIONS.admin) {
      expect(ROLE_PERMISSIONS.super_admin).toContain(perm);
    }
  });

  test('no permission appears in a lower role but missing from a higher role', () => {
    // Generalized check across the whole ordered role ladder.
    for (let i = 0; i < ROLES_LOW_TO_HIGH.length; i++) {
      const lower = ROLES_LOW_TO_HIGH[i];
      const lowerPerms = new Set(ROLE_PERMISSIONS[lower]);
      for (let j = i + 1; j < ROLES_LOW_TO_HIGH.length; j++) {
        const higher = ROLES_LOW_TO_HIGH[j];
        const higherPerms = new Set(ROLE_PERMISSIONS[higher]);
        for (const p of lowerPerms) {
          if (!higherPerms.has(p)) {
            throw new Error(
              "Permission '" + p + "' is granted to '" + lower + "' but missing from higher role '" + higher + "' " +
              '(breaks monotonic escalation)',
            );
          }
        }
      }
    }
  });
});

describe('ROLE_PERMISSIONS -- closed permission set', () => {
  // V50 P1-1 UPDATED: Now includes hide_vendor_review (14 total, was 13 before)
  test('the union of all permissions matches the documented 14-permission set', () => {
    const union = new Set<string>([
      ...ROLE_PERMISSIONS.moderator,
      ...ROLE_PERMISSIONS.admin,
      ...ROLE_PERMISSIONS.super_admin,
    ]);
    expect([...union].sort()).toEqual([
      'ban_user',
      'delete_product',
      'delete_vendor_review',
      'hide_comment',
      'hide_product_review',
      'hide_vendor_review',
      'manage_admins',
      'manage_payment_config',
      'manage_service',
      'manage_transport',
      'read_audit_logs',
      'review_promotion',
      'review_report',
      'review_verification',
    ]);
  });

  test('no role contains a duplicate permission', () => {
    for (const role of ROLES_LOW_TO_HIGH) {
      const perms = ROLE_PERMISSIONS[role];
      const unique = new Set(perms);
      expect(unique.size).toBe(perms.length);
    }
  });
});

describe('ROLE_PERMISSIONS -- critical security permissions', () => {
  test('hide_vendor_review is in admin and super_admin (V46 P0 #1)', () => {
    expect(ROLE_PERMISSIONS.admin).toContain('hide_vendor_review');
    expect(ROLE_PERMISSIONS.super_admin).toContain('hide_vendor_review');
    expect(ROLE_PERMISSIONS.moderator).not.toContain('hide_vendor_review');
  });

  test('ban_user requires at least admin role', () => {
    expect(ROLE_PERMISSIONS.moderator).not.toContain('ban_user');
    expect(ROLE_PERMISSIONS.admin).toContain('ban_user');
    expect(ROLE_PERMISSIONS.super_admin).toContain('ban_user');
  });

  test('manage_admins and manage_payment_config are super_admin only', () => {
    const superOnlyPerms = ['manage_admins', 'manage_payment_config', 'read_audit_logs'];
    for (const perm of superOnlyPerms) {
      expect(ROLE_PERMISSIONS.moderator).not.toContain(perm);
      expect(ROLE_PERMISSIONS.admin).not.toContain(perm);
      expect(ROLE_PERMISSIONS.super_admin).toContain(perm);
    }
  });
});
