# Deployment — V57

> **Last Updated: V57**
>
> Step-by-step production deployment runbook for Teronk V57.
> Includes CI/CD pipeline, environment configuration, build process,
> rollback procedures, and pre-deployment checklist.
>
> **Current Project:** `teronkabdo-org` (see [ENVIRONMENT.md](./ENVIRONMENT.md))

---

## Overview

Teronk uses a **trunk-based development** workflow with automated CI/CD via GitHub Actions. All changes go through PR review with mandatory checks before merging to `main`, which is always deployable.

**Security Posture:** Security controls implemented and subject to formal assessment.

---

## Prerequisites

### Required Accounts & Services

| Service | Plan | Purpose |
|---------|------|---------|
| **Firebase Project** | Blaze (pay-as-you-go) | Functions with secrets, schedules, App Check |
| **Google Cloud Project** | Same as Firebase | Underlying GCP resources |
| **Cloudinary Account** | Paid (production) | Media hosting with moderation queue |
| **Sentry Organization** | Team plan | Error tracking + source maps |
| **reCAPTCHA Enterprise** | Free tier | App Check provider |

### Local Tooling

```bash
# Check versions
node --version    # Must be 20.x (matches functions.engines.node)
npm --version     # 10.x or higher

# Firebase CLI (required for deploys + emulators)
npm install -g firebase-tools@latest
firebase --version  # >= 13

# Google Cloud CLI (for Firestore exports)
gcloud --version

# Playwright browsers (for E2E tests - optional for deploy)
npx playwright install --with-deps chromium
```

### One-Time Setup

```bash
# Authenticate with Firebase
firebase login

# Current project is already configured in .firebaserc:
#   "default": "teronkabdo-org"

# Verify current project
firebase use default
```

---

## Environment Variables

### Client-Side Variables (Vite)

Create `.env.production` in project root:

```bash
# ===========================================
# Teronk V57 - Production Environment
# ===========================================

# Firebase Configuration (public by design)
VITE_FIREBASE_API_KEY=AIza...
VITE_FIREBASE_AUTH_DOMAIN=teronkabdo-org.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=teronkabdo-org
VITE_FIREBASE_STORAGE_BUCKET=teronkabdo-org.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=123456789
VITE_FIREBASE_APP_ID=1:123456789:web:abcdef

# reCAPTCHA (App Check provider)
VITE_RECAPTCHA_SITE_KEY=6Le...

# Sentry (client-side DSN - public)
VITE_SENTRY_DSN=https://o123456.ingest.sentry.io/123456
VITE_SENTRY_ORG=teronk-v50
VITE_SENTRY_PROJECT=teronk-frontend
VITE_SENTRY_RELEASE=teronk-v54-YYYYMMDD-HHMMSS

# Stripe (publishable key only - safe to expose)
VITE_STRIPE_PUBLISHABLE_KEY=pk_live_...

# Application
VITE_APP_ENV=production
VITE_HEALTH_CHECK_URL=/api/health
```

> ⚠️ **These are PUBLIC by design.** The trust boundary is App Check + Auth + Firestore rules, not config secrecy.

### Server-Side Secrets (Firebase Secret Manager)

```bash
# Set secrets (encrypted at rest, mounted at runtime)
firebase functions:secrets:set CLOUDINARY_API_SECRET
firebase functions:secrets:set GEMINI_API_KEY
firebase functions:secrets:set STRIPE_SECRET_KEY
firebase functions:secrets:set STRIPE_WEBHOOK_SECRET
firebase functions:secrets:set PAYMOB_API_KEY
firebase functions:secrets:set SENTRY_AUTH_TOKEN

# Verify secrets are set
firebase functions:secrets:list
firebase functions:secrets:access CLOUDINARY_API_SECRET  # Should print value
```

### Server Configuration (Non-Secret)

```bash
firebase functions:config:set \
  cloudinary.cloud_name="teronk-media" \
  cloudinary.api_key="1234567890..." \
  sentry.org="teronk-v50" \
  sentry.project="teronk-backend"
```

---

## Pre-Deploy Verification Checklist

Run ALL of these before any production deploy. Any failure = STOP.

