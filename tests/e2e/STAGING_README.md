# Teronk Staging E2E Tests

Real integration tests against a deployed staging Firebase + Cloudinary +
Stripe environment. Sibling to the dev-server smoke suite (`smoke.spec.ts`,
`crud-security.spec.ts`, `seo.spec.ts`), which runs against `vite dev`
with no Firebase backend and serves as the fast PR gate.

The staging suite is gated to run **only** when the `STAGING_URL` env
var (and the full staging Firebase config) is provided. The default
`npx playwright test` invocation runs the `default` Playwright project,
which explicitly ignores `staging-*.spec.ts` files. A separate CI
workflow (`.github/workflows/staging-e2e.yml`) runs the `staging`
project on push to `main` and on manual dispatch.

## What it covers

| Spec | Scenario |
|------|----------|
| `staging-auth.spec.ts` | Signup → email-verification gate (V20.1 fix) |
| | Buyer sign-in → marketplace renders real Firestore data |
| | Buyer sign-out → login gate re-appears |
| | Admin WITH MFA performs moderation action (full MFA chain) |
| | Admin WITHOUT MFA rejected by `requireAdminRole` (server-side check) |
| | Disabled account behavior (manual — `test.skip`) |
| `staging-crud.spec.ts` | Create product → appears in marketplace within 10s |
| | Product with image → Cloudinary asset registered |
| | Comment on product → subcollection updates within 5s |
| | View product → cached view count (via `getProductViewCount`) |
| | Report product → admin sees it in queue |
| | Moderation pipeline — clean product auto-approved |
| | Moderation pipeline — flagged product goes pending + admin approves |
| | Verified transaction → product review (skeleton) |
| | Delete account cascade (GDPR flow) |
| `staging-payments.spec.ts` | Submit promotion → Stripe Elements iframe renders |
| | Test card `4242...` success → promotion approved |
| | Test card `4000...0002` decline → status=failed + error UI |
| | Webhook reconciliation (skeleton — needs webhook secret) |

## Prerequisites

### 1. Staging Firebase project (Blaze plan)

Create a separate Firebase project for staging (e.g., `teronk-staging`).
Do NOT run these tests against production — they create + delete users +
products + payments. The Blaze plan is required for:

- Cloud Functions (the 29 onCall + 7 onSchedule + 6 onDocument + 4
  onRequest functions).
- Firebase Auth MFA enrollment (free tier blocks MFA).
- External network egress (Cloudinary + Stripe REST API calls).

### 2. Staging Cloudinary account

Create a Cloudinary account (or a separate cloud under an existing
account) for staging. Configure:

- Cloud name (set as `CLOUDINARY_CLOUD_NAME` in the staging functions
  env via `firebase functions:secrets:set`).
- API key + secret (same secret mechanism).
- A signed upload preset with the strict asset policy (allowed_formats,
  max_file_size, EXIF strip, manual moderation) — same as production
  but on the staging cloud.

### 3. Staging Stripe account (test mode)

Create a Stripe account + put it in test mode. Configure:

- Publishable key (set as `STAGING_STRIPE_PUBLISHABLE_KEY` in the
  staging app env via `.env.staging` or Firebase Hosting env config).
- Secret key (set as `STRIPE_SECRET_KEY` in the staging functions env).
- Webhook endpoint: `https://europe-west1-teronk-staging.cloudfunctions.net/handleStripeWebhook`
  — subscribe to `payment_intent.succeeded` + `payment_intent.payment_failed`.
  Copy the signing secret (set as `STRIPE_WEBHOOK_SECRET` in the
  staging functions env).

  **V38**: the SAME signing secret must also be set as
  `STAGING_STRIPE_WEBHOOK_SECRET` wherever the E2E test suite runs
  (locally or in the `staging-e2e.yml` GitHub Actions workflow — see
  step 5 below). This is what unblocks the
  `staging-payments: webhook reconciliation via synthetic signed Stripe
  event` test (tests/e2e/staging-payments.spec.ts, test 4) — it computes
  a real `Stripe-Signature` header with this secret and POSTs a synthetic
  event directly to the endpoint, without needing Stripe to actually
  deliver anything. Without it, that one test skips cleanly; every other
  staging-payments test is unaffected.

### 4. Deployed staging app

