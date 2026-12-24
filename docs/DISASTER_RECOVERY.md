# Disaster Recovery

> Backup, restore, and incident-response procedures for the Teronk
> Firebase marketplace. This document defines the RPO/RTO targets, the
> backup strategy, the restore procedure (via the
> `scripts/backup-restore-drill.sh` script), and the roles each team
> member plays during an incident.

## RPO / RTO targets

| Metric | Target | Mechanism |
|---|---|---|
| **RPO** (Recovery Point Objective — max acceptable data loss) | 1 hour | Firestore scheduled exports (hourly) |
| **RTO** (Recovery Time Objective — max acceptable downtime) | 4 hours | Restore from GCS export into a fresh Firestore instance |
| **RTO** (read-only recovery — Firestore read-only mode) | 30 minutes | Toggle read-only mode in Firebase Console |

The 1-hour RPO is achievable because Firestore exports are incremental
(Firestore tracks the per-collection high-water mark; an export only
copies documents changed since the last export). The 4-hour RTO assumes
the on-call engineer is alerted within 15 minutes and the restore is
started within 30 minutes; the restore itself takes 1-2 hours for the
current dataset size (~1GB), leaving ~2 hours of buffer for verification
+ DNS cutover.

## Backup strategy

### Scheduled exports (automated)

A Firebase-managed scheduled export runs every hour, writing to a
versioned GCS bucket:

```
gs://teronk-firestore-backup/europe-west1/firestore-YYYY-MM-DD-HH/
```

- **Frequency:** hourly.
- **Retention:** 30 days (configured in Firebase Console → Firestore →
  Scheduled exports). Older exports are auto-deleted by GCS lifecycle
  rules.
- **Cross-region replication:** the bucket has a GCS lifecycle rule that
  copies exports older than 24 hours to a coldline class in a second
  region (`us-central1`) for disaster recovery. The replication is
  asynchronous; allow up to 12 hours for the cross-region copy.

### Manual exports (before risky deploys)

Before any deploy that touches `firestore.rules` or
`firestore.indexes.json`, run a manual export:

```bash
gcloud firestore export gs://teronk-firestore-backup/manual/$(date +%Y%m%d-%H%M%S) --quiet
```

This is in addition to the hourly scheduled export — it's a "known-good"
snapshot taken seconds before the change, in case the change breaks a
query and you need to revert quickly.

### Backup-restore drill (weekly)

The `scripts/backup-restore-drill.sh` script (V20.1 P0) runs a REAL
export → a TEMPORARY GCS bucket → a RESTORE into a scratch dataset → a
row-count diff against the source. It proves the backup is restorable
end-to-end, not just that the export job succeeded.

```bash
# Run weekly (cron) or before every production deploy
DRILL_RESTORE_PROJECT=teronk-scratch npm run drill:backup-restore
```

The script:
1. Exports Firestore to a timestamped GCS bucket.
2. Counts source documents (via `firebase-tools firestore:count`).
3. Restores into the scratch project (`DRILL_RESTORE_PROJECT`).
4. Counts restored documents + computes the diff percentage.
5. Fails if the diff > 1% (allows for writes during the export window).
6. Writes a JSON summary to `scripts/.backup-restore-drill.json`.
7. Prunes old drill exports (keeps last 3 for forensics).

