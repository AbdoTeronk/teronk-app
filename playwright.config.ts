import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright smoke-test config for Teronk (V20 production hardening — task #7).
 *
 * ── Why no Firebase env vars? ───────────────────────────────────────────
 * The CI job (and local `npm run test:e2e`) intentionally runs `vite dev`
 * with NO VITE_FIREBASE_* env vars set. When those are absent:
 *   - src/lib/firebase.ts → getFirebaseApp() returns null (line 61-64:
 *     `if (!firebaseConfig.apiKey) return null`), so getDb() and
 *     getAuthInstance() also return null.
 *   - src/lib/data-service.ts gates the bundled mock catalog on
 *     `USE_MOCK_FALLBACK = import.meta.env.DEV` (line 20), which is true
 *     under `vite dev`. So getProducts() returns `initialProducts`
 *     (src/data.ts) and the marketplace renders with sample listings.
 *   - Firebase Auth never initializes, so onAuthStateChanged never fires
 *     and the tests inject a mock user via localStorage (see
 *     tests/e2e/_setup.ts) to bypass the TeronkLogin gate
 *     (App.tsx returns <TeronkLogin canSkip={false}/> when there's no
 *     currentUser).
 *
 * Production SSR deep-linking (/products/{id} → productPage Cloud Function
 * in functions/src/index.ts) only runs under Firebase Hosting, so it is
 * NOT exercised here. tests/e2e/seo.spec.ts verifies the SPA client-side
 * routing is wired and that a cold-start deep-link degrades gracefully.
 *
 * This is a smoke suite — single browser, golden paths only. Extend by
 * adding new `*.spec.ts` files under tests/e2e/ (see tests/e2e/README.md).
 */
const isCI = !!process.env.CI;
// V22 Phases 6+7: when running the staging suite (signaled by STAGING_URL
// being set), skip the dev-server `webServer` boot — staging tests hit
// the deployed staging URL (read from STAGING_URL by tests/e2e/staging-setup.ts),
// so a local `vite dev` is wasted work + would slow the staging run by
// ~3-5s. Playwright's `webServer` config is top-level (not per-project),
// so this is the cleanest way to conditionally disable it. When
// STAGING_URL is NOT set, the dev server boots as before for the
// `default` project smoke suite.
const isStagingRun = !!process.env.STAGING_URL;

export default defineConfig({
  testDir: './tests/e2e',

  // Run independent test files in parallel; tests within a file run serially
  // (each gets its own fresh browser context, so localStorage is isolated).
  fullyParallel: true,

  // `test.only` is a footgun in CI — forbid it there so a local-only debug
  // never silently skips the rest of the suite on every CI run.
  forbidOnly: isCI,

  // One retry in CI to absorb flake from lazy-chunk load races on the cold
  // dev-server start; none locally so failures surface immediately.
  retries: isCI ? 1 : 0,

  // Single worker in CI for deterministic, easy-to-read logs. Locally,
  // let Playwright pick (defaults to half the CPU cores).
  workers: isCI ? 1 : undefined,

  reporter: isCI
    ? [['github'], ['html', { open: 'never' }]]
    : 'list',

  // Generous expect timeout — the app lazy-loads view chunks
  // (MarketplaceView, ProductDetailsView, …) and the first navigation can
  // take a moment on a cold dev server.
  expect: { timeout: 10_000 },

  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // The app is RTL Arabic by default; some specs override per-test.
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
  },

  // Boot `vite dev` in `e2e` mode (package.json: `vite --mode=e2e`).
  // The .env.e2e file overrides any Firebase / Cloudinary / Stripe env
  // vars from .env.local with empty strings — this is critical for the
  // e2e suite, which is designed to run against the bundled mock catalog
  // (USE_MOCK_FALLBACK = import.meta.env.DEV) with NO real Firebase
  // backend. Without the override, .env.local's Firebase creds would
  // initialize Firebase Auth, onAuthStateChanged would fire with `null`
  // (no real signed-in user), and the mock user injected via localStorage
  // would be cleared — leaving the app stuck on TeronkLogin and every
  // `getByRole('navigation')` assertion would time out.
  // reuseExistingServer lets a developer run `npm run dev` themselves and
  // then `npm run test:e2e` against that instance; in CI the e2e job
  // starts the dev server separately and Playwright reuses it.
  //
  // V22 Phases 6+7: when STAGING_URL is set (staging run), the webServer
  // is disabled — staging tests use absolute URLs to the deployed app,
  // never the dev server. See `isStagingRun` above for the rationale.
  ...(isStagingRun
    ? {}
    : {
        webServer: {
          command: 'vite --mode=e2e --port=3000 --host=0.0.0.0 --strictPort',
          url: 'http://localhost:3000',
          reuseExistingServer: true,
          timeout: 60_000,
        } as const,
      }),

  // ── Projects ────────────────────────────────────────────────────────────
  //
  // Two projects:
  //
  // 1. `default` — the existing dev-server smoke suite. Runs against
  //    `vite dev` with NO Firebase backend (mock catalog). Matches every
  //    `*.spec.ts` file EXCEPT the staging specs (`staging-*.spec.ts`).
  //    This is what the PR gate (`.github/workflows/ci.yml → e2e` job)
  //    runs on every PR. Fast, deterministic, no external dependencies.
  //
  // 2. `staging` — the new V22 Phases 6+7 real-staging E2E suite (see
  //    tests/e2e/STAGING_README.md). Matches ONLY `staging-*.spec.ts`
  //    files. Targets the deployed staging app + staging Firebase +
  //    staging Cloudinary + staging Stripe. Skipped (NOT failed) when
  //    `STAGING_URL` (or any other required staging env var) is missing
  //    — the staging specs themselves gate on `STAGING_AVAILABLE` via
  //    `test.skip(...)`, so a default `npx playwright test` invocation
  //    reports them as "skipped" with a clear reason rather than running
  //    them against the dev server (which would fail).
  //
  //    The staging suite is run by a SEPARATE CI workflow
  //    (`.github/workflows/staging-e2e.yml`) on push to `main` + on
  //    manual dispatch — NOT on every PR (too slow + too dependent on
  //    external services).
  //
  //    The `staging` project also overrides `baseURL` to point at the
  //    staging URL (read from `STAGING_URL`) + the top-level
  //    `webServer` is conditionally disabled when `STAGING_URL` is set
  //    (see `isStagingRun` above), so running the staging suite doesn't
  //    waste ~3-5s booting a `vite dev` server nothing talks to. The
  //    staging specs use absolute URLs (via `STAGING_URL` from
  //    `staging-setup.ts`) for `page.goto(...)` calls.
  //
  //    To run the staging suite locally:
  //      STAGING_URL=... STAGING_FIREBASE_API_KEY=... \
  //        npx playwright test --project=staging
  projects: [
    {
      // Existing dev-server smoke suite — fast PR gate.
      name: 'default',
      use: { ...devices['Desktop Chromium'] },
      testMatch: /.*\.spec\.ts/,
      testIgnore: /staging-.*\.spec\.ts/,
    },
    {
      // V22 Phases 6+7 — real staging E2E (auth + CRUD + payments).
      name: 'staging',
      use: {
        ...devices['Desktop Chromium'],
        // Override baseURL to the staging URL. Falls back to the dev
        // server URL if STAGING_URL isn't set, so the project doesn't
        // crash on config-load (the staging specs will still skip
        // themselves via STAGING_AVAILABLE).
        baseURL: process.env.STAGING_URL || 'http://localhost:3000',
        // Staging tests hit the deployed app — give them more headroom
        // than the smoke suite (real Firestore round-trips + Stripe
        // Elements rendering can be slow).
        actionTimeout: 30_000,
        navigationTimeout: 30_000,
      },
      testMatch: /staging-.*\.spec\.ts/,
    },
  ],
});