Deploy the app to Firebase Hosting (staging project) via:

```bash
firebase use teronk-staging
npm run build
firebase deploy --only hosting,functions
```

The staging URL (e.g., `https://teronk-staging.web.app`) is what
`STAGING_URL` should point at.

## Test user setup (one-time manual)

The staging Firebase project must be pre-seeded with these 5 accounts.
Passwords are **not** committed to the repo (post-V54 audit fix) — set them
via the `STAGING_TEST_*_PASSWORD` GitHub Secrets listed below and use
whatever value you set there when creating each account in the Firebase
Console.

| Role | Email | Password env var | MFA | Notes |
|------|-------|-------------------|-----|-------|
| `buyer` | `staging-buyer@teronk-test.example` | `STAGING_TEST_BUYER_PASSWORD` | no | Plain user, no admin role, no vendor verification. |
| `seller` | `staging-seller@teronk-test.example` | `STAGING_TEST_SELLER_PASSWORD` | no | `vendorVerified: true` on Firestore profile (so it can post listings without the verification gate). |
| `moderator` | `staging-mod@teronk-test.example` | `STAGING_TEST_MODERATOR_PASSWORD` | YES | `role: 'moderator'` on Firestore + custom claim. |
| `admin` | `staging-admin@teronk-test.example` | `STAGING_TEST_ADMIN_PASSWORD` | YES | `role: 'admin'` on Firestore + custom claim. |
| `superAdmin` | `staging-super@teronk-test.example` | `STAGING_TEST_SUPER_ADMIN_PASSWORD` | YES | `role: 'super_admin'` on Firestore + custom claim. |

Pick strong values (8+ chars, mixed case, digit, symbol — Firebase's
default password policy) when you set each secret.

### Creating the accounts

For each account:

1. **Firebase Console → Authentication → Users → Add user** — enter the
   email + password from the table above.
2. Copy the new user's UID.
3. **Firebase Console → Firestore → users → {uid}** — create a doc
   with:
   - `name`: 'Staging Buyer' / 'Staging Seller' / 'Staging Mod' / etc.
   - `email`: the email.
   - `provider`: 'email'.
   - `role`: 'moderator' | 'admin' | 'super_admin' (for admin accounts only).
   - `vendorVerified`: `true` (for seller only).
   - `mfaEnrolledAt`: timestamp (for admin accounts only — set this
     AFTER completing the MFA enrollment step below).
4. **Set the custom claim** (admin accounts only) via the Admin SDK in
   a one-off script (run locally with `GOOGLE_APPLICATION_CREDENTIALS`
   pointing at a staging service account JSON):
   ```js
   const admin = require('firebase-admin');
   admin.initializeApp({ credential: admin.credential.applicationDefault() });
   await admin.auth().setCustomUserClaims('<uid>', { role: 'admin', mfaEnabled: true });
   ```

### Enrolling MFA (admin accounts only)

Firebase Auth MFA enrollment CANNOT be automated via the client SDK —
it requires a TOTP app (Google Authenticator, Authy, etc.) and goes
through a reCAPTCHA-protected UI flow. This is a one-time manual step
per admin account:

1. **Firebase Console → Authentication → Users → {admin user} → MFA tab →
   Enroll a new factor → TOTP**.
2. Scan the QR code with a TOTP app.
3. Save the recovery codes in a secure location.
4. Verify the enrollment by entering a TOTP code from the app.
5. Repeat for `moderator` + `superAdmin`.

The recovery codes + the TOTP secret are NOT needed by the test suite —
the staging Firebase project's MFA policy should be configured to
allow email/password sign-in to SUCCEED for MFA-enrolled admins (so
the app can read the `mfaEnabled` claim and gate admin actions behind
a SECOND factor prompt WITHIN the app, rather than Firebase Auth
blocking the sign-in itself).

If the staging project enforces MFA at the Auth layer (sign-in is
blocked until the second factor is provided), the staging-auth test 4
+ staging-crud tests 5 + 7 cannot be automated via the UI — see the
"MFA policy" section below.

### The "no-MFA admin" account (staging-auth test 5)

`staging-auth.spec.ts` test 5 requires a SIXTH account: an admin with
`role: 'admin'` + custom claim, but NO MFA factor enrolled. This is a
deliberate "negative test" account to verify `requireAdminRole`'s
authoritative `auth.getUser` check rejects admin actions when MFA
isn't enrolled (even if the custom claim says `mfaEnabled: true`).

