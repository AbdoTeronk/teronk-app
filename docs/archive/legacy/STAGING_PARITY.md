# Staging–Production Parity Checklist (V46 P0 #44)

> **A bug that passes staging but fails in production is a parity gap.**
> Every item below MUST be verified before every production deploy.

---

## Must Be IDENTICAL Between Staging and Production

These are the "config-as-code" artifacts that should be deployed from the
same commit. If they differ, staging is not a faithful preview of production.

| # | Artifact | How to Verify | Notes |
|---|----------|---------------|-------|
| 1 | **Firestore Rules** (`firestore.rules`) | `firebase deploy --only firestore:rules` deploys the same file to both projects | Deployed from the same commit — no per-project overrides. |
| 2 | **Firestore Indexes** (`firestore.indexes.json`) | `firebase deploy --only firestore:indexes` | Composite indexes must match. Missing indexes cause query failures. |
| 3 | **Cloud Functions Code** (`functions/`) | `firebase deploy --only functions` | Same source, same build. Function names and behavior are identical. |
| 4 | **Hosting Headers** (CSP, HSTS, COEP, etc.) | `firebase.json` → `hosting.headers` | Deployed from the same `firebase.json`. Every security header must match. |
| 5 | **Environment Variable Names** | Functions runtime config: `firebase functions:config:get` | The *names* must match (same code reads both). Only the *values* differ (see below). |
| 6 | **Hosting Rewrites** | `firebase.json` → `hosting.rewrites` | SSR routes, sitemap, webhooks — all identical. |
| 7 | **firebase.json Structure** | Full file | Except for project-specific values (see MUST differ below). |
| 8 | **Firestore Schema** (collections, field names, document structure) | No automated check — review migration scripts | Staging data may be different, but the *schema* must match. |
| 9 | **App Check Configuration** | Firebase Console → App Check | Same app (bundle ID / SHA-256) enrolled in both projects. |
| 10 | **Cloud Storage Rules** (`storage.rules`) | `firebase deploy --only storage:rules` | Deployed from the same file. |

### Quick Parity Diff Command

```bash
# After deploying both, diff the deployed rules:
gcloud firestore rules get --project STAGING_PROJECT > /tmp/staging.rules
gcloud firestore rules get --project PROD_PROJECT > /tmp/prod.rules
diff /tmp/staging.rules /tmp/prod.rules

# Should produce NO output (files are identical).
```

---

## Must DIFFER Between Staging and Production

These are the environment-specific values that MUST NOT be shared between
projects. Leaking a production secret into staging (or vice versa) is a
security incident.

| # | Value | Staging Example | Production Example | Storage |
|---|-------|----------------|-------------------|---------|
| 1 | **Firebase Project ID** | `teronk-staging` | `teronk-prod` | `firebase.json` / CI secrets |
| 2 | **Firebase API Key** (web) | `AIza...staging` | `AIza...prod` | CI secrets / `.env` |
| 3 | **Firebase Auth Domain** | `teronk-staging.firebaseapp.com` | `teronk-prod.firebaseapp.com` | CI secrets / `.env` |
| 4 | **Firestore Database URL** | `https://staging.firebaseio.com` | `https://prod.firebaseio.com` | CI secrets / `.env` |
| 5 | **Cloud Functions Region/URL** | `https://europe-west1-staging.cloudfunctions.net` | `https://europe-west1-prod.cloudfunctions.net` | Auto-derived from project |
| 6 | **Sentry DSN** | `https://...@o0.ingest.sentry.io/1` | `https://...@o0.ingest.sentry.io/2` | Functions runtime config |
| 7 | **Stripe Keys** | `sk_test_...` | `sk_live_...` | Functions runtime config |
| 8 | **Paymob API Key** | Staging merchant key | Production merchant key | Functions runtime config |
| 9 | **Cloudinary Credentials** | Staging cloud name + signing secret | Production cloud name + signing secret | Functions runtime config |
| 10 | **App Check Token** | Debug token for staging | Production reCAPTCHA / Play Integrity | Firebase Console |
| 11 | **hCaptcha Keys** | Test site key + secret | Production site key + secret | Functions runtime config |
| 12 | **Webhook Secrets** | Stripe/Paymob test webhook secrets | Production webhook secrets | Functions runtime config |
| 13 | **GCS Backup Bucket** | `gs://teronk-staging-backups` | `gs://teronk-firestore-backup` | `scripts/backup.sh` |

### Staging-Specific Safeguards

- Staging uses `sk_test_*` Stripe keys — no real money flows.
- Staging App Check uses a **debug token** (accepts any client) — production uses real reCAPTCHA v3 / Play Integrity.
- Staging Sentry DSN points to a separate Sentry project — no production errors leak into staging.
- Staging data is disposable — the weekly backup-restore-drill runs against production only.

---

## Pre-Deploy Verification Script

Before every production deploy, the release gate CI (`.github/workflows/ci.yml`)
automatically runs the parity-sensitive checks (same code deployed to staging,
E2E + perf budget pass). This document covers the items that CI cannot
automatically verify (environment variables, secrets, project config).

### Manual Checklist (run before first production deploy, then after any infra change)

- [ ] Both projects use the same Firebase plan (Blaze)
- [ ] Both projects have Firestore enabled in the same region
- [ ] Both projects have the same Firebase Auth providers configured
- [ ] Both projects have the same App Check providers (or staging has debug token)
- [ ] CI secrets `STAGING_PROJECT_ID` and `PRODUCTION_PROJECT_ID` are set correctly
- [ ] CI secret `FIREBASE_TOKEN` has deploy permissions on both projects
- [ ] No production secrets are committed to the repo (run `./scripts/scan-secrets.sh`)
- [ ] `scripts/audit-deps.sh` passes with no critical/high vulnerabilities

---

*Last updated: V46*
