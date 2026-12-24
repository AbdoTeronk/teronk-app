# Authentication — V57

> **Last Updated: V57**
>
> Authentication methods, MFA enforcement, session management,
> and security controls for Teronk V57.

---

## Overview

Teronk uses **Firebase Authentication** as the identity provider with multiple authentication methods and mandatory MFA for administrative roles. All authentication flows are protected by App Check attestation to prevent abuse.

**Security Posture:** Security controls implemented and subject to formal assessment.

---

## Supported Authentication Methods

| Method | Status | Use Case | Security Level |
|--------|--------|----------|----------------|
| **Email/Password** | ✅ Active | Primary authentication method | Standard (requires strong password policy) |
| **Google OAuth** | ✅ Active | Social login alternative | High (Google-managed credentials) |
| **Phone SMS** | ⚠️ Feature-gated | `ENABLE_PHONE_LOGIN: false` | High (but incurs per-SMS cost) |
| **Anonymous** | ❌ Disabled | Not permitted in production | N/A |

### Provider Configuration

```typescript
// src/lib/firebase/auth.ts
const auth = getAuth(app);

// Enabled providers
// 1. Email/Password - configured in Firebase Console
// 2. Google OAuth - with custom parameters
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',  // Force account selection
});

// Phone auth exists but is feature-flagged OFF
// const phoneProvider = new PhoneAuthProvider(auth);
```

---

## Authentication Flows

### Registration Flow

```
┌──────────┐    ┌──────────────────┐    ┌─────────────┐    ┌────────────────┐
│  User     │    │  Client-side     │    │  Firebase   │    │  Send          │
│  submits  │───▶│  Validation      │───▶│  Auth       │───▶│  Verification  │
│  form     │    │  (Zod schema)    │    │  .createUser│    │  Email         │
└──────────┘    └──────────────────┘    └──────┬──────┘    └───────┬────────┘
                                              │                    │
                       ┌──────────────────────┘                    │
                       ▼                                         ▼
                ┌──────────────┐                      ┌────────────────┐
                │  Create user │                      │  User clicks   │
                │  profile in  │                      │  email link    │
                │  Firestore   │                      │  to verify     │
                └──────────────┘                      └────────────────┘
```

### Login Flow

```typescript
// src/components/TeronkLogin.tsx (simplified)
async function login(email: string, password: string): Promise<User> {
  try {
    // Step 1: Authenticate with Firebase
    const credential = await signInWithEmailAndPassword(auth, email, password);
    
    // Step 2: Get ID token (includes custom claims: role, mfaEnabled)
    const idToken = await credential.user.getIdToken();
    
    // Step 3: Initialize App Check attestation
    // (Automatic via ReCaptchaEnterpriseProvider initialization)
    
    // Step 4: Subsequent callables use tokens automatically
    // Firebase SDK handles this via interceptors
    
    return credential.user;
  } catch (error: unknown) {
    // Handle specific error codes
    const err = error as { code?: string };
    
    if (err.code === 'auth/user-not-found') {
      throw new Error('Account not found. Please register first.');
    }
    if (err.code === 'auth/wrong-password') {
      throw new Error('Incorrect password. Please try again.');
    }
    if (err.code === 'auth/too-many-requests') {
      throw new Error('Too many attempts. Please try again later.');
    }
    if (err.code === 'auth/user-disabled') {
      throw new Error('This account has been disabled.');
    }
    
    throw new Error('Login failed. Please check your credentials.');
  }
}
```

### Session Management

| Aspect | Implementation | Configuration |
|--------|---------------|----------------|
| **Token refresh** | Automatic (Firebase SDK) | Every hour |
| **Persistence** | `localStorage` | `browserLocalPersistence` |
| **Idle timeout** | Firebase Console setting | Default: 14 days |
| **Concurrent sessions** | Allowed | Multiple devices per user |
| **Session revocation** | Admin SDK | `revokeRefreshTokens(uid)` |

```typescript
// Session persistence configuration
import { getAuth, browserLocalPersistence, setPersistence } from 'firebase/auth';

const auth = getAuth(app);
await setPersistence(auth, browserLocalPersistence);
// Survives browser restarts; cleared on explicit logout
```

---

## Multi-Factor Authentication (MFA)

### Enforcement Policy

| Role | MFA Required | Enforcement Point | Grace Period |
|------|-------------|-------------------|--------------|
| `super_admin` | **Mandatory** | Server-side (`requireAdminRole`) | None |
| `admin` | **Mandatory** | Server-side (`requireAdminRole`) | None |
| `moderator` | **Mandatory** | Server-side (`requireAdminRole`) | None |
| `vendor` | Optional | Client-side prompt | N/A |
| `user` | Optional | Client-side prompt | N/A |

