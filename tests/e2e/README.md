# Teronk E2E Smoke Tests

Playwright smoke-test suite for the Teronk agricultural marketplace. Covers
the app's golden paths at a smoke level — **not** an exhaustive functional
regression. Runs against `vite dev` with no Firebase backend.

## Run locally

```bash
# 1. Install the Playwright Chromium browser (one-time, per machine):
npm run test:e2e:install      # = playwright install --with-deps chromium

# 2. Run the suite (Playwright auto-starts `npm run dev` on :3000 if it
#    isn't already running, then tears it down afterwards):
npm run test:e2e              # = playwright test
```

If you already have `npm run dev` running in another terminal, Playwright
reuses it (`reuseExistingServer: true` in `playwright.config.ts`) — handy for
iterating on a single test with `--headed` / `--debug`.

Useful flags:

```bash
npm run test:e2e -- --headed              # watch the browser
npm run test:e2e -- --ui                  # interactive mode (time-travel, locator picker)
npm run test:e2e -- --grep "homepage"     # run only tests matching a regex
npm run test:e2e -- --debug               # step through with Inspector
```

On failure, traces / screenshots / videos land in `test-results/` and an HTML
report in `playwright-report/` (open `playwright-report/index.html`).

## What it covers

| Spec | Scenario |
|------|----------|
| `smoke.spec.ts` | Homepage loads (TERONK header visible, no error overlay) |
| | Marketplace tab renders ≥ 1 product card |
| | Product details navigation (title, price, seller render; URL → `/products/{id}`) |
| | Bottom nav visible on mobile (375 px) with all 5 tabs |
| | Dark mode toggle flips `<html>` dark/light class (both directions) |
| | Language switching AR → EN via localStorage (i18n plumbing) |
| | Login screen renders Google + email sign-in options (unauthenticated) |
| `seo.spec.ts` | Homepage `<title>` is non-empty |
| | In-app product click pushes a `/products/{id}` URL (SSR-rewrite contract) |
| | Cold-start deep-link to `/products/{id}` degrades gracefully (no blank screen) |
| | Unknown route falls back to the app shell |
| | Product detail view injects JSON-LD `Product` structured data |

## Why it uses mock data (no Firebase)

The CI job runs `vite dev` with **no** `VITE_FIREBASE_*` env vars set. When
those are absent:

1. `src/lib/firebase.ts` → `getFirebaseApp()` returns `null` (no API key), so
   `getDb()` and `getAuthInstance()` also return `null`.
2. `src/lib/data-service.ts` gates the bundled mock catalog on
   `USE_MOCK_FALLBACK = import.meta.env.DEV` (true under `vite dev`), so
   `getProducts()` returns `initialProducts` from `src/data.ts` and the
   marketplace renders with sample listings.
3. Firebase Auth never initializes, so `onAuthStateChanged` never fires. The
   tests bypass the `TeronkLogin` gate (`canSkip={false}`) by pre-seeding
   `localStorage.teronk_current_user` with a mock user via
   `page.addInitScript` — see `tests/e2e/_setup.ts`.

This means the suite exercises the **real UI** (real React components, real
routing, real lazy-loaded chunks) against the **bundled sample data**, with
zero backend dependency. It catches regressions in rendering, routing,
layout, theming, i18n, and SEO-tag injection — the things most likely to
break on a refactor.

What it does **not** catch: Firestore rules, Cloud Function behaviour,
real auth flows, real image uploads, real-time subscriptions. Those are
covered by `tests/firestore.rules.test.ts` (rules unit tests) and would need
a Firebase Emulator suite (out of scope for this smoke suite).

## How to extend

1. Add a new `*.spec.ts` file in this directory — Playwright picks it up
   automatically (`testDir: './tests/e2e'`, default `testMatch`).
2. Import the shared helpers:
   ```ts
   import { test, expect } from '@playwright/test';
   import { seedMockUser, waitForAppShell } from './_setup';
   ```
3. Use `seedMockUser(page)` in a `test.beforeEach` to get an authenticated
   session against the mock catalog. Use `waitForAppShell(page)` after
   `page.goto('/')` to skip past the `LoadingSplash`.
4. Prefer `page.getByRole(...)` / `page.getByText(...)` over CSS selectors —
   they survive className refactors and are readable. No `data-testid`
   attributes have been added to the source; the existing ARIA labels
   (Header brand, BottomNav tab labels, ProductDetailsView back button,
   dark-mode toggle) are sufficient.
5. Keep tests **independent** — each gets a fresh browser context with
   isolated localStorage. Don't rely on execution order.

## Limitations

- **No AR/EN toggle button in the app chrome.** `Header.tsx` receives
  `setLang` as a prop but never renders a control for it. The language test
  therefore exercises the i18n plumbing via `localStorage.lang` + reload
  rather than a button click. If a real toggle is added, rewrite that test
  to click it.
- **Cold-start deep-links need Firebase in production.** In dev/mock mode,
  navigating directly to `/products/{id}` falls back to the marketplace
  (`getProductById` returns `null` without a db). In production the
  `productPage` Cloud Function (Firebase Hosting rewrite) renders the SSR
  HTML before the SPA loads — that path isn't testable here. The SEO spec
  asserts the graceful fallback instead, plus that in-app navigation
  produces the `/products/{id}` URL the rewrite matches.
- **Phone login is feature-flagged off**
  (`FEATURE_FLAGS.ENABLE_PHONE_LOGIN = false`), so the login test only
  asserts Google + email options.
