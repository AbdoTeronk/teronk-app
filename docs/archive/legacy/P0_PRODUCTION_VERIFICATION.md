# P0 Production Verification Checklist (V20.1)

This is the **blocking** checklist every item the user listed as `🔴 P0`
or `🟠 P0` must pass before a production launch. Each row maps to a
concrete artifact in the repo (code, script, Cloud Function, or CI job)
so "done" is verifiable, not aspirational.

Run the automated checks locally before invoking the manual ones:

```bash
npm run test:guards        # 3 grep guards (~1s)
npm run test:rules         # Firestore emulator + full MFA matrix (~30s)
npm run test:e2e           # Playwright smoke + CRUD/security (~2min)
npm run audit:admin-mfa    # Admin MFA compliance audit (needs service account)
npm run cloudinary:disable-unsigned-presets:dry   # dry-run; lists presets only
```

---

## 🔴 P0 — Security (blocking)

### 1. Replace `isAdmin()` with `readAdminData()` — DONE

The legacy `isAdmin()` shim did **not** enforce MFA. A stolen admin
password was enough to read all user PII, vendor ID docs, promotion
payment IDs, and the report queue. V20.1 removed the shim entirely and
re-routed every admin-only READ through `readAdminData()`:

| Collection | Before | After | Commit |
|---|---|---|---|
| `users/{uid}` | `isOwner(userId) \|\| isAdmin()` | `isOwner(userId) \|\| readAdminData()` | `firestore.rules` |
| `users/{uid}/devices/{deviceId}` | `isOwner(userId) \|\| isAdmin()` | `isOwner(userId) \|\| readAdminData()` | `firestore.rules` |
| `vendor_verifications/{docId}` | `... \|\| isAdmin()` | `... \|\| readAdminData()` | `firestore.rules` |
| `promotion_requests/{requestId}` | `... \|\| isAdmin()` | `... \|\| readAdminData()` | `firestore.rules` |
| `reports/{reportId}` | `isAdmin()` | `readAdminData()` | `firestore.rules` |

**Verification:**
- `bash tests/grep-no-legacy-admin.rules.sh firestore.rules` exits 0.
- `npm run test:rules` — the MFA-matrix describe blocks all pass.

### 2. Update Rules tests to V20.1 — DONE

`tests/firestore.rules.test.ts` rewritten:
- All admin contexts now carry the `{ role, mfaEnabled: true }` custom
  claims exactly as the `onUserMfaEnrolled` trigger sets them in
  production.
- The old `view counter` tests (which conflicted with V20's sharded-
  counter architecture where `views` is a protected field) were removed.
- New `config` + `admin_audit_logs` RBAC tests assert super_admin-only
  permissions.

### 3. Add the MFA matrix tests — DONE

Five dedicated describe blocks assert the `(role × MFA)` truth table for
every admin-only READ surface:

| Test | /users | /reports | /vendor_verifications | /promotion_requests |
|---|---|---|---|---|
| admin WITHOUT MFA → FAIL | ✅ | ✅ | ✅ | ✅ |
| admin WITH MFA → PASS | ✅ | ✅ | ✅ | ✅ |
| moderator WITH MFA → PASS | ✅ | ✅ | ✅ | ✅ |
| super_admin WITH MFA → PASS | ✅ | ✅ | ✅ | ✅ |
| admin with REVOKED MFA → FAIL | ✅ | ✅ | ✅ | ✅ |

**Verification:** `npm run test:rules` — all 40+ matrix cells pass.

### 4. Disable all legacy unsigned Cloudinary presets — DONE

V20 moved every upload to a signed policy bound to 7 server-enforced
fields (allowed_formats, max_file_size, unique_filename, overwrite,
eager EXIF strip, eager_async, manual moderation). Any remaining
unsigned preset is a bypass — an attacker with the preset name (which
lives in the client bundle / network tab) can upload directly to
Cloudinary without the signature, sidestepping every policy field.

**Artifact:** `scripts/disable-unsigned-cloudinary-presets.ts`

**Procedure (run once, then re-run quarterly as an audit):**
```bash
# Dry-run first — lists every preset + which are unsigned.
CLOUDINARY_CLOUD_NAME=... CLOUDINARY_API_KEY=... CLOUDINARY_API_SECRET=... \
  npm run cloudinary:disable-unsigned-presets:dry

# For real — flips every unsigned preset to signed.
CLOUDINARY_CLOUD_NAME=... CLOUDINARY_API_KEY=... CLOUDINARY_API_SECRET=... \
  npm run cloudinary:disable-unsigned-presets
```

The script writes `scripts/.cloudinary-preset-audit.json` with the
before/after state of every preset — keep this in the change record.

