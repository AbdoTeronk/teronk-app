# 🔒 Teronk Security Drill — Production Runbook

**Version:** v36 (2025-08-15)
**Owner:** Security / DevOps
**Cadence:** Before every major release + after every admin-role change + monthly.

This runbook documents the operational security drill that MUST be
executed against staging (and selectively against production) before
declaring a release Production-Ready. The companion automated test
suite lives in `tests/rules/attack-matrix.test.ts` — it covers the
rules-enforced subset. The drill below ALSO covers the runtime /
network / claim-propagation paths that can't be tested in the
emulator.

---

## 📋 Attack Matrix

| # | Attack                                | Expected | Where enforced                                                | Automated test                                  |
|---|---------------------------------------|----------|---------------------------------------------------------------|-------------------------------------------------|
| A1 | User → admin document                 | ❌ DENY   | firestore.rules `readAdminData()`                            | `attack-matrix.test.ts > A1`                    |
| A2 | User → another user's product         | ❌ DENY   | firestore.rules `isOwner()` + `allow update`                 | `attack-matrix.test.ts > A2`                    |
| A3 | Admin without MFA                     | ❌ DENY   | firestore.rules `adminMfaVerified()`                         | `attack-matrix.test.ts > A3`                    |
| A4 | Revoked admin token                   | ❌ DENY   | firestore.rules `adminMfaVerified()` (claim flipped)         | `attack-matrix.test.ts > A4`                    |
| A5 | Fake ownerId on product write         | ❌ DENY   | server-side: `createProduct` callable                        | `attack-matrix.test.ts > A5` (rule-level)        |
| A6 | Fake verification self-approval       | ❌ DENY   | firestore.rules `touchesProtectedUserFields()`               | `attack-matrix.test.ts > A6`                    |
| A7 | Fake promotion self-approval          | ❌ DENY   | firestore.rules `touchesPaidFields()`                        | `attack-matrix.test.ts > A7`                    |
| A8 | Malicious URL in product field        | ❌ DENY   | server-side: `validateProductUrl()` + url-safety allowlist   | `attack-matrix.test.ts > A8` (rule-level)        |
| A9 | SVG upload                            | ❌ DENY   | Cloudinary upload preset + `product.schema.ts`               | `attack-matrix.test.ts > A9` (rule-level)        |
| A10| Unsigned Cloudinary upload            | ❌ DENY   | Cloudinary dashboard + `createCloudinaryUploadSignature`     | `tests/grep-no-unsigned-preset.sh`              |
| A11| Rate-limit abuse (burst writes)       | ❌ DENY   | server-side: `enforceRateLimit()` in every callable          | `tests/rules/rate-limits.test.ts`               |
| A12| Direct product creation               | ❌ DENY   | firestore.rules `allow create: if false` on /products        | `attack-matrix.test.ts > A12`                   |

---

## 🚨 Pre-Drill Checklist

Run all of these BEFORE the manual drill. If any fails, fix it first.

```bash
# 1. Type-check
npm run typecheck

# 2. Lint
npm run lint

# 3. Build (must succeed with zero warnings)
npm run build

# 4. Firestore Rules test suite (boots emulator, runs all 16 files)
npm run test:rules

# 5. Unit tests + coverage gate (≥ 80% on src/)
npx vitest run --coverage

# 6. E2E (Playwright, headed)
npm run test:e2e

# 7. Security grep guards
npm run test:guards

# 8. Cloudinary unsigned-preset audit (production)
npm run cloudinary:disable-unsigned-presets:dry

# 9. Admin MFA audit (production)
npm run audit:admin-mfa

# 10. Backup + restore drill (production)
npm run drill:backup-restore

# 11. Smoke load test
npm run load:smoke

# 12. Health probe (production)
npm run health:probe

# 13. Functions typecheck + build
cd functions && npm ci && npm run typecheck && npm run build && cd ..
```

---

## 🎯 Manual Drill — Staging

After the automated suite passes, run the following manual drill
against staging. Each step has an expected result. File a P0 bug
for any deviation.

