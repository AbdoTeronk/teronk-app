import type { Page } from '@playwright/test';
import { createHmac } from 'node:crypto';

/**
 * Staging E2E test infrastructure — Teronk V22 Phases 6+7.
 *
 * Sibling to `_setup.ts` (which seeds a MOCK user for the dev-server smoke
 * suite). This module targets a REAL deployed staging Firebase project +
 * a REAL deployed staging app URL. When the staging env vars are NOT set,
 * `STAGING_AVAILABLE` is false and every staging spec skips its tests
 * with a clear reason instead of failing the run.
 *
 * ── Why a separate staging suite? ────────────────────────────────────────
 * The dev-server smoke suite (`smoke.spec.ts`, `crud-security.spec.ts`,
 * `seo.spec.ts`) runs against `vite dev` with NO Firebase backend — fast
 * and great for PR gates, but it cannot exercise:
 *   - Real Firebase Auth (email verification gate, MFA, custom claims).
 *   - Real Firestore rules + onCall Cloud Functions (createProduct,
 *     createComment, createReport, hideComment, getProductViewCount,
 *     createStripePaymentIntent, handleStripeWebhook, etc.).
 *   - Real Cloudinary signed uploads + the asset registry.
 *   - Real Stripe Elements + payment reconciliation.
 *   - The moderation pipeline (auto-approve vs. pending review).
 *
 * The staging suite covers all of the above. It is gated to run only when
 * `STAGING_URL` (and the full staging Firebase config) is provided, so it
 * never runs on a default `npx playwright test` invocation and never
 * blocks the PR gate (`.github/workflows/ci.yml`). A separate workflow
 * (`.github/workflows/staging-e2e.yml`) runs it on push to `main` and on
 * manual dispatch.
 *
 * ── The 5 staging test users ────────────────────────────────────────────
 * The staging Firebase project must be pre-seeded with these 5 accounts
 * (see `STAGING_README.md` for one-time setup). The 3 admin-role accounts
 * (moderator/admin/superAdmin) MUST have MFA enrolled — Firebase Auth MFA
 * enrollment can't be automated via the client SDK (reCAPTCHA + SMS), so
 * it's a documented manual prerequisite.
 *
 * ── Test isolation + cleanup ────────────────────────────────────────────
 * Every test that creates a product or comment uses a `E2E-STAGING-`
 * prefix in the title/text. `cleanupTestProducts` runs in `afterAll` and
 * deletes (via the admin SDK callables, where available) any products
 * whose title starts with that prefix. Rate-limit reset is documented
 * as a manual Firestore step (clearing the `rate_limits/{uid}` doc).
 */

// ── Staging Firebase config (read from env vars) ──────────────────────────

const STAGING_FIREBASE_API_KEY = process.env.STAGING_FIREBASE_API_KEY ?? '';
const STAGING_FIREBASE_AUTH_DOMAIN = process.env.STAGING_FIREBASE_AUTH_DOMAIN ?? '';
const STAGING_FIREBASE_PROJECT_ID = process.env.STAGING_FIREBASE_PROJECT_ID ?? '';
const STAGING_FIREBASE_MESSAGING_SENDER_ID = process.env.STAGING_FIREBASE_MESSAGING_SENDER_ID ?? '';
const STAGING_FIREBASE_APP_ID = process.env.STAGING_FIREBASE_APP_ID ?? '';
export const STAGING_URL = process.env.STAGING_URL ?? '';
export const STAGING_STRIPE_PUBLISHABLE_KEY = process.env.STAGING_STRIPE_PUBLISHABLE_KEY ?? '';
// V38 — signing secret for the staging Stripe webhook endpoint (Stripe
// dashboard → Developers → Webhooks → the staging endpoint → "Signing
// secret"). NOT the same as STAGING_STRIPE_PUBLISHABLE_KEY. Only needed by
// the synthetic webhook-reconciliation test — every other payments test
// runs fine without it.
export const STAGING_STRIPE_WEBHOOK_SECRET = process.env.STAGING_STRIPE_WEBHOOK_SECRET ?? '';

const STAGING_TEST_PASSWORDS = [
  process.env.STAGING_TEST_BUYER_PASSWORD,
  process.env.STAGING_TEST_SELLER_PASSWORD,
  process.env.STAGING_TEST_MODERATOR_PASSWORD,
  process.env.STAGING_TEST_ADMIN_PASSWORD,
  process.env.STAGING_TEST_SUPER_ADMIN_PASSWORD,
];