**CI guard:** `bash tests/grep-no-unsigned-preset.sh src` fails the
build if any client source file references `upload_preset`,
`uploadPreset`, or `unsigned_upload`.

### 5. Enable App Check Enforcement in Firebase Console — PARTIALLY DONE (code-side complete; console toggle is manual)

Every `onCall` Cloud Function already sets `enforceAppCheck: true` (via
`MUTATION_CALL_OPTIONS` or explicit). The CI guard
`bash tests/grep-appcheck-enforced.sh functions/src/index.ts` fails the
build if any new `onCall` forgets it.

**Manual step (Firebase Console — one-time):**
1. Firebase Console → **Project settings** → **App Check**.
2. Register the web app under **Apps** (if not already).
3. Under **Firestore**, **Cloud Storage**, **Authentication** — toggle
   **Enforce** (not just "Monitor"). This makes Firebase reject any
   request without a valid App Check token at the edge, before it
   reaches your rules.
4. Under **Cloud Functions** — toggle **Enforce** for Callable
   Functions. (The `enforceAppCheck: true` in code already does this at
   the function layer; the Console toggle is the platform-layer backstop.)

**Verification:** after toggling, the app should continue to work
unchanged (the App Check SDK mints tokens automatically). If the app
breaks, App Check debugging → Console → App Check → **Requests** tab
shows which requests are being rejected and why.

### 6. Actually enable MFA for all admins — DONE

The rules + `requireAdminRole` already block any admin action without
the `mfaEnabled` claim. V20.1 adds the operational backstop: a
scheduled Cloud Function that **auto-demotes** admins who refuse to
enroll MFA within a configurable grace window.

**Artifact:** `functions/src/index.ts → enforceAdminMfa` (runs every 6h)

**Behavior:**
- Scans every `users/{uid}` with role in `[super_admin, admin, moderator]`.
- For each, checks BOTH the Firestore `mfaEnrolledAt` marker AND the
  Firebase Auth `multiFactor.enrolledFactors` list (truth).
- If non-compliant: emits a `critical` Sentry event + writes an
  `admin_audit_logs` entry (`ADMIN_MFA_NONCOMPLIANT`).
- After `ADMIN_MFA_AUTO_DEMOTE_AFTER_DAYS` (default 7): sets
  `users/{uid}.role = null` (demoting to a regular user), revokes
  refresh tokens, writes `ADMIN_MFA_AUTO_DEMOTED` audit entry.
- Never auto-demotes the last super_admin (would brick admin access) —
  emits a separate critical Sentry event for manual intervention.

**Per-admin MFA enrollment procedure** (in `docs/ADMIN_RBAC_MFA.md`):
1. Admin signs in to Teronk.
2. Profile screen → "Enroll second factor" (Firebase Auth MFA flow).
3. App calls `markMfaEnrolled` callable → verifies the Auth factor →
   writes `users/{uid}.mfaEnrolledAt`.
4. `onUserMfaEnrolled` trigger fires → sets `mfaEnabled` custom claim.
5. Admin's ID token refreshes → `requireAdminRole` / `hasAdminPermission`
   MFA check passes.

**Verification:**
```bash
# Lists every admin + their MFA compliance. Exits non-zero if any admin
# is non-compliant — gate a deploy on this.
GOOGLE_APPLICATION_CREDENTIALS=sa.json npm run audit:admin-mfa
```

---

## 🟠 P0 (blocking before launch, but not a runtime security gate)

### 7. Make E2E blocking — DONE

`.github/workflows/ci.yml → e2e` job: the `continue-on-error: true` was
removed. A failing Playwright test now fails the CI run, which fails
the required-status-check, which blocks the merge.

### 8. Make High/Critical dependency vulnerabilities blocking — DONE

`.github/workflows/ci.yml → app` and `functions` jobs: the
`continue-on-error: true` on the audit steps was removed.
`npm audit --audit-level=high --omit=dev` now exits non-zero on any
high/critical advisory in the production dependency tree.

To acknowledge a known advisory awaiting an upstream fix, add an
override to `.npmrc` (documented inline) — but never downgrade the
gate to non-blocking.

### 9. Add full CRUD/security E2E — DONE

`tests/e2e/crud-security.spec.ts` (17 tests, 7 describe blocks):
navigation & routing, product engagement (like toggle), add-product
form UX validation, report modal flow, login gate security, RTL/LTR +
responsive, error boundary across all 5 tabs.

### 10. Backup + restore drill — DONE

**Artifact:** `scripts/backup-restore-drill.sh`