```bash
# ═══════════════════════════════════════════════════════════════
#  PHASE 1: Static Guards (~1 second total)
# ═══════════════════════════════════════════════════════════════

npm run test:guards
# Expected:
#   ✅ PASS: No legacy isAdmin() / isAdminWithMfa() calls in firestore.rules
#   ✅ PASS: No unsigned Cloudinary preset references in src/
#   ✅ PASS: All onCall functions enforce App Check (expected: 27+)


# ═══════════════════════════════════════════════════════════════
#  PHASE 2: Type Checking (~30 seconds)
# ═══════════════════════════════════════════════════════════════

npm run typecheck
(cd functions && npm run typecheck)


# ═══════════════════════════════════════════════════════════════
#  PHASE 3: Firestore Rules Tests (~30 seconds, needs emulator)
# ═══════════════════════════════════════════════════════════════

npm run test:rules
# Boots emulator, runs MFA matrix tests, shuts down


# ═══════════════════════════════════════════════════════════════
#  PHASE 4: Unit Tests (~10 seconds)
# ═══════════════════════════════════════════════════════════════

npx vitest run tests/unit/


# ═══════════════════════════════════════════════════════════════
#  PHASE 5: E2E Tests (~2 minutes, needs dev server)
# ═══════════════════════════════════════════════════════════════

npm run dev &
sleep 5
npm run test:e2e
kill %1


# ═══════════════════════════════════════════════════════════════
#  PHASE 6: Admin MFA Compliance Audit
# ═══════════════════════════════════════════════════════════════

npm run audit:admin-mfa


# ═══════════════════════════════════════════════════════════════
#  PHASE 7: Cloudinary Unsigned Preset Audit (dry-run)
# ═══════════════════════════════════════════════════════════════

npm run cloudinary:disable-unsigned-presets:dry


# ═══════════════════════════════════════════════════════════════
#  PHASE 8: Backup & Restore Drill (before rules/indexes changes)
# ═══════════════════════════════════════════════════════════════

npm run drill:backup-restore
```

**All 8 phases must pass.** If any fails, STOP — do not deploy. Investigate the failure first.

See [P0_PRODUCTION_VERIFICATION.md](./P0_PRODUCTION_VERIFICATION.md) for full checklist.

---

## Deployment Steps

### Step 1: Build Frontend

```bash
npm run build
```

**Verify output:**
- `dist/index.html` exists (>5KB)
- `dist/assets/` contains expected chunks:
  - `vendor-react-[hash].js`
  - `vendor-firebase-*-[hash].js`
  - `main-[hash].js`
  - Route-level lazy chunks

### Step 2: Deploy Firestore Rules + Indexes

```bash
firebase deploy --only firestore:rules,firestore:indexes
```

> **Order matters!** Deploy rules/indexes BEFORE functions/hosting so live callables don't see a rules mismatch mid-deploy.
>
> New composite indexes take 5-10 minutes to build. The command returns immediately; check Firebase Console for "building" status.

### Step 3: Build & Deploy Cloud Functions

```bash
# Build TypeScript
(cd functions && npm run build)   # Produces functions/lib/

# Deploy all functions
firebase deploy --only functions

# CRITICAL: Grant invoker access (v28 fix for 2nd-gen functions)
bash scripts/grant-function-invoker.sh
```

**Watch for:**
- `"functions: X functions deployed successfully"` (should match expected count)
- No "secret not found" errors
- No unexpected "function deleted" warnings
- `grant-function-invoker.sh` prints "OK" for each function

### Step 4: Deploy Hosting (CDN)

```bash
firebase deploy --only hosting
```

This uploads `dist/` to global CDN + applies CSP/HSTS headers from `firebase.json`.

### Step 5: Post-Deploy Verification

```bash
# 1. Health check endpoint
curl -fsS https://teronk.com/api/health | jq .
# Expected: { "ok": true, "region": "europe-west1", "version": "..." }

# 2. SPA shell loads
curl -fsS https://teronk.com/ | grep -o '<title>.*</title>'
# Expected: <title>Teronk</title>

# 3. SSR endpoint works
curl -fsS https://teronk.com/products/some-product-id | head -20
# Expected: HTML content with product data

# 4. Sitemap generates
curl -fsS https://teronk.com/sitemap.xml | head -5
# Expected: XML sitemap content

# 5. Security headers present
curl -I https://teronk.com/ | grep -i 'content-security-policy'
# Expected: CSP header present
```

### Step 6: Monitoring Confirmation

- [ ] **Sentry dashboard:** New release receiving traffic, error rate below baseline
- [ ] **Functions logs:** `firebase functions:log | tail -100` — no uncaught errors post-deploy
- [ ] **Cloudinary dashboard:** No upload signature abuse spike
- [ ] **Firestore console:** Read/write patterns normal

---

## Rollback Procedures

### Rollback Hosting (Instant)

```bash
# Option A: CLI rollback (instant CDN invalidation ~30s)
firebase hosting:rollback

# Option B: Via Console
# Firebase Console → Hosting → Release history → "Rollback"
```

### Rollback Cloud Functions

```bash
# Option A: Redeploy previous code from git
git checkout <previous-tag-or-sha> -- functions/src/ firestore.rules firestore.indexes.json
(cd functions && npm run build)
firebase deploy --only functions,firestore:rules,firestore:indexes

# Option B: Pin via Console
# Firebase Console → Functions → Select previous version → "Rollback"
```

> If rollback changes onCall count, update `EXPECTED_ONCALL_COUNT` in CI guard.

### Rollback Firestore Rules/Index