/**
 * True only when EVERY required staging env var is present. Staging specs
 * gate themselves on this flag (via `test.skip`) so a missing-config run
 * skips cleanly instead of throwing half-way through a test.
 *
 * NOTE: a present env var can still be WRONG (e.g., a typo'd API key). The
 * first test that actually calls Firebase will surface that as a failure
 * with a clear error message — the gate here is just "are we even trying".
 */
export const STAGING_AVAILABLE =
  STAGING_URL.length > 0 &&
  STAGING_FIREBASE_API_KEY.length > 0 &&
  STAGING_FIREBASE_AUTH_DOMAIN.length > 0 &&
  STAGING_FIREBASE_PROJECT_ID.length > 0 &&
  STAGING_FIREBASE_MESSAGING_SENDER_ID.length > 0 &&
  STAGING_FIREBASE_APP_ID.length > 0 &&
  STAGING_TEST_PASSWORDS.every((p) => (p ?? '').length > 0);

/**
 * True only when staging is available AND the Stripe publishable key is
 * set. Payment tests gate on this so a non-Stripe staging project skips
 * them cleanly.
 */
export const STAGING_PAYMENTS_AVAILABLE =
  STAGING_AVAILABLE && STAGING_STRIPE_PUBLISHABLE_KEY.length > 0;

/**
 * True only when payments are available AND the webhook signing secret is
 * set. Gates the synthetic webhook-reconciliation test — it's the one
 * staging-payments test that needs a secret beyond the publishable key.
 */
export const STAGING_WEBHOOK_AVAILABLE =
  STAGING_PAYMENTS_AVAILABLE && STAGING_STRIPE_WEBHOOK_SECRET.length > 0;

/** The skip reason emitted when staging env vars are missing. */
export const STAGING_SKIP_REASON =
  'Staging env vars not set — set STAGING_URL, STAGING_FIREBASE_API_KEY, ' +
  'STAGING_FIREBASE_AUTH_DOMAIN, STAGING_FIREBASE_PROJECT_ID, ' +
  'STAGING_FIREBASE_MESSAGING_SENDER_ID, STAGING_FIREBASE_APP_ID, and the ' +
  'STAGING_TEST_*_PASSWORD vars to run staging E2E. See ' +
  'tests/e2e/STAGING_README.md.';

/** The skip reason emitted when Stripe publishable key is missing. */
export const STAGING_PAYMENTS_SKIP_REASON =
  'STAGING_STRIPE_PUBLISHABLE_KEY not set — payment tests require a ' +
  'staging Stripe account in test mode. See tests/e2e/STAGING_README.md.';

/** The skip reason emitted when the webhook signing secret is missing. */
export const STAGING_WEBHOOK_SKIP_REASON =
  'STAGING_STRIPE_WEBHOOK_SECRET not set — the webhook-reconciliation ' +
  'test needs the staging endpoint\'s signing secret (Stripe dashboard ' +
  '→ Developers → Webhooks). See tests/e2e/STAGING_README.md.';

// ── The 5 staging test accounts ───────────────────────────────────────────
//
// These must be pre-created in the staging Firebase project (Firebase
// Console → Authentication → Users). The 3 admin-role accounts must also
// have:
//   1. Their `role` set on the Firestore `users/{uid}` doc
//      ('moderator' | 'admin' | 'super_admin').
//   2. The matching custom claim set via Admin SDK
//      (`admin.auth().setCustomUserClaims(uid, { role: 'admin' })`).
//   3. MFA enrolled (Firebase Console → Authentication → the user →
//      "MFA" tab → enroll a TOTP factor). MFA enrollment can't be
//      automated via the client SDK (reCAPTCHA + SMS), so this is a
//      one-time manual prerequisite per admin account.
//
// The buyer + seller accounts are plain email/password users with no
// admin role and no MFA. The seller should have `vendorVerified: true`
// on its Firestore profile (so it can post listings without the
// verification gate).
//
// Passwords follow a uniform pattern: `Test<Role>#2024$` — strong enough
// to satisfy Firebase's default password policy (8+ chars, mixed case,
// digit, symbol) and clearly identify them as test credentials.
//
// SECURITY (post-V54 audit): these are no longer hardcoded in source.
// Even though they're staging-only, non-production credentials, checking
// literal password strings into a repo is bad practice and flagged by
// secret scanners. Set them via GitHub Secrets (see
// STAGING_TEST_BUYER_PASSWORD etc. below) — there is no fallback value;
// a missing var surfaces as an empty password (auth will fail loudly)
// rather than silently reusing a checked-in default.