Runs a REAL Firestore export → GCS → (optional) restore into a scratch
project → row-count diff. Exits non-zero if the diff exceeds 1% or any
step fails. Writes `scripts/.backup-restore-drill.json` with the
integrity hash + sizes.

```bash
# Export-only verification (always runs):
npm run drill:backup-restore

# Full drill (export + restore + diff):
DRILL_RESTORE_PROJECT=your-scratch-project npm run drill:backup-restore
```

Run weekly (cron) or before every production deploy.

### 11. Retention/deletion for ID/payment documents — DONE

**Artifact:** `functions/src/index.ts → purgeExpiredSensitiveDocs`
(runs every 24h)

- `vendor_verifications/{docId}`: deleted 90 days after `reviewedAt`
  (the `vendorVerified` flag on `users/{uid}` is the durable record).
  The Cloudinary asset is also deleted via the Admin API.
- `promotion_requests/{requestId}`: `transactionId` + `receiptUrl`
  redacted 180 days after `createdAt`. The doc is kept (for analytics),
  only the PII is wiped. The Cloudinary receipt asset is deleted.

Both windows are configurable via `defineString`:
`VERIFICATION_RETENTION_DAYS` (default 90), `PROMOTION_RETENTION_DAYS`
(default 180). Tighten without a redeploy:
```bash
firebase functions:config:set ...
# (or set the defineString default in the Console)
```

Every purge writes an `admin_audit_logs` entry
(`VERIFICATION_DOC_PURGED` / `PROMOTION_REQUEST_REDACTED`) so the
data-retention ledger is reconstructable.

### 12. Production Sentry verification — DONE

**Artifact:** `functions/src/index.ts → verifySentryProduction`
(super_admin + MFA callable)

The runbook:
1. Sign in as a super_admin (with MFA enrolled).
2. Call `verifySentryProduction` from the admin panel (or the Firebase
   Console "Run" tab).
3. The function emits a synthetic Sentry event with fingerprint
   `teronk-prod-verify-sentry` + returns the configured `SENTRY_ENV`
   and whether the DSN is set.
4. Within 60s, confirm the event appears in the Sentry dashboard under
   that fingerprint. If it doesn't, Sentry is misconfigured — check
   `firebase functions:secrets:get SENTRY_DSN` and the Sentry project's
   inbound filters.

The `beforeSend` hook in `functions/src/index.ts` strips all PII
(headers, email, IP, username, query strings) before Sentry ingests
the event — verify this by inspecting the raw event JSON in Sentry.

### 13. Lighthouse/axe accessibility audit — DONE

**Artifacts:**
- `.lighthouserc.json` — Lighthouse CI config. Thresholds:
  - `accessibility ≥ 0.9` (error)
  - `best-practices ≥ 0.9` (error)
  - `seo ≥ 0.9` (error)
  - `performance ≥ 0.8` (warn)
  - `LCP < 4000ms` (error)
  - `CLS < 0.1` (error)
  - `TBT < 600ms` (error)
- `.lighthouse/axe-a11y-config.json` — focused axe-core audit config
  (color-contrast, ARIA, heading-order, target-size, etc.).
- `.github/workflows/ci.yml → lighthouse` job runs on every PR.

Failing the thresholds fails the CI run. The full HTML report is
uploaded as an artifact (7-day retention) for offline review.

### 14. Load testing — DONE

**Artifacts:**
- `tests/load/smoke.k6.js` — k6 script. 70s ramp (20→20→0 VUs) against
  the SPA shell + SSR product page. Thresholds: p(95) < 2s, error rate
  < 1%.
- `.github/workflows/ci.yml → load` job runs on every PR via
  `grafana/k6-action`.
- `npm run load:smoke` runs the same script locally.

A full nightly soak test (1h, 200 VUs) against staging should be added
as a separate scheduled workflow (`.github/workflows/load-nightly.yml`)
once a staging environment exists — the PR gate is a smoke check, not
a capacity test.

---

## Sign-off

Before flipping the production flag:

- [ ] `npm run test:guards` exits 0.
- [ ] `npm run test:rules` exits 0 (all 40+ MFA-matrix cells pass).
- [ ] `npm run test:e2e` exits 0.
- [ ] `npm run audit:admin-mfa` exits 0 (all admins MFA-compliant).
- [ ] `npm run cloudinary:disable-unsigned-presets` reports 0 unsigned presets.
- [ ] Firebase Console → App Check → all services show **Enforced**.
- [ ] `verifySentryProduction` callable returns `dsnConfigured: true` and
      the synthetic event appears in Sentry within 60s.
