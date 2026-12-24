// ============================================================
//  V50 P1-1 — RBAC Single Source of Truth (Backend Canonical)
// ============================================================
//
//  ⚠️ THIS MIRRORS THE FRONTEND CANONICAL SOURCE ⚠️
//
//  Frontend canonical: src/lib/rbac.ts
//  Backend canonical: THIS FILE (functions/src/auth/rbac-definitions.ts)
//
//  These two files MUST contain identical ROLE_PERMISSIONS matrices.
//  Run tests/unit/rbac-parity-v50.test.ts to verify parity.
//
//  Role hierarchy (monotonic escalation):
//    super_admin ⊇ admin ⊇ moderator
//
//  Every permission granted to a lower role MUST also be granted
//  to all higher roles. This property is enforced by tests.
// ============================================================

// ─── Role types ─────────────────────────────────────────────────────────────

/**
 * Admin roles in the three-tier RBAC model.
 *
 * - `super_admin`: Full access including user-role management, payment config,
 *   and audit log access.
 * - `admin`: Full moderation access (verifications, reports, promotions,
 *   comments, products, vendor reviews) but CANNOT manage other admins or
 *   change payment config.
 * - `moderator`: Can only triage user-generated content (reports, comments,
 *   product reviews, delete products). Cannot touch verifications, promotions,
 *   or vendor reviews that require business judgment.
 */
export type AdminRole = 'super_admin' | 'admin' | 'moderator';

/**
 * Legacy alias for AdminRole. This file only models the 3 admin tiers —
 * there is no broader 5-tier Role concept (e.g. including base 'user' /
 * 'vendor' account types) implemented anywhere in the codebase today, so
 * `Role` and `ADMIN_ROLES`/`ALL_ROLES` below intentionally cover the same
 * 3 admin roles. If a broader per-account role model is introduced later,
 * it belongs in its own type (e.g. in src/types.ts) rather than here.
 */
export type Role = AdminRole;

/**
 * All valid admin roles, ordered from lowest to highest privilege.
 * V51 fix: this was previously ['super_admin', 'admin', 'moderator'] —
 * highest-to-lowest, contradicting this doc comment and the hierarchy
 * order used by isRoleAtLeast() below. No functional code iterated this
 * array for privilege comparisons (isRoleAtLeast uses its own hierarchy
 * map), so the fix is order-only, not a behavior change.
 */
export const ADMIN_ROLES: readonly AdminRole[] = ['moderator', 'admin', 'super_admin'];

/** Legacy alias for ADMIN_ROLES — see the `Role` type comment above. */
export const ALL_ROLES: readonly Role[] = ADMIN_ROLES;

/**
 * Type guard to check if a value is a valid AdminRole.
 */
export function isAdminRole(role: unknown): role is AdminRole {
  return role === 'super_admin' || role === 'admin' || role === 'moderator';
}

/** Legacy alias for isAdminRole — see the `Role` type comment above. */
export const isValidRole = isAdminRole;

// ─── Permission matrix (Backend Canonical) ──────────────────────────────────

/**
 * **CANONICAL** RBAC permission matrix — single source of truth for backend.
 *
 * This MUST be identical to src/lib/rbac.ts ROLE_PERMISSIONS.
 *
 * ### Permission reference:
 *
 * | Permission | Description | Roles |
 * |------------|-------------|-------|
 * | `review_report` | Review & act on user reports | All |
 * | `hide_comment` | Hide inappropriate comments | All |
 * | `hide_product_review` | Hide inappropriate product reviews | All |
 * | `delete_product` | Delete violating products | All |
 * | `review_verification` | Approve/reject vendor verifications | admin+ |
 * | `review_promotion` | Approve/reject promotion requests | admin+ |
 * | `manage_transport` | Moderate transport providers | admin+ |
 * | `manage_service` | Moderate service providers | admin+ |
 * | `hide_vendor_review` | Hide vendor (seller) reviews | admin+ |
 * | `delete_vendor_review` | Delete vendor (seller) reviews | admin+ |
 * | `ban_user` | Ban users for policy violations | admin+ |
 * | `manage_admins` | Promote/demote admin users | super_admin |
 * | `manage_payment_config` | Modify payment configuration | super_admin |
 * | `read_audit_logs` | Read audit log entries | super_admin |
 */