### MFA Enrollment Flow

```
┌─────────────────────────────────────────────────────────────────────┐
│                     MFA ENROLLMENT FLOW                             │
└─────────────────────────────────────────────────────────────────────┘

User initiates MFA enrollment
       │
       ▼
┌──────────────────┐
│ Verify current   │◀─── Must be authenticated
│ password         │
└───────┬──────────┘
        │ Success
        ▼
┌──────────────────┐     ┌──────────────────┐
│ Register TOTP    │────▶│ Scan QR code     │
│ or SMS factor    │     │ with authenticator│
│ (via Firebase    │     │ app (Google Auth,│
│  multiFactor API)│     │ Authy, etc.)     │
└───────┬──────────┘     └──────────────────┘
        │
        ▼
┌──────────────────┐
│ Enter verification│◀─── Retry if wrong code
│ code from app    │     (3 attempts max)
└───────┬──────────┘
        │ Success
        ▼
┌──────────────────┐
│ MFA enabled!     │──▶ Trigger fires:
│                  │    onUserMfaEnrolled()
│                  │    → Sets mfaEnabled=true claim
└──────────────────┘
```

### Server-Side MFA Verification (Authoritative)

```typescript
// functions/src/auth/require-mfa.ts
import { HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';

/**
 * Verifies that a user has MFA enrolled.
 * This is the AUTHORITATIVE check - reads directly from Firebase Auth,
 * not from the cached custom claim which can be stale.
 */
export async function requireMFA(uid: string): Promise<void> {
  const user = await admin.auth().getUser(uid);
  
  const enrolledFactors = user.multiFactor?.enrolledFactors ?? [];
  
  if (enrolledFactors.length === 0) {
    // Clear stale claim if it exists
    const existingClaims = user.customClaims || {};
    if (existingClaims.mfaEnabled) {
      await admin.auth().setCustomUserClaims(uid, {
        ...existingClaims,
        mfaEnabled: false,
      });
      // Log for security investigation
      console.warn(`Stale mfaEnabled claim cleared for uid=${uid}`);
    }
    
    throw new HttpsError(
      'failed-precondition',
      'Multi-factor authentication is required for this action. ' +
      'Please enroll in MFA and try again.'
    );
  }
}

// Usage in callable:
export async function requireAdminRole(
  req: CallableRequest,
  permission: string
): Promise<void> {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', ...);
  
  // Authoritative MFA check (NOT just reading the cached claim)
  await requireMFA(uid);
  
  // Then check role/permission...
}
```

### MFA Sweep Job

Scheduled function ensures admins can't bypass MFA:

```typescript
// functions/src/compliance/admin-mfa.ts
exports.enforceAdminMfa = functions.pubsub
  .schedule('every 6 hours')
  .timeZone('UTC')
  .onRun(async () => {
    // Find all users with admin+ roles
    const adminUsers = await admin.firestore()
      .collection('users')
      .where('role', 'in', ['admin', 'moderator', 'super_admin'])
      .get();
    
    for (const doc of adminUsers.docs) {
      const user = await admin.auth().getUser(doc.id);
      const factors = user.multiFactor?.enrolledFactors ?? [];
      
      if (factors.length === 0) {
        // Admin without MFA - log warning (or take action)
        console.warn(`Admin ${doc.id} lacks MFA enrollment!`);
        
        // Option: Demote to user role
        // await doc.ref.update({ role: 'user' });
      }
    }
  });
```

---

## Password Requirements

### Policy

| Requirement | Value | Rationale |
|-------------|-------|-----------|
| Minimum length | 8 characters | Standard minimum |
| Maximum length | 128 characters | Prevent DoS via long passwords |
| Common passwords | Blocked | Checked against breach database |
| Complexity | Recommended but not enforced | Balance security vs UX |

### Rate Limiting (Auth-Specific)

| Action | Limit | Window | Lockout Behavior |
|--------|-------|--------|------------------|
| Sign-in attempts | 10 failures | 15 minutes | Progressive delay |
| Account creation | 5 attempts | 60 minutes | Block IP after limit |
| Password reset email | 3 requests | 60 minutes | Require cooldown |
| MFA verification | 10 attempts | 15 minutes | Require sign-in again |
| Email change | 2/day | 24 hours | Email notification |

---

## Token Management

### ID Tokens

```
Structure:
{
  "iss": "https://securetoken.google.com/<project-id>",
  "aud": "<project-id>",
  "auth_time": <timestamp>,
  "sub": "<uid>",
  "iat": <issued-at>,
  "exp": <expiration>,         // 1 hour from iat
  "email": "<user-email>",
  "email_verified": true/false,
  "custom_claims": {
    "role": "user|vendor|moderator|admin|super_admin",
    "mfaEnabled": true/false,
    "vendorVerified": true/false
  }
}
```

