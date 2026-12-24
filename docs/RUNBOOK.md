# Runbook

> Operational runbook for the Teronk Firebase marketplace. Common
> incidents, diagnostic steps, resolution steps, on-call contacts, an
> escalation matrix, and a postmortem template.

## On-call rotation

- **Primary on-call:** the engineer carrying the pager (PagerDuty /
  Opsgenie). First responder for any SEV-1/SEV-2.
- **Secondary on-call:** the engineer backing up the primary. Paged if
  the primary doesn't acknowledge within 15 minutes.
- **Engineering manager:** paged if both on-call engineers are
  unreachable for 30 minutes.
- **Rotation:** weekly handoff (Monday 10:00 UTC). The outgoing on-call
  updates the "what to watch for" section below before handoff.

> Replace the placeholder contact emails below with the actual rotation
> schedule before production launch.

## Common incidents

### 1. Admin locked out (can't sign in, or MFA lost)

**Symptoms:**
- An admin reports they can't sign in (email + password + MFA).
- Or: they can sign in but every admin-gated callable fails with
  `permission-denied` "يجب تفعيل المصادقة الثنائية (MFA)".

**Diagnostic steps:**
1. Confirm the admin's `users/{uid}.role` is still set (`super_admin` /
   `admin` / `moderator`). If a super_admin demoted them by accident,
   restore the role via the Firebase Console → Firestore → users →
   edit the doc.
2. Check the admin's custom claims:
   ```bash
   firebase auth:print-users | grep <admin-email>
   # Or via the Admin SDK:
   node -e "const admin = require('firebase-admin'); admin.initializeApp();
     admin.auth().getUser('<uid>').then(u => console.log(u.customClaims));"
   ```
   The claims should include `{ role: '<role>', mfaEnabled: true }`.
3. If `mfaEnabled: false` (or missing) in the claim but the admin HAS
   enrolled a factor:
   - The `onUserMfaEnrolled` trigger sets the claim on enrollment, but
     a Cloud Function deploy can drop the trigger if the deploy fails
     mid-way. Check Firebase Console → Functions → Triggers →
     `onUserMfaEnrolled` is present.
   - As a workaround, the admin can call `markMfaEnrolled` (the
     callable fallback that sets the claim directly).
4. If the admin genuinely lost their MFA factor (e.g. phone reset):
   - Firebase Console → Authentication → Users → click the admin →
     "Manage MFA" → delete the enrolled factor.
   - The admin re-enrolls MFA on next sign-in.
   - This is a sensitive operation — verify the admin's identity via
     an out-of-band channel (phone call, video chat) before deleting
     the factor.

**Resolution steps:**
1. If the role was demoted: restore via Firestore Console.
2. If the claim is stale: have the admin call `markMfaEnrolled`.
3. If the trigger is missing: redeploy the functions
   (`firebase deploy --only functions`).
4. If the factor was lost: delete it via Auth Console + have the admin
   re-enroll.

**Post-incident:**
- File a ticket to investigate why the trigger didn't fire (if applicable).
- Add the admin's uid to the incident timeline.

### 2. App Check breaking (every callable returns unauthenticated)

**Symptoms:**
- All users see "unauthenticated" errors on every callable action.
- The error appears immediately (no network round-trip delay).

**Diagnostic steps:**
1. Check the Firebase Console → App Check → "API requests" dashboard.
   Is enforcement ON for Cloud Functions? If you accidentally toggled
   it OFF, every callable silently accepts requests without a token —
   that's the OPPOSITE problem (callable would work, but the security
   boundary is gone). Re-enable enforcement.
2. Check the reCAPTCHA site key (`VITE_RECAPTCHA_SITE_KEY`) is still
   valid + registered to your production domain. reCAPTCHA keys can be
   revoked by Google if they violate the terms of service.
3. Check the App Check debug-token configuration in dev. If a debug
   token leaked to production (e.g. accidentally committed to the
   bundle), revoke it in the Console.
