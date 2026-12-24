# Testing — V57

> **Last Updated: V57**
>
> Comprehensive test strategy for Teronk V57 covering unit tests,
> integration tests (Firebase emulator), E2E tests (Playwright),
> security tests, and load tests (k6).

---

## Overview

Teronk uses a **multi-layered test pyramid** with five distinct layers. Each layer catches different classes of regressions; together they form the CI gate that must pass before any PR can merge.

**Test Philosophy:** Fast feedback loops, defense-in-depth, and coverage of critical paths.

```
                        ┌──────────────────────┐
                        │   Load Tests (k6)    │  Layer 5
                        │   tests/load/        │  ~90s, staging only
                        └──────────┬───────────┘
                                  │
                    ┌─────────────┴─────────────┐
                    │   E2E Tests (Playwright) │  Layer 4
                    │   tests/e2e/             │  ~3min, dev server
                    └──────────┬───────────────┘
                              │
                ┌─────────────┴─────────────┐
                │  Rules Tests (Emulator)   │  Layer 3
                │  tests/rules/*.test.ts     │  ~30s, Firestore emu
                └──────────┬───────────────┘
                          │
            ┌─────────────┴─────────────┐
            │    Unit Tests (Vitest)      │  Layer 2
            │    tests/unit/             │  ~10s, pure Node.js
            └──────────┬────────────────┘
                      │
          ┌───────────┴───────────┐
          │  Static Guards (bash)  │  Layer 1
          │  tests/grep-*.sh       │  ~1s, grep patterns
          └───────────────────────┘
```

---

## Layer 1: Static Guards

**Runtime:** ~1 second total  
**Purpose:** Catch known regression patterns before slower tests run

### Available Guards

| Guard Script | Pattern Detected | Location |
|-------------|------------------|----------|
| `tests/grep-no-legacy-admin.rules.sh` | Legacy `isAdmin()` without MFA | `firestore.rules` |
| `tests/grep-no-unsigned-preset.sh` | Unsigned Cloudinary preset usage | `src/` |
| `tests/grep-appcheck-enforced.sh` | Missing App Check enforcement | `functions/src/` |

### Running Static Guards

```bash
# Run all guards
npm run test:guards

# Individual guards
bash tests/grep-no-legacy-admin.rules.sh firestore.rules
bash tests/grep-no-unsigned-preset.sh src
bash tests/grep-appcheck-enforced.sh functions/src/index.ts
```

### Expected Output

```bash
$ npm run test:guards

✅ PASS: No legacy isAdmin() / isAdminWithMfa() calls in firestore.rules
✅ PASS: No unsigned Cloudinary preset references in src/
✅ PASS: All 27+ onCall functions enforce App Check (expected: 27)
```

### Adding New Guards

To add a new static guard:

1. Create script in `tests/grep-{name}.sh`
2. Make it executable: `chmod +x tests/grep-{name}.sh`
3. Add to `test:guards` script in `package.json`
4. Exit non-zero if pattern found

```bash
#!/bin/bash
# tests/grep-no-console-log.sh — Example new guard
if grep -r "console\.log" --include="*.ts" --exclude-dir=node_modules src/ ; then
  echo "❌ ERROR: console.log found in src/"
  exit 1
fi
echo "✅ PASS: No console.log in source"
exit 0
```

---

## Layer 2: Unit Tests

**Runtime:** ~10 seconds  
**Framework:** Vitest (Node environment)  
**Purpose:** Test pure functions, validation logic, utilities

### Test Files

| File | Tests | Coverage |
|------|-------|----------|
| `tests/unit/format.test.ts` | 14 | Price/currency formatting |
| `tests/unit/time-ago.test.ts` | 14 | Relative time display |
| `tests/unit/validation.test.ts` | 30 | Phone regex, URL validation, doc IDs |
| `tests/unit/rbac.test.ts` | 8 | Permission matrix integrity |
| `tests/unit/rbac-parity-v50.test.ts` | 12 | Rules/code parity (V54) |
| `tests/unit/cookie-consent.test.ts` | 17 | Consent state machine |
| `tests/unit/feature-flags.test.ts` | 11 | Feature flag resolution |
| `tests/unit/risk-score.test.ts` | 14 | Fraud scoring model |
| `tests/unit/i18n.test.ts` | 25 | Internationalization |
| `tests/unit/stripe-signature.test.ts` | 6 | Webhook signature verification |
| `tests/unit/security.test.ts` | 8 | Security utility functions |
| `tests/unit/url-safety.test.ts` | 12 | URL validation |
| `tests/unit/logger.test.ts` | 5 | Structured logging |