export const ROLE_PERMISSIONS = {
  // moderator can only triage user-generated content
  moderator: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product'],
  // admin adds verification + promotion + market data + vendor review moderation
  admin: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product',
          'review_verification', 'review_promotion', 'manage_transport', 'manage_service',
          'hide_vendor_review', 'delete_vendor_review', 'ban_user'],
  // super_admin adds user-role management + payment config + audit log read
  super_admin: ['review_report', 'hide_comment', 'hide_product_review', 'delete_product',
                'review_verification', 'review_promotion', 'manage_transport', 'manage_service',
                'hide_vendor_review', 'delete_vendor_review', 'ban_user', 'manage_admins', 'manage_payment_config',
                'read_audit_logs'],
} as const satisfies Record<AdminRole, readonly string[]>;

// ─── Permission types & helpers ─────────────────────────────────────────────

/**
 * Union type of all valid permission strings.
 */
export type AdminPermission = (typeof ROLE_PERMISSIONS)[AdminRole][number];

/** Legacy alias for AdminPermission — see the `Role` type comment above. */
export type Permission = AdminPermission;

/**
 * Check if a specific role has a specific permission.
 *
 * @param role - The admin role to check
 * @param permission - The permission to verify
 * @returns `true` if the role has the permission, `false` otherwise
 */
export function hasPermission(role: AdminRole, permission: AdminPermission): boolean {
  return (ROLE_PERMISSIONS[role] as readonly string[]).includes(permission);
}

/**
 * Get all permissions for a given role.
 *
 * @param role - The admin role
 * @returns Readonly array of permissions for that role
 * @throws if `role` is not a valid AdminRole
 */
export function getPermissions(role: AdminRole): readonly string[] {
  if (!isAdminRole(role)) {
    throw new Error(`Invalid admin role: ${String(role)}`);
  }
  return ROLE_PERMISSIONS[role];
}

/** Legacy alias for getPermissions — see the `Role` type comment above. */
export const getRolePermissions = getPermissions;

/**
 * Check if roleA is at least as privileged as roleB.
 */
export function isRoleAtLeast(roleA: AdminRole, roleB: AdminRole): boolean {
  const hierarchy: Record<AdminRole, number> = {
    moderator: 0,
    admin: 1,
    super_admin: 2,
  };
  return hierarchy[roleA] >= hierarchy[roleB];
}

/**
 * Union of every permission granted to ANY admin role. super_admin is a
 * strict superset of admin and moderator in this matrix (see
 * validateMonotonicEscalation below), so this is currently equivalent to
 * `new Set(ROLE_PERMISSIONS.super_admin)`, but it's computed from all
 * roles rather than assuming that superset relationship, so it stays
 * correct even if that assumption is ever violated.
 */
export function getAllPermissions(): Set<AdminPermission> {
  const all = new Set<AdminPermission>();
  for (const role of ADMIN_ROLES) {
    for (const perm of ROLE_PERMISSIONS[role]) {
      all.add(perm as AdminPermission);
    }
  }
  return all;
}

/**
 * Verifies the "monotonic escalation" invariant documented at the top of
 * this file: every permission granted to a lower role must also be
 * granted to every higher role (moderator ⊆ admin ⊆ super_admin).
 *
 * @returns an array of human-readable violation descriptions; empty when
 * the matrix is valid.
 */
export function validateMonotonicEscalation(): string[] {
  const violations: string[] = [];
  const order: AdminRole[] = ['moderator', 'admin', 'super_admin'];
  for (let i = 0; i < order.length - 1; i++) {
    // Safe: loop bound `i < order.length - 1` guarantees both indices are
    // in range; `noUncheckedIndexedAccess` can't infer that statically.
    const lower = order[i] as AdminRole;
    const higher = order[i + 1] as AdminRole;
    const lowerPerms = ROLE_PERMISSIONS[lower] as readonly string[];
    const higherPerms = new Set(ROLE_PERMISSIONS[higher] as readonly string[]);
    for (const perm of lowerPerms) {
      if (!higherPerms.has(perm)) {
        violations.push(`${higher} is missing '${perm}', which ${lower} has`);
      }
    }
  }
  return violations;
}