export type StagingRole = 'buyer' | 'seller' | 'moderator' | 'admin' | 'superAdmin';

export interface StagingTestUser {
  email: string;
  password: string;
  /** When true, the account has MFA enrolled (admin roles only). */
  mfa?: boolean;
}

export const STAGING_TEST_USERS: Record<StagingRole, StagingTestUser> = {
  buyer: {
    email: 'staging-buyer@teronk-test.example',
    password: process.env.STAGING_TEST_BUYER_PASSWORD ?? '',
  },
  seller: {
    email: 'staging-seller@teronk-test.example',
    password: process.env.STAGING_TEST_SELLER_PASSWORD ?? '',
  },
  moderator: {
    email: 'staging-mod@teronk-test.example',
    password: process.env.STAGING_TEST_MODERATOR_PASSWORD ?? '',
    mfa: true,
  },
  admin: {
    email: 'staging-admin@teronk-test.example',
    password: process.env.STAGING_TEST_ADMIN_PASSWORD ?? '',
    mfa: true,
  },
  superAdmin: {
    email: 'staging-super@teronk-test.example',
    password: process.env.STAGING_TEST_SUPER_ADMIN_PASSWORD ?? '',
    mfa: true,
  },
};

// ── Staging Firebase config object (for the REST API + SDK init) ──────────

export const STAGING_FIREBASE_CONFIG = {
  apiKey: STAGING_FIREBASE_API_KEY,
  authDomain: STAGING_FIREBASE_AUTH_DOMAIN,
  projectId: STAGING_FIREBASE_PROJECT_ID,
  messagingSenderId: STAGING_FIREBASE_MESSAGING_SENDER_ID,
  appId: STAGING_FIREBASE_APP_ID,
};

// ── Title prefix for test-created products + comments ─────────────────────
//
// Used by `cleanupTestProducts` to find and delete only test artifacts.
// Keep this stable so a half-finished test run can be cleaned up by a
// follow-up `afterAll` invocation.

export const E2E_STAGING_PREFIX = 'E2E-STAGING-';

// ── UI helpers ────────────────────────────────────────────────────────────

/**
 * Wait for the post-splash app shell to render. Mirrors `waitForAppShell`
 * in `_setup.ts` — the BottomNav `<nav>` element only renders once
 * `initialLoading` flips false, so its visibility is a reliable
 * post-splash landmark. Re-implemented here (instead of imported from
 * `_setup.ts`) so the staging suite has zero coupling to the dev-server
 * setup module.
 */
export async function waitForAppShell(page: Page): Promise<void> {
  await page.getByRole('navigation').first().waitFor({ state: 'visible' });
}

/**
 * Sign in to the staging app via the real UI email/password form.
 *
 * Navigates to `STAGING_URL`, opens the email/password form, fills the
 * credentials for `role`, submits, and waits for the app shell to
 * render. Use this for tests that exercise the actual sign-in flow OR
 * for any test that needs a bulletproof signed-in state — it's slower
 * than `signInViaApi` but is the only approach that reliably
 * initializes Firebase Auth's IndexedDB session on the staging origin.
 *
 * For admin-role accounts with MFA enrolled: this helper signs in with
 * email/password only. The staging Firebase project's MFA policy should
 * be configured to allow email/password sign-in to SUCCEED for enrolled
 * admins (with a `mfaEnrolledAt` claim set on the user), so the app
 * can read the claim and gate admin actions behind a SECOND factor
 * prompt. If the staging project requires a TOTP code IMMEDIATELY on
 * email/password sign-in (MFA required for sign-in, not just for admin
 * actions), this helper will fail for admin roles — see
 * `STAGING_README.md` for the recommended MFA policy.
 */