### Running Unit Tests

```bash
# Run all unit tests
npx vitest run tests/unit/

# Run specific file
npx vitest run tests/unit/rbac.test.ts

# Watch mode (development)
npx vitest watch tests/unit/

# With coverage
npx vitest run tests/unit/ --coverage
```

### Vitest Configuration

```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',        // No jsdom needed for pure functions
    include: ['tests/unit/**/*.test.ts'],
    testTimeout: 10_000,        // Generous per-test timeout
    globals: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: ['node_modules/', 'dist/'],
    },
  },
});
```

### Writing Unit Tests

```typescript
// tests/unit/rbac.test.ts
import { describe, expect, test } from 'vitest';
import { ROLE_PERMISSIONS } from '../../functions/src/shared/types';

describe('ROLE_PERMISSIONS matrix', () => {
  test('super_admin has wildcard permission', () => {
    expect(ROLE_PERMISSIONS.super_admin).toContain('*');
  });

  test('monotonic escalation: admin ⊇ moderator', () => {
    const adminPerms = new Set(ROLE_PERMISSIONS.admin);
    const modPerms = new Set(ROLE_PERMISSIONS.moderator);

    for (const perm of modPerms) {
      expect(adminPerms.has(perm)).toBe(true);
    }
  });

  test('closed set: no unknown permissions exist', () => {
    const validPermissions = [
      'products:create', 'products:read', // ... all defined permissions
    ];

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

## Layer 3: Rules Tests (Firebase Emulator)

**Runtime:** ~30 seconds (includes emulator boot)  
**Framework:** Vitest + @firebase/rules-unit-testing  
**Purpose:** Verify Firestore security rules behavior

### Test Files

| File | Coverage |
|------|----------|
| `tests/rules/users.test.ts` | User document access control |
| `tests/rules/products.test.ts` | Product CRUD rules |
| `tests/rules/comments.test.ts` | Comment access rules |
| `tests/rules/reviews.test.ts` | Review creation/hiding |
| `tests/rules/verifications.test.ts` | Verification PII protection |
| `tests/rules/promotions.test.ts` | Promotion payment rules |
| `tests/rules/reports.test.ts` | Report handling |
| `tests/rules/assets.test.ts` | Asset registry rules |
| `tests/rules/rate-limits.test.ts` | Rate limit enforcement |
| `tests/rules/consent.test.ts` | GDPR consent records |
| `tests/rules/config.test.ts` | Config collection access |
| `tests/rules/captcha.test.ts` | CAPTCHA verification |
| `tests/rules/community.test.ts` | Q&A access rules |
| `tests/rules/ai-usage.test.ts` | AI gateway access |
| `tests/rules/attack-matrix.test.ts` | Attack pattern blocking |
| `tests/rules/v50-critical-auth.test.ts` | V54 auth hardening |
| `tests/rules/v50-complete-auth.test.ts` | Complete auth flow |
| `tests/rules/v46-security-regression.test.ts` | Regression prevention |

### Key Test: MFA Matrix

The central MFA matrix test verifies every `(role × MFA)` combination:

```typescript
// tests/rules/v50-complete-auth.test.ts
describe('V54 Complete Auth Matrix', () => {
  
  const adminRoles = ['super_admin', 'admin', 'moderator'];
  const sensitiveCollections = ['users', 'vendor_verifications', 
                             'promotion_requests', 'reports', 
                             'admin_audit_logs'];
  
  describe('Admin collections require MFA', () => {
    
    for (const role of adminRoles) {
      describe(`role=${role}`, () => {
        
        for (const collection of sensitiveCollections) {
          
          describe(`${collection} read`, () => {
            
            it(`should ALLOW ${role} WITH MFA`, async () => {
              const db = await setup({ uid: 'test-user', ...customClaims({ role, mfaEnabled: true }) });
              const docRef = db.collection(collection).doc('test-doc');
              
              await assertSucceeds(docRef.get());
            });
            
            it(`should DENY ${role} WITHOUT MFA`, async () => {
              const db = await setup({ uid: 'test-user', ...customClaims({ role, mfaEnabled: false }) });
              const docRef = db.collection(collection).doc('test-doc');
              
              await assertFails(docRef.get());
            });
            
            it(`should DENY non-admin role even WITH MFA`, async () => {
              const db = await setup({ uid: 'test-user', ...customClaims({ role: 'user', mfaEnabled: true }) });
              const docRef = db.collection(collection).doc('test-doc');
              
              await assertFails(docRef.get());
            });
          });
        }
      });
    }
  });
});
```

### Running Rules Tests

```bash
# Run all rules tests (boots emulator automatically)
npm run test:rules

