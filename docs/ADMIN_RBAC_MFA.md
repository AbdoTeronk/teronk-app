# Admin RBAC + MFA (V20)

This document specifies the three-tier admin role model, the permission
matrix, the MFA enforcement trust chain, the promotion/demotion flow, MFA
enrollment, the "last super_admin" guard, and recovery procedures.

**Source of truth:**
- `src/types.ts` → `AdminRole`, `ROLE_PERMISSIONS`, `hasPermission`
- `functions/src/index.ts` → `ROLE_PERMISSIONS` (mirror),
  `requireAdminRole`, `updateUserRole`, `syncAdminClaim`, `onUserMfaEnrolled`
- `firestore.rules` → `adminRole`, `userRole`, `hasAdminPermission`,
  `adminMfaVerified`, the `/users` rule
- `src/App.tsx → onAuthStateChanged` → populates `adminRole` + `mfaEnabled`
- `src/components/AdminPanel.tsx` → RBAC-aware tab visibility

A CI test (`tests/firestore.rules.test.ts`) asserts parity between the three
copies of the permission matrix (TypeScript, Cloud Functions, Firestore
rules). If you edit the matrix in one place, edit all three.

---

## The 3 roles

| Role | Intended use | Can promote other admins? | Can change payment config? | Can read audit logs? |
|---|---|---|---|---|
| `super_admin` | Founder / lead engineer / trusted ops lead. | ✅ | ✅ | ✅ |
| `admin` | Day-to-day ops — verifications, promotions, market data, bans. | ❌ | ❌ | ❌ |
| `moderator` | Community triage — reports, comments, product reviews, product deletion. | ❌ | ❌ | ❌ |

The model is strictly hierarchical: `super_admin ⊇ admin ⊇ moderator`. A
super_admin can do everything an admin can do; an admin can do everything a
moderator can do.

## Permission matrix

Mirror of `ROLE_PERMISSIONS` from `src/types.ts`. The same matrix is
duplicated in `functions/src/index.ts` (the `ROLE_PERMISSIONS` const) and
in `firestore.rules` (the `hasAdminPermission(permission)` helper). All
three must stay in sync.

| Permission | moderator | admin | super_admin | Used by |
|---|---|---|---|---|
| `review_report` | ✅ | ✅ | ✅ | `reviewReport` callable |
| `hide_comment` | ✅ | ✅ | ✅ | `hideComment` callable |
| `hide_product_review` | ✅ | ✅ | ✅ | `hideProductReview` callable |
| `delete_product` | ✅ | ✅ | ✅ | `firestore.rules` `/products` delete |
| `review_verification` | ❌ | ✅ | ✅ | `reviewVerificationRequest` callable |
| `review_promotion` | ❌ | ✅ | ✅ | `reviewPromotionRequest` callable |
| `manage_transport` | ❌ | ✅ | ✅ | `firestore.rules` `/transport_providers` |
| `manage_service` | ❌ | ✅ | ✅ | `firestore.rules` `/service_providers` |
| `delete_vendor_review` | ❌ | ✅ | ✅ | `firestore.rules` `/vendor_reviews` delete |
| `ban_user` | ❌ | ✅ | ✅ | (reserved — `firestore.rules` `/users` admin write) |
| `manage_admins` | ❌ | ❌ | ✅ | `updateUserRole` callable + `/users` role write |
| `manage_payment_config` | ❌ | ❌ | ✅ | `firestore.rules` `/config` write |
| `read_audit_logs` | ❌ | ❌ | ✅ | `firestore.rules` `/admin_audit_logs` read |

### What a regular (non-admin) user can never do

The `/users` Firestore rule denies any client write to the `role` field. A
regular user can never escalate themselves to any admin role by writing to
their own doc. Promotion can only happen via:

- The `updateUserRole` callable (super_admin-only), OR
- The Firebase Console (a super_admin manually setting `users/{uid}.role`).