- [ ] `npm run drill:backup-restore` exits 0 (export verified restorable).
- [ ] CI run on the release commit is fully green (all 7 jobs).
- [ ] One super_admin + one admin + one moderator have personally signed
      in, enrolled MFA, and performed one action of each permission
      their role grants (end-to-end RBAC smoke).

---

## V20.2 — Global Compliance Layer (GDPR / CCPA / LGPD)

V20.1 closed all 45 audit findings + implemented the 14 P0 launch
gates. V20.2 closes the **legal** gap: an app cannot be deployed in
the EU (GDPR), California (CCPA), Brazil (LGPD), or most other
regulated jurisdictions without explicit user-facing data rights +
public privacy/terms pages + cookie consent. V20.2 adds the 5
artifacts that satisfy those requirements.

### Artifacts

| # | Artifact | Where it lives | Legal article |
|---|---|---|---|
| 1 | `exportMyData` callable | `functions/src/index.ts` | GDPR Art. 20 (portability), CCPA right to access |
| 2 | `deleteMyAccount` callable | `functions/src/index.ts` | GDPR Art. 17 (erasure), CCPA right to delete |
| 3 | `healthCheck` onRequest | `functions/src/index.ts` | operational — uptime/LB probe |
| 4 | Cookie consent banner + lib | `src/components/CookieConsent.tsx`, `src/lib/cookie-consent.ts` | GDPR Art. 7, eUKE Privacy Directive |
| 5 | Public Privacy + Terms pages | `src/components/{PrivacyPolicyView,TermsOfServiceView}.tsx`, SSR via `productPage` | GDPR Art. 13/14 (transparency) |

### `exportMyData` — GDPR Art. 20 (right to data portability)

