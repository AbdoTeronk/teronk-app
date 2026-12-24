# Role-Based Access Control (RBAC) — V57

> **Last Updated: V57**
>
> Role definitions, permission matrix, enforcement mechanisms,
> and privilege escalation prevention for Teronk V57.

---

## Overview

Teronk implements a **hierarchical role-based access control (RBAC)** system with **five tiers** of access. Permissions are enforced at two complementary levels:

1. **Firestore Rules** (client-side) - Fast, always evaluated
2. **Cloud Functions** (server-side) - Authoritative, with MFA verification

**Security Posture:** Security controls implemented and subject to formal assessment.

---

## Role Hierarchy

```
                    ┌─────────────────┐
                    │   super_admin   │  ← Full system access
                    │   (1-2 users)   │
                    └────────┬────────┘
                             │
                    ┌────────┴────────┐
                    │      admin      │  ← Platform administration
                    │   (2-5 users)   │
                    └────────┬────────┘
                             │
                    ┌────────┴────────┐
                    │    moderator    │  ← Content moderation only
                    │  (5-20 users)   │
                    └────────┬────────┘
                             │
              ┌──────────────┼──────────────┐
              │              │              │
       ┌──────┴──────┐ ┌─────┴─────┐ ┌──────┴──────┐
       │    vendor    │ │   user    │ │  anonymous  │
       │ (unlimited)  │ │(unlimited)│ │(unlimited)  │
       └──────────────┘ └───────────┘ └─────────────┘
```

### Inheritance Rules

- Each role inherits all permissions of roles below it
- `super_admin` has ALL permissions (wildcard `*`)
- Permissions are monotonic: adding a role never reduces access
- A user has exactly one role at any time

---

## Role Definitions

### 1. super_admin

| Attribute | Value |
|-----------|-------|
| **Description** | System owner with complete access |
| **Recommended Count** | 1-2 users maximum |
| **MFA Required** | ✅ Mandatory (enforced server-side) |
| **Assignment** | Only by existing super_admin |

**Capabilities:**
- All admin capabilities
- Manage other admins (promote/demote)
- Assign/modify roles for any user
- Configure payment providers
- View full audit logs
- Access Sentry production verification
- Run destructive operations (test data cleanup)
- Manage environment secrets (via CI, not directly)

**Use Cases:** System emergencies, security incidents, major configuration changes.

---

### 2. admin

| Attribute | Value |
|-----------|-------|
| **Description** | Platform administrator for day-to-day operations |
| **Recommended Count** | 2-5 users |
| **MFA Required** | ✅ Mandatory (enforced server-side) |
| **Assignment** | By super_admin only |

**Capabilities:**
- Moderate all content (products, comments, reviews)
- Manage vendor verifications (approve/reject)
- Review promotion requests
- Handle and triage user reports
- Ban/suspend user accounts
- Refresh user risk scores
- Manage transport/service categories
- Delete vendor reviews

**Use Cases:** Daily moderation, vendor onboarding, payment disputes.

---

### 3. moderator

| Attribute | Value |
|-----------|-------|
| **Description** | Content-focused role for community management |
| **Recommended Count** | 5-20 users |
| **MFA Required** | ✅ Mandatory (enforced server-side) |
| **Assignment** | By admin or super_admin |

**Capabilities:**
- Hide/show comments
- Hide/show product reviews
- Hide/show vendor reviews
- Create reports triage notes
- View moderation queue
- Delete products (with justification)

**Cannot Do:** Manage users, view PII, handle payments, modify roles.

**Use Cases:** Community policing, spam removal, content quality.

---

### 4. vendor

| Attribute | Value |
|-----------|-------|
| **Description** | Verified seller account with enhanced capabilities |
| **Count** | Unlimited |
| **MFA Required** | Optional (recommended) |
| **Assignment** | Automatic upon verification approval |

**Capabilities:**
- Create/edit/delete own products
- Submit verification requests
- Submit promotion requests
- Respond to own reviews
- Participate in Q&A (questions + answers)
- Chat with buyers
- Upload media via signed Cloudinary uploads

**Use Cases:** Selling on marketplace, managing listings.

---

### 5. user