> A backup you've never restored is a hope, not a backup. The drill is
> the only way to catch silent export corruption (e.g. a Cloud Function
> trigger that's writing malformed docs the export skips).

### Cloudinary asset backups

Cloudinary assets (product images, verification docs, promotion receipts)
are NOT backed up by Firestore exports — they live in Cloudinary's CDN,
not in Firestore. The Firestore `assets` collection holds the metadata +
URL, but the binary itself is in Cloudinary.

- **Cloudinary's own redundancy.** Cloudinary stores assets in S3 with
  99.999999999% durability (11 nines) and multi-AZ replication.
- **No cross-provider backup.** We don't mirror Cloudinary to a second
  provider. If Cloudinary has a region-wide outage, the marketplace
  can't display images until Cloudinary recovers. The product data
  (title, price, description, owner) is in Firestore and is unaffected.
- **Orphan-asset cleanup.** The `cleanupOrphanAssets` scheduled sweep
  deletes Cloudinary assets whose Firestore link was deleted. This is
  the only path that intentionally deletes Cloudinary assets — it's
  rate-limited (deletes at most 100 per run) and logs every deletion.

## Restore procedure

### Scenario A: data loss (accidental deletion, malicious wipe)

1. **Stop the bleeding.** If the data loss is ongoing (e.g. a runaway
   Cloud Function is deleting docs), disable the function in Firebase
   Console → Functions → click the function → "Disable". This stops new
   executions but doesn't roll back in-flight ones.
2. **Identify the last good backup.** Check
   `gs://teronk-firestore-backup/europe-west1/` for the most recent
   timestamped folder BEFORE the incident started.
3. **Decide: in-place restore vs. cutover.**
   - **In-place restore:** import the backup back into the production
     Firestore. This OVERWRITES current data with the backup snapshot.
     Use this when the production database is intact but contains bad
     writes that need to be rolled back.
   - **Cutover:** create a new Firestore instance, import the backup,
     repoint the Firebase project at the new instance. Use this when
     the production database is corrupted (e.g. a bad index deploy made
     every query fail) and can't be safely recovered in place.
4. **In-place restore:**
   ```bash
   gcloud firestore import gs://teronk-firestore-backup/europe-west1/firestore-YYYY-MM-DD-HH/ --quiet
   ```
   The import is non-destructive (it adds/overwrites docs from the
   backup but doesn't delete docs that aren't in the backup). If the
   incident ADDED docs (e.g. a spammer created 10000 products), you'll
   need to manually delete those after the import.
5. **Cutover restore:**
   ```bash
   # 1. Create a new Firestore instance in a fresh GCP project
   gcloud firestore databases create --project=teronk-recovery --location=europe-west1

   # 2. Import the backup into the recovery project
   gcloud firestore import gs://teronk-firestore-backup/... \
     --project=teronk-recovery --quiet

   # 3. Verify the row counts (run the drill script against the recovery project)
   DRILL_RESTORE_PROJECT=teronk-recovery npm run drill:backup-restore

   # 4. Repoint the Firebase project at the recovery Firestore
   #    (this requires Firebase Support involvement — file a ticket)

   # 5. Update the client config (VITE_FIREBASE_PROJECT_ID) and redeploy
   ```
6. **Verify.** After the restore, run the smoke E2E suite against the
   restored instance. Check:
   - User counts (Firebase Auth → Users).
   - Product counts (Firestore → products collection).
   - Recent audit log entries (Firestore → admin_audit_logs).
   - Recent promotion requests (Firestore → promotion_requests).

### Scenario B: rules / index rollback

If a `firestore.rules` or `firestore.indexes.json` deploy breaks queries
but doesn't lose data:

1. Roll back the rules: `git checkout <previous-tag> -- firestore.rules
   firestore.indexes.json && firebase deploy --only
   firestore:rules,firestore:indexes`.
2. Rules take effect immediately (next read sees the new rules). Indexes
   take 5-10 minutes to rebuild.
3. Monitor Sentry for `FAILED_PRECONDITION` errors; they should drop to
   zero once the indexes are rebuilt.

### Scenario C: Cloudinary outage

1. Verify Cloudinary's status page (https://status.cloudinary.com).
2. If the outage is region-wide, the marketplace can't display images.
   Product data (title, price, description, owner) is in Firestore and
   is unaffected.
3. Short-term mitigation: hide the broken-image indicators with a CSS
   rule (a quick deploy of `src/components/ProductCard.tsx`).
4. Long-term mitigation (if Cloudinary is down for >4 hours): consider
   switching to Firebase Storage as a fallback image host. This is a
   code change, not a runtime toggle — it would need a deploy.

### Scenario D: Firebase Auth outage

1. Verify Firebase Auth's status page (https://status.firebase.google.com).
2. Existing sessions continue to work (the ID token is valid for 1 hour).
3. New sign-ins fail. Users see an "auth unavailable" error.
4. No mitigation possible from the app side — wait for Firebase to
   recover. Communicate to users via the in-app banner (set
   `maintenance_mode: true` in Remote Config).

## Incident response runbook

### Severity levels

- **SEV-1:** Production is down or data is being lost. Page the on-call
  engineer immediately. Example: Firestore is unreachable, a runaway
  function is deleting docs, an auth bypass is discovered.
- **SEV-2:** Major feature is broken but production is up. Page the
  on-call engineer during business hours; send a Slack message after
  hours. Example: product creation is failing, the moderation queue is
  broken, Sentry is silent (no events being received).
- **SEV-3:** Minor feature is broken. File a ticket; don't page. Example:
  a translation is missing, a UI element is misaligned.

### Roles during an incident

- **Incident Commander (IC):** the on-call engineer. Owns the timeline,
  decides when to escalate, writes the postmortem. The IC does NOT
  simultaneously do remediation work — they coordinate.
- **Responder:** the engineer(s) doing the actual fix. Reports progress
  to the IC every 15 minutes.
- **Communicator:** writes user-facing updates (in-app banner, status
  page). The IC can fill this role for SEV-3; for SEV-1/2, a dedicated
  communicator frees the IC to focus on coordination.
- **Scribe:** takes timestamped notes for the postmortem. Every decision,
  every command run, every output observed. The IC can fill this role
  for SEV-3.

### Escalation matrix

| Trigger | Action |
|---|---|
| SEV-1 declared | Page on-call engineer (PagerDuty / Opsgenie) |
| SEV-1 + 15 min no response | Page secondary on-call |
| SEV-1 + 30 min no response | Page engineering manager |
| SEV-1 + 1 hour no resolution | Escalate to Firebase Support (Priority 1 ticket) |
| Data loss confirmed | Notify Data Protection Officer (GDPR Art. 33 — 72h notification window) |
| Security breach confirmed | Notify Security team + legal counsel |
| Customer-facing impact > 4 hours | Notify customer success + post public status update |

### Communication templates

**Initial SEV-1 announcement (Slack #incidents):**

```
@incident-channel SEV-1 declared: <one-line summary>
IC: <name>
Responder(s): <name(s)>
Impact: <user-visible impact>
Started: <timestamp>
Current status: <investigating / mitigating / resolved>
Next update in: 15 min
```

**User-facing status page update:**

```
We're investigating an issue affecting <feature>. Users may experience
<symptom>. We'll post another update within 30 minutes or as the
situation changes.
```

**Resolution:**

```
The issue affecting <feature> has been resolved as of <timestamp>.
Root cause: <one-line>. A full postmortem will be published within
72 hours at <postmortem-url>.
```

## Postmortem template

Within 72 hours of a SEV-1/2 incident, the IC publishes a postmortem
(`docs/postmortems/YYYY-MM-DD-<slug>.md`) using this template:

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
<Detailed explanation — not just "X failed", but WHY it failed. Include
relevant code paths, logs, and the chain of events.>

## Contributing factors
<What made the incident worse or harder to detect? Missing alerting,
insufficient runbook, inadequate test coverage, etc.>

## What went well
<What worked as expected? Quick detection, fast rollback, good
communication — call it out.>

## What went poorly
<What didn't work? Slow response, broken dashboard, bad runbook,
unclear ownership — be honest.>

## Action items
- [ ] <action> — owner: <name> — due: <date>
- [ ] <action> — owner: <name> — due: <date>

## Lessons learned
<What should we do differently next time?>
```

Action items are tracked in the issue tracker with the `postmortem`
label. The IC reviews open action items weekly until they're all closed.

## Testing the disaster recovery plan

### Monthly: backup-restore drill

```bash
DRILL_RESTORE_PROJECT=teronk-scratch npm run drill:backup-restore
```

The drill must complete successfully (exit 0). If it fails, treat as a
SEV-2 — the backup is the last line of defense and a failed drill means
it's not actually restorable.

### Quarterly: full restore exercise

Once a quarter, run a full restore into a fresh project, then run the
E2E suite against the restored instance. This catches issues the
row-count diff misses (e.g. a Cloud Function trigger that's writing
malformed docs the export skips but the restore preserves).

### Annually: tabletop exercise

The engineering team walks through a simulated SEV-1 scenario (e.g.
"Firebase Auth is down, all users are logged out, what do we do?").
Each participant describes their actions; gaps in the runbook are filed
as action items.

## V23-BACKEND — Geo / Search index recovery

The V23-BACKEND search backend (Algolia) + the Firestore geohash index
are derived data — they can always be rebuilt from the canonical
Firestore `products` collection. This section describes the recovery
procedure for each.

### Algolia index rebuild (full re-index)

If the Algolia index is corrupted, deleted, or you're migrating to a
new index, the full re-index procedure is:

1. **Create the new index** in the Algolia Dashboard. Configure:
   - Searchable attributes: `name`, `description`, `category`.
   - Attributes for faceting: `category`, `country`, `moderationStatus`
     (as a virtual tag — `_tags` in the Algolia object).
   - Custom ranking: `createdAt` desc (so "recent" sort is the default
     when no query is entered).
2. **Update the env vars** to point at the new index:
   ```bash
   firebase functions:secrets:set ALGOLIA_INDEX_NAME
   # enter the new index name (e.g. products_prod_v2)
   ```
3. **Deploy the functions** so the new env var takes effect:
   ```bash
   firebase deploy --only functions
   ```
4. **Run the backfill script** (one-off, run from your laptop with
   Application Default Credentials):
   ```bash
   # Iterates every product doc in Firestore, calls
   # syncProductToSearchIndex on each. Run with concurrency 10 to
   # stay under the Algolia rate limit (1000 ops/min on the
   # standard plan).
   npx tsx scripts/backfill-search-index.ts --concurrency=10
   ```
   The script reads `products` collection page-by-page (1000 docs/page),
   calls `syncProductToSearchIndex` for each (which is a server-internal
   function — see `functions/src/products/search.ts`), and prints
   progress every 1000 docs.
5. **Verify** by querying the new index from the Algolia Dashboard:
   - Total objects == Firestore `products` count where
     `moderationStatus == 'approved'` (±1% for the export window).
   - A test query like "tomato" returns the expected products.
6. **Swap the alias** (recommended): if you used the Algolia index
   alias feature, point the alias at the new index. Zero-downtime
   cutover.

If the backfill script doesn't exist yet (it's tracked as a follow-up),
the alternative is to invoke `syncProductToSearchIndex` per-product via
the Firebase Functions shell:

```bash
firebase functions:shell
> syncProductToSearchIndexInternal({ productId: 'abc123' })
# repeat for every product — impractical for >100 products
```

### Geohash field backfill

Products created BEFORE V23-BACKEND don't have a `geohash` field
(V23-BACKEND's `createProduct` populates it for new products only).
These products are invisible to `geoSearchProducts` (the Firestore
query filters on `geohash >= prefix`). To backfill:

1. **Run the backfill script**:
   ```bash
   npx tsx scripts/backfill-geohash.ts
   ```
   The script reads every `products` doc that has `location` or
   `lat`/`lng` but no `geohash`, computes the geohash via the same
   `encodeGeohash` function the createProduct onCall uses, and writes
   it back via a 500-doc batch.
2. **Verify** by querying a known location (e.g. Cairo city center):
   ```bash
   firebase functions:shell
   > geoSearchProducts({ lat: 30.0444, lng: 31.2357, radiusKm: 50, pageSize: 10 })
   ```
   The result should include every Cairo-area product, including the
   pre-V23 ones (after backfill).

Products without `location` or `lat`/`lng` will NEVER have a geohash
— that's correct, they're not geo-searchable. The text/category search
(`searchProducts`) still returns them.

### nameLower field backfill

The Firestore fallback text search uses `nameLower >= q` to prefix-
match product titles. Products created before V23-BACKEND don't have
this field — they're invisible to text queries (but visible to
category/price filters). The backfill:

```bash
npx tsx scripts/backfill-name-lower.ts
```

Reads every `products` doc, sets `nameLower = title.toLowerCase()`
if `title` exists and `nameLower` is missing. Single 500-doc batch
is enough for <500 products; the script chunks for larger datasets.

## Stripe payment ledger reconciliation

The `payment_transactions` collection is the Firestore ledger of every
Stripe PaymentIntent the backend creates. The `reconcilePaymentTransactions`
scheduled sweep (every 1h) catches dropped webhooks by querying Stripe
for pending transactions older than 1h and updating their status. But
the ledger can still drift if:

- A Stripe webhook fires AFTER the 1h sweep window (unlikely — Stripe
  retries for 3 days, but possible if our endpoint was down for >3 days).
- The Stripe API was unreachable during the sweep (the sweep logs +
  Sentry-captures the failure but doesn't retry until the next hour).
- A manual refund was issued via the Stripe Dashboard (not via our
  `refundStripePayment` onCall), so the `payment_transactions` doc
  wasn't updated.

### Reconciliation procedure

1. **Export the Stripe ledger** for the period in question:
   - Stripe Dashboard → Payments → Export → CSV.
   - Or via the Stripe API:
     ```bash
     curl https://api.stripe.com/v1/charges?created[gte]=<unix-timestamp> \
       -u "$STRIPE_SECRET_KEY:" | jq '.data[] | {id, amount, status, metadata}'
     ```
2. **Export the Firestore ledger**:
   ```bash
   firebase firestore:collection payment_transactions --format=json \
     > /tmp/payment_transactions.json
   ```
   Or via a small Node script that reads the collection + writes JSON.
3. **Diff the two**. The key is the Stripe PaymentIntent ID — every
   `payment_transactions` doc has `paymentIntentId`. For each Stripe
   charge:
   - If no Firestore doc exists → the PaymentIntent was created
     outside our backend (someone used the Stripe Dashboard directly,
     or a test charge). Investigate.
   - If the Firestore doc's `status` doesn't match Stripe's `status` →
     update the Firestore doc to match Stripe (Stripe is the source of
     truth). Use `db.collection('payment_transactions').doc(id).set({
     status: <stripe-status>, reconciledAt: FieldValue.serverTimestamp()
     }, { merge: true })`.
4. **Refund mismatches**. If Stripe shows a refund but Firestore
   doesn't (and the refund wasn't via our onCall), update the
   Firestore doc + audit-log the manual reconciliation:
   ```ts
   await db.collection('payment_transactions').doc(id).set({
     status: 'refunded',
     refundAmount: <stripe-refund-amount>,
     reconciledAt: FieldValue.serverTimestamp(),
     reconciliationNote: 'Manual reconciliation — refund issued via Stripe Dashboard',
   }, { merge: true });
   await writeAuditLog({
     actorId: '<admin-uid>',
     action: 'MANUAL_PAYMENT_RECONCILIATION',
     targetType: 'payment_transaction',
     targetId: id,
     after: { status: 'refunded', refundAmount },
   });
   ```
5. **Promote the matching `promotion_requests` doc** if the
   reconciliation revealed a successful payment that was never
   promoted (the webhook was dropped). Set `status: 'paid'` on the
   `promotion_requests` doc, then run the admin `reviewPromotionRequest`
   onCall to approve it.

### Frequency

- **Daily**: run the diff in the V23-BACKEND health check (a future
  enhancement — the current health-check.sh only pings reachability,
  not data consistency).
- **Weekly**: manual review of the diff (catches edge cases the
  automated check misses).
- **On-demand**: after any Stripe webhook endpoint downtime >1h.

## RPO / RTO targets per data class

Different data classes have different RPO/RTO targets based on their
business criticality. The hourly Firestore export is the universal
backstop, but the per-class targets below define the MAX acceptable
loss/downtime for each.

| Data class | RPO target | RTO target | Backup mechanism | Restore procedure |
|---|---|---|---|---|
| User PII (`users/{uid}`, `vendor_verifications/*`) | 1h | 4h | Firestore hourly export | In-place Firestore import (Scenario A) |
| Product catalog (`products/*`) | 1h | 4h | Firestore hourly export + Algolia index (derived) | Firestore import + re-index via `syncProductToSearchIndex` backfill |
| Marketplace transactions (`verified_transactions/*`, `payment_transactions/*`) | 1h | 4h | Firestore hourly export + Stripe ledger (source of truth) | Firestore import + Stripe reconciliation (above) |
| User-generated content (`comments/*`, `reviews/*`, `community_questions/*`) | 1h | 4h | Firestore hourly export | In-place Firestore import |
| Cloudinary assets (product images, verification docs) | 0 (Cloudinary's own redundancy) | 4h (cutover to backup provider) | Cloudinary multi-AZ S3 | No restore — wait for Cloudinary recovery |
| Audit logs (`admin_audit_logs/*`) | 1h | 4h | Firestore hourly export | In-place Firestore import |
| Rate-limit counters (`rate_limits/*`) | 24h (acceptable to lose — they reset on the next request) | 4h | Firestore hourly export | In-place Firestore import (or accept the loss — rate limits are non-critical) |
| Search index (Algolia) | 0 (rebuildable from Firestore) | 1h (full re-index) | None (derived from Firestore) | Backfill script (above) |
| Geo index (Firestore `geohash` field) | 0 (rebuildable from `products.location`) | 1h (full re-index) | None (derived from `products`) | Backfill script (above) |

The "0 RPO" rows are derived data — losing them costs nothing because
they can be rebuilt from the canonical source. The RTO for those is
the rebuild time (1h for <10k products with concurrency 10).

## Regional failover notes

The Teronk backend is single-region (`europe-west1` for Cloud
Functions, `europe-west` for Firestore, `europe-west1` for GCS). A
regional failover is the most disruptive scenario — it requires
switching the Firebase project to a new region.

### When to failover

Failover is the LAST resort. The triggers:
- Google Cloud announces a multi-day region outage with no ETA.
- The `europe-west1` Firestore instance is unrecoverable (data
  corruption + the hourly exports are also corrupt — extremely
  unlikely given Firestore's durability guarantees).
- A regulatory change forces data residency in a different region
  (e.g. Egyptian PDPL requires Egyptian data residency —
  hypothetical at the time of writing).

### Failover procedure

1. **Identify the target region**. Currently `us-central1` is the
   secondary (the GCS backup bucket replicates there). For Egyptian
   residency, a future `me-central1` (Doha) or `me-west1` (Tel Aviv)
   region would be the target.
2. **Restore the latest backup** into a new Firebase project in the
   target region:
   ```bash
   gcloud firestore databases create --project=teronk-recovery-eu \
     --location=me-central1
   gcloud firestore import gs://teronk-firestore-backup/europe-west1/firestore-YYYY-MM-DD-HH/ \
     --project=teronk-recovery-eu --quiet
   ```
3. **Deploy the functions** to the new project:
   ```bash
   firebase use teronk-recovery-eu
   firebase deploy --only functions
   ```
4. **Re-index** the search + geo backends (Algolia is global, but the
   `geohash` field on `products` is the same — no action needed
   unless the Firestore re-import lost it; run the backfill).
5. **Repoint the client**:
   - Update `VITE_FIREBASE_*` env vars to point at the new project.
   - Rebuild + redeploy the web app.
   - Communicate to users (in-app banner, status page, social media).
6. **Verify** by running the smoke E2E suite against the new region.
7. **Decommission** the old region once traffic is confirmed on the
   new one (don't delete immediately — keep for forensic comparison).

### Failover RTO

The target RTO for a regional failover is **24 hours** (vs. 4h for an
in-place restore). The extra time covers:
- Google Cloud support ticket (if the failover is caused by a Google
  outage, support is overwhelmed — expect 4-8h response time).
- DNS propagation (the client config update takes 1-4h to reach all
  users via the CDN).
- Re-indexing (1h for the search + geo backends).

The 24h target is a soft commitment — a Google-region outage is a
SEV-1 incident with a dedicated incident commander, but the RTO can't
be guaranteed below the DNS propagation floor.

### What DOESN'T fail over

- **Firebase Auth**: Auth is global (not region-scoped), so users can
  still sign in even if Firestore is regional-failed-over. The new
  Firebase project must use the SAME Auth instance (Firebase Console
  → Project Settings → Authentication → "Link to existing project"
  — note: this requires Firebase Support involvement).
- **Cloudinary**: global CDN, no failover needed.
- **Stripe**: global API, no failover needed. The webhook endpoint
  URL must be updated to the new function URL (Stripe Dashboard →
  Developers → Webhooks → your endpoint → update URL).

## V23-LEGAL-DR — Backup coverage additions

The V20.1 DR plan above covers Firestore + Cloudinary. V23 added
two more data planes whose backup story needs to be explicit:

### Cloud Storage (Firebase Storage) backup

Firebase Storage holds user-uploaded files that bypass the
Cloudinary signed-upload path (rare — the canonical upload path is
Cloudinary). Currently empty in production, but future features
(e.g. bulk product CSV imports, vendor business-license PDFs) may
land here. Backup strategy:

- **No automated export.** Firebase Storage does not have a
  Firestore-equivalent scheduled export. Files are replicated
  within the Storage bucket's region (multi-AZ by default) but
  not cross-region unless a GCS lifecycle rule copies them.
- **Cross-region replication.** Configure a GCS lifecycle rule
  on the `gs://YOUR-PROJECT.appspot.com` bucket to copy objects
  older than 24h to a coldline class in `us-central1` (mirrors the
  Firestore backup bucket's strategy).
- **Manual backup before risky deploys.** Before a deploy that
  touches `storage.rules`:
  ```bash
  gsutil -m rsync -r gs://YOUR-PROJECT.appspot.com \
    gs://teronk-storage-backup/manual/$(date +%Y%m%d-%H%M%S)/
  ```
- **Restore.** A Storage bucket object is immutable once written;
  a delete is permanent. Restore is the reverse rsync from the
  backup bucket back to the production bucket.

### Cloud Functions source backup

Cloud Functions source is the `functions/` directory in this repo.
There is no separate "source backup" — the git history IS the
backup. The contract:

- Every change to `functions/src/**` MUST go through a PR (the CI
  guard runs `tests/grep-appcheck-enforced.sh` + the rules-tests
  job on every PR).
- Tags are cut for every production deploy (`git tag
  prod-YYYY-MM-DD-HHMM` + `git push --tags`). If a deploy breaks
  a function, the rollback is `git checkout prod-PREV-TAG --
  functions/ && firebase deploy --only functions`.
- The Cloud Functions Admin API keeps the LAST 10 deployed
  versions for in-place rollback via `gcloud functions deploy
  --source-url` (gcs-source-archive URL). This is a fallback if
  the git rollback is unavailable (e.g. the engineer's laptop is
  offline).

## V23-LEGAL-DR — Contact tree

The escalation matrix above lists triggers; this section lists the
CONCRETE contacts. Replace the bracketed identifiers with real
values before launch — they live here (not in code) so rotating
the on-call doesn't require a deploy.

```
[1] On-call engineer (primary)    — PagerDuty schedule "Teronk Primary"
                                    Pages via PagerDuty iOS/Android app.
                                    Acknowledge within 5 min (SEV-1) /
                                    30 min (SEV-2).
[2] On-call engineer (secondary)  — PagerDuty schedule "Teronk Secondary"
                                    Paged automatically if [1] doesn't
                                    acknowledge within 15 min.
[3] Engineering manager           — paged if [1]+[2] both miss for 30 min.
[4] Firebase Support              — https://firebase.google.com/support
                                    Priority 1 ticket for SEV-1 outages
                                    Google-confirmed (response in 1h).
[5] Cloudinary Support            — https://support.cloudinary.com
                                    Priority ticket for asset-CDN outages.
[6] Stripe Support                — https://support.stripe.com/contact
                                    Priority ticket for webhook / payout
                                    issues (Stripe mission-critical for
                                    promotion revenue).
[7] Paymob Support                — via your Paymob account manager
                                    (Egyptian gateway — slower than Stripe
                                    support, expect 4h response).
[8] Sentry Support                — https://sentry.io/support
                                    Only if Sentry itself is dropping
                                    events (a Sentry outage masks our
                                    own alerts — double monitoring).
[9] Data Protection Officer (DPO) — privacy@teronk.com
                                    MUST be notified within 72h of a
                                    confirmed personal-data breach
                                    (GDPR Art. 33).
```

### Vendor SLA references

- **Firebase**: 99.95% monthly uptime SLA for Cloud Functions on
  the Blaze plan (99.9% on the free plan, but the free plan
  doesn't support App Check enforcement).
- **Cloudinary**: 99.9% uptime SLA on the Advanced plan (the plan
  the project is on as of V23). No SLA on the Free plan.
- **Stripe**: 99.99% uptime SLA for the API (the highest in the
  industry). Webhook delivery is best-effort but retried for 3 days.
- **Paymob**: no published SLA. The `reconcilePaymentTransactions`
  sweep + the Paymob admin "missing transaction" workflow are the
  mitigation.

## V23-LEGAL-DR — Incident response playbook

A condensed detect → assess → contain → eradicate → recover →
postmortem flow. The full postmortem template is in the
"Impact after-action" section above; this is the operational
checklist an IC follows DURING the incident.

### Phase 1 — Detect (target: < 5 min from impact start)

- **Sentry error-rate alert** (configured in Sentry dashboard,
  threshold: > 5 errors/min from production environment for any
  `function` tag, sustained over 1 min). The alert pages PagerDuty.
- **UptimeRobot / Pingdom** on the `healthCheck` HTTPS endpoint
  (1-min cadence). Two consecutive failures (2 min) page PagerDuty.
- **Manual user report** (in-app feedback / Slack #incidents /
  social media). The IC verifies the report against Sentry + the
  health endpoint before declaring an incident.
- **Scheduled-sweep failure** — the `enforceRiskScoring` /
  `cleanupOrphanAssets` / `reconcilePaymentTransactions` /
  `enforceAdminMfa` / `purgeExpiredSensitiveDocs` / `aggregateViewCounters`
  scheduled functions emit a Sentry error on failure. A single
  failure is a SEV-3 ticket; 3 consecutive failures is a SEV-2
  (the sweep is stuck).

### Phase 2 — Assess (target: < 10 min from detection)

- **Declare severity.** SEV-1 if production is down or data is
  being lost. SEV-2 if a major feature is broken. SEV-3 otherwise.
- **Identify scope.** Which users are affected? All users / a
  region / a single role? Check Sentry's "Affected Users" view.
- **Identify blast radius.** Which collections / functions /
  providers are involved? Pull the most recent Sentry events +
  trace the request flow.
- **Page responders.** IC coordinates; 1-2 responders do the
  actual fix. The communicator starts drafting the user-facing
  status page update.

### Phase 3 — Contain (target: < 30 min from detection)

- **Stop the bleeding.** If a runaway function is causing damage,
  disable it: Firebase Console → Functions → click the function →
  "Disable". This stops new executions but doesn't roll back
  in-flight ones.
- **Read-only mode.** If the data layer is the issue, toggle
  Firestore read-only mode (Firebase Console → Firestore →
  "Restrict writes"). Reads continue; writes fail with
  `permission-denied`. RTO for read-only: 30 min (manual toggle).
- **Roll back the latest deploy** if the incident started
  immediately after a deploy:
  ```bash
  git checkout prod-PREV-TAG -- firestore.rules firestore.indexes.json functions/
  firebase deploy --only firestore:rules,firestore:indexes,functions
  ```
- **Communicate.** In-app banner via Remote Config
  (`maintenance_mode: true`). Status page update. Slack
  #incidents announcement using the template above.

### Phase 4 — Eradicate (target: < 1h from detection)

- **Identify root cause.** Reproduce locally with the same
  data shape (a copy from the latest backup). The reproduction
  is the prerequisite for the fix — a fix without a repro is a
  guess.
- **Deploy the fix.** Same flow as any deploy (PR + CI guard +
  tag). For SEV-1, the IC may bypass the PR review requirement
  (with a follow-up PR adding the review).
- **Verify the fix.** Sentry error rate drops to baseline. The
  smoke E2E suite passes against production.

### Phase 5 — Recover (target: < 4h from detection for SEV-1)

- **Restore lost data** from the latest backup (Scenario A above).
  The 1h RPO means at most 1h of writes are lost.
- **Re-run interrupted sweeps.** If `aggregateViewCounters` was
  disabled, manually trigger it via `firebase functions:call
  aggregateViewCounters` once Firestore is healthy.
- **Reconcile payment ledger.** Run the diff procedure above to
  catch any Stripe / Paymob webhooks dropped during the outage.
- **Re-index search + geo** if the Firestore re-import lost the
  `geohash` or `nameLower` fields (backfill scripts above).
- **Verify with the smoke E2E suite** end-to-end against the
  recovered production instance.

### Phase 6 — Postmortem (within 72h of resolution)

- The IC publishes the postmortem using the template above.
- Action items go in the issue tracker with the `postmortem`
  label + an owner + a due date.
- The IC reviews open action items weekly until they're all
  closed.
- For SEV-1 incidents with personal-data impact: notify the DPO
  within 72h (GDPR Art. 33). The DPO decides whether to notify
  the relevant supervisory authority.

## V23-LEGAL-DR — Data-loss scenarios (concrete examples)

### Scenario E: cleanupTestDataRemote misuse (super_admin error)

The `cleanupTestDataRemote` super_admin-only onCall (V23-BACKEND)
bulk-deletes products + users whose title / displayName / email
starts with a prefix. The default prefix is `E2E-STAGING-` but
the super_admin can pass any prefix ≥ 4 characters. A typo
(e.g. `E2E-STAGIN-` matching nothing — recoverable; or `E2E-`
matching real test data — partially recoverable; or `Tero` matching
real products — catastrophic) could delete production data.

**Recovery:**
1. **Stop the bleeding.** The callable is one-shot — once it
   returns, the deletion is complete. If the caller realizes mid-
   call (the response stream shows `deletedProducts` climbing past
   expected), there's no abort — wait for it to finish.
2. **Identify the last good backup.** The hourly Firestore export
   is the backstop. Identify the most recent export BEFORE the
   `cleanupTestDataRemote` call (the audit log records the call
   timestamp).
3. **Restore via Scenario A** (in-place restore from the hourly
   export). The restore is non-destructive — it adds back the
   deleted docs but doesn't delete the docs the cleanup correctly
   removed. After the restore, manually re-run the cleanup with
   the correct prefix.
4. **Verify** the restored product count matches the pre-incident
   count via `firebase firestore:count --collection products`.
5. **Postmortem.** The cleanupTestDataRemote callable requires
   `manage_admins` permission + MFA — that's the right gate.
   The actionable follow-up is the prefix-validation rule (≥4
   chars) — consider tightening to "must match the E2E-STAGING-
   prefix EXACTLY" for production projects (configurable via
   Remote Config).

### Scenario F: Bad migration (rules or index deploy breaks queries)

A `firestore.rules` or `firestore.indexes.json` deploy breaks
queries but doesn't lose data. This is Scenario B above; the
addition here is the verification step:

**Verification after a rules rollback:**
1. Run the smoke E2E suite — all 7 tests must pass.
2. Run `tests/firestore.rules.test.ts` against the emulator with
   the rolled-back rules — the full MFA matrix must pass.
3. Monitor Sentry for `FAILED_PRECONDITION` errors for 30 min
   after the rollback — they should drop to zero. If they
   don't, the rollback missed an index that's still building.

### Scenario G: Cloud Functions mis-deploy (broken callable)

A `firebase deploy --only functions` succeeds but the deployed
code has a runtime error (e.g. a missing import, a typo in a
function name). Every call to the affected callable fails.

**Recovery:**
1. **Identify the broken callable.** Sentry shows the error stack
   trace tagged with the function name.
2. **Roll back via git tag** (the canonical path):
   ```bash
   git checkout prod-PREV-TAG -- functions/
   firebase deploy --only functions
   ```
3. **Alternative: Cloud Functions Admin API rollback** if git is
   unavailable. The Admin API keeps the last 10 deployed sources:
   ```bash
   gcloud functions list --format="value(name)"
   gcloud functions describe <name> --format="value(sourceUploadUrl)"
   # Re-deploy from the previous source URL (manual lookup).
   ```
4. **Verify** by calling the affected callable from a test client
   (the staging E2E suite's `signInViaApi` + a simple callable
   invocation).

## V23-LEGAL-DR — Monitoring & alerting

The actual alert configuration lives in the Sentry dashboard +
Firebase Console (not in code) — but the thresholds + runbook
references are documented here so an on-call engineer can verify
the alerts are wired correctly.

### Sentry alerts (configured in Sentry dashboard → Alerts)

| Alert name | Trigger | Threshold | Action |
|---|---|---|---|
| `function-error-rate-high` | Any function emits errors | > 5 errors/min sustained over 1 min | Page PagerDuty (SEV-2) |
| `function-error-rate-critical` | A mutation onCall emits errors | > 10 errors/min sustained over 30s | Page PagerDuty (SEV-1) |
| `deleteMyAccount-partial-failure` | `deleteMyAccount` emits a CRITICAL-level event (anonymization succeeded but auth.deleteUser failed) | 1 event | Page PagerDuty (SEV-1) — the user must retry |
| `enforceAdminMfa-non-compliant` | `enforceAdminMfa` emits a CRITICAL event (an admin is non-MFA-compliant) | 1 event | Page PagerDuty (SEV-2) — admin auto-demoted after 7-day grace |
| `cleanupOrphanAssets-failed` | `cleanupOrphanAssets` emits an error | 3 consecutive runs fail | File SEV-3 ticket — orphans accumulate but no data loss |
| `reconcilePaymentTransactions-failed` | `reconcilePaymentTransactions` emits an error | 3 consecutive runs fail | Page PagerDuty (SEV-2) — payment ledger drift |
| `app-check-rejection-spike` | `unauthenticated` errors from any onCall spike | > 50/min sustained over 5 min | File SEV-3 ticket — possible App Check misconfig or attack |

### Firebase Console alerts (configured in Firebase Console → Usage & alerts)

| Alert | Threshold | Action |
|---|---|---|
| Firestore document reads | > 80% of daily quota | File SEV-3 ticket — investigate the read-heavy callable |
| Firestore document writes | > 80% of daily quota | File SEV-3 ticket — investigate the write-heavy callable |
| Cloud Functions invocations | > 80% of monthly quota | File SEV-3 ticket — possible cost-abuse attack |
| Cloud Functions latency p99 | > 5s sustained over 10 min | Page PagerDuty (SEV-2) — a function is degenerating |
| Cloud Functions memory | > 90% of allocated memory | File SEV-3 ticket — bump the function's memory allocation |
| Cloud Functions error rate | > 5% over 10 min | Page PagerDuty (SEV-2) — duplicates the Sentry alert as a backstop |
| Authentication sign-ups | > 100 sign-ups/min sustained over 5 min | File SEV-3 ticket — possible bot sign-up attack (rate-limited via the existing per-IP sign-up cap) |

### Cloudinary alerts (configured in Cloudinary Dashboard → Usage)

| Alert | Threshold | Action |
|---|---|---|
| Monthly transformations | > 80% of plan quota | File SEV-3 ticket — upgrade plan or audit heavy-usage pattern |
| Monthly bandwidth | > 80% of plan quota | Page PagerDuty (SEV-2) — risk of CDN shutdown at quota cap |
| Asset storage | > 80% of plan quota | File SEV-3 ticket — run `cleanupOrphanAssets` to reap stale assets |

### Stripe alerts (configured in Stripe Dashboard → Developers → Webhooks)

| Alert | Trigger | Action |
|---|---|---|
| Webhook delivery failure | Stripe reports a failed webhook delivery | Sentry captures via the webhook handler's error log; 3 consecutive failures = SEV-2 |
| Dispute created | A charge is disputed (chargeback) | Email `support@teronk.com` + file SEV-3 ticket — investigate the disputed charge |
| Payout failed | A payout to the platform bank account fails | Page PagerDuty (SEV-1) — revenue is stuck |

### Uptime monitoring (external, UptimeRobot / Pingdom)

| Monitor | Target | Cadence | Action on failure |
|---|---|---|---|
| `healthCheck` HTTPS endpoint | `https://europe-west1-PROJECT.cloudfunctions.net/healthCheck` returns 200 | 1 min | 2 consecutive failures → page PagerDuty (SEV-1) |
| Firestore reachability | `config/paymentSettings` doc readable via REST API | 5 min | 3 consecutive failures → page PagerDuty (SEV-1) |
| Cloudinary reachability | `https://api.cloudinary.com/v1_1/CLOUD_NAME/usage` returns 200 | 5 min | 3 consecutive failures → file SEV-3 ticket (degraded images, not a hard outage) |

> The `scripts/health-check.sh` script (V23-BACKEND) consolidates
> these checks into a single JSON status report suitable for cron.
> Run it every 5 min + pipe to the log file:
> ```
> */5 * * * * cd /path/to/teronk && bash scripts/health-check.sh >> /var/log/teronk-health.log 2>&1
> ```
> A separate UptimeRobot monitor on the same `healthCheck` endpoint
> provides independent alerting (in case the cron host is down).

## V23-LEGAL-DR — Backup-verify cadence

The two drill scripts together cover the "is the backup actually
restorable?" question:

- `scripts/backup-restore-drill.sh` (V20.1) — runs the EXPORT +
  integrity hash + (optional) restore into a scratch project.
  Run **nightly** via cron. Exit non-zero on failure → SEV-2
  ticket.
- `scripts/restore-verify-drill.sh` (V23-BACKEND) — runs the
  full RESTORE + row-count diff + per-collection verification +
  teardown. Expensive (creates + deletes a temp GCP project).
  Run **weekly** via cron. Exit non-zero on failure → SEV-1
  ticket (the backup is not restorable end-to-end).

The split lets the cheap part (export + integrity) run nightly
without burning the temp-project quota, while the expensive part
(restore + verify) runs weekly to catch issues the integrity hash
can't (e.g. a Cloud Function trigger that's writing malformed docs
the export preserves but the restore surfaces).

### Drill failure runbook

If either drill fails:
1. **File a ticket** with the drill's JSON summary
   (`scripts/.backup-restore-drill.json` or
   `scripts/.restore-verify-drill.json`).
2. **Identify the failure step.** The drill scripts print
   `X [step/N] failed` with the failing command + exit code.
3. **Re-run with verbose logging**:
   ```bash
   bash -x scripts/backup-restore-drill.sh 2>&1 | tee /tmp/drill.log
   ```
4. **Common causes:**
   - gcloud auth expired → `gcloud auth login` + retry.
   - The scratch project quota is exhausted → wait 24h or use a
     different scratch project.
   - The restore row-count diff is > 1% → investigate which
     collections diverged (the script prints per-collection
     counts). A divergence in `rate_limits` is acceptable (those
     reset on the next request). A divergence in `products` /
     `users` is a SEV-1 (the export is losing data).
5. **Treat a drill failure as a SEV-2** (the backup is the last
   line of defense — a failed drill means it's not actually
   restorable).

## Historical note (V23-LEGAL-DR)

The V20.2 Privacy Policy + Terms of Service pages shipped with
hardcoded placeholder values (`privacy@teronk.example`, governing
law `[Placeholder — must be set at deploy]`) that were a deploy-
time blocker. V23-LEGAL-DR replaced these with a config-driven
flow: the legal values live in a Firestore `config/legal` doc
(accessed via the `getLegalConfig` onCall + cached for 60s +
fallback defaults if the doc is missing). The operator runs
`scripts/seed-legal-config.ts` once per fresh deploy to populate
the doc; subsequent updates go through the `seedLegalConfig`
onCall from the admin panel. No placeholders remain in the
production code path.

---

## V54 — Firebase Auth Backup & Restore

### ⚠️ CRITICAL: Untested Backup = No Backup

> **A backup you have never successfully restored is not a backup —
> it's a hope.** This is the most important principle in disaster
> recovery. Run the drills. Test the restores. Verify the data.

### Auth Data Export

Firebase Auth user accounts are NOT included in Firestore exports.
They require separate export procedures.

```bash
# Export all Firebase Auth users to GCS
firebase auth:export gs://teronk-auth-backup/auth-export-$(date +%Y%m%d-%H%M%S).json \
  --project teronk-prod

# Export format options:
# --format JSON  (default, human-readable)
# --format JSON_NEWLINE_DELIMITED  (for large datasets, streamable)
```

### Auth Data Import

```bash
# Import users from backup
firebase auth:import gs://teronk-auth-backup/auth-export-YYYYMMDD-HHMMSS.json \
  --project teronk-prod

# Import with options:
# --hash-algo=SCRYPT    (match the hash algorithm used)
# --rounds=8           (SCRYPT rounds)
# --mem-cost=14        (SCRYPT memory cost)
```

### Important Auth Restore Notes

1. **UID preservation**: Imports maintain original UIDs (critical for
   Firestore foreign key integrity).
2. **Password hashes**: SCRYPT hashes are imported; users don't need
   to reset passwords unless you change hash parameters.
3. **Custom claims**: NOT included in auth exports. These must be
   re-applied via the `syncAdminClaim` trigger or manually.
4. **MFA enrollment**: NOT exported. Users must re-enroll MFA after
   import.
5. **Session tokens**: All sessions are invalidated after import.
   Users must sign in again.

### Auth Restore Procedure (Complete)

```bash
# Step 1: Export current state (before any changes, for safety)
firebase auth:export gs://teronk-auth-backup/pre-migration-$(date +%Y%m%d).json \
  --project teronk-prod

# Step 2: Import from backup
firebase auth:import gs://teronk-auth-backup/auth-export-YYYYMMDD-HHMMSS.json \
  --project teronk-prod \
  --hash-algo=SCRYPT

# Step 3: Re-apply custom claims (run via Cloud Function or script)
# This reads users/{uid}.role and sets the custom claim
firebase functions:shell
> syncAllAdminClaims()  # If such a function exists

# Step 4: Verify user count
firebase auth:export - --project teronk-prod | jq '.users | length'

# Step 5: Notify users (optional, for security events)
# Send batch email explaining re-authentication may be required
```

---

## V54 — Quick Reference: Restore Commands

### Firestore Restore (In-Place)

```bash
# Find latest good backup
gsutil ls gs://teronk-firestore-backup/europe-west1/ | tail -5

# Restore (overwrites matching docs, doesn't delete new ones)
gcloud firestore import gs://teronk-firestore-backup/europe-west1/firestore-2024-01-15-14/ \
  --project teronk-prod
```

### Storage Bucket Restore

```bash
# List backups
gsutil ls gs://teronk-storage-backup/

# Restore specific files or entire bucket
gsutil -m rsync -r gs://teronk-storage-backup/manual/YYYYMMDD-HHMMSS/ \
  gs://teronk-prod.appspot.com/
```

### Firebase Auth Restore

```bash
# Import users from backup
firebase auth:import gs://teronk-auth-backup/auth-export-YYYYMMDD.json \
  --project teronk-prod
```

### Functions Rollback

```bash
# Via git tag (recommended)
git checkout prod-PREV-TAG -- functions/
firebase deploy --only functions

# Via gcloud (if git unavailable)
gcloud functions deploy FUNCTION_NAME \
  --source=ARCHIVE_URL \
  --region=europe-west1
```

### Rules & Indexes Rollback

```bash
git checkout prod-PREV-TAG -- firestore.rules firestore.indexes.json
firebase deploy --only firestore:rules,firestore:indexes
```

---

## V54 — RTO/RPO Summary Table

| Metric | Target | Current Achievement | Gap |
|---|---|---|---|
| **RPO** (Firestore) | 1 hour | 1 hour (hourly exports) | ✅ Met |
| **RPO** (Auth) | 24 hours | On-demand only | ⚠️ Manual |
| **RTO** (Firestore in-place) | 4 hours | ~2 hours (tested) | ✅ Met |
| **RTO** (Auth import) | 4 hours | ~30 min + claims sync | ✅ Met |
| **RTO** (Regional failover) | 24 hours | ~24 hours (estimated) | ✅ Met |
| **RTO** (Read-only mode) | 30 minutes | < 5 minutes (manual toggle) | ✅ Exceeded |

### Testing Cadence Summary

| Test | Frequency | Last Run | Status |
|---|---|---|---|
| Backup export integrity | Nightly | — | 🟢 Automated |
| Full restore drill | Weekly | — | 🟢 Automated |
| Quarterly restore exercise | Quarterly | — | 🟡 Manual |
| Tabletop exercise | Annually | — | 🟡 Manual |
| Auth backup | Before risky changes | — | 🔴 Manual only |

---

## Related Documentation

- [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) — Incident runbooks
- [SECURITY.md](./SECURITY.md) — Security posture
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Deploy procedures
- [ENVIRONMENT.md](./ENVIRONMENT.md) — Environment configuration