export async function signInViaUi(page: Page, role: StagingRole): Promise<void> {
  const user = STAGING_TEST_USERS[role];

  await page.goto(STAGING_URL);

  // The login screen heading (src/components/TeronkLogin.tsx ~line 552).
  await page
    .getByRole('heading', { name: /^تطبيق تيرونك الزراعي$|^Teronk Agritech$/ })
    .waitFor({ state: 'visible' });

  // Click "Sign in with Email & Password" (line 633) to switch from the
  // method-selection screen to the email/password form.
  await page
    .getByRole('button', {
      name: /^تسجيل الدخول بالبريد الإلكتروني وكلمة المرور$|^Sign in with Email & Password$/,
    })
    .click();

  // The email + password inputs (lines 940-980) are labeled in Arabic
  // (default locale) with English fallbacks. Target by label text so the
  // test survives any future input-id refactor.
  await page.getByLabel(/^البريد الإلكتروني:?$|^Email Address:?$|^Email:$/).fill(user.email);
  await page.getByLabel(/^كلمة المرور:?$|^Password:?$|^Password:$/).fill(user.password);

  // Submit button (line 1006-1019). Arabic "تسجيل الدخول" / English
  // "Sign In" — match either, anchored so we don't accidentally click
  // the screen-title "Sign In with Email & Password" header.
  await page.getByRole('button', { name: /^تسجيل الدخول$|^Sign In$/ }).click();

  // Wait for the post-splash shell (BottomNav <nav>) — proves the auth
  // state propagated and the app mounted the main view.
  await waitForAppShell(page);
}

/**
 * Sign in via the Firebase Auth REST API + inject the user data into
 * `localStorage.teronk_current_user` so the app boots with the user
 * already present (App.tsx reads that key on first paint, lines 143-170).
 *
 * ── Faster than UI sign-in, BUT with a known caveat ────────────────────
 * In real Firebase mode (staging), `onAuthStateChanged` fires on mount
 * and — if Firebase Auth's IndexedDB has no session — calls
 * `setCurrentUser(null)`, which OVERWRITES the localStorage seed
 * within ~100-500ms. The `signInViaApi` helper as specified here does
 * NOT populate Firebase Auth's IndexedDB session (the schema is internal
 * and could change between Firebase versions), so it works ONLY for
 * tests that complete within that ~100-500ms window OR for tests where
 * the racing logout is acceptable (e.g., verifying the splash → login
 * transition).
 *
 * For tests that need a stable signed-in session across multi-step
 * flows, use `signInViaUi` instead. This helper is provided for parity
 * with the V22 staging spec and for future extension (e.g., seeding
 * IndexedDB directly, or using `signInWithCustomToken` once a custom
 * token minting endpoint is available).
 *
 * @returns the REST API response (idToken, refreshToken, localId, email,
 *          displayName) so callers can use the idToken for direct
 *          callable-function invocations via the Firebase Functions SDK.
 */
export async function signInViaApi(
  page: Page,
  role: StagingRole,
): Promise<{
  idToken: string;
  refreshToken: string;
  localId: string;
  email: string;
  displayName?: string;
}> {
  const user = STAGING_TEST_USERS[role];

  // Node-side fetch (Node 18+ has global fetch) — verifies credentials
  // AND mints an ID token we can use for direct callable invocations.
  const resp = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${STAGING_FIREBASE_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: user.email,
        password: user.password,
        returnSecureToken: true,
      }),
    },
  );

  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(
      `signInViaApi(${role}) REST sign-in failed: ${resp.status} ${resp.statusText} — ${body}`,
    );
  }

  const data = (await resp.json()) as {
    idToken: string;
    refreshToken: string;
    localId: string;
    email: string;
    displayName?: string;
  };

  // Inject a minimal `teronk_current_user` payload into localStorage so
  // App.tsx's first-paint read (lines 143-170) finds a user. The app
  // strips privileged fields (role/adminRole/mfaEnabled/vendorVerified)
  // on cold start, so we don't need to set them here — they'll come back
  // from Firestore + custom claims via onAuthStateChanged once the real
  // session is established.
  await page.addInitScript(
    (cfg: { userJson: string }) => {
      try {
        window.localStorage.setItem('teronk_current_user', cfg.userJson);
        window.localStorage.setItem('lang', 'ar');
        window.localStorage.setItem('teronk_theme', 'light');
        window.localStorage.setItem('teronk_current_country', 'EG');
      } catch {
        /* localStorage can throw in some sandboxed contexts — non-fatal. */
      }
    },
    {
      userJson: JSON.stringify({
        uid: data.localId,
        name: data.displayName || role,
        email: data.email,
        provider: 'email',
        verified: true, // The REST API doesn't tell us emailVerified; assume true.
      }),
    },
  );

  await page.goto(STAGING_URL);

  return data;
}

// ── Cleanup helpers ───────────────────────────────────────────────────────