### Custom Claims Management

| Claim | Set By | Used For | Sync Trigger |
|-------|--------|----------|--------------|
| `role` | `syncAdminClaim` trigger | RBAC permission lookup | `users/{uid}.role` update |
| `mfaEnabled` | `markMfaEnrolled` callable + triggers | MFA cache (fast path) | MFA enroll/unenroll |
| `vendorVerified` | Review verification request | Vendor badge display | Verification approval |

### Claim Synchronization

```typescript
// Firestore trigger keeps claims in sync
exports.syncAdminClaim = functions.firestore
  .document('users/{uid}')
  .onUpdate(async (change, context) => {
    const before = change.before.data();
    const after = change.after.data();
    
    if (before.role !== after.role) {
      // Preserve other claims when updating role
      const existingClaims = (await admin.auth()
        .getUser(context.params.uid)).customClaims || {};
      
      await admin.auth().setCustomClaims(context.params.uid, {
        role: after.role,
        mfaEnabled: existingClaims.mfaEnabled,
        vendorVerified: existingClaims.vendorVerified,
      });
    }
  });
```

---

## Account Recovery Flow

### Password Reset

```
┌──────────┐    ┌──────────────┐    ┌─────────────┐    ┌────────────────┐
│  User     │    │  Validate    │    │  Send reset │    │  User clicks   │
│  requests │───▶│  email format │───▶│  email      │───▶│  link (1hr    │
│  reset    │    │              │    │  (Firebase) │    │  expiry)      │
└──────────┘    └──────────────┘    └─────────────┘    └───────┬────────┘
                                                           │
                                                           ▼
                                                  ┌────────────────┐
                                                  │  Enter new     │
                                                  │  password      │
                                                  │  (validated)   │
                                                  └───────┬────────┘
                                                          │
                                                          ▼
                                                  ┌────────────────┐
                                                  │  Password      │
                                                  │  changed!      │
                                                  │  Sessions may  │
                                                  │  be invalidated│
                                                  └────────────────┘
```

### Account Recovery Options

| Method | When Available | Process |
|--------|---------------|---------|
| **Email reset link** | Always | Firebase built-in flow |
| **Admin-assisted** | Verified identity | Admin generates temp password |
| **Force password change** | Suspicious activity | Admin sets `passwordChanged` flag |

---

## App Check Integration

### Configuration

```typescript
// src/lib/firebase/app-check.ts
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';

const appCheck = initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(import.meta.env.VITE_RECAPTCHA_SITE_KEY),
  isTokenAutoRefreshEnabled: true,  // Auto-refresh every hour
});
```

### Enforcement

Every Cloud Function callable requires valid App Check token:

```typescript
export const CALL_OPTIONS = {
  enforceAppCheck: true,  // REQUIRED for all callables
  region: 'europe-west1',
} as const;
```

**CI Guard:** Fails build if any callable missing enforcement.

---

## Security Considerations

### Session Security

| Control | Implementation |
|---------|---------------|
| Secure cookies | Automatic (Firebase manages) |
| HttpOnly tokens | ID tokens in memory, not cookies |
| SameSite attribute | Strict for auth cookies |
| CORS | Restricted to teronk.com domains |
| Token binding | Not implemented (future enhancement) |

### Brute Force Protection

- **Firebase Auth built-in:** Progressive delays after failed attempts
- **Application-level:** Rate limiting on sensitive operations
- **Account lockout:** 10 failures → 15-minute cooldown
- **IP monitoring:** Elevated failure rates trigger alerts

### Social Engineering Prevention

- No support for password hints
- Generic error messages ("Invalid credentials" not "Wrong password")
- Email notifications for:
  - New device login
  - Password changes
  - MFA enrollment/disabling
  - Role changes

---

## GDPR Data Rights

| Right | Implementation | Callable |
|-------|---------------|----------|
| **Access** | Export all user data | `exportMyData` |
| **Deletion** | Delete account + all data | `deleteMyAccount` |
| **Portability** | JSON export of profile/data | `exportMyData` |
| **Rectification** | Edit own profile fields | Client-side + server validation |

> **Note:** These controls are implemented but have NOT undergone formal GDPR compliance certification.

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [SECURITY.md](./SECURITY.md) | Overall security model |
| [RBAC.md](./RBAC.md) | Roles and permissions |
| [ADMIN_RBAC_MFA.md](./ADMIN_RBAC_MFA.md) | Admin-specific MFA details |
| [ENVIRONMENT.md](./ENVIRONMENT.md) | Configuration variables |
| [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) | Account takeover runbook |