# Equivalent command:
firebase emulators:exec --only firestore "vitest run tests/rules/"
```

---

## Layer 4: E2E Tests (Playwright)

**Runtime:** ~3 minutes  
**Framework:** Playwright  
**Purpose:** End-to-end user journey testing

### Test Suites

| Suite | File | Purpose | Runtime |
|-------|------|---------|---------|
| Smoke | `smoke.spec.ts` | Basic app loads, renders products | ~30s |
| SEO | `seo.spec.ts` | SSR page has correct meta tags | ~20s |
| CRUD + Security | `crud-security.spec.ts` | Write paths, rules enforcement | ~90s |
| Staging Auth | `staging-auth.spec.ts` | Authentication flows | ~60s |
| Staging CRUD | `staging-crud.spec.ts` | Full CRUD on staging | ~120s |
| Staging Payments | `staging-payments.spec.ts` | Payment flows | ~180s |
| Cloudinary | `cloudinary-integration.spec.ts` | Upload flow | ~45s |
| Visual Regression | `visual-regression.spec.ts` | Screenshot comparison | ~60s |
| GDPR Compliance | `gdpr-compliance.spec.ts` | Data rights | ~45s |
| MFA Admin RBAC | `mfa-admin-rbac.spec.ts` | Admin MFA requirements | ~90s |
| V54 Critical Journeys | `v50-critical-journeys.spec.ts` | Critical paths | ~120s |
| V54 Complete Journeys | `v50-critical-journeys-complete.spec.ts` | All critical paths | ~180s |
| Deploy Smoke | `deploy-smoke.spec.ts` | Post-deploy verification | ~30s |

### Playwright Configuration

```typescript
// playwright.config.ts
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,  // Sequential - shared emulator state
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'html',
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'npm run dev',
    port: 5173,
    reuseExistingServer: !process.env.CI,
  },
});
```

### Running E2E Tests

```bash
# Install browsers (one-time)
npm run test:e2e:install

# Run against local dev server
npm run test:e2e

# Run against deployed staging
E2E_BASE_URL=https://staging.teronk.com npm run test:e2e

# Run specific suite
npx playwright test tests/e2e/smoke.spec.ts
```

---

## Layer 5: Load Tests (k6)

**Runtime:** ~90 seconds  
**Framework:** k6  
**Environment:** Staging or Production (never local)  
**Purpose**: Performance baseline, capacity planning

### Load Test Scripts

| Script | Type | Duration | Target |
|--------|------|----------|--------|
| `smoke.k6.js` | Smoke test | 70s ramp | 15 VUs |
| `full.k6.js` | Full load | 5 min | 100 VUs |
| `spike.k6.js` | Spike test | 2 min | 0→200→0 VUs |
| `soak.k6.js` | Soak test | 30 min | 50 VUs |
| `chaos.k6.js` | Chaos test | 10 min | Variable |

### Thresholds

```javascript
// tests/load/smoke.k6.js
import { check } from 'k6';
import http from 'k6/http';

export const options = {
  stages: [
    { duration: '10s', target: 5 },   // Ramp up
    { duration: '50s', target: 15 },  // Sustained load
  ],
  thresholds: {
    http_req_duration: ['p(95)<2000'],  // p95 < 2s
    http_req_failed: ['rate<0.01'],      // <1% errors
  },
};