| Attribute | Value |
|-----------|-------|
| **Description** | Standard registered user |
| **Count** | Unlimited |
| **MFA Required** | Optional |
| **Assignment** | Default on registration |

**Capabilities:**
- Browse marketplace (approved products only)
- Create reviews (verified transactions only)
- Create questions/answers in Q&A
- Favorite/like products
- Report content (abuse, spam)
- Manage own profile
- Delete own account (data export + deletion)
- Chat with vendors

**Use Cases:** Buying, browsing, community participation.

---

### 6. anonymous

| Attribute | Value |
|-----------|-------|
| **Description** | Unauthenticated visitor |
| **Count** | Unlimited |
| **MFA Required** | N/A |

**Capabilities:**
- Browse public products (approved status only)
- View public profiles (non-PII fields)
- Read Privacy Policy / Terms of Service
- Register / Log in pages

**Restrictions:** No write operations, no authenticated features.

---

## Complete Permission Matrix

| Permission | super_admin | admin | moderator | vendor | user | anonymous |
|------------|:-----------:|:-----:|:---------:|:------:|:----:|:---------:|
| **PRODUCTS** |||||||
| Create product | ✅ | ✅ | ❌ | ✅ (own) | ❌ | ❌ |
| Edit product | ✅ | ✅ | ❌ | ✅ (own) | ❌ | ❌ |
| Delete product | ✅ | ✅ | ✅ | ✅ (own) | ❌ | ❌ |
| Moderate product | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| View pending products | ✅ | ✅ | ✅ | ✅ (own) | ❌ | ❌ |
| **COMMENTS** |||||||
| Create comment | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Hide comment | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| **REVIEWS** |||||||
| Create product review | ✅ | ✅ | ✅ | ✅ | ✅* | ❌ |
| Create vendor review | ✅ | ✅ | ✅ | ✅ | ✅* | ❌ |
| Hide product review | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Hide vendor review | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| **VERIFICATION** |||||||
| Submit verification | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ |
| Review verification | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| **PROMOTIONS** |||||||
| Submit promotion | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ |
| Review promotion | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| **REPORTS** |||||||
| Create report | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Triage report | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| **USERS** |||||||
| View any profile | ✅ | ✅ | ✅ | ✅ | ✅ | ✅† |
| Edit own profile | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Update user role | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Refresh risk score | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Ban/suspend user | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Delete account | ✅ | ✅ | ✅ | ✅ | ✅ (own) | ❌ |
| Export data (GDPR) | ✅ | ✅ | ✅ | ✅ | ✅ (own) | ❌ |
| **SYSTEM** |||||||
| Access admin panel | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| View audit logs | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Configure features | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Verify Sentry | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Manage admins | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Payment config | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Cleanup test data | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |

\* Requires verified transaction  
† Public profiles only (no PII)

---

## Enforcement Architecture

### Layer 1: Firestore Rules (Client-Side)

```javascript
// firestore.rules — Excerpt

// Role check helper functions
function isAuthenticated() {
  return request.auth != null;
}

function isOwner(uid) {
  return request.auth != null && request.auth.uid == uid;
}

function getRole() {
  return request.auth.token.role ?? 'user';
}

function isAdmin(request) {
  // IMPORTANT: This enforces MFA via mfaEnabled claim
  return request.auth != null 
    && request.auth.token.mfaEnabled == true
    && getRole() in ['super_admin', 'admin', 'moderator'];
}

function hasAdminPermission(permission) {
  // Check permission matrix via user doc
  return get(/databases/$(database)/documents/users/$(request.auth.uid)).data
    .role in ['super_admin', 'admin', 'moderator'];
}

// Example rule: Product reads
match /products/{productId} {
  allow read: if isAuthenticated() && (
    resource.data.moderationStatus == 'approved' ||
    isOwner(resource.data.ownerId) ||
    isAdmin(request)
  );
  
  // No client-side creates - must go through callable
  allow create: if false;
}
```

### Layer 2: Cloud Functions (Server-Side)