Rules roll back instantly (next read sees new rules).  
Indexes cannot be "rolled back" instantly:
- Deleting takes 5-10 minutes
- Rebuilding takes 5-10 minutes

If bad index broke queries, redeploy old `firestore.indexes.json` and wait.

### Data Recovery (Data Loss Incident)

See [DISASTER_RECOVERY.md](./DISASTER_RECOVERY.md):
- RPO: 1 hour (scheduled exports)
- RTO: 4 hours (restore + verify)

---

## CI/CD Pipeline

### GitHub Actions Workflow

```
┌─────────────────────────────────────────────────────────────┐
│                    GitHub Actions CI                         │
├─────────────┬──────────┬──────────┬──────────┬──────────────┤
│    app      │functions │   guards │  rules   │     e2e       │
│ type+build  │type+build │  grep    │emulator  │ playwright   │
│   ~60s      │  ~30s    │   ~5s    │  ~45s    │   ~3min      │
└─────────────┴──────────┴──────────┴──────────┴──────────────┘
                              │
                    All must pass (no continue-on-error)
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                   lighthouse              load               │
│            a11y + perf                 k6 smoke             │
│             ~60s                       ~90s                  │
└─────────────────────────────────────────────────────────────┘
```

### Jobs Summary

| Job | Layer | Runtime | Purpose |
|-----|-------|---------|---------|
| `app` | Build | ~60s | `npm run typecheck && npm run build` |
| `functions` | Build | ~30s | `(cd functions && typecheck + build)` |
| `static-guards` | Static | ~5s | `npm run test:guards` |
| `rules-tests` | Rules | ~45s | `npm run test:rules` (emulator) |
| `unit-tests` | Unit | ~10s | `vitest run tests/unit/` |
| `e2e` | E2E | ~3min | `npm run test:e2e` (dev server) |
| `lighthouse` | Perf | ~60s | Lighthouse CI thresholds |
| `load` | Load | ~90s | k6 against staging |

All 8 jobs must pass for PR merge.

---

## Release Management

### Branch Strategy

- **Trunk-based development** — All PRs target `main`
- **Feature flags** — New features land behind flag (default off in prod)
- **Staged rollout** — Percentage rollout: 0% → 1% → 10% → 50% → 100%
- **No direct main commits** — All changes through PR with reviewer approval

### Feature Flag Rollout

```typescript
// Safe rollout pattern
const isNewUIEnabled = isFeatureEnabledForUser('new_ui_v2', uid, 
  getRemoteConfigValue('NEW_UI_ROLLOUT_PERCENT', 0)
);

if (isNewUIEnabled) {
  return <NewComponent />;
}
return <LegacyComponent />; // Fallback always exists
```

---

## Scheduled Jobs Verification

After every functions deploy, verify these scheduled jobs:

| Job | Schedule | Purpose | Check Frequency |
|-----|----------|---------|-----------------|
| `aggregateViewCounters` | Every 15 min | Sum view shards → cache | Every deploy |
| `enforceAdminMfa` | Every 6 hours | Force MFA for admins | Every deploy |
| `sitemapXml` | onRequest (on-demand) | Serves sitemap.xml + paginated product sitemaps, origin from `SITE_URL` param | Weekly spot-check |
| `cleanupOrphanAssets` | Every 6 hours | Remove orphaned media | Weekly check |
| `purgeExpiredSensitiveDocs` | Every 24 hours | GDPR retention cleanup | Weekly check |
| `dailyReconciliation` | Daily 6AM UTC | Payment ledger reconcile | Daily check |

**Verification:** Firebase Console → Functions → Schedules → Check "Last run" timestamp.

---

## Common Pitfalls & Solutions

| Problem | Cause | Solution |
|---------|-------|----------|
| **Missing secret error** | Secret not set in Secret Manager | Run `firebase functions:secrets:set SECRET_NAME` |
| **Index query failures** | New composite index not deployed | Run `firebase deploy --only firestore:indexes`; wait 5-10min |
| **403 CORS errors** | Missing invoker permission | Run `scripts/grant-function-invoker.sh` |
| **App Check not enforcing** | Console toggle off | Firebase Console → App Check → enforce for Functions |
| **Source maps missing** | SENTRY_AUTH_TOKEN missing at build | Set secret; verify Sentry project config |
| **Function count mismatch** | Added/removed callable without updating guard | Update `EXPECTED_ONCALL_COUNT` in test guard |
| **Stale MFA claims** | User un-enrolled without trigger clearing claim | Authoritative server-side check handles this |

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System architecture |
| [ENVIRONMENT.md](./ENVIRONMENT.md) | Environment variables reference |
| [SECURITY.md](./SECURITY.md) | Security controls |
| [DISASTER_RECOVERY.md](./DISASTER_RECOVERY.md) | Backup/restore procedures |
| [MONITORING_V50.md](./MONITORING_V50.md) | Post-deploy monitoring |
| [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) | Incident runbooks |
