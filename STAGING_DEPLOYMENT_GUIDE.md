# Staging Deployment Guide

> **⚠️ Status: WIRED, PENDING ONE MANUAL STEP**
>
> CI (`.github/workflows/ci.yml` → `deploy-staging` job), `.firebaserc`
> (`staging` alias → `teronk-staging`), and `.env.staging.example` are
> in place. Pushing to the `staging` branch will run the full gate
> chain and deploy — **once** the one-time manual setup below is done.
> Until then the job will fail at the `firebase deploy` step because
> the `teronk-staging` project does not exist yet.
>
> ### One-time manual setup (requires Firebase/GCP console access — not executable by CI)
> 1. `firebase projects:create teronk-staging` (or via console) — needs its own billing account, same as any Firebase project on the Blaze plan (Functions require it).
> 2. Enable Firestore, Storage, Auth (Email/Password + the same providers as prod), and App Check on the new project.
> 3. App Check → register `teronk-staging.web.app` → reCAPTCHA Enterprise → get a **staging-only** site key (do not reuse prod's key — Enterprise keys are domain-bound).
> 4. Google reCAPTCHA Enterprise → create/verify the staging site key for `teronk-staging.web.app`.
> 5. `VITE_RECAPTCHA_SITE_KEY` in the staging frontend environment, plus `STRIPE_SECRET_KEY` (test mode `sk_test_...`), `PAYMOB_API_KEY` (test key) **against the staging project** (`firebase use staging` first).
> 6. In GitHub repo settings → Environments → create `staging` → add secrets: `FIREBASE_STAGING_TOKEN` (`firebase login:ci`), and the `STAGING_VITE_*` values from `.env.staging.example`.
> 7. Push to a `staging` branch to trigger the first deploy.
>
> Steps 1–5 require live account/billing access this environment does not have — they must be done by a human with Firebase Console access. Steps 6–7 are the only steps needed after that.
>
> ---
>
> ## Overview
>
> This guide covers the complete process for deploying to staging and running E2E verification tests.

---

## Prerequisites

### 1. Firebase Project Setup

```bash
# Set up staging project alias
firebase use staging

# Or create a new staging project
firebase projects create teronk-staging
firebase use --add teronk-staging  # Select "staging" as alias
```

### 2. Environment Variables

Create `.env.staging`:

```bash
# Staging environment
VITE_FIREBASE_API_KEY=staging-api-key
VITE_FIREBASE_AUTH_DOMAIN=teronk-staging.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=teronk-staging
VITE_FIREBASE_STORAGE_BUCKET=teronk-staging.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=staging-sender-id
VITE_FIREBASE_APP_ID=staging-app-id
VITE_RECAPTCHA_SITE_KEY=staging-hcaptcha-key

# Feature flags (staging defaults)
VITE_ENABLE_AI_FEATURES=true
VITE_ENABLE_PAYMENTS=true
VITE_ENABLE_CLOUDINARY=true
```

### 3. Install Dependencies

```bash
npm install
cd functions && npm install && cd ..
npx playwright install --with-deps chromium
```

---

## Deployment to Staging

### Option A: Full Deploy (Hosting + Functions)

```bash
# Build for production
npm run build:prod

# Deploy to staging (interactive)
firebase use staging
firebase deploy --only hosting,functions,firestore,storage \
  --message="Staging deploy $(date +%Y%m%d-%H%M%S)"
```

### Option B: Hosting Only (Faster)

```bash
npm run build
firebase use staging
firebase deploy --only hosting \
  --message="Staging hosting $(date +%Y%m%d-%H%M%S)"
```

### Option C: Functions Only

```bash
cd functions
npm run build
cd ..
firebase use staging
firebase deploy --only functions \
  --message="Staging functions $(date +%Y%m%d-%H%M%S)"
```

---

## E2E Test Execution

### 1. Configure Playwright for Staging

Update `playwright.config.ts` or create `playwright.staging.config.ts`:

```typescript
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'https://teronk-staging.web.app', // Your staging URL
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  outputDir: 'test-results/staging-e2e',
});
```

### 2. Run All E2E Tests

```bash
# Full test suite
npm run test:e2e

# Specific test file
npx playwright test tests/e2e/smoke.spec.ts

# With staging config
npx playwright test --config=playwright.staging.config.ts
```

### 3. Critical Journey Tests (Priority)

These tests MUST pass before production deployment:

| Test File | Description | Priority |
|-----------|-------------|----------|
| `v50-critical-journeys-complete.spec.ts` | Core user flows | P0 |
| `v50-payments-staging-complete.spec.ts` | Payment flows | P0 |
| `v50-idor-bola.spec.ts` | IDOR/BOLA security | P0 |
| `v50-appcheck-bypass.spec.ts` | App Check enforcement | P0 |
| `v50-privilege-escalation.spec.ts` | RBAC enforcement | P0 |
| `v50-rate-limit-abuse.spec.ts` | Rate limiting | P1 |
| `smoke.spec.ts` | Basic smoke tests | P0 |

### 4. Run Critical Tests Only

```bash
# Run only P0 critical tests
npx playwright test \
  tests/e2e/v50-critical-journeys-complete.spec.ts \
  tests/e2e/v50-payments-staging-complete.spec.ts \
  tests/e2e/v50-idor-bola.spec.ts \
  tests/e2e/v50-appcheck-bypass.spec.ts \
  tests/e2e/v50-privilege-escalation.spec.ts \
  tests/e2e/smoke.spec.ts
```

---

## Pre-Deployment Checklist

### Security Verification

- [ ] **App Check**: All callable functions enforce App Check
  ```bash
  bash tests/grep-appcheck-enforced.sh functions/src
  # Expected: 55/55 functions passing
  ```

- [ ] **No Legacy Admin Rules**:
  ```bash
  bash tests/grep-no-legacy-admin.rules.sh firestore.rules
  # Expected: PASS
  ```

- [ ] **Console Log Audit**:
  ```bash
  npm run audit:console
  # Expected: No unexpected console logs
  ```

- [ ] **Secret Scan**:
  ```bash
  bash scripts/scan-secrets.sh
  # Expected: No secrets found
  ```

### Build Verification

- [ ] TypeScript compilation:
  ```bash
  npm run typecheck
  # Expected: No errors
  ```

- [ ] Lint:
  ```bash
  npm run lint
  # Expected: No errors
  ```

- [ ] Production build:
  ```bash
  npm run build
  # Expected: Build succeeds with guard checks
  ```

### Rules Tests

- [ ] Firestore Rules:
  ```bash
  npm run test:rules
  # Expected: All tests pass
  ```

---

## Staging Environment Configuration

### Firebase Emulator (Local Staging)

For local development with emulator:

```bash
# Start emulators
firebase emulators:start --only firestore,storage,functions

# In another terminal, run rules tests
npm run test:rules:watch

# Run E2E against emulator
STAGING_URL=http://localhost:5001 npx playwright test
```

### Staging-Specific Features

Enable these feature flags in staging Remote Config:

| Flag | Staging Value | Purpose |
|------|--------------|---------|
| `enable_ai_features` | `true` | Test AI features |
| `enable_payments_stripe` | `true` | Stripe integration |
| `enable_payments_paymob` | `true` | Paymob integration |
| `maintenance_mode` | `false` | Enable maintenance if needed |
| `debug_mode` | `true` | Additional logging (staging only) |

---

## Post-Deployment Verification

### 1. Health Check

```bash
# Run health probe
npm run health:probe

# Or manually curl
curl https://your-staging-url.com/api/health
```

### 2. Smoke Tests (Automated)

```bash
npx playwright test tests/e2e/deploy-smoke.spec.ts
```

### 3. Visual Regression (Optional)

```bash
npx playwright test tests/e2e/visual-regression.spec.ts
```

### 4. Performance Budget

```bash
node scripts/perf-budget.mjs https://your-staging-url.com
```

Expected results:
- First Contentful Paint: < 1.5s
- Largest Contentful Paint: < 2.5s
- Total Bundle Size: < 300KB gzipped

---

## Rollback Procedure

If staging tests fail:

```bash
# 1. Identify the broken release
firebase releases:list --project teronk-staging

# 2. Rollback to previous version
firebase releases:rollback <RELEASE_ID> --project teronk-staging

# 3. Verify rollback
npm run test:e2e

# 4. Investigate failure
# Check test-results/ for screenshots and traces
open test-results/index.html
```

---

## CI/CD Integration

### GitHub Actions Example

```yaml
# .github/workflows/staging-deploy.yml
name: Staging Deploy & Test

on:
  push:
    branches: [develop, staging]

jobs:
  deploy-and-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      
      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '22'
          cache: 'npm'
      
      - name: Install dependencies
        run: npm ci
      
      - name: Run unit tests
        run: vitest run --coverage
      
      - name: Run rules tests
        run: npm run test:rules
      
      - name: Build
        run: npm run build:prod
      
      - name: Deploy to staging
        run: firebase deploy --only hosting,functions --token="${{ secrets.FIREBASE_TOKEN }}" --force
      
      - name: Install Playwright
        run: npx playwright install --with-deps chromium
      
      - name: Run E2E tests
        run: npx playwright test
        env:
          STAGING_URL: ${{ secrets.STAGING_URL }}
      
      - name: Upload test results
        uses: actions/upload-artifact@v4
        if: always()
        with:
          path: test-results/
          retention-days: 7
```

---

## Troubleshooting

### Common Issues

| Issue | Solution |
|-------|----------|
| E2E tests timeout | Increase `timeout` in playwright config |
| Auth issues in tests | Use `tests/e2e/_setup.ts` for auth state |
| Functions cold start | Add warmup or increase test timeouts |
| CORS errors | Check firebase.json headers configuration |
| App Check failures | Ensure debug tokens are set in staging |

### Debug Mode

Enable debug mode in staging:

```javascript
// In your test setup
process.env.DEBUG = '*';
process.env.NODE_ENV = 'development';
```

---

## Success Criteria

Staging deployment is considered **SUCCESSFUL** when:

1. ✅ All P0 E2E tests pass (critical journeys, payments, IDOR, AppCheck)
2. ✅ All Firestore rules tests pass (21+ test files)
3. ✅ Security audits pass (AppCheck guard, console audit, secret scan)
4. ✅ Build succeeds without warnings
5. ✅ Health check returns healthy status
6. ✅ Performance budget is met (LCP < 2.5s)

When all criteria are met, the application is ready for **production deployment**.