```typescript
// functions/src/shared/types.ts — Permission definition
export type Role = 'user' | 'vendor' | 'moderator' | 'admin' | 'super_admin';

export type Permission =
  | 'products:create' | 'products:read' | 'products:update' | 'products:delete'
  | 'comments:create' | 'comments:hide'
  | 'reviews:create' | 'reviews:hide'
  | 'verifications:submit' | 'verifications:review'
  | 'promotions:submit' | 'promotions:review'
  | 'reports:create' | 'reports:triage'
  | 'users:read' | 'users:update_role' | 'users:ban' | 'users:refresh_risk_score'
  | 'admin:access' | 'audit:read'
  | 'manage_admins' | 'manage_payment_config';

// Canonical permission matrix (server truth)
export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  super_admin: ['*'],  // Wildcard = all permissions
  
  admin: [
    'products:create', 'products:read', 'products:update', 'products:delete',
    'products:moderate',
    'comments:create', 'comments:hide',
    'reviews:create', 'reviews:hide',
    'verifications:submit', 'verifications:review',
    'promotions:submit', 'promotions:review',
    'reports:create', 'reports:triage',
    'users:read', 'users:ban', 'users:refresh_risk_score',
    'admin:access',
  ],
  
  moderator: [
    'products:read', 'products:moderate',
    'comments:create', 'comments:hide',
    'reviews:create', 'reviews:hide',
    'reports:create', 'reports:triage',
    'admin:access',
  ],
  
  vendor: [
    'products:create', 'products:read', 'products:update', 'products:delete',
    'verifications:submit',
    'promotions:submit',
    'reviews:create', 'reports:create',
  ],
  
  user: [
    'products:read',
    'reviews:create', 'reports:create',
  ],
};

// Authorization function used by all callables
export async function requireAdminRole(
  req: CallableRequest,
  permission: string
): Promise<void> {
  const uid = req.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Authentication required');
  }
  
  // Step 1: Get role from token (fast path) or fallback to Firestore
  let role = req.auth?.token?.role as Role;
  if (!role || !Object.keys(ROLE_PERMISSIONS).includes(role)) {
    const userDoc = await admin.firestore()
      .collection('users').doc(uid).get();
    role = userDoc.data()?.role || 'user';
  }
  
  // Step 2: Authoritative MFA check (for admin roles)
  if (['moderator', 'admin', 'super_admin'].includes(role)) {
    await requireMFA(uid);  // Reads from Auth API directly
  }
  
  // Step 3: Permission check
  const permissions = ROLE_PERMISSIONS[role] || [];
  const hasWildcard = permissions.includes('*');
  const hasPermission = permissions.includes(permission as Permission);
  
  if (!hasWildcard && !hasPermission) {
    throw new HttpsError(
      'permission-denied',
      `Role '${role}' lacks permission '${permission}'`
    );
  }
}
```

---

## Role Assignment Process

### Assigning Roles

Only `super_admin` can assign roles:

```typescript
// Admin callable: updateUserRole
export async function updateUserRoleHandler(
  data: { uid: string; role: Role },
  context: CallableRequest
): Promise<{ success: boolean }> {
  // 1. Caller must be super_admin with manage_admins permission
  await requireAdminRole(context, 'manage_admins');
  
  // 2. Validate target role (cannot promote to super_admin via API)
  if (data.role === 'super_admin') {
    throw new HttpsError(
      'permission-denied',
      'Cannot assign super_admin role via API'
    );
  }
  
  // 3. Validate target user exists
  const targetUser = await admin.firestore()
    .collection('users').doc(data.uid).get();
  
  if (!targetUser.exists) {
    throw new HttpsError('not-found', 'Target user not found');
  }
  
  // 4. Update role in Firestore (triggers sync to custom claims)
  await targetUser.ref.update({
    role: data.role,
    roleChangedAt: admin.firestore.FieldValue.serverTimestamp(),
    changedBy: context.auth!.uid,
  });
  
  // 5. Write audit log
  await writeAuditLog({
    actorId: context.auth!.uid,
    action: 'update_user_role',
    targetType: 'user',
    targetId: data.uid,
    before: { role: targetUser.data()?.role },
    after: { role: data.role },
  });
  
  return { success: true };
}
```

### Vendor Role Assignment

Vendor role is assigned automatically when verification is approved:

