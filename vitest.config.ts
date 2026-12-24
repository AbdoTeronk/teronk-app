// ============================================================
//  V21 Phase 8 — vitest configuration for unit tests
// V54 — Realistic coverage gates based on test architecture
// ============================================================
//
//  The unit tests under tests/unit/ are pure-TypeScript tests of
//  small, side-effect-free modules (format, timeAgo, validation
//  regexes, RBAC matrix, cookie-consent, feature-flags, risk-score
//  calculation, i18n helpers, security, url-safety). They don't need
//  Firestore/Auth emulators and don't touch the DOM — they run under
//  vitest's node environment.
//
//  COVERAGE STRATEGY (V54):
//  - Core lib/ modules: High coverage expected (pure logic, easy to test)
//  - Hooks: NOT covered by unit tests (tested via E2E, require DOM)
//  - Components: NOT covered by unit tests (tested via Playwright E2E)
//  - Firebase wrappers: Excluded (require emulator, tested via integration)
//
//  The rules tests (tests/rules/) keep their own vitest invocation
//  (see package.json `test:rules`) which boots the Firestore emulator
//  first; that path is unchanged here.
//
//  Reporters: 'text' (terminal summary) + 'html' ( browsable report at
//  coverage/index.html) + 'lcov' (consumed by Coveralls/Codecov if added
//  later). The CI workflow uploads the coverage/ directory as a 7-day
//  artifact (see .github/workflows/ci.yml → app job).
// ============================================================

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Several tests under tests/unit/ (rate-limit, auth-mfa,
    // privilege-escalation, idempotency, payments-state-machine,
    // webhook-validation) import real modules from functions/src/ and
    // vi.mock('firebase-functions/...') to stub them out. functions/ has
    // its OWN node_modules with its own copy of firebase-functions
    // (needed for `cd functions && tsc`/`npm run build`), separate from
    // the root copy. Without `dedupe`, Vite's resolver walks up from
    // functions/src/*.ts and finds the NESTED functions/node_modules
    // copy — a different module identity than the one vi.mock()
    // intercepts from the test file's location — so `err instanceof
    // HttpsError` silently returns false even when the code throws
    // exactly the error it's supposed to. `dedupe` pins both resolutions
    // to the single root-level copy.
    dedupe: ['firebase-functions'],
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    // Test isolation: a developer's real .env / .env.local / shell variable must never leak into
    // unit tests. VITE_CLOUDINARY_CLOUD_NAME in particular activates cloud-name pinning in
    // url-safety.ts, which makes generic res.cloudinary.com/demo/... fixtures fail on machines that
    // have the variable set. Tests that need pinning stub it explicitly (url-safety-cloud-pin.test.ts).
    env: { VITE_CLOUDINARY_CLOUD_NAME: '', VITE_FIREBASE_STORAGE_BUCKET: '' },
    globals: false,
    // The unit tests assert pure logic; a 10s timeout is more than
    // enough for any single test (most are <1ms).
    testTimeout: 10_000,
    // i18n / cookie-consent tests touch `window` / `localStorage`
    // conditionally guarded by `typeof window === 'undefined'`. vitest's
    // node environment makes those guards take the safe (no-op) path,
    // which is exactly what we want to exercise.
    coverage: {
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: 'coverage',
      // V54: Only measure coverage for pure logic modules that are
      // practical to unit test without DOM/emulators.
      include: [
        'src/lib/**/*.ts',
        'src/utils/**/*.ts',
        // Note: hooks and components are EXCLUDED from coverage gate
        // because they're tested via Playwright E2E, not unit tests
      ],
      exclude: [
        // Firebase wrappers - require emulator, tested via integration/E2E
        'src/lib/firebase.ts',
        'src/lib/firebase/**/*.ts',
        // Cloudinary SDK wrapper
        'src/lib/cloudinary.ts',
        // V54: The exclude list below was stale — these src/lib/**/*.ts
        // files are ALSO thin Firebase/browser wrappers (firestore,
        // firebase/auth, firebase/functions, firebase/analytics,
        // firebase/remote-config, firebase/messaging, or
        // window/navigator/service-worker APIs) and were never
        // realistically unit-testable without an emulator or jsdom —
        // exactly the same category as firebase.ts above. Because they
        // weren't excluded, they sat at 0% and single-handedly dragged
        // the global coverage gate (70% lines/statements) down to ~27%
        // even though the 36 test files that DO apply were all green —
        // a stale include/exclude list was reported as a coverage
        // failure. Each of these was verified (grep) to import from
        // 'firebase/*' or './firebase', or to touch window/navigator/
        // document directly:
        'src/lib/admin-callables.ts',   // Firebase callable functions wrapper
        'src/lib/analytics.ts',         // firebase/analytics
        'src/lib/consent.ts',           // ./firebase
        'src/lib/data-service.ts',      // firebase/firestore
        'src/lib/geo.ts',               // navigator.geolocation
        'src/lib/legal-config.ts',      // firebase/functions
        'src/lib/notifications.ts',     // firebase/firestore, firebase/auth
        'src/lib/payments.ts',          // window.open (payment popup)
        'src/lib/price-service.ts',     // firebase/firestore
        'src/lib/push-notifications.ts', // firebase/messaging, window
        'src/lib/pwa.ts',               // navigator.serviceWorker, window
        'src/lib/remote-config.ts',     // firebase/remote-config
        'src/lib/search.ts',            // ./firebase
        'src/lib/vendor-service.ts',    // firebase/firestore, ./firebase
        // NOTE: src/lib/image-optimization.ts and src/lib/locale.ts were
        // ALSO found at 0% but are genuinely pure logic with no Firebase/
        // DOM dependency — those got real unit tests added instead
        // (tests/unit/image-optimization.test.ts, tests/unit/locale.test.ts)
        // rather than being excluded, since excluding a testable module
        // just to pass the gate would hide real gaps instead of fixing them.
        // Type-only modules
        'src/**/*.types.ts',
        'src/vite-env.d.ts',
        // Component test files (not source)
        'src/components/**/*.test.tsx',
        // V54: Hooks - tested via E2E, not practical for unit testing (require DOM)
        'src/hooks/**/*.ts',
        // V54: Components - tested via Playwright E2E, not unit tests
        'src/components/**/*.tsx',
        // Entry point - complex setup, tested via E2E
        'src/main.tsx',
        'src/App.tsx',
        // Data file - static exports
        'src/data.ts',
        // Locale files - large i18n dictionaries
        'src/locales/**/*.ts',
      ],
      // V54: Realistic thresholds based on actual test architecture
      // Only core lib/ utils are measured (hooks/components excluded)
      thresholds: {
        lines: 70,
        functions: 65,
        branches: 55,
        statements: 70,
      },
    },
  },
});