Both paths trigger `syncAdminClaim`, which propagates the role to the
`role` + legacy `admin` custom claims via `setCustomUserClaims`. The
`setCustomUserClaims` API is ONLY ever called from `syncAdminClaim` and
`onUserMfaEnrolled` — all trusted server code, never reachable by a client.

---

## MFA enforcement flow — the trust chain

MFA is enforced at TWO independent gates: every admin callable goes
through `requireAdminRole` (Cloud Functions), and every admin-gated
Firestore write goes through `hasAdminPermission` (firestore.rules). Both
check the `mfaEnabled` custom claim. The claim can ONLY be set by the
`onUserMfaEnrolled` trigger, which fires when `users/{uid}.mfaEnrolledAt`
is written — and that field is in `touchesProtectedUserFields`, so a
client can never write it directly.

```
┌──────────────────────────────────────────────────────────────────────┐
│ 1. Admin enrolls a second factor in the app                          │
│    (Firebase Auth MFA flow — SMS or TOTP challenge verified by Auth) │
│                                                                      │
│ 2. App writes users/{uid}.mfaEnrolledAt = serverTimestamp()          │
│    (the /users rule allows this because mfaEnrolledAt is in          │
│     touchesProtectedUserFields... NO — it's PROTECTED. The write     │
│     goes through a trusted path: the app calls a Cloud Function      │
│     or the Firebase Admin SDK writes it. A regular client CANNOT     │
│     set mfaEnrolledAt directly.)                                     │
│                                                                      │
│ 3. onUserMfaEnrolled trigger fires (onDocumentWritten('users/{uid}'))│
│    → reads after.mfaEnrolledAt                                       │
│    → auth.getUser(uid) → existingClaims                               │
│    → auth.setCustomUserClaims(uid, { ...existingClaims,              │
│        mfaEnabled: shouldHaveMfa || undefined })                     │
│    → logger.info('Synced MFA claim for ${uid}')                      │
│                                                                      │
│ 4. Client's ID token refreshes (next API call, or up to ~1h)         │
│    → tokenResult.claims.mfaEnabled === true                          │
│                                                                      │
│ 5a. Admin calls a gated Cloud Function                               │
│     → requireAdminRole(req, permission)                              │
│     → checks req.auth.token.mfaEnabled === true                      │
│       (if false: Sentry.captureMessage + HttpsError                  │
│        'permission-denied', 'يجب تفعيل المصادقة الثنائية')             │
│     → checks ROLE_PERMISSIONS[role].includes(permission)             │
│                                                                      │
│ 5b. Admin writes directly to Firestore                               │
│     → firestore.rules hasAdminPermission(permission)                 │
│     → checks adminMfaVerified() (request.auth.token.mfaEnabled)      │
│     → checks userRole() against the permission matrix                │
└──────────────────────────────────────────────────────────────────────┘
```

### Why the Firestore fallback for the role (but NOT for MFA)

`requireAdminRole` and `firestore.rules → userRole()` both read the role
from the custom claim first, falling back to `users/{uid}.role` for the
token-refresh-lag window (a just-promoted admin's ID token doesn't refresh
for up to ~1h, so the claim lags). The Firestore fallback is safe because
`/users` denies any client write to `role`.

MFA has NO Firestore fallback in the rules — `adminMfaVerified()` checks
ONLY `request.auth.token.mfaEnabled`. This is intentional: the MFA claim
is the single hardest security gate in the app, and it must be set by the
`onUserMfaEnrolled` trigger (which itself requires a real Firebase Auth
MFA enrollment). A client cannot self-set `mfaEnabled` because:

1. `setCustomUserClaims` is only callable from Admin SDK (server-side).
2. The `onUserMfaEnrolled` trigger only fires on a write to
   `users/{uid}.mfaEnrolledAt`, which is in `touchesProtectedUserFields`
   (client writes to it are denied by the `/users` rule).

So during the token-refresh lag after MFA enrollment, the admin's callable
calls will fail with `permission-denied` until their token refreshes.
This is the correct trade-off — better to fail closed than to allow an
admin action without MFA.