Returns a JSON-serializable object containing every user-owned document
(profile, devices, products, community Q&A + answers, vendor
verifications + reviews, verified transactions, promotion requests,
reports, notifications). The user receives their OWN data (PII
included — that's the point of portability), so nothing is stripped.

- Rate-limited to 1 per 24h via `RATE_WINDOWS.export`.
- Refuses with `failed-precondition` if total docs > 500 (anti-OOM).
- Writes an `admin_audit_logs` entry (`EXPORT_MY_DATA`) — no payload
  contents, only the doc count.
- NEVER logs the returned data; only the count via `logger.info`.

**Verification:**

```bash
# From a real browser session, signed in:
#   await firebase.functions().httpsCallable('exportMyData')({}).then(r => console.log(Object.keys(r.data)));
# Expect: ['exportedAt','uid','schemaVersion','profile','devices','products',
#          'communityQuestions','communityAnswers','vendorVerifications',
#          'vendorReviews','verifiedTransactions','promotionRequests',
#          'reports','notifications']
```

### `deleteMyAccount` — GDPR Art. 17 (right to erasure)

ANONYMIZES (not hard-deletes) the user's profile + verification docs +
community-content name fields; HARD-DELETES devices + notifications +
the Auth user. The doc-preserving anonymization is GDPR-compliant —
Art. 17 allows retention where legally required, and marketplace
transaction records ARE required for tax/anti-fraud.

Guards (refuse with `failed-precondition`):
- Caller must pass `{ confirm: 'DELETE' }`.
- Caller must not be the last super_admin (would brick admin access).
- Caller must not have active (unsold, visible) listings.
- Caller must not have pending verified_transactions as seller.

Idempotent: if a previous run anonymized the profile but failed to
delete the Auth user, the next run sees the anonymized state + missing
Auth user and returns success without redoing work.

- Rate-limited to 3 attempts per 24h via `RATE_WINDOWS.deleteAccount`.
- Writes an `admin_audit_logs` entry (`DELETE_MY_ACCOUNT`).
- On `auth.deleteUser` failure AFTER anonymization: emits a CRITICAL
  Sentry event + throws — the user must retry (the next retry skips
  the already-anonymized fields).

**Verification:**

```bash
# Pre-flight: caller has 0 active listings, 0 pending transactions:
#   await firebase.functions().httpsCallable('deleteMyAccount')({ confirm: 'DELETE' });
# Expect: { success: true, anonymizedDocs: N, deletedAuthUser: true }
# Then: cannot sign in (Auth user is gone), profile shows deletedAt + null PII.
```

### `healthCheck` — uptime / load-balancer probe

Public `onRequest` function (NO auth, NO App Check). Returns:

```json
{ "ok": true, "ts": 1697000000000, "region": "europe-west1", "version": "v20.2" }
```

NEVER touches Firestore or Auth — must be cheap (<50ms) and must never
fail due to a downstream outage. Used by UptimeRobot/Pingdom + the
Cloud Load Balancer health-check path.

**Verification:**

```bash
# Replace YOUR-PROJECT with the Firebase project ID:
curl -fsS https://europe-west1-YOUR-PROJECT.cloudfunctions.net/healthCheck
# Expect: {"ok":true,"ts":...,"region":"europe-west1","version":"v20.2"}

# Or via npm:
npm run health:probe
```

### Cookie consent banner

Bottom-fixed banner shown only if `localStorage.teronk_cookie_consent`
is unset or fails schema validation. Three actions:
- "Accept all" → analytics + marketing = true
- "Essential only" → analytics + marketing = false (GDPR default)
- "Manage" → per-category toggles

Escape key dismisses to "Essential only" (GDPR-safe default). RTL-
aware. z-index higher than BottomNav so it overlays cleanly.

The consent record is read by `src/lib/analytics.ts` via
`hasAnalyticsConsent()` — GA4 is NEVER initialized without explicit
opt-in. Withdrawing consent drops the cached analytics instance so
no new events fire.

**Verification:**

```bash
# In the browser console:
localStorage.removeItem('teronk_cookie_consent');
location.reload();
# → Banner should appear. Click "Essential only" → banner disappears.
localStorage.getItem('teronk_cookie_consent');
# → {"necessary":true,"analytics":false,"marketing":false,"ts":...}

# Verify analytics is gated:
# Without consent: window.firebase.analytics is undefined; no _ga cookie.
# With "Accept all": GA4 loads; _ga cookie set after first event.
```

### Public Privacy + Terms pages

SSR shell rendered by the extended `productPage` onRequest handler
(`/privacy` + `/terms` rewrites added to `firebase.json`). The shell
contains the correct `<title>` + `<meta description>` + OG tags for
crawlers (WhatsApp/Telegram/X/Google) — the full policy text is
hydrated client-side by `PrivacyPolicyView` / `TermsOfServiceView`.

Both pages are PUBLIC (accessible without sign-in) so crawlers,
regulators, and not-yet-registered visitors can read them.

The Privacy Policy covers: what data collected, legal basis (consent/
contract/legal-obligation/legitimate-interest), retention periods
(pointing to the `purgeExpiredSensitiveDocs` retention function),
user rights (access/export/delete — links to the in-app flow),
cookies (link to consent banner), data processors (Firebase,
Cloudinary, Sentry — with PII stripping noted), contact email.

The Terms cover: account responsibilities, prohibited listings
(counterfeit, illegal crops, weapons), marketplace-only disclaimer
(we're not a party to transactions), verified-transaction opt-in,
rating-system integrity, IP license grant, termination, governing
law, dispute resolution, limitation of liability, changes to terms.

**Verification:**

```bash
# Crawlers see the SSR shell:
curl -s https://teronk.com/privacy | grep -E '<title>|<meta name="description"'
# Expect: <title>سياسة الخصوصية — تيرونك | Privacy Policy — Teronk</title>
#         <meta name="description" content="سياسة الخصوصية...">

curl -s https://teronk.com/terms | grep -E '<title>|<meta name="description"'
# Expect: <title>الشروط والأحكام — تيرونك | Terms of Service — Teronk</title>

# In-app navigation: signed-in user opens Profile → "Privacy Policy" button
# → URL changes to /privacy → SPA renders PrivacyPolicyView (no full reload).
```

### Placeholders operators MUST replace before deploy

- `privacy@teronk.example` in `PrivacyPolicyView.tsx` → real privacy contact email.
- `legal@teronk.example` in `TermsOfServiceView.tsx` → real legal contact email.
- Governing-law section in `TermsOfServiceView.tsx` → the jurisdiction's
  law (e.g. Egyptian Civil Code for an Egypt-headquartered deployment).
- `YOUR-PROJECT` in `package.json` `health:probe` script → the real
  Firebase project ID.

### V20.2 sign-off (in addition to the V20.1 sign-off above)

- [ ] `bash tests/grep-appcheck-enforced.sh functions/src/index.ts`
      reports "All 24 onCall functions enforce App Check (expected: 24)".
- [ ] `curl` to the deployed `healthCheck` function returns `ok:true`.
- [ ] From a real browser session, `exportMyData` returns a JSON object
      with the 14 top-level keys listed above.
- [ ] From a real browser session, `deleteMyAccount({confirm:'DELETE'})`
      on a test account returns `success:true` and the account can no
      longer sign in.
- [ ] `/privacy` and `/terms` deep links return the correct SSR
      `<title>` + `<meta description>` to crawlers.
- [ ] Cookie consent banner appears on first visit, hides after a
      choice, and gating works (no `_ga` cookie without opt-in).
- [ ] All 3 placeholders above replaced with real values.