4. Check the App Check registration in `src/lib/firebase.ts`. The
   `ReCaptchaEnterpriseProvider` initialization can fail silently if the
   site key is missing — check the browser console for the error.

**Resolution steps:**
1. If enforcement was toggled off: re-enable in Console. No code change
   needed.
2. If the reCAPTCHA key is invalid: generate a new key in the
   reCAPTCHA Console, update `VITE_RECAPTCHA_SITE_KEY`, rebuild +
   redeploy.
3. If a debug token leaked: revoke it in Firebase Console → App Check
   → Manage debug tokens. New dev builds will log a new debug token to
   the console; add THAT one instead.

**Post-incident:**
- File a ticket to add a CI check that asserts the production bundle
  doesn't include `FIREBASE_APPCHECK_DEBUG_TOKEN = true`.

### 3. Cloudinary quota exceeded

**Symptoms:**
- New product creation fails with `invalid-argument` on the image
  upload step (the upload itself, not the `createProduct` callable).
- The Cloudinary dashboard shows "credits exhausted" or "monthly
  transformation quota exceeded".

**Diagnostic steps:**
1. Check the Cloudinary dashboard (https://cloudinary.com/console) for
   the current month's usage.
2. Check the Cloudinary status page (https://status.cloudinary.com)
   for an ongoing incident.
3. If the quota is exceeded: identify the cause. Common culprits:
   - A user is uploading many large videos (each video counts against
     the storage quota + the transformation quota for thumbnails).
   - A user is re-uploading the same image repeatedly (the
     `cleanupOrphanAssets` sweep reaps orphans but not in real-time).
   - A bot is enumerating the `createCloudinaryUploadSignature`
     callable (the rate limit is 40/day per user; a botnet with many
     accounts could exceed the global quota).

**Resolution steps:**
1. Short-term: upgrade the Cloudinary plan in the Console. The new
   quota takes effect immediately.
2. If a single user is the cause: ban the user via `ban_user` (admin
   callable). Their existing uploads remain in Cloudinary; the
   `cleanupOrphanAssets` sweep reaps them once the products are hidden.
3. If a bot is the cause: tighten the `mediaUpload` rate limit in
   `RATE_WINDOWS` (currently 40/day; consider 20/day).

**Post-incident:**
- Add a Cloudinary quota alert (Cloudinary Console → Settings →
  Notifications → "Notify me when monthly usage reaches 80%").
- Consider implementing per-user storage caps in a future enhancement.

### 4. Sentry silent (no events being received)

**Symptoms:**
- The Sentry dashboard shows zero new events for >1 hour during
  business hours.
- Or: `verifySentryProduction` (super_admin callable) returns
  `{ ok: true, eventId: '...' }` but the event never appears in
  Sentry.

**Diagnostic steps:**
1. Run `verifySentryProduction` from the admin panel. The synthetic
   event should appear in Sentry within 60 seconds.
2. If it doesn't: check the function logs for the
   `verifySentryProduction` invocation. The function logs the
   `eventId` — search Sentry for that id.
3. If Sentry's API is reachable but the event isn't there: check
   the Sentry project's inbound filters (some projects drop events
   from certain IPs / browsers / release versions).
4. Check the Sentry status page (https://status.sentry.io).
5. Check the CSP `report-uri` / `report-to` endpoints — if CSP
   violations are being reported to a dead URL, the browser console
   will show network errors.

**Resolution steps:**
1. If the Sentry DSN is wrong: update `VITE_SENTRY_DSN` + the server-
   side Sentry init in `functions/src/index.ts`. Redeploy.
2. If the Sentry org/project is paused: resume it in the Sentry
   Console.
3. If a filter is dropping events: whitelist the dropped
   IP/browser/release in the Sentry project settings.
4. If Sentry itself is down: wait for recovery; queue events locally
   (the Sentry SDK buffers up to ~30 events while offline).

**Post-incident:**
- Add a synthetic-event check to the periodic monitoring (every 1
  hour, run `verifySentryProduction` + assert the event arrived via
  the Sentry API).

### 5. Firestore query slow / `FAILED_PRECONDITION`

**Symptoms:**
- A marketplace query takes >5 seconds to load.
- Or: the browser console shows `FAILED_PRECONDITION` errors.

**Diagnostic steps:**
1. Identify the query. The error message usually names the missing
   index: "The query requires an index. You can create it here:
   https://console.firebase.google.com/...".
2. Check `firestore.indexes.json` — is the index declared? If yes,
   check Firebase Console → Firestore → Indexes — is it built?
   Building can take 5-10 minutes for a new composite.
3. If the query is new (added in a recent deploy): the index may not
   have been deployed. Run
   `firebase deploy --only firestore:indexes`.
4. If the index is built but the query is still slow: check the
   Firestore Console → Queries → "Active queries" for the offending
   query. Look at the number of documents scanned — a query that
   scans 10000 docs to return 20 is missing an index or has a bad
   filter order.

**Resolution steps:**
1. Add the missing composite index to `firestore.indexes.json` +
   redeploy.
2. For an urgent fix (can't wait 10 min for the index to build):
   rewrite the query client-side to use an existing index, even if
   it's less efficient (e.g. fetch 100 docs + filter in memory).
3. For a query that's fundamentally expensive (e.g. full-text search
   on product titles): consider moving that query to a dedicated
   search backend (Algolia, Elastic App Search). Firestore isn't
   designed for full-text search.

### 6. Firebase Auth outage

**Symptoms:**
- New sign-ins fail with "auth/internal-error" or
  "auth/network-request-failed".
- Existing sessions continue to work (ID tokens are valid for 1 hour).

**Diagnostic steps:**
1. Check https://status.firebase.google.com — is there an active
   incident for "Authentication"?
2. Try signing in yourself. If it fails, the outage is real.
3. Check the Firebase Console → Authentication → "User activity"
   dashboard — a sudden drop in sign-in events confirms the outage.

**Resolution steps:**
1. Set `maintenance_mode: true` in Remote Config. The app shows an
   in-app banner: "We're experiencing authentication issues. Some
   features may be unavailable."
2. Communicate to users via the status page (if you have one) or
   social media.
3. Wait for Firebase to recover. There's no app-side mitigation
   possible.
4. After recovery: set `maintenance_mode: false`.

### 7. Search outage (Algolia down or returning errors) — V23-BACKEND

**Symptoms:**
- Search queries return zero results for known-good queries (e.g.
  searching "tomato" returns nothing despite tomato products existing).
- The frontend reports a "search temporarily unavailable" error.
- The function logs show `searchProducts: Algolia query failed,
  falling back to Firestore` warnings (a 5xx from Algolia triggers
  the automatic fallback).

**Diagnostic steps:**
1. Check the Algolia status page (https://status.algolia.com).
2. Run the health check script:
   ```bash
   ALGOLIA_APPLICATION_ID=xxx ALGOLIA_API_KEY=xxx ALGOLIA_INDEX_NAME=products \
     bash scripts/health-check.sh
   ```
   The `algolia` check will report fail if the API is unreachable.
3. Check the Algolia Dashboard → your index → "Search" tab — try a
   test query. If it returns 0 results for "tomato", the index is
   empty (someone deleted it) — see "Algolia index rebuild" in
   docs/DISASTER_RECOVERY.md.

**Resolution steps:**
1. **Automatic fallback is already active.** When Algolia fails,
   `searchProducts` automatically falls back to the Firestore native
   query backend (returns `source: 'firestore'` instead of
   `source: 'algolia'`). Users still get search results, just slower
   (Firestore prefix matching is less efficient than Algolia's
   typo-tolerant full-text search).
2. If the outage is sustained (>1h), consider running the backfill
   script after Algolia recovers (to re-index any products created
   during the outage that Algolia missed).
3. If Algolia is permanently lost (account cancelled, index deleted):
   - The Firestore fallback continues to work indefinitely.
   - Run the backfill script (see docs/DISASTER_RECOVERY.md) once a
     new Algolia index is provisioned.

**Post-incident:**
- File a ticket to add Algolia latency monitoring to the health
  check (the current check only tests reachability, not query
  latency).

### 8. Geo search empty results — V23-BACKEND

**Symptoms:**
- `geoSearchProducts` returns `[]` for a query at a known location
  (e.g. Cairo city center, radius 50km) despite products existing
  there.

**Diagnostic steps:**
1. **Check the `geohash` field is populated.** Run a Firestore query:
   ```bash
   firebase firestore:collection products --where "geohash,!null" --limit 5
   ```
   If the query returns 0 docs, NO products have a geohash → run the
   backfill (see docs/DISASTER_RECOVERY.md "Geohash field backfill").
2. **Check the geohash prefix is correct.** For (lat=30.0444,
   lng=31.2357) + radius 50km, the precision should be 3 (cell width
   ~156km ≥ 100km). Compute the expected prefix:
   ```bash
   firebase functions:shell
   > encodeGeohash(30.0444, 31.2357, 3)  # → 'stq'
   ```
   Then query Firestore:
   ```bash
   firebase firestore:collection products --where "geohash,>=,stq" \
     --where "geohash,<=,stq\uffff" --limit 5
   ```
   If this returns 0 docs, no products in that geohash cell — the
   location filter is correctly excluding them, but the user expects
   results → the products don't have locations set (correctable via
   the backfill OR by the sellers editing their listings to add a
   location).
3. **Check the composite index exists.** Firebase Console → Firestore
   → Indexes → Composite → search for `(moderationStatus ASC,
   geohash ASC)`. If it's missing or still building, the query fails
   with `FAILED_PRECONDITION` — the function returns 500.

**Resolution steps:**
1. If `geohash` is missing on products → run the backfill script.
2. If the index is missing → `firebase deploy --only firestore:indexes`
   + wait 5-10min for the build.
3. If products don't have `location` set → there's no fix from the
   backend. Encourage sellers to set a location (UI prompt in the
   AddProductView).

### 9. Test-data cleanup procedure — V23-BACKEND

The `cleanupTestDataRemote` super_admin-only onCall wipes all
products + users whose title/displayName/email starts with a prefix
(default `E2E-STAGING-`). Use this between staging E2E test runs
to start fresh.

**When to run:**
- After every staging E2E suite run (the staging-* spec files
  create test products + users with the `E2E-STAGING-` prefix).
- Before a manual QA session on staging (so QA starts with a clean
  slate).
- Never on production (the super_admin should NOT run this against
  prod — the prefix match would still work but the test data
  shouldn't exist on prod in the first place).

**How to run:**
1. Sign in as a super_admin (MFA enrolled).
2. From the admin panel (V23-FRONTEND will add a "Cleanup Test Data"
   button — until then, call the onCall directly):
   ```bash
   firebase functions:shell
   > cleanupTestDataRemote({ prefix: 'E2E-STAGING-' })
   ```
3. Review the response:
   ```json
   {
     "deletedProducts": 12,
     "deletedUsers": 5,
     "deletedComments": 47,
     "deletedQuestions": 8,
     "errors": []
   }
   ```
4. If `errors` is non-empty, investigate each one. Common causes:
   - A product's subcollection delete failed (Cloudinary API error,
     Firestore contention). Re-run the cleanup — the next run skips
     already-deleted docs.
   - A user's Auth delete failed (the Auth user was already deleted
     in a previous run, but the Firestore doc wasn't). Re-run.

**What gets deleted:**
- `products` where `title` startsWith prefix → + their `comments` +
  `questions` subcollections (batched, 500-doc chunks) + their
  Algolia index entries (if configured).
- Auth users where `displayName` or `email` startsWith prefix → +
  their `users/{uid}` + `rate_limits/{uid}` +
  `notification_preferences/{uid}` Firestore docs.

**What does NOT get deleted:**
- `payment_transactions` (Stripe ledger is retained for accounting
  — a test payment should be refunded via Stripe Dashboard, not
  deleted from the ledger).
- `admin_audit_logs` (the audit trail is immutable; the cleanup
  action itself is logged).
- `vendor_verifications` (the test users shouldn't have submitted
  real verification; if they did, the retention sweep will purge
  them after 90 days).

### 10. Rate-limit reset procedure — V23-BACKEND

The `resetRateLimitsRemote` admin-only onCall deletes a single
`rate_limits/{uid}` doc. Use this when a legitimate user is locked
out by the rate limiter (e.g. a bot attacked their account, triggering
the per-user rate limit; or a staging test run left the counter
exhausted).

**When to run:**
- A user reports "I keep getting 'resource-exhausted' errors" + the
  support team confirms it's not abuse.
- Between staging E2E test runs (so the next run isn't rate-limited
  by the previous run's count).

**How to run:**
1. Sign in as an admin (moderator/admin/super_admin — all have the
   `delete_product` permission, which gates this onCall).
2. From the admin panel (V23-FRONTEND will add a "Reset Rate Limits"
   input — until then, call the onCall directly):
   ```bash
   firebase functions:shell
   > resetRateLimitsRemote({ uid: 'TARGET_UID' })
   ```
3. The response is `{ ok: true }`. The user's next call won't be
   rate-limited (the counter is gone; the next call creates a fresh
   counter starting at 0).

**Audit trail:**
- The action is logged to `admin_audit_logs` with `action:
  'ADMIN_RESET_RATE_LIMITS'`, `targetType: 'rate_limits'`,
  `targetId: <uid>`. Misuse is tamper-evident.

### 11. Promotion-request lookup procedure — V23-BACKEND

The `getPromotionRequestByIdRemote` admin-only onCall reads a single
`promotion_requests/{id}` doc + returns the raw data. Use this to
investigate a payment dispute (the user paid but the promotion didn't
activate) or to verify a staging test's promotion status.

**When to run:**
- A user reports "I paid for a promotion but my ad isn't promoted".
- Staging-payments test 2 needs to assert the `promotion_requests`
  doc status='paid' after a successful Stripe test payment.

**How to run:**
1. Sign in as an admin (moderator/admin/super_admin — all have the
   `review_promotion` permission, which gates this onCall).
2. Get the promotion-request id (from the user's Stripe receipt
   email, or from the Firestore Console → promotion_requests).
3. Call the onCall:
   ```bash
   firebase functions:shell
   > getPromotionRequestByIdRemote({ id: 'PROMO_REQUEST_ID' })
   ```
4. Review the response:
   ```json
   {
     "promotionRequest": {
       "id": "abc123",
       "uid": "user-uid",
       "productId": "product-id",
       "packageId": "premium",
       "amount": 500,
       "paymentMethod": "card",
       "transactionId": "stripe_...",
       "status": "awaiting_payment",
       "createdAt": { ... },
       "reviewedBy": null,
       "reviewedAt": null
     }
   }
   ```
5. If `status` is `awaiting_payment` but the user claims they paid:
   - Check Stripe Dashboard → Payments → search by the
     `transactionId`. If Stripe shows the payment succeeded, the
     webhook was dropped — run the Stripe reconciliation procedure
     (see docs/DISASTER_RECOVERY.md).
   - If `status` is `paid` but the product's `isPromoted` field is
     false, the admin `reviewPromotionRequest` onCall wasn't called
     (or failed). Run it manually.
6. If `promotionRequest` is null, the id is wrong OR the doc was
   deleted (the retention sweep purges promotion_requests after 180
   days — see docs/DISASTER_RECOVERY.md).

**Audit trail:**
- The read is logged to `admin_audit_logs` with `action:
  'ADMIN_READ_PROMOTION_REQUEST'`, `targetType:
  'promotion_request'`, `targetId: <id>`. Read access is tamper-
  evident (an investigator can see who looked at which promotion
  request + when).

## Diagnostic commands cheat sheet

```bash
# Firebase Functions logs (last 100 lines, all functions)
firebase functions:log | tail -100

# Firebase Functions logs for a specific function
firebase functions:log --only createProduct | tail -50

# Firestore rules + indexes status
firebase deploy --only firestore:rules,firestore:indexes --dry-run

# Admin MFA compliance audit
npm run audit:admin-mfa

# Cloudinary unsigned-preset audit (dry-run)
npm run cloudinary:disable-unsigned-presets:dry

# Backup + restore drill
DRILL_RESTORE_PROJECT=teronk-scratch npm run drill:backup-restore

# Sentry probe (super_admin + MFA)
# From the admin panel: System Health → "Send Sentry probe"

# App Check enforcement status
# Firebase Console → App Check → API requests

# Firestore index building status
# Firebase Console → Firestore → Indexes → Composite
```

## Escalation matrix

| Trigger | Action | Contact |
|---|---|---|
| SEV-1 declared | Page primary on-call | pagerduty@teronk.example |
| SEV-1 + 15 min no ack | Page secondary on-call | pagerduty-secondary@teronk.example |
| SEV-1 + 30 min no resolution | Page engineering manager | eng-manager@teronk.example |
| SEV-1 + 1 hour no resolution | Escalate to Firebase Support | Priority 1 ticket via Console |
| Data loss confirmed | Notify DPO (GDPR Art. 33) | dpo@teronk.example |
| Security breach confirmed | Notify Security team + legal | security@teronk.example |
| Customer-facing impact > 4h | Notify customer success + post status | cs@teronk.example |
| Cloudinary outage | Check status, file ticket if needed | support@cloudinary.com |
| Sentry outage | Check status, queue events locally | support@sentry.io |

## "What to watch for" (on-call handoff notes)

> The outgoing on-call updates this section before the weekly handoff.
> Replace with the current notes before each rotation.

- (Placeholder) The V21 deploy added the `assets` collection. Watch for
  the `cleanupOrphanAssets` sweep failing — the function logs warn
  if a Cloudinary asset deletion fails (the asset stays in the
  registry as `status: 'active'` and is retried next sweep).
- (Placeholder) The `aiGateway` rate limit (20/day per user) is new.
  Watch for legitimate users hitting it — if reports come in, consider
  raising to 30/day.
- (Placeholder) The moderation pipeline is new. Watch the pending-queue
  depth — if it grows beyond 100, onboarding a new moderator may be
  needed.

## Postmortem template

Within 72 hours of a SEV-1/2 incident, the IC publishes a postmortem
(`docs/postmortems/YYYY-MM-DD-<slug>.md`):

```markdown
# Postmortem: <incident title>

**Date:** YYYY-MM-DD
**Severity:** SEV-1 / SEV-2
**Duration:** Xh Ym
**IC:** <name>
**Responders:** <names>

## Summary
<2-3 sentence summary — what happened, what was the impact>

## Timeline (all times UTC)
- HH:MM — <detection>
- HH:MM — <escalation>
- HH:MM — <first response>
- HH:MM — <mitigation applied>
- HH:MM — <resolved>

## Root cause
<Detailed explanation — not just "X failed", but WHY it failed.>

## Contributing factors
<What made the incident worse or harder to detect?>

## What went well
<What worked as expected?>

## What went poorly
<What didn't work?>

## Action items
- [ ] <action> — owner: <name> — due: <date>
- [ ] <action> — owner: <name> — due: <date>

## Lessons learned
<What should we do differently next time?>
```

Action items are tracked in the issue tracker with the `postmortem`
label. The IC reviews open action items weekly until they're all closed.