```typescript
// In reviewVerificationRequest callable:
if (decision === 'approve') {
  await verificationDoc.ref.update({ status: 'approved' });
  
  // Auto-promote to vendor if currently user
  if (ownerData.role === 'user') {
    await ownerRef.update({ role: 'vendor', vendorVerified: true });
    
    // Set custom claim
    await admin.auth().setCustomClaims(ownerUid, {
      ...existingClaims,
      role: 'vendor',
      vendorVerified: true,
    });
  }
}
```

---

## MFA Requirements Per Role

| Role | MFA Required | Enforcement | Bypass Possible? |
|------|-------------|-------------|-----------------|
| `super_admin` | ✅ Mandatory | Server-side (Auth API read) | ❌ No |
| `admin` | ✅ Mandatory | Server-side (Auth API read) | ❌ No |
| `moderator` | ✅ Mandatory | Server-side (Auth API read) | ❌ No |
| `vendor` | Optional | Client-side prompt only | ⚠️ Yes (not enforced) |
| `user` | Optional | Client-side prompt only | ⚠️ Yes (not enforced) |

### Why Enforce MFA Server-Side?

The cached `mfaEnabled` custom claim can become stale if:
1. User un-enrolls MFA without trigger firing
2. Admin manually clears claim via SDK
3. Race condition during enrollment

The **authoritative check** reads `auth.getUser(uid).multiFactor.enrolledFactors` directly from Firebase Auth's server - this cannot be bypassed.

---

## Privilege Escalation Prevention

### Controls In Place

| Vector | Prevention |
|--------|------------|
| **Direct role modification** | Only `super_admin` can change roles; `manage_admins` permission required |
| **Custom claim tampering** | Claims set server-only; client cannot modify |
| **Stale MFA claim abuse** | Authoritative server-side check clears stale claims |
| **Firestore rules bypass** | All writes to sensitive collections go through callables |
| **Callable direct invocation** | App Check enforcement prevents non-app calls |
| **Token theft** | Short-lived ID tokens (1hr); session revocation available |

### Audit Trail

All role changes are logged immutably:

```typescript
// admin_audit_logs entry for role change
{
  actorId: "uid-of-super-admin",
  action: "update_user_role",
  targetType: "user",
  targetId: "uid-of-target-user",
  before: { role: "user" },
  after: { role: "moderator" },
  reason: "Promoted per user request after training",
  createdAt: Timestamp
}
```

**Access to logs:** `super_admin` only (`read_audit_logs` permission).

**Immutability:** Firestore rules prevent create/update/delete on this collection.

---

## Testing RBAC

### Test Files

| File | Coverage |
|------|----------|
| `tests/unit/rbac.test.ts` | Unit tests for permission matrix |
| `tests/unit/rbac-parity-v50.test.ts` | Parity between rules and code |
| `tests/rules/users.test.ts` | Firestore rules tests |
| `tests/rules/v50-critical-auth.test.ts` | Critical auth paths |
| `tests/e2e/mfa-admin-rbac.spec.ts` | E2E admin flows |

### Key Test Cases

```typescript
// tests/unit/rbac.test.ts — Examples
describe('ROLE_PERMISSIONS matrix', () => {
  test('super_admin has wildcard', () => {
    expect(ROLE_PERMISSIONS.super_admin).toContain('*');
  });
  
  test('monotonic escalation: admin ⊇ moderator', () => {
    const adminPerms = new Set(ROLE_PERMISSIONS.admin);
    const modPerms = new Set(ROLE_PERMISSIONS.moderator);
    
    for (const perm of modPerms) {
      expect(adminPerms.has(perm)).toBe(true);
    }
  });
  
  test('closed set: no unknown permissions', () => {
    const validPermissions = /* all defined permissions */;
    for (const role of Object.keys(ROLE_PERMISSIONS)) {
      for (const perm of ROLE_PERMISSIONS[role as Role]) {
        if (perm !== '*') {
          expect(validPermissions).toContain(perm);
        }
      }
    }
  });
});
```

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [AUTH.md](./AUTH.md) | Authentication flow and MFA details |
| [SECURITY.md](./SECURITY.md) | Overall security model |
| [ADMIN_RBAC_MFA.md](./ADMIN_RBAC_MFA.md) | Admin-specific implementation |
| [AUTHORIZATION_MATRIX.md](./AUTHORIZATION_MATRIX.md) | Full matrix reference |
| [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) | Account takeover runbook |
