// ============================================================
//  V50 P1-1 — RBAC Single Source of Truth (CANONICAL)
// ============================================================
//
//  ⚠️ THIS IS THE AUTHORITATIVE SOURCE OF TRUTH FOR RBAC ⚠️
//
//  ALL other files that define ROLE_PERMISSIONS MUST mirror this
//  file exactly. The automated parity test at
//  tests/unit/rbac-parity-v50.test.ts will FAIL if any source
//  drifts from this definition.
//
//  Files that MUST stay in sync with this canonical source:
//    1. src/types.ts          — re-exports from here (DO NOT define independently)
//    2. functions/src/config.ts — mirrors for backend (Cloud Functions runtime)
//    3. functions/src/shared/security.ts — reference copy for tests
//    4. firestore.rules       — hasAdminPermission() function (manual sync required)
//    5. tests/unit/rbac*.test.ts — test expectations (import from here)
//
//  When adding a new permission:
//    1. Add it to ROLE_PERMISSIONS below (THIS FILE)
//    2. Run: npx vitest run tests/unit/rbac-parity-v50.test.ts
//    3. Fix any failures until all sources agree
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

/** All valid admin roles, ordered from lowest to highest privilege. */
export const ADMIN_ROLES: readonly AdminRole[] = ['moderator', 'admin', 'super_admin'];

/**
 * Type guard to check if a value is a valid AdminRole.
 *
 * @example
 * ```ts
 * if (isAdminRole(userRole)) {
 *   // userRole is typed as AdminRole
 *   checkPermission(userRole, 'hide_comment');
 * }
 * ```
 */
export function isAdminRole(role: unknown): role is AdminRole {
  return role === 'super_admin' || role === 'admin' || role === 'moderator';
}

// ─── Permission matrix (CANONICAL) ──────────────────────────────────────────

/**
 * **CANONICAL** RBAC permission matrix — the single source of truth.
 *
 * This defines which permissions each admin role possesses. The matrix
 * follows monotonic escalation: every permission in `moderator` is also
 * in `admin`, and every permission in `admin` is also in `super_admin`.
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
 *
 * @see tests/unit/rbac-parity-v50.test.ts for cross-source parity validation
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
 * Derived automatically from ROLE_PERMISSIONS so it stays in sync.
 */
export type AdminPermission = (typeof ROLE_PERMISSIONS)[AdminRole][number];

/**
 * Check if a specific role has a specific permission.
 *
 * @param role - The admin role to check
 * @param permission - The permission to verify
 * @returns `true` if the role has the permission, `false` otherwise
 *
 * @example
 * ```ts
 * import { hasPermission, type AdminRole, type AdminPermission } from '@/lib/rbac';
 *
 * if (hasPermission('admin' as AdminRole, 'hide_vendor_review' as AdminPermission)) {
 *   // Admin can hide vendor reviews
 * }
 * ```
 */
export function hasPermission(role: AdminRole, permission: AdminPermission): boolean {
  return (ROLE_PERMISSIONS[role] as readonly string[]).includes(permission);
}

/**
 * Get all permissions for a given role.
 *
 * @param role - The admin role
 * @returns Readonly array of permissions for that role
 */
export function getPermissions(role: AdminRole): readonly string[] {
  if (!isAdminRole(role)) throw new Error(`Invalid admin role: ${role}`);
  return ROLE_PERMISSIONS[role];
}

/**
 * Check if roleA is at least as privileged as roleB.
 * Useful for UI feature gating where higher roles see more options.
 *
 * @param roleA - The role to check
 * @param roleB - The minimum required role
 * @returns `true` if roleA >= roleB in the hierarchy
 */
export function isRoleAtLeast(roleA: AdminRole, roleB: AdminRole): boolean {
  const hierarchy: Record<AdminRole, number> = {
    moderator: 0,
    admin: 1,
    super_admin: 2,
  };
  return hierarchy[roleA] >= hierarchy[roleB];
}