### Step 1: Anonymous user → login → logout → second user (same browser)

**Goal:** verify the service worker doesn't leak user-A data after
logout + login as user-B.

1. Open staging in a fresh browser profile.
2. Verify the SW registers (`chrome://serviceworker-internals/`).
3. Sign in as user A.
4. Browse a few products, open chat with a seller.
5. Sign out.
6. **EXPECTED:** `teronk_current_user` localStorage key is cleared.
7. **EXPECTED:** FCM token is unregistered from user A's `devices` subcollection.
8. Sign in as user B (different account).
9. **EXPECTED:** No user-A data visible (no chats, no notifications).
10. Go offline (DevTools → Network → Offline).
11. **EXPECTED:** Only the offline shell loads — no cached user-A product data.
12. **EXPECTED:** No `Authorization: Bearer <user-A-token>` in any
    network request (check the SW's fetch handler).

### Step 2: Admin without MFA → admin actions

**Goal:** verify admin actions are blocked until MFA is enrolled.

1. Sign in as an admin account that has the `role: 'admin'` custom
   claim but NOT `mfaEnabled: true`.
2. Navigate to `/admin`.
3. **EXPECTED:** the AdminPanel renders a "MFA required" screen
   (not the admin dashboard).
4. Try to call any admin Cloud Function directly from devtools:
   ```js
   firebase.functions().httpsCallable('reviewPromotionRequest')(
     { requestId: 'pr1', decision: 'approved' }
   )
   ```
5. **EXPECTED:** the callable throws `permission-denied` with the
   server-side message "MFA required for admin actions".

### Step 3: Revoked admin token

**Goal:** verify a stolen admin token (captured before MFA revocation)
is rejected.

1. Sign in as an admin WITH MFA.
2. Capture the ID token: `await firebase.auth().currentUser.getIdToken()`.
3. Sign out, then sign in as a super_admin.
4. Revoke the admin's MFA (admin panel → Users → revoke MFA).
5. Wait 60 seconds (token refresh).
6. Replay the captured token against an admin callable.
7. **EXPECTED:** the callable throws `permission-denied` — the
   `mfaEnabled` claim is now false on the refresh, and the rules
   reject the read.

### Step 4: Direct Firestore writes (bypass callable)

**Goal:** verify rules block direct writes to protected collections.

1. Sign in as any user.
2. From devtools:
   ```js
   firebase.firestore().doc('products/evil1').set({
     ownerId: firebase.auth().currentUser.uid,
     title: 'Hacked', price: 1, currency: 'EGP', category: 'crops',
   })
   ```
3. **EXPECTED:** `permission-denied` — `allow create: if false` on
   `/products`.
4. Try the same for `promotion_requests/evil1`:
   ```js
   firebase.firestore().doc('promotion_requests/evil1').set({
     userId: firebase.auth().currentUser.uid, productId: 'p1', status: 'approved',
   })
   ```
5. **EXPECTED:** `permission-denied`.

### Step 5: Malicious URL in product field

**Goal:** verify the URL allowlist strips dangerous URLs.

1. Sign in as a regular user.
2. Call `createProduct` with `images: ['javascript:alert(1)']`.
3. **EXPECTED:** the callable rejects with a Zod validation error
   ("images[0]: must match ^https://res\\.cloudinary\\.com/...").
4. Call `createProduct` with `externalUrl: 'https://evil.com/phish'`.
5. **EXPECTED:** rejected — only Cloudinary, Google profile photos,
   and `teronk.com` are allowlisted.

### Step 6: SVG upload

**Goal:** verify SVG uploads are blocked at multiple layers.

1. Sign in.
2. Open the AddProduct view.
3. Drag-drop a `.svg` file into the image uploader.
4. **EXPECTED:** the upload is rejected client-side (MIME type check).
5. Bypass the client: `curl` an SVG directly to Cloudinary using the
   signed policy from `createCloudinaryUploadSignature`.
6. **EXPECTED:** Cloudinary rejects the upload (the signed policy
   includes `allowed_formats: jpg,png,webp,gif,mp4`).

### Step 7: Rate-limit abuse

**Goal:** verify burst writes are throttled.

1. Sign in.
2. From devtools, call `createProduct` 11 times in a loop (limit is 10/hour):
   ```js
   for (let i = 0; i < 11; i++) {
     firebase.functions().httpsCallable('createProduct')({...}).catch(e => console.log(i, e.code));
   }
   ```
3. **EXPECTED:** the first 10 succeed, the 11th throws
   `resource-exhausted` with "Rate limit exceeded (10/hour)".
4. Wait 1 hour, retry — should succeed again.

### Step 8: Cloudinary unsigned-preset audit

**Goal:** verify unsigned uploads are disabled in production.

1. Run `npm run cloudinary:disable-unsigned-presets` (production).
2. **EXPECTED:** output shows 0 unsigned presets (or all are now
   disabled).
3. Try a direct unsigned upload:
   ```
   curl -X POST https://api.cloudinary.com/v1_1/<cloud>/image/upload \
     -F "file=@test.jpg" -F "upload_preset=unsigned"
   ```
4. **EXPECTED:** 401 Unauthorized or "preset not found".

---

## 📊 Drill Report Template

After completing the drill, fill in this report and attach it to
the release PR:

```
## Security Drill Report — <release version>
Date: YYYY-MM-DD
Drill runner: <name>
Environment: staging / production

### Automated suite
- [ ] typecheck: PASS / FAIL
- [ ] lint: PASS / FAIL
- [ ] build: PASS / FAIL
- [ ] test:rules: PASS / FAIL (N tests)
- [ ] vitest --coverage: PASS / FAIL (coverage: NN%)
- [ ] test:e2e: PASS / FAIL (N tests)
- [ ] test:guards: PASS / FAIL
- [ ] audit:admin-mfa: PASS / FAIL
- [ ] cloudinary:disable-unsigned-presets: PASS / FAIL
- [ ] drill:backup-restore: PASS / FAIL
- [ ] load:smoke: PASS / FAIL
- [ ] health:probe: PASS / FAIL
- [ ] functions build: PASS / FAIL

### Manual drill (staging)
- [ ] Step 1 (anonymous→login→logout→second user): PASS / FAIL
- [ ] Step 2 (admin without MFA): PASS / FAIL
- [ ] Step 3 (revoked admin token): PASS / FAIL
- [ ] Step 4 (direct Firestore writes): PASS / FAIL
- [ ] Step 5 (malicious URL): PASS / FAIL
- [ ] Step 6 (SVG upload): PASS / FAIL
- [ ] Step 7 (rate-limit abuse): PASS / FAIL
- [ ] Step 8 (Cloudinary unsigned audit): PASS / FAIL

### Findings
- (list any FAILs + remediation plan)

### Sign-off
- [ ] Security owner: ____
- [ ] Release manager: ____
```

---

## 📚 Related Files

- `firestore.rules` — the 610-line rule file with 32 `if false` server-only paths
- `storage.rules` — deny-all (Firebase Storage is unused; all media via Cloudinary)
- `tests/rules/attack-matrix.test.ts` — automated attack-matrix test suite
- `tests/rules/*.test.ts` — 15 other domain-specific rule-test files
- `tests/grep-no-unsigned-preset.sh` — guard against unsigned Cloudinary presets
- `tests/grep-no-legacy-admin.rules.sh` — guard against legacy admin patterns
- `tests/grep-appcheck-enforced.sh` — guard verifying App Check on every callable
- `functions/src/rate-limits.ts` — server-side rate-limit enforcement
- `functions/src/schemas/product.schema.ts` — Zod schema with URL allowlist
- `src/lib/url-safety.ts` — client-side URL allowlist (defense-in-depth)
- `SECURITY_CHECKLIST.md` — full operational security checklist
- `SECURITY_HARDENING.md` — security hardening history
- `DEPLOYMENT_CHECKLIST.md` — deployment-time security verification