export default function () {
  const res = http.get(__ENV.BASE_URL || 'https://teronk.com/');
  
  check(res, {
    'status is 200': (r) => r.status === 200,
    'body contains Teronk': (r) => r.html().find('title').text().includes('Teronk'),
  });
}
```

### Running Load Tests

```bash
# Run smoke test against staging
k6 run tests/load/smoke.k6.js --env BASE_URL=https://staging.teronk.com

# Run full load test
k6 run tests/load/full.k6.js

# Run with cloud output (k6 Cloud service)
k6 cloud run tests/load/full.k6.js
```

---

## CI Pipeline Integration

### GitHub Actions Jobs

```yaml
# .github/workflows/ci.yml (excerpt)
name: CI

on:
  pull_request:
    branches: [main]
  push:
    branches: [main]

jobs:
  # Layer 1: Static guards (~5s)
  static-guards:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm run test:guards

  # Layer 2: Unit tests (~10s)
  unit-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npx vitest run tests/unit/

  # Layer 3: Rules tests (~45s)
  rules-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
      - run: npm ci
      - run: npm run test:rules

  # Layer 4: E2E tests (~3min)
  e2e:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
      - run: npx playwright install --with-deps chromium
      - run: npm run test:e2e

  # Layer 5: Load tests (~90s, staging only)
  load:
    needs: [static-guards, unit-tests, rules-tests]
    runs-on: ubuntu-latest
    if: github.event_name == 'push'
    steps:
      - uses: actions/checkout@v4
      - run: k6 run tests/load/smoke.k6.js
        env:
          K6_CLOUD_TOKEN: ${{ secrets.K6_CLOUD_TOKEN }}
```

### Required Status for Merge

All jobs must pass (no `continue-on-error`):

```
✅ static-guards
✅ unit-tests
✅ rules-tests
✅ e2e
✅ lighthouse (optional)
✅ load (on push to main only)
```

---

## Test Gaps & Mitigations

### Known Gaps

| Gap | Impact | Mitigation |
|-----|-------|------------|
| **No callable unit tests** | Server logic tested only via E2E | E2E covers canonical paths; shared modules have unit tests |
| **Sentry delivery not auto-verified** | Manual check required | Post-deploy verification step |
| **Cloudinary lifecycle not unit-tested** | Orphan assets possible | Scheduled cleanup sweep |
| **Cross-locale rendering** | Translation gaps possible | Fallback chain: translation → English → key |
| **Firestore index correctness** | Index missing → query failure | Deploy step includes indexes; error visible at runtime |
| **Authenticated load testing** | k6 cannot mint Firebase tokens | Acceptable trade-off; public endpoints tested |

---

## Adding New Tests

### New Unit Test

```bash
# 1. Create test file
touch tests/unit/my-module.test.ts

# 2. Write tests following pattern
# 3. Run locally
npx vitest run tests/unit/my-module.test.ts

# 4. Commit (auto-included in CI)
git add tests/unit/my-module.test.ts
```

### New Rules Test Cell

```typescript
// In existing or new test file under tests/rules/
describe('New collection rules', () => {
  it('allows owner to read own doc', async () => {
    const db = await setup({ uid: 'owner' });
    const docRef = db.collection('new_collection').doc('my-doc');
    await assertSucceeds(docRef.get());
  });

  it('denies stranger from reading', async () => {
    const db = await setup({ uid: 'stranger' });
    const docRef = db.collection('new_collection').doc('my-doc');
    await assertFails(docRef.get());
  });
});

# Run: npm run test:rules
```

### New E2E Test

```typescript
// tests/e2e/my-feature.spec.ts
import { test, expect } from '@playwright/test';

test.describe('My Feature', () => {
  test('user can complete the happy path', async ({ page }) => {
    await page.goto('/');
    await page.click('[data-testid="my-button"]');
    await expect(page.locator('.success-message')).toBeVisible();
  });
});

# Run: npx playwright test tests/e2e/my-feature.spec.ts
```

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System architecture |
| [SECURITY.md](./SECURITY.md) | Security controls tested |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Pre-deploy test checklist |
| [MONITORING_V50.md](./MONITORING_V50.md) | Test result monitoring |