Create it the same way as the `admin` account, but SKIP step 4 (MFA
enrollment). Set its credentials via env vars (NOT committed to the
repo, since it's only needed for one test):

```bash
export STAGING_ADMIN_NO_MFA_EMAIL='staging-admin-nomfa@teronk-test.example'
export STAGING_ADMIN_NO_MFA_PASSWORD='TestAdminNoMfa#2024$'
```

If these env vars are NOT set, staging-auth test 5 skips (does not fail).

## Environment variables

All env vars are read by `tests/e2e/staging-setup.ts`. Set them in
your shell before running the suite, OR via GitHub Secrets for the CI
workflow.

### Required (auth + crud specs)

```bash
export STAGING_URL='https://teronk-staging.web.app'
export STAGING_FIREBASE_API_KEY='AIzaSy...'
export STAGING_FIREBASE_AUTH_DOMAIN='teronk-staging.firebaseapp.com'
export STAGING_FIREBASE_PROJECT_ID='teronk-staging'
export STAGING_FIREBASE_MESSAGING_SENDER_ID='123456789012'
export STAGING_FIREBASE_APP_ID='1:123456789012:web:abcdef1234567890'
```

### Optional (payments spec)

```bash
export STAGING_STRIPE_PUBLISHABLE_KEY='pk_test_...'
export STAGING_STRIPE_WEBHOOK_SECRET='whsec_...'  # V38 — only test 4 needs this
```

If `STAGING_STRIPE_PUBLISHABLE_KEY` is NOT set, the payments spec skips
all 4 tests. If it IS set but `STAGING_STRIPE_WEBHOOK_SECRET` is not,
tests 1-3 run normally and only test 4 (webhook reconciliation) skips.

### Optional (auth test 5 — no-MFA admin)

```bash
export STAGING_ADMIN_NO_MFA_EMAIL='staging-admin-nomfa@teronk-test.example'
export STAGING_ADMIN_NO_MFA_PASSWORD='TestAdminNoMfa#2024$'
```

If these are NOT set, staging-auth test 5 skips.

## How to run

### Locally

```bash
# 1. Set the env vars (see above).
# 2. Install the Playwright Chromium browser (one-time):
npm run test:e2e:install

# 3. Run the staging suite (uses the staging Playwright project):
npx playwright test --project=staging

# Run only the auth spec:
npx playwright test --project=staging --grep staging-auth

# Run only the crud spec:
npx playwright test --project=staging --grep staging-crud

# Run only the payments spec:
npx playwright test --project=staging --grep staging-payments

# Watch the browser:
npx playwright test --project=staging --headed

# Step through with the Inspector:
npx playwright test --project=staging --debug
```

### CI

The staging-e2e.yml workflow runs on:

- `push` to `main` (after every merge).
- `workflow_dispatch` (manual trigger from the Actions tab).

It does NOT run on every PR — staging tests are slow (UI sign-in,
real Firestore round-trips, Stripe Elements rendering) and depend on
external services that can be flaky. The PR gate (`ci.yml`) runs only
the dev-server smoke suite.

The workflow uploads the Playwright HTML report as an artifact on
failure (7-day retention).

## Cleanup

Test-created products + comments are prefixed `E2E-STAGING-` for easy
identification. The `cleanupTestProducts` helper (in `staging-setup.ts`)
runs in `afterAll` of each spec + logs the expected cleanup count.

Because the Teronk backend has no client-callable "delete product"
function, the cleanup is currently a NO-OP — operators must manually
clean up via Firebase Console:

1. **Firebase Console → Firestore → products** → query by title prefix
   `E2E-STAGING-` → delete each doc.
2. **Firebase Console → Firestore → products → {id} → comments** →
   delete test comments (text prefix `E2E-STAGING-`).
3. **Firebase Console → Authentication → Users** → filter by email
   prefix `staging-signup-` or `staging-delete-` → delete test users
   (created by the signup + GDPR tests).
4. **Firebase Console → Firestore → promotion_requests** → query by
   `createdAt` in the last hour → delete test payment records.

A future improvement would add a `cleanupTestDataRemote` admin
callable (super_admin-only) that wraps the Admin SDK + deletes all
docs/users matching the `E2E-STAGING-` prefix. Tracked as a follow-up.

## Rate limit reset

The V22 backend enforces rate limits via per-callable counters (in
Firestore `rate_limits/{uid}` docs — see `functions/src/config.ts`
`RATE_WINDOWS`). Between test runs, an operator MUST manually clear
these counters, otherwise the staging seller (which posts ~3 products
per spec run) will hit the listing-velocity rate limit + tests will
fail with "rate limit exceeded" errors.

To reset:

1. **Firebase Console → Firestore → rate_limits** → delete the docs
   for `staging-seller`, `staging-buyer`, `staging-admin` (the UIDs of
   the test accounts).
2. Or via the Admin SDK in a one-off script:
   ```js
   await admin.firestore().doc(`rate_limits/${sellerUid}`).delete();
   ```

The `resetRateLimits` helper (in `staging-setup.ts`) is a NO-OP stub
that documents this prerequisite. If a `resetRateLimitsRemote` admin
callable is added later, wire it in there.

## Limitations

### MFA enrollment can't be automated

Firebase Auth MFA enrollment uses a reCAPTCHA-protected UI + requires a
TOTP app. The 3 admin-role staging accounts (`moderator`, `admin`,
`superAdmin`) must be MFA-enrolled manually ONCE (see "Test user
setup" above). The staging suite assumes they're already enrolled —
it does NOT attempt to enroll MFA during the test run.

### `signInViaApi` has a known race condition

The `signInViaApi` helper (in `staging-setup.ts`) uses the Firebase
Auth REST API to verify credentials + injects the user data into
`localStorage.teronk_current_user`. This works in MOCK mode (no
Firebase) but in real Firebase mode, `onAuthStateChanged` fires on
mount and — if Firebase Auth's IndexedDB has no session — calls
`setCurrentUser(null)`, which OVERWRITES the localStorage seed within
~100-500ms.

For tests that need a STABLE signed-in session across multi-step
flows, use `signInViaUi` instead. The `signInViaApi` helper is
provided for parity with the V22 spec + for future extension (e.g.,
seeding IndexedDB directly, or using `signInWithCustomToken` once a
custom-token minting endpoint is available).

### Aggregator timing for view counts

The `aggregateViewCounters` scheduled function runs every 15 minutes
+ sums the `view_shards` into the cached `views` field on the product
doc. Staging-crud test 4 (`getProductViewCount callable returns a
numeric view count`) asserts the callable RETURNS A NUMBER, NOT that
the count is >= 1 — the cached value may legitimately be 0 for a
freshly-viewed product (the aggregator hasn't run yet). A full
view-count assertion would require waiting 15 minutes between view +
assert, which is too slow for E2E.

### Webhook testing requires a public endpoint

Staging-payments test 4 (webhook reconciliation) is a SKELETON because
testing Stripe webhooks end-to-end requires:

- The Stripe webhook endpoint configured to point at the staging
  function URL.
- The `STAGING_STRIPE_WEBHOOK_SECRET` env var (not currently in the
  staging secrets list).
- Synthetic event construction + Stripe-Signature header computation
  (requires the `crypto` module — built-in but complex to wire up
  correctly).

See the test's inline documentation for the full implementation plan
when the prerequisites are met.

### No admin callable for product cleanup

The Teronk backend doesn't expose a client-callable "delete product"
function — product deletion is admin-SDK-only (handled in the GDPR
`deleteMyAccount` cascade + the retention purge). So
`cleanupTestProducts` is a NO-OP that documents the manual cleanup
step. Tracked as a follow-up.

### Stripe Elements iframe interaction

Stripe Elements renders card inputs inside a same-origin iframe for
PCI compliance. The staging-payments tests use Playwright's
`frameLocator` to interact with these inputs. The iframe name pattern
is `privateStripe*` (Stripe's convention) — if Stripe changes the
naming convention, the tests will need updating.

### Staging test users + their data persist between runs

The 5 staging test accounts are PERMANENT — they're not created/destroyed
per run. Test-created products/comments/payments DO persist + need
manual cleanup (see above). The signup + GDPR tests create + delete
additional users per run, but the cleanup of orphaned Auth users is
also manual.