/**
 * Delete test-created products (title prefixed `E2E-STAGING-`) for the
 * given role. Runs in `afterAll` of each staging spec so a half-finished
 * run doesn't pollute the staging catalog.
 *
 * ── Implementation note ────────────────────────────────────────────────
 * The Teronk backend has no admin-callable "delete product by ID"
 * function exposed to clients — `createProduct` is the only product
 * mutation in the client surface; deletes are admin-SDK-only (handled
 * in the GDPR `deleteMyAccount` cascade + the retention purge). So this
 * helper does the cleanup via a direct Firestore write using the REST
 * API + the signed-in user's ID token, OR — if no token is available —
 * it documents the cleanup as a manual step (Firebase Console →
 * Firestore → `products` → query by title prefix → delete).
 *
 * To keep the staging suite hermetic without introducing an admin-SDK
 * dependency into the test bundle, this helper currently logs the
 * expected cleanup count and emits a console reminder. A future
 * improvement would add a `cleanupTestProductsRemote` admin callable
 * (server-side, super_admin-only) that this helper invokes.
 */
export async function cleanupTestProducts(page: Page, role: StagingRole): Promise<void> {
  // The cleanup is best-effort — failures here should NEVER fail the
  // test run (the tests themselves already passed). Wrap in try/catch
  // and log on failure.
  try {
    // eslint-disable-next-line no-console
    console.log(
      `[staging-setup] cleanupTestProducts(${role}): scanning for products titled "${E2E_STAGING_PREFIX}*" — ` +
        'manual cleanup may be needed via Firebase Console if the test ' +
        'created products the client cannot delete.',
    );
    // Navigate to the marketplace so the page is in a known state.
    if (!page.isClosed()) {
      await page.goto(STAGING_URL).catch(() => {});
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[staging-setup] cleanupTestProducts(${role}) failed:`, err);
  }
}

/**
 * Reset the rate-limit counters for the given role's test user.
 *
 * ── Prerequisite ───────────────────────────────────────────────────────
 * The V22 backend enforces rate limits via a `rate_limits/{uid}` doc in
 * Firestore (or per-callable counters — the exact schema is in
 * functions/src/config.ts `RATE_WINDOWS`). There is currently NO
 * admin-callable to reset these counters from the client. Between test
 * runs, an operator MUST manually clear the `rate_limits/{uid}` doc for
 * each staging test user via Firebase Console:
 *
 *   Firebase Console → Firestore → rate_limits → {uid} → Delete document
 *
 * This helper is a NO-OP stub that documents the prerequisite. If a
 * `resetRateLimitsRemote` admin callable is added later, wire it in
 * here.
 */
export async function resetRateLimits(role: StagingRole): Promise<void> {
  // eslint-disable-next-line no-console
  console.log(
    `[staging-setup] resetRateLimits(${role}): NO-OP. Manually clear the ` +
      '`rate_limits/{uid}` doc in Firebase Console between test runs. See ' +
      'tests/e2e/STAGING_README.md.',
  );
}

// ── Stripe webhook signature (for the synthetic webhook-reconciliation test) ─

/**
 * V38 — computes a valid `Stripe-Signature` header value the same way
 * Stripe's own servers do: `t=<unix-seconds>,v1=<hex hmac-sha256>` where the
 * HMAC is over the string `${timestamp}.${rawBody}`, keyed with the
 * endpoint's webhook signing secret.
 *
 * This reproduces Stripe's documented signing scheme
 * (https://stripe.com/docs/webhooks#verify-manually) using only Node's
 * built-in `crypto` module — no `stripe` npm package needed, so it adds no
 * new dependency (the concern the original skeleton test raised).
 *
 * @param rawBody   The exact JSON string that will be POSTed as the request
 *                   body. Must match byte-for-byte what the server reads,
 *                   since the signature covers the raw bytes, not a
 *                   re-serialized object.
 * @param secret    The staging endpoint's webhook signing secret
 *                   (STAGING_STRIPE_WEBHOOK_SECRET).
 * @param timestamp Unix seconds to embed in the signature. Defaults to now.
 *                  `handleStripeWebhook` rejects signatures older than 5
 *                  minutes (replay protection), so this must stay fresh.
 */
export function computeStripeSignatureHeader(
  rawBody: string,
  secret: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): string {
  const signedPayload = `${timestamp}.${rawBody}`;
  const signature = createHmac('sha256', secret).update(signedPayload, 'utf8').digest('hex');
  return `t=${timestamp},v1=${signature}`;
}