---

## How to promote a user

### Option A — `updateUserRole` callable (recommended)

A `super_admin` (with MFA enrolled) calls the `updateUserRole` callable
from the admin panel (or any client). The callable:

1. Calls `requireAdminRole(req, 'manage_admins')` — verifies caller is
   super_admin with MFA.
2. Validates `targetUid` and `newRole` (`super_admin` / `admin` /
   `moderator` / `null` to remove the role).
3. Refuses self-edits (`targetUid === actorId` → `invalid-argument`,
   "لا يمكنك تغيير دورك الخاص") — prevents a super_admin from
   accidentally demoting themselves.
4. In a transaction: reads the target's current role + counts active
   super_admins. If the target is the last super_admin and the new role
   isn't super_admin, refuses with `failed-precondition`,
   "لا يمكن تخفيض آخر super_admin — عيّن آخرًا أولًا".
5. Writes `users/{targetUid}.role = newRole` (or deletes the field if
   `newRole === null`).
6. `syncAdminClaim` fires on the write and propagates the role to the
   custom claim — no need to call `setCustomUserClaims` directly.
7. Writes an `admin_audit_logs` entry (`ADMIN_UPDATED_ROLE`).

### Option B — Firebase Console (manual)

A super_admin can set `users/{uid}.role` directly in the Firebase Console
Firestore UI. The `/users` rule allows this because
`hasAdminPermission('manage_admins')` evaluates true for a super_admin
(claims propagate via the Console's Admin SDK). `syncAdminClaim` fires on
the write and propagates the role to the custom claim.

Use Option B only for the initial bootstrap (promoting the first
super_admin from a non-admin account) — once you have one super_admin,
use Option A for the audit trail.

### After promotion

- The promoted user's ID token must refresh before the `role` claim takes
  effect (up to ~1h, or immediately on next sign-in). The Firestore
  fallback in `userRole()` covers the lag window for Firestore writes,
  but Cloud Function callables read the claim directly — so a just-
  promoted admin's callable calls will fail until the token refreshes.
- The promoted user MUST enroll MFA before any admin action will succeed
  (see "How to enroll MFA" below). Promote them, then have them enroll
  MFA immediately.

---

## How to enroll MFA

### Firebase Console (one-time project setup)

1. Firebase Console → Authentication → Settings → User Actions.
2. Authentication → Settings → MFA → enable multi-factor authentication.
   Choose SMS, TOTP, or both. (SMS requires enabling the SMS provider
   in Authentication → Sign-in method.)
3. If using SMS, add authorized domains under
   Authentication → Settings → Authorized domains.

### Per-admin enrollment (in the app)

1. The admin signs in to Teronk.
2. The app's profile screen offers an "Enroll second factor" flow
   (Firebase Auth JS SDK: `multiFactor(user).enroll()` — see Firebase
   docs for the exact UI; the Teronk app calls this when the admin
   taps the MFA enrollment button).
3. Firebase Auth verifies the SMS/TOTP challenge.
4. The app writes `users/{uid}.mfaEnrolledAt = serverTimestamp()` via a
   trusted path (the write is denied for regular clients — it goes
   through a Cloud Function or the Admin SDK).
5. `onUserMfaEnrolled` fires → sets the `mfaEnabled` custom claim.
6. The admin's ID token refreshes (next API call) →
   `tokenResult.claims.mfaEnabled === true`.
7. From this point, `requireAdminRole` and `hasAdminPermission` both
   pass the MFA check for this admin.

### Verifying enrollment

- `src/App.tsx → onAuthStateChanged` reads `mfaEnabled` from both the
  Firestore profile (`d.mfaEnrolledAt` truthy) and the custom claim
  (`tokenResult.claims.mfaEnabled === true`), populating
  `currentUser.mfaEnabled`.
- The admin panel shows an MFA status indicator. If an admin tries an
  admin action without MFA, they get the error "يجب تفعيل المصادقة
  الثنائية (MFA) لإجراء العمليات الإدارية".
- `requireAdminRole` logs a Sentry warning
  (`Sentry.captureMessage('Admin action attempted without MFA', ...)`)
  on every MFA-less attempt — alert on this to catch misconfigured
  admins or a stolen password being probed.

---

## The "last super_admin" guard

`updateUserRole` refuses to demote the last `super_admin`. The transaction
counts active super_admins:

```ts
const [targetSnap, superAdminsSnap] = await Promise.all([
  tx.get(targetRef),
  tx.get(db.collection('users').where('role', '==', 'super_admin')),
]);
// ...
if (currentRole === 'super_admin' && newRole !== 'super_admin'
    && superAdminsSnap.size <= 1) {
  throw new HttpsError('failed-precondition',
    'لا يمكن تخفيض آخر super_admin — عيّن آخرًا أولًا');
}
```

This prevents bricking admin access entirely. Without it, a careless
super_admin could demote themselves (blocked by the self-edit guard) OR
demote the only other super_admin (blocked by this guard), leaving the
project with no way to promote new admins except via the Firebase Console.

**Recovery if you do brick yourself:** Firebase Console → Firestore →
`users/{your-uid}` → set `role: 'super_admin'` manually.
`syncAdminClaim` propagates the role to the custom claim. (This is why
Option B exists — it's the escape hatch.)

---

## Recovery: admin lost their second factor

If an admin loses their second-factor device (phone, TOTP seed):

1. **Firebase Console → Authentication → Users → find the admin** → open
   the user record → scroll to "Multi-factor authentication" → remove
   the enrolled second factor.
2. The admin can now sign in with just their password (MFA is now
   unenforced for this user because Firebase Auth has no enrolled factor
   to challenge).
3. The admin's `mfaEnabled` claim is STILL `true` at this point — the
   `onUserMfaEnrolled` trigger only fires on a write to
   `users/{uid}.mfaEnrolledAt`, which hasn't happened yet. So the admin
   STILL can't perform admin actions (the `requireAdminRole` /
   `hasAdminPermission` MFA check fails).
4. **To clear the stale claim:** write to `users/{uid}` (any field
   update will do — e.g. re-save the display name) OR have the admin
   re-enroll MFA immediately. Either path triggers
   `onUserMfaEnrolled`, which sees `mfaEnrolledAt` is now stale (the
   factor was removed) and clears the `mfaEnabled` claim.
   - If you want the admin to re-enroll MFA immediately (recommended),
     have them enroll a new factor in the app — the enrollment flow
     writes `mfaEnrolledAt` again, the trigger sets `mfaEnabled: true`,
     and the admin is back to full access.
   - If you want to temporarily grant admin access without MFA (NOT
     recommended — only for emergency recovery), clear the
     `mfaEnrolledAt` field via the Firebase Console (Firestore →
     `users/{uid}` → delete the field) AND manually clear the
     `mfaEnabled` claim via the Admin SDK
     (`auth.setCustomUserClaims(uid, { ...claims, mfaEnabled: undefined })`).
     The `onUserMfaEnrolled` trigger will fire on the field delete and
     clear the claim automatically — but if the trigger is slow to
     fire, the manual claim clear is the escape hatch. Re-enroll MFA
     as soon as the emergency is resolved.

### Audit trail

Every `updateUserRole` call writes an `admin_audit_logs` entry
(`ADMIN_UPDATED_ROLE`) with the `before` and `after` role. Every
`requireAdminRole` MFA failure logs a Sentry warning. Every admin
callable (`reviewVerificationRequest`, `reviewPromotionRequest`,
`reviewReport`, `hideComment`, `hideProductReview`) writes its own
audit log entry with the actor's uid — so the full chain of "who did
what, when, with what role, with MFA" is reconstructable from
`admin_audit_logs` + Sentry.

Only `super_admin` can read `admin_audit_logs` (the
`read_audit_logs` permission). A compromised `admin` or `moderator`
account cannot cover its tracks by deleting audit entries.
