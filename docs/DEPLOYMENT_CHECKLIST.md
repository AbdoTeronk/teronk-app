
## R13 — pre-launch cleanup
1. Demo data: `cd functions && node scripts/cleanup-demo-data.mjs --project <id>` (dry run), then add `--apply`.
2. App Check debug token: delete the leaked token in Firebase Console → App Check → Apps → Manage debug tokens; generate a new UUID only in your local `.env.local` (`VITE_APPCHECK_DEBUG_TOKEN`), never in committed/production env files.
3. Deploy: `firebase deploy --only firestore:rules,firestore:indexes --project <id> --config firebase.spark.json`.

## Troubleshooting — dev/prod console symptoms
- **`FirebaseError: The query requires an index`** (product feed, vendor rating aggregate): the indexes ARE declared in `firestore.indexes.json` (pinned by `tests/unit/firestore-indexes-contract.test.ts`) but have not been deployed to *this* project. Run step 3 above, then wait until every index shows **Enabled** in Console → Firestore → Indexes (while building, the same queries fail with "currently building"). In production this symptom means an **empty marketplace**.
- **`POST …/exchangeDebugToken 403`** (dev only): the value of `VITE_APPCHECK_DEBUG_TOKEN` is not registered (or was deleted — e.g. step 2 above while `.env.local` still holds the old value). Generate a fresh one (`node -p "crypto.randomUUID()"`), put it in `.env.local`, register it in Console → App Check → Manage debug tokens, restart `npm run dev`. If a freshly registered token still gets 403, check that the **Firebase App Check API** is enabled and that the browser API key's restrictions allow it.
- **Do not turn on App Check enforcement** (Firestore / Storage / Functions) until Console → App Check → Metrics shows ~100% *verified* requests for the web app; enforcing earlier rejects every real user whose token exchange fails.

## R20 — Sensitive Cloudinary rollout (keep disabled until complete)

- [ ] Keep `SENSITIVE_MEDIA_ENABLED=false` in production during rollout.
- [ ] Configure Cloudinary API key/secret as Firebase Functions secrets and `CLOUDINARY_CLOUD_NAME` as a Functions parameter.
- [ ] Deploy Functions + Firestore rules to a staging Firebase project on a supported plan.
- [ ] Run role/MFA/App Check, cross-user folder, public-URL rejection, expiry, and retention tests.
- [ ] Run Cloudinary inventory in read-only mode and review all unmatched/unsupported assets.
- [ ] Back up Firestore and Cloudinary asset inventory before conversion.
- [ ] Convert legacy identity/payment assets to authenticated delivery with CDN invalidation.
- [ ] Run `cloudinary:sensitive:firestore` in dry-run mode; verify project, field mappings, owner folders, and missing references.
- [ ] Apply Firestore mapping with `--apply --confirm-project=teronkabdo-org`.
- [ ] Set `SENSITIVE_MEDIA_ENABLED=true` only after mapping and smoke tests pass; deploy Functions again.
- [ ] Verify public legacy URLs no longer work and admin-only short-lived URLs do work.
