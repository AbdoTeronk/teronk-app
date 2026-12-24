// ============================================================
//  Unit tests for the RBAC helper functions in src/lib/rbac.ts
//  (isAdminRole, hasPermission, getPermissions, isRoleAtLeast).
//
//  These were previously untested — tests/unit/rbac.test.ts and
//  rbac-parity-v50.test.ts only assert the ROLE_PERMISSIONS matrix
//  shape, never call the exported helper functions. A regression in
//  any of these (e.g. isRoleAtLeast returning the wrong comparison,
//  silently gating an admin-only UI action) would previously have
//  gone undetected by the test suite.
// ============================================================

import { describe, expect, test } from 'vitest';
import {
  isAdminRole,
  hasPermission,
  getPermissions,
  isRoleAtLeast,
  ROLE_PERMISSIONS,
  ADMIN_ROLES,
  type AdminRole,
} from '../../src/lib/rbac';

describe('isAdminRole', () => {
  test('accepts all three valid roles', () => {
    expect(isAdminRole('super_admin')).toBe(true);
    expect(isAdminRole('admin')).toBe(true);
    expect(isAdminRole('moderator')).toBe(true);
  });

  test('rejects invalid/unknown role strings', () => {
    expect(isAdminRole('root')).toBe(false);
    expect(isAdminRole('user')).toBe(false);
    expect(isAdminRole('')).toBe(false);
  });

  test('rejects non-string values (defensive, since callers may pass unknown Firestore data)', () => {
    expect(isAdminRole(null)).toBe(false);
    expect(isAdminRole(undefined)).toBe(false);
    expect(isAdminRole(123)).toBe(false);
    expect(isAdminRole({})).toBe(false);
    expect(isAdminRole(['admin'])).toBe(false);
  });

  test('ADMIN_ROLES contains exactly the three roles isAdminRole accepts', () => {
    expect(ADMIN_ROLES).toEqual(['moderator', 'admin', 'super_admin']);
  });
});

describe('hasPermission', () => {
  test('moderator has base permissions but not admin-only ones', () => {
    expect(hasPermission('moderator', 'review_report')).toBe(true);
    expect(hasPermission('moderator', 'delete_product')).toBe(true);
    expect(hasPermission('moderator', 'ban_user')).toBe(false);
    expect(hasPermission('moderator', 'manage_admins')).toBe(false);
  });

  test('admin has moderator perms plus escalation perms but not super_admin-only ones', () => {
    expect(hasPermission('admin', 'review_report')).toBe(true);
    expect(hasPermission('admin', 'ban_user')).toBe(true);
    expect(hasPermission('admin', 'manage_admins')).toBe(false);
    expect(hasPermission('admin', 'manage_payment_config')).toBe(false);
  });

  test('super_admin has every permission in the matrix', () => {
    for (const perm of ROLE_PERMISSIONS.super_admin) {
      expect(hasPermission('super_admin', perm)).toBe(true);
    }
  });

  test('monotonic escalation holds for every permission via hasPermission', () => {
    // Every permission moderator has, admin and super_admin must also have.
    for (const perm of ROLE_PERMISSIONS.moderator) {
      expect(hasPermission('admin', perm)).toBe(true);
      expect(hasPermission('super_admin', perm)).toBe(true);
    }
    for (const perm of ROLE_PERMISSIONS.admin) {
      expect(hasPermission('super_admin', perm)).toBe(true);
    }
  });
});

describe('getPermissions', () => {
  test('returns the exact permission array for each role', () => {
    expect(getPermissions('moderator')).toEqual(ROLE_PERMISSIONS.moderator);
    expect(getPermissions('admin')).toEqual(ROLE_PERMISSIONS.admin);
    expect(getPermissions('super_admin')).toEqual(ROLE_PERMISSIONS.super_admin);
  });

  test('throws for an invalid role (e.g. an unvalidated value slipping past a type cast)', () => {
    // @ts-expect-error — intentionally passing a non-AdminRole to test the runtime guard
    expect(() => getPermissions('root')).toThrow('Invalid admin role: root');
  });
});

describe('isRoleAtLeast', () => {
  const roles: AdminRole[] = ['moderator', 'admin', 'super_admin'];

  test('every role is at least itself', () => {
    for (const r of roles) expect(isRoleAtLeast(r, r)).toBe(true);
  });

  test('higher roles are at least lower roles', () => {
    expect(isRoleAtLeast('admin', 'moderator')).toBe(true);
    expect(isRoleAtLeast('super_admin', 'moderator')).toBe(true);
    expect(isRoleAtLeast('super_admin', 'admin')).toBe(true);
  });

  test('lower roles are NOT at least higher roles (privilege check must not leak)', () => {
    expect(isRoleAtLeast('moderator', 'admin')).toBe(false);
    expect(isRoleAtLeast('moderator', 'super_admin')).toBe(false);
    expect(isRoleAtLeast('admin', 'super_admin')).toBe(false);
  });
});
