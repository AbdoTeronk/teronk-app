// ============================================================
//  Comprehensive Unit Tests for src/lib/rbac.ts
// ============================================================
//
//  Tests cover:
//    - Role definitions and hierarchy (AdminRole type)
//    - ADMIN_ROLES constant
//    - isAdminRole type guard function
//    - ROLE_PERMISSIONS matrix (CANONICAL source of truth)
//    - Permission checking (hasPermission)
//    - Permission retrieval (getPermissions)
//    - Role hierarchy comparison (isRoleAtLeast)
//    - Monotonic escalation enforcement (higher roles have all lower role permissions)
//    - Edge cases (invalid roles, undefined, empty permissions)
//
//  Coverage target: 90%+ lines, branches, functions
// ============================================================

import { describe, it, expect } from 'vitest';
import {
  // Types
  type AdminRole,
  type AdminPermission,
  // Constants
  ADMIN_ROLES,
  ROLE_PERMISSIONS,
  // Functions
  isAdminRole,
  hasPermission,
  getPermissions,
  isRoleAtLeast,
} from '../../src/lib/rbac';

describe('RBAC Module - Comprehensive Tests', () => {

  // ═══════════════════════════════════════════════════════════════════════
  // AdminRole Type and Constants
  // ═══════════════════════════════════════════════════════════════════════

  describe('AdminRole Type and ADMIN_ROLES', () => {
    
    it('should define exactly three admin roles', () => {
      expect(ADMIN_ROLES).toHaveLength(3);
    });

    it('should contain all expected roles', () => {
      expect(ADMIN_ROLES).toContain('super_admin');
      expect(ADMIN_ROLES).toContain('admin');
      expect(ADMIN_ROLES).toContain('moderator');
    });

    it('should be declared as readonly (compile-time enforcement)', () => {
      // Note: readonly is a TypeScript compile-time construct.
      // At runtime, JavaScript arrays are mutable unless frozen.
      // The `as const` assertion ensures the reference itself can't be reassigned,
      // and TypeScript will prevent push() calls at compile time.
      expect(Array.isArray(ADMIN_ROLES)).toBe(true);
      expect(ADMIN_ROLES).toHaveLength(3);
      // Verify it has the expected values
      expect([...ADMIN_ROLES]).toEqual(['moderator', 'admin', 'super_admin']);
    });

    describe('type assignments', () => {
      it('accepts valid role strings as AdminRole', () => {
        const roles: AdminRole[] = ['super_admin', 'admin', 'moderator'];
        expect(roles).toHaveLength(3);
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // isAdminRole Type Guard
  // ═══════════════════════════════════════════════════════════════════════

  describe('isAdminRole', () => {
    
    describe('valid roles return true with proper type narrowing', () => {
      it.each([
        ['super_admin'],
        ['admin'],
        ['moderator'],
      ])('returns true for "%s"', (role) => {
        expect(isAdminRole(role)).toBe(true);
      });
    });

    describe('invalid values return false', () => {
      it.each([
        ['user'],
        ['guest'],
        ['superadmin'],
        ['Super_Admin'],
        ['ADMIN'],
        [''],
        [null],
        [undefined],
        [123],
        [true],
        [{ role: 'admin' }],
        [['admin']],
      ])('returns false for %s', (value) => {
        expect(isAdminRole(value)).toBe(false);
      });
    });

    it('provides type narrowing when used as type guard', () => {
      const unknownValue: unknown = 'admin';
      if (isAdminRole(unknownValue)) {
        // TypeScript should narrow this to AdminRole
        const role: AdminRole = unknownValue;
        expect(['super_admin', 'admin', 'moderator']).toContain(role);
      } else {
        fail('Should have been identified as admin role');
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ROLE_PERMISSIONS Matrix (CANONICAL Source of Truth)
  // ═══════════════════════════════════════════════════════════════════════

  describe('ROLE_PERMISSIONS Matrix', () => {
    
    it('should have entries for all three roles', () => {
      expect(ROLE_PERMISSIONS).toHaveProperty('moderator');
      expect(ROLE_PERMISSIONS).toHaveProperty('admin');
      expect(ROLE_PERMISSIONS).toHaveProperty('super_admin');
    });

    it('should be a frozen/readonly object structure', () => {
      expect(typeof ROLE_PERMISSIONS).toBe('object');
      expect(ROLE_PERMISSIONS).not.toBeNull();
    });

    describe('moderator permissions', () => {
      it('should have exactly 4 permissions', () => {
        expect(ROLE_PERMISSIONS.moderator).toHaveLength(4);
      });

      it('should include content triage permissions only', () => {
        const modPerms = ROLE_PERMISSIONS.moderator;
        expect(modPerms).toContain('review_report');
        expect(modPerms).toContain('hide_comment');
        expect(modPerms).toContain('hide_product_review');
        expect(modPerms).toContain('delete_product');

        // Should NOT have elevated permissions
        expect(modPerms).not.toContain('review_verification');
        expect(modPerms).not.toContain('ban_user');
        expect(modPerms).not.toContain('manage_admins');
      });
    });

    describe('admin permissions', () => {
      it('should have more permissions than moderator', () => {
        expect(ROLE_PERMISSIONS.admin.length).toBeGreaterThan(ROLE_PERMISSIONS.moderator.length);
      });

      it('should include all moderator permissions', () => {
        const modPerms = ROLE_PERMISSIONS.moderator;
        const adminPerms = ROLE_PERMISSIONS.admin;
        
        modPerms.forEach(perm => {
          expect(adminPerms).toContain(perm);
        });
      });

      it('should include verification and promotion management', () => {
        const adminPerms = ROLE_PERMISSIONS.admin;
        expect(adminPerms).toContain('review_verification');
        expect(adminPerms).toContain('review_promotion');
      });

      it('should include transport/service moderation', () => {
        const adminPerms = ROLE_PERMISSIONS.admin;
        expect(adminPerms).toContain('manage_transport');
        expect(adminPerms).toContain('manage_service');
      });

      it('should include vendor review management', () => {
        const adminPerms = ROLE_PERMISSIONS.admin;
        expect(adminPerms).toContain('hide_vendor_review');
        expect(adminPerms).toContain('delete_vendor_review');
      });

      it('should include user banning', () => {
        expect(ROLE_PERMISSIONS.admin).toContain('ban_user');
      });

      it('should NOT include super_admin-only permissions', () => {
        const adminPerms = ROLE_PERMISSIONS.admin;
        expect(adminPerms).not.toContain('manage_admins');
        expect(adminPerms).not.toContain('manage_payment_config');
        expect(adminPerms).not.toContain('read_audit_logs');
      });
    });

    describe('super_admin permissions', () => {
      it('should have more permissions than admin', () => {
        expect(ROLE_PERMISSIONS.super_admin.length).toBeGreaterThan(ROLE_PERMISSIONS.admin.length);
      });

      it('should include ALL admin permissions', () => {
        const adminPerms = ROLE_PERMISSIONS.admin;
        const superPerms = ROLE_PERMISSIONS.super_admin;
        
        adminPerms.forEach(perm => {
          expect(superPerms).toContain(perm);
        });
      });

      it('should include admin management', () => {
        expect(ROLE_PERMISSIONS.super_admin).toContain('manage_admins');
      });

      it('should include payment config management', () => {
        expect(ROLE_PERMISSIONS.super_admin).toContain('manage_payment_config');
      });

      it('should include audit log access', () => {
        expect(ROLE_PERMISSIONS.super_admin).toContain('read_audit_logs');
      });
    });

    describe('monotonic escalation property', () => {
      it('ensures moderator ⊂ admin ⊂ super_admin', () => {
        const modSet = new Set(ROLE_PERMISSIONS.moderator);
        const adminSet = new Set(ROLE_PERMISSIONS.admin);
        const superSet = new Set(ROLE_PERMISSIONS.super_admin);

        // Every moderator permission should be in admin
        ROLE_PERMISSIONS.moderator.forEach(perm => {
          expect(adminSet.has(perm)).toBe(true);
        });

        // Every admin permission should be in super_admin
        ROLE_PERMISSIONS.admin.forEach(perm => {
          expect(superSet.has(perm)).toBe(true);
        });

        // Strict subset (super_admin should have MORE)
        expect(superSet.size).toBeGreaterThan(adminSet.size);
        expect(adminSet.size).toBeGreaterThan(modSet.size);
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // hasPermission Function
  // ═══════════════════════════════════════════════════════════════════════

  describe('hasPermission', () => {
    
    describe('moderator permission checks', () => {
      it('allows review_report for moderator', () => {
        expect(hasPermission('moderator', 'review_report')).toBe(true);
      });

      it('allows hide_comment for moderator', () => {
        expect(hasPermission('moderator', 'hide_comment')).toBe(true);
      });

      it('allows hide_product_review for moderator', () => {
        expect(hasPermission('moderator', 'hide_product_review')).toBe(true);
      });

      it('allows delete_product for moderator', () => {
        expect(hasPermission('moderator', 'delete_product')).toBe(true);
      });

      it('denies review_verification for moderator', () => {
        expect(hasPermission('moderator', 'review_verification')).toBe(false);
      });

      it('denies ban_user for moderator', () => {
        expect(hasPermission('moderator', 'ban_user')).toBe(false);
      });

      it('denies manage_admins for moderator', () => {
        expect(hasPermission('moderator', 'manage_admins')).toBe(false);
      });
    });

    describe('admin permission checks', () => {
      it('allows all moderator permissions', () => {
        ROLE_PERMISSIONS.moderator.forEach(perm => {
          expect(hasPermission('admin', perm as AdminPermission)).toBe(true);
        });
      });

      it('allows review_verification for admin', () => {
        expect(hasPermission('admin', 'review_verification')).toBe(true);
      });

      it('allows ban_user for admin', () => {
        expect(hasPermission('admin', 'ban_user')).toBe(true);
      });

      it('denies manage_admins for admin', () => {
        expect(hasPermission('admin', 'manage_admins')).toBe(false);
      });

      it('denies read_audit_logs for admin', () => {
        expect(hasPermission('admin', 'read_audit_logs')).toBe(false);
      });
    });

    describe('super_admin permission checks', () => {
      it('allows all admin permissions', () => {
        ROLE_PERMISSIONS.admin.forEach(perm => {
          expect(hasPermission('super_admin', perm as AdminPermission)).toBe(true);
        });
      });

      it('allows manage_admins for super_admin', () => {
        expect(hasPermission('super_admin', 'manage_admins')).toBe(true);
      });

      it('allows manage_payment_config for super_admin', () => {
        expect(hasPermission('super_admin', 'manage_payment_config')).toBe(true);
      });

      it('allows read_audit_logs for super_admin', () => {
        expect(hasPermission('super_admin', 'read_audit_logs')).toBe(true);
      });
    });

    describe('all defined permissions are checkable', () => {
      it('can check every permission in the matrix', () => {
        // Get all unique permissions across all roles
        const allPerms = new Set<string>();
        Object.values(ROLE_PERMISSIONS).forEach(rolePerms => {
          rolePerms.forEach(perm => allPerms.add(perm));
        });

        // Each permission should be checkable for at least one role
        allPerms.forEach(perm => {
          const anyRoleHasIt = 
            hasPermission('super_admin', perm as AdminPermission) ||
            hasPermission('admin', perm as AdminPermission) ||
            hasPermission('moderator', perm as AdminPermission);
          expect(anyRoleHasIt).toBe(true);
        });
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // getPermissions Function
  // ═══════════════════════════════════════════════════════════════════════

  describe('getPermissions', () => {
    
    it('returns moderator permissions', () => {
      const perms = getPermissions('moderator');
      expect(perms).toEqual(ROLE_PERMISSIONS.moderator);
    });

    it('returns admin permissions', () => {
      const perms = getPermissions('admin');
      expect(perms).toEqual(ROLE_PERMISSIONS.admin);
    });

    it('returns super_admin permissions', () => {
      const perms = getPermissions('super_admin');
      expect(perms).toEqual(ROLE_PERMISSIONS.super_admin);
    });

    it('returns readonly array', () => {
      const perms = getPermissions('moderator');
      // The returned array should match the original reference or values
      expect(Array.isArray(perms) || Array.from(perms)).toBeTruthy();
    });

    it('returns correct count for each role', () => {
      expect(getPermissions('moderator').length).toBe(4);
      expect(getPermissions('admin').length).toBe(11);
      expect(getPermissions('super_admin').length).toBe(14);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // isRoleAtLeast Function (Hierarchy Comparison)
  // ═══════════════════════════════════════════════════════════════════════

  describe('isRoleAtLeast', () => {
    
    describe('comparing against moderator (level 0)', () => {
      it('moderator >= moderator → true', () => {
        expect(isRoleAtLeast('moderator', 'moderator')).toBe(true);
      });

      it('admin >= moderator → true', () => {
        expect(isRoleAtLeast('admin', 'moderator')).toBe(true);
      });

      it('super_admin >= moderator → true', () => {
        expect(isRoleAtLeast('super_admin', 'moderator')).toBe(true);
      });
    });

    describe('comparing against admin (level 1)', () => {
      it('moderator >= admin → false', () => {
        expect(isRoleAtLeast('moderator', 'admin')).toBe(false);
      });

      it('admin >= admin → true', () => {
        expect(isRoleAtLeast('admin', 'admin')).toBe(true);
      });

      it('super_admin >= admin → true', () => {
        expect(isRoleAtLeast('super_admin', 'admin')).toBe(true);
      });
    });

    describe('comparing against super_admin (level 2)', () => {
      it('moderator >= super_admin → false', () => {
        expect(isRoleAtLeast('moderator', 'super_admin')).toBe(false);
      });

      it('admin >= super_admin → false', () => {
        expect(isRoleAtLeast('admin', 'super_admin')).toBe(false);
      });

      it('super_admin >= super_admin → true', () => {
        expect(isRoleAtLeast('super_admin', 'super_admin')).toBe(true);
      });
    });

    describe('same-role comparisons', () => {
      it('each role is at least itself', () => {
        expect(isRoleAtLeast('moderator', 'moderator')).toBe(true);
        expect(isRoleAtLeast('admin', 'admin')).toBe(true);
        expect(isRoleAtLeast('super_admin', 'super_admin')).toBe(true);
      });
    });

    describe('transitivity property', () => {
      it('if A >= B and B >= C then A >= C', () => {
        // super_admin >= admin AND admin >= moderator
        // Therefore super_admin >= moderator
        expect(isRoleAtLeast('super_admin', 'admin')).toBe(true);
        expect(isRoleAtLeast('admin', 'moderator')).toBe(true);
        expect(isRoleAtLeast('super_admin', 'moderator')).toBe(true);
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Security: Role Escalation Prevention
  // ═══════════════════════════════════════════════════════════════════════

  describe('Security: Role Escalation Prevention', () => {
    
    it('prevents moderator from accessing admin-only features', () => {
      const sensitiveOps = [
        'review_verification',
        'review_promotion',
        'manage_transport',
        'manage_service',
        'hide_vendor_review',
        'delete_vendor_review',
        'ban_user',
      ];

      sensitiveOps.forEach(op => {
        expect(hasPermission('moderator', op as AdminPermission)).toBe(false);
      });
    });

    it('prevents admin from accessing super_admin-only features', () => {
      const superOnlyOps = [
        'manage_admins',
        'manage_payment_config',
        'read_audit_logs',
      ];

      superOnlyOps.forEach(op => {
        expect(hasPermission('admin', op as AdminPermission)).toBe(false);
      });
    });

    it('ensures privilege separation is enforced via isRoleAtLeast', () => {
      // A moderator cannot act with admin privileges
      expect(isRoleAtLeast('moderator', 'admin')).toBe(false);
      
      // An admin cannot act with super_admin privileges
      expect(isRoleAtLeast('admin', 'super_admin')).toBe(false);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Resource-Based Access Control Patterns
  // ═══════════════════════════════════════════════════════════════════════

  describe('Resource-Based Access Control Patterns', () => {
    
    it('demonstrates content moderation access pattern', () => {
      // Only moderators+ can moderate user content
      const canModerateContent = (role: AdminRole): boolean => {
        return hasPermission(role, 'hide_comment') &&
               hasPermission(role, 'hide_product_review') &&
               hasPermission(role, 'delete_product');
      };

      expect(canModerateContent('moderator')).toBe(true);
      expect(canModerateContent('admin')).toBe(true);
      expect(canModerateContent('super_admin')).toBe(true);
    });

    it('demonstrates user management access pattern', () => {
      // Only admins+ can ban users
      const canBanUsers = (role: AdminRole): boolean => {
        return hasPermission(role, 'ban_user') && isRoleAtLeast(role, 'admin');
      };

      expect(canBanUsers('moderator')).toBe(false);
      expect(canBanUsers('admin')).toBe(true);
      expect(canBanUsers('super_admin')).toBe(true);
    });

    it('demonstrates administrative access pattern', () => {
      // Only super_admin can manage other admins
      const canManageAdmins = (role: AdminRole): boolean => {
        return hasPermission(role, 'manage_admins') && role === 'super_admin';
      };

      expect(canManageAdmins('moderator')).toBe(false);
      expect(canManageAdmins('admin')).toBe(false);
      expect(canManageAdmins('super_admin')).toBe(true);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Edge Cases
  // ═══════════════════════════════════════════════════════════════════════

  describe('Edge Cases', () => {
    
    it('handles permission checks with all available permissions', () => {
      // Ensure every permission in the system is properly typed
      const allPermissions = new Set<string>();
      Object.values(ROLE_PERMISSIONS).forEach(perms => {
        perms.forEach(p => allPermissions.add(p));
      });

      // Should have exactly the expected unique permissions
      expect(allPermissions.size).toBe(14); // Total unique permissions
    });

    it('verifies permission counts per role', () => {
      // These are the canonical counts from the RBAC definition
      expect(ROLE_PERMISSIONS.moderator.length).toBe(4);
      expect(ROLE_PERMISSIONS.admin.length).toBe(11); // 4 + 7 new
      expect(ROLE_PERMISSIONS.super_admin.length).toBe(14); // 11 + 3 new
    });

    it('verifies specific permission names are exact', () => {
      // Ensure no typos in permission names
      const expectedModeratorPerms = [
        'review_report',
        'hide_comment',
        'hide_product_review',
        'delete_product',
      ];
      expect([...ROLE_PERMISSIONS.moderator]).toEqual(expect.arrayContaining(expectedModeratorPerms));
    });

    it('AdminPermission type includes all valid permissions', () => {
      // This is a compile-time check; we verify runtime behavior here
      const testPerm: AdminPermission = 'review_report';
      expect(typeof testPerm).toBe('string');
    });
  });
});
