# FREE_TIER_MODE — Direct Client Writes While on Firebase Spark (No Blaze)

**Status: ACTIVE.** This project is on the Firebase Spark (free) plan —
no billing account attached, so Cloud Functions (all 55 `onCall`
functions in `functions/src`) cannot be deployed at all. Every feature
below normally goes through a Cloud Function; each one now has a
narrowly-scoped direct-Firestore-write fallback instead, gated by
`firestore.rules`, so the app stays usable until the project migrates
to Blaze.

**The marker:** every exception below carries a `FREE_TIER_MODE:`
comment, in both the client code and the matching `firestore.rules`
block. The corresponding guard script (where one exists) hard-fails CI
if the marker disappears while the code stays, or if the same pattern
appears in a file that isn't on its explicit allowlist. This is not a
blanket "Spark mode" switch — each exception is its own reviewed,
scoped rule change.

## What's fixed and working under Spark

| Feature | Was (Cloud Function) | Now (direct write) | Rules change |
|---|---|---|---|
| Image/video upload | `createCloudinaryUploadSignatureRemote` (signed only) | unavailable on Spark (fail-closed) | n/a (Cloudinary preset, not Firestore) |
| Sign up / log in | `emailAuthRemote` | client Firebase Auth SDK directly (`src/lib/firebase/auth.ts`) | n/a (Firebase Auth, not Firestore) |
| Create a product | `createProduct` | direct `setDoc` (`data-service.ts` `addProduct`) | `products` `allow create` |
| Post a comment | `createComment` | direct `setDoc` (`addComment`) | `comments` `allow create` |
| Owner replies to a comment | `replyToComment` | direct `updateDoc` (`replyToComment`) | `comments` `allow update` (ownerReply) |
| Owner hides a comment | `ownerDeleteComment` | direct `updateDoc` (`ownerDeleteComment`) | `comments` `allow update` (hidden/hiddenBy/hiddenAt/hiddenByOwner) |
| Chat → review eligibility | `createVerifiedTransaction` | direct `setDoc` (`createVerifiedTransaction`, called from `use-chat.ts`) | `verified_transactions` `allow create` |
| Submit a product review/rating | `createProductReview` | client-side `runTransaction` (`submitProductReview`) writes the review + consumes the transaction atomically | `verified_transactions` `allow update`, `reviews` `allow create` |
| Product rating badge | `onProductReviewWritten` trigger kept `product.rating`/`reviewsCount` in sync | computed **live** from the reviews subcollection — `getProductRatingSummary` (aggregate query) in `data-service.ts`, used in `ProductDetailsView.tsx` | none — `product.rating`/`reviewsCount` stay fully protected, never written by a client |
| Submit a promotion request (**manual payment only**: Vodafone Cash / bank / InstaPay) | `submitPromotionRequest` | direct `runTransaction` (`submitPromotionRequest` in `data-service.ts`) creates the request + a dedup lock | `promotion_requests` `allow create`, `payment_transaction_locks` `allow create` |
| Submit a report on a listing | `createReport` | direct `setDoc` (`submitReport`) | `reports` `allow create` |
| Admin reviews/dismisses a report | `reviewReport` | direct `updateDoc` (`updateReportStatus`), gated by `hasAdminPermission('review_report')` | `reports` `allow update` |

**Promotion — card/Paymob is not supported under free tier, full stop.**
Those payment methods require a real gateway secret key (Stripe/Paymob),
which can never live in client code — there is no workaround, temporary
or otherwise. Only the manual receipt-upload flow (Vodafone Cash / bank
transfer / InstaPay, in `ProfileView.tsx`) works right now.

**Promotion approval is entirely manual under free tier.**
`reviewPromotionRequest` (the Cloud Function that approves/rejects and
flips `isFeatured`/`isPromoted`) is unreachable — there is no in-app
approval button. To approve a request:
1. Open Firebase Console → Firestore → `promotion_requests` → find the
   pending request → open `paymentProofUrl` and verify the amount/reference
   against your Vodafone Cash / bank statement.
2. Set that document's `status` field to `'approved'` (or `'rejected'`).
3. Open `products/{productId}` and set `isFeatured: true` and
   `isPromoted: true` yourself.
Console/Admin SDK edits bypass `firestore.rules` entirely, so no code
or rule change is needed for this — it's a manual chore, not a gap.

**Trade-offs specific to promotion, on top of the general list below:**
- The price is validated against a trusted table duplicated in THREE
  places: `PROMOTION_PACKAGE_PRICES` (`functions/src/promotions/promotions.ts`),
  the client copy in `data-service.ts`, and the map literal inside
  `firestore.rules` `/promotion_requests` `allow create`. If you ever
  change a package price, change all three or free-tier submissions will
  be rejected (or worse, charge a stale price once Blaze is back and
  someone forgets to update one copy).
- The duplicate-transaction-reference lock is a plain string key, not
  the original cryptographic hash (Firestore rules can't hash) — a
  determined bad actor could bypass it with a made-up reference. The
  real backstop is step 1 above: you look at the receipt yourself.

**Why the rating badge isn't just "written like the rest":** unlike a
comment or a review (each owned by one user, one document), the
aggregate `rating`/`reviewsCount` on the product doc is a single
shared number every visitor trusts. Letting a client write it — even
under a narrow rule — means the product's own owner could plausibly
find a way to nudge their own listing's score. Computing it live from
the reviews subcollection (which IS narrowly, individually gated) gets
the same up-to-date number with no relaxation of that protection at
all, so this one isn't a "temporary" shortcut — it's fine to keep even
after Blaze is back.

## Admin authorization and CAPTCHA security boundaries

- `users/{uid}.role` controls only whether the client can display the admin entry point. It does NOT authorize Firestore operations. `firestore.rules` requires the Firebase Auth custom claim `request.auth.token.role` AND `mfaEnabled=true`. Those claims are minted by trusted Admin SDK Cloud Functions (`syncAdminClaim` / MFA triggers), which cannot be deployed on Spark. Therefore admin operations are unavailable on Spark even if `role: "super_admin"` is manually written in Firestore. Do not add a Firestore role-document fallback to the security rules.
- reCAPTCHA Enterprise browser execution is not server verification. Production now rejects missing/unverified server assessment by default. `VITE_ALLOW_UNVERIFIED_RECAPTCHA=true` explicitly opts into an unverified Spark fallback for login/signup; it does not protect against automated abuse. Keep it `false` for a strict production posture, or accept the documented risk deliberately while on Spark. Real verification requires deploying `assessRecaptchaEnterprise` on a trusted backend.

## Real limitations while this is active (not bugs — things a Cloud
Function did that a Firestore rule genuinely cannot)

- **No spam/duplicate-content detection** on comments or reviews
  (was server-side logic). Mitigated only by: the author can delete
  their own comment, an admin can inspect/delete via Console, and the
  one-review-per-(product,reviewer) and one-verified-transaction gates
  still hold.
- **No rate limiting** (the "20 comments / 10 min" limit needed a
  Function transaction across requests). A single abusive account can
  still be manually disabled by an admin.
- **No revocation.** A seller can't mark a buyer's chat contact as
  spam/abuse to revoke their review eligibility (`revokeVerifiedTransaction`
  is still Function-gated).
- **Unverified display name/photo on reviews and comments.** Normally a
  Function looked up the caller's real profile server-side; now the
  reviewer's name/avatar are trusted from their own client, same trust
  model already accepted for comments.
- **No server-side reCAPTCHA Enterprise verification on signup** (see auth section below).
- **`aggregateRating` in the product page's SEO JSON-LD stays empty**
  (it reads the frozen `product.reviewsCount`, not the live count) —
  cosmetic/SEO-only, not user-facing.

## GDPR Art. 17 — account deletion (works on Spark today)

`deleteMyAccount` is **available on Spark** through the real client-side
fallback `deleteMyAccountFreeTier`
(`src/lib/firebase/account-deletion.ts`) — in-app account deletion is a
hard Google Play policy requirement, so it must work, not wait for
Blaze. It mirrors the server guards fail-closed: refuses admins
outright, refuses while active listings or pending seller transactions
exist (any read failure = refusal), then anonymizes PII atomically
under the rules' `isSelfDelete` path and removes the Auth user.

V70.2 (R8) unification — code ↔ docs ↔ tests:
- `FREE_TIER_UNAVAILABLE.deleteMyAccount` is now **false** (the old V68
  `true` predates the fallback and contradicted this file and the test
  suite).
- `ProfileView` routes on **`FREE_TIER_MODE`**, not on the flag: the old
  routing read a hardcoded literal that could never flip, so even after
  migrating to Blaze + flipping FREE_TIER_MODE the app would have kept
  using the Spark client path forever. Now flipping FREE_TIER_MODE to
  false switches to the audited server flow automatically (it
  additionally checks pending admin actions tied to the uid, which a
  client cannot see).
- The active-listings guard now classifies in memory with the same
  legacy-doc defaults as the server flow (`isSold !== true`,
  `hidden !== true`, `moderationStatus ?? 'approved'`) — legacy products
  predating the `hidden`/`isSold` fields can no longer survive account
  deletion as live listings (V70.2 R8 client-parity fix with gdpr.ts
  GUARD 2).

The genuinely still-gated GDPR piece is **`exportMyData`** (below) — no
safe client fallback exists for the collectionGroup query.

V70.2 (R9) seller-PII erasure + deleted-account write lockout:
- **Seller identity is erased from EVERY remaining product** — sold
  listings included. Product docs carry denormalized `phone` /
  `farmerName` / `farmerAvatar`; the old sweep left sold products
  untouched, so a deleted seller's name/photo/phone stayed publicly
  readable on them. The Blaze server flow nulls all three on every
  owned product (Admin SDK bypasses `touchesProtectedFields`), keeping
  sold listings visible-but-anonymous. The Spark client path can never
  write the protected identity fields, so it nulls `phone` and hides
  every owned product instead — with the R9 read hardening below that
  removes the identity from public reach entirely (documented
  divergence; the retained legal record is `verified_transactions`,
  which only ever held opaque uids).
- **A deleted account can no longer WRITE anything.** The window
  between "profile wiped" and "Auth user gone" (failed auth deletion,
  ID token still valid) previously allowed new listings/comments/
  reviews/offers/promotions. Every content-creation rule now requires
  `ownerAccountActive()`, the ordinary profile self-update can no
  longer refresh `lastProductAt`/`lastPromotionRequestAt`, and product
  owner-updates are blocked once `deletedAt` lands. Reads stay open.
  Regression suite: `tests/rules/r9-deleted-account-visibility.test.ts`.

## Still fully broken under Spark (not addressed — out of scope for
this pass, flagged so they aren't forgotten)

These call a Cloud Function directly with no fallback, and are gated
in the UI (disabled + explanatory note) rather than left
clickable-but-broken:
- **`exportMyData`** (GDPR Art. 20, "Export my data" in
  `ProfileView`/`AccountSettings`) — no free-tier fallback. A
  trustworthy export needs a `collectionGroup` query across every
  `products/{id}/comments` and `products/{id}/reviews` subcollection
  filtered by authorId, which `firestore.rules` doesn't expose to a
  plain client (opening it up would let any signed-in user run the
  same query against everyone's content). A partial client-side
  export would look complete while quietly omitting data — worse for
  a legal right than a clear "not available yet," so it's gated
  instead of faked. See `FREE_TIER_UNAVAILABLE.exportMyData`.
- **`sendPushNotification` / `registerPushToken`** — there is no
  client-writable path that makes a push notification actually arrive
  on a device; delivery requires a Cloud Function calling FCM's send
  API. Rather than let a user grant OS-level notification permission
  for a feature that can never deliver anything, `PushPermissionPrompt`
  is fully suppressed under `FREE_TIER_MODE` (not just its button) —
  see `src/components/PushPermissionPrompt.tsx`.
- **`recordProductViewRemote`** (the old Cloud-Function view counter)
  — superseded, not just gated: `recordProductView` in
  `data-service.ts` now writes to `product_views` directly instead
  (see the table above). The Remote wrapper stays in
  `src/lib/firebase/functions/products.ts` only for when Blaze comes
  back; nothing in the UI calls it today.
- Community Q&A (`createQuestionRemote`/`createAnswerRemote`) and
  saved search (`createSavedSearchRemote`/`deleteSavedSearchRemote`)
  — **no longer on this list.** Both got a real free-tier direct-write
  fallback in `data-service.ts` (V60) and are fully functional; see
  `FREE_TIER_UNAVAILABLE.communityQA` / `.savedSearchCreate`, both
  `false`.

Promotion via card/Paymob (see above) is broken permanently, not just
"not addressed yet" — no free-tier fallback is possible for it.

**Reports work now, but with no notifications.** Submitting and
reviewing a report both work (see the table above), but
`onReportCreated`/`onReportStatusChanged` (the push-notification
triggers) are Firestore Cloud Functions triggers, still unreachable.
Admins won't get pushed when a new report comes in — check the
`reports` collection (or `AdminPanel`'s reports view) manually.

## Cloudinary signed-only upload policy (R13 security remediation)

Client-side unsigned upload presets are no longer supported. The client
routes every media upload through `createCloudinaryUploadSignature`, which
is protected by Firebase App Check, authenticated-user checks, verified
email/phone checks, account-deletion checks, per-user rate limits, an exact
UID-scoped folder allowlist, allowed-format restrictions, incoming metadata
stripping, and a server-generated Cloudinary signature.
The Cloudinary API key and API secret are bound to the callable server-side;
the API secret is never exposed to the browser.

**Spark limitation — fail closed:** Firebase Spark cannot deploy the
Cloud Functions signer. Therefore product images, videos, avatars, receipts,
and verification uploads will remain unavailable while the project is on
Spark. This is intentional: the app must not silently fall back to an
unsigned preset whose name can be copied and abused outside TERONK. The browser's
5 MB/50 MB checks are not a hard security boundary; Cloudinary has no per-request
`max_file_size` upload parameter. A hard per-file cap requires a trusted streaming
proxy or a suitable account-level Cloudinary limit. To restore uploads, deploy the
Functions codebase on an eligible plan, configure
`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`,
verify the callable in staging, then confirm every upload context before
release.

After signed uploads are verified, run
`npm run cloudinary:disable-unsigned-presets:dry` and then
`npm run cloudinary:disable-unsigned-presets` using server-side credentials
to convert any legacy unsigned presets to signed-only. This operation may
be performed while on Spark; it does not re-enable uploads by itself.

## Migration back to Cloud Functions (when Blaze is enabled)

1. Deploy `functions/src` (all 55 functions, App Check already enforced
   on every one — see `tests/grep-appcheck-enforced.sh`).
2. Per row in the table above: swap the client call back to the
   `...Remote` Cloud Function, delete the direct-write code, and
   tighten the matching `firestore.rules` block back to
   `allow create/update: if false` (each block's `FREE_TIER_MODE:`
   comment says exactly what to revert).
3. Keep the zero-tolerance unsigned-upload guard enabled and convert any
   legacy Cloudinary presets to signed-only using the documented script.
4. `deleteMyAccount` needs
   no manual swap — it routes on `FREE_TIER_MODE` since V70.2 (R8) and
   follows the flip automatically.
5. Wire up the still-broken features listed above (Q&A, saved search)
   — they were never touched by this pass and have no fallback to
   remove. Card/Paymob promotion payments and report push
   notifications will work normally again the moment the relevant
   Function/trigger is redeployed — nothing extra needed beyond step 2.
6. Once `onProductCommentDeleted` (functions/src/comments/comments.ts)
   is live, remove the best-effort `increment(-1)` in
   `data-service.deleteOwnComment` — the trigger becomes the sole owner
   of that decrement and leaving both in place double-counts every
   self-deleted comment. See the ⚠️ note on that trigger for details.


## Hardening pass (V70.1)

- **Atomic product throttle.** `products` create now requires the same
  transaction/batch to stamp `users/{uid}.lastProductAt` with the server time
  (`getAfter`). Skipping the stamp or back-dating it is denied.
- **`lastProductAt` is tamper-proof.** Clients may only set it to
  `request.time`; they cannot back-date, null or delete it.
- **User profile create** rejects server-maintained fields (`vendorRating`,
  `vendorReviewsCount`, `riskScore`, `riskLevel`, `riskScoredAt`, `adminRole`,
  `vendorVerifiedAt`, `deletedAt`).
- **Listings go live unvetted** (`moderationStatus` is forced to `approved`);
  the earlier rules comment claiming "pending" was wrong and is fixed.
- **No public source maps**: maps are generated only when the Sentry plugin is
  active, `**/*.map` is ignored by Hosting, and `build-guard` CHECK 3 fails the
  build if any `.map` is left in `dist/`.
- **Dependencies**: `@grpc/grpc-js` overridden to `^1.14.7` (root `npm audit`
  = 0 high). `functions/` still reports 8 *moderate* advisories inside Sentry's
  OpenTelemetry instrumentations; the fix is a major `@sentry/node` bump, left
  for the Blaze migration because functions are not deployed on Spark.
- New rules tests: `tests/rules/product-throttle.test.ts`,
  `tests/rules/users-create.test.ts` (require the Firestore emulator).

## Hardening pass (V70.2 — R8)

- **Account-deletion guard parity (critical).** The Spark deletion flow's
  active-listings guard used Firestore equality filters
  (`isSold == false && hidden == false`), which never match documents
  where the field is MISSING — legacy products predating those fields
  were invisible to the guard and could stay live after their owner's
  account was deleted. Now it queries by `ownerId` only and classifies in
  memory with the same defaults the read rule applies, exactly like the
  server flow (gdpr.ts GUARD 2).
- **`deleteMyAccount` unification.** Flag now `false`, UI routing keyed
  on `FREE_TIER_MODE` — see the Art. 17 section above.
- **Promotion-request throttle (anti-spam).** `promotion_requests`
  create is throttled to one per 2 minutes per user via
  `users/{uid}.lastPromotionRequestAt`, stamped by the SAME transaction
  (getAfter) — mirroring the products throttle. A raw-SDK caller can no
  longer skip the stamp.
- **Payment-lock identity enforced.** `payment_transaction_locks`
  create now requires `lockId ==
  paymentMethod + '_' + transactionId.lower().replace('/', '_')`, a
  non-empty `transactionId` (≤ 100 chars), and a `promotion_requests`
  doc created for the same caller in the SAME batch (no orphan locks).
  The lock doc carries `paymentMethod` + `transactionId` so Console
  review sees the pinned reference. Honest limit: fresh transaction ids
  still bypass the dedup itself — the throttle is the control that
  cannot be dodged.
- **Sitemap limiter eviction.** The in-memory limiter's
  extreme-cardinality path used to `Map.clear()` — resetting EVERY
  client's rate budget. Now an LRU (recency refreshed per hit) with
  gradual eviction of the least-recently-active entries down to 90% of
  the 20k cap; extracted to `functions/src/seo/sitemap-rate-limit.ts`
  and unit-tested (`tests/unit/sitemap-rate-limit.test.ts`).
- **Cloudinary: signed-only uploads.** The former Spark unsigned fallback
  has been removed. Uploads intentionally fail closed until the signed
  callable is deployed on an eligible backend; see the R13 signed-only
  upload policy above.
- **CI guards: SIGPIPE sweep.** The remaining `echo | grep -q` pipes
  under `set -o pipefail` (grant-function-invoker, scan-secrets
  self-tests, scan-secrets-comprehensive, verify-security-headers) all
  converted to herestrings — the same race class fixed in R7 for the
  App Check guard.

## Hardening pass (V70.2 — R9)

- **Products read rule — hidden-leak closed (verified on the
  emulator).** The public branch previously checked ONLY
  `moderationStatus` — a `hidden: true` product stayed publicly
  readable (direct-ID get AND wholesale list results under the
  emulator's lenient unconstrained-query behavior). The public branch
  now requires `moderationStatus == 'approved'` AND `hidden != true`.
- **Products list-query contract.** Rules are not filters: the client
  feed query (`dataService.getProducts`) now carries
  `where('moderationStatus','==','approved')` +
  `where('hidden','==',false)` so it is provable under STRICT
  production semantics too (the pre-R9 unconstrained query returned
  pending+hidden docs on the emulator and could be wholesale-denied on
  production). Composite index added to `firestore.indexes.json`
  (`moderationStatus` + `hidden` + `createdAt DESC`).
- **`hidden:false` written at create.** Equality filters never match
  docs missing the field, so `addProduct` forces `hidden:false` and the
  create allowlist accepts it (forced false by the rule).
- **Legacy-doc backfill script.**
  `functions/scripts/backfill-product-visibility.mjs` writes
  `moderationStatus:'approved'` + `hidden:false` onto docs missing
  either field (owner-run once; dry-run flag included). Without it,
  pre-R9 docs are invisible to the feed query.
- **SEO origin de-hardcoded.** The sitemap and productPage SSR
  metadata read a `SITE_URL` functions param (default
  `https://teronk.com`); the client canonical/og:url read
  `VITE_APP_URL` (same default). No code change needed for a new
  production domain.
- **`generateSitemap` removed.** The scheduled stub did no work (its
  docblock even claimed Storage writes that never happened); serving
  is on-demand behind a 1h CDN cache. onCall count unaffected (it was
  `onSchedule`).
- **CSP hardening.** Dead `report-uri`/`Reporting-Endpoints`
  (keyless placeholder) removed; `https://unpkg.com` removed from
  img-src (marker icons bundled locally via Vite imports in
  `MapPicker.tsx`); `*.cloudfunctions.net` narrowed to
  `https://europe-west1-teronkabdo-org.cloudfunctions.net` — in BOTH
  `firebase.json` and `firebase.spark.json`.
- **`/products/{id}` rewrite fixed to `/products/:id`.** Firebase
  Hosting sources use `:param` segments (the file already used
  `/sitemap-products-:page.xml`); `{id}` meant alternation and the
  rewrite never matched, so `productPage` SSR/JSON-LD never fired for
  product deep links on Blaze.

## V70.2 R10 additions
- **Deleted-account hide-only rules exception.** `products` update has a third branch: the owner of an account whose profile carries `deletedAt` may only set `hidden:true` (+`hiddenBy`/`hiddenAt`) and null `phone`. This closes the race between the deletion client's hide-sweep and the `deletedAt` write. `deleteMyAccountFreeTier` now sweeps once before and once after `deletedAt`, and the "already deleted" retry path sweeps before removing Auth.
- **Known Spark limitation — comments & product reviews.** Each comment/review document denormalizes the author's display name + avatar. They are immutable by rule and a client has no collection-group read of them, so a Spark-tier deletion cannot erase that identity. The Blaze flow (`gdpr.ts`) anonymizes them (`مستخدم محذوف`). Disclose this in the privacy policy while on Spark.
- **Sitemap** skips hidden/banned products in code (`seo/indexable.ts`), independent of whether the visibility backfill has run.
- **GDPR (Blaze) bug fixes.** Questions/answers are stored with `authorId/authorName/authorAvatar`; the export and anonymization previously queried `askerId/answererId` and matched nothing. Vendor reviews now also clear `reviewerAvatar`.
- **Indexes.** COLLECTION_GROUP single-field overrides added for `answers.authorId`, `comments.uid`, `reviews.reviewerId` (needed by gdpr.ts and `notifications/push.ts`; without them those Admin SDK queries fail with FAILED_PRECONDITION).
- **Admin moderation feed.** `{path=**}/comments` collection-group read rule (MFA admin only) — the AdminPanel "recent comments" query had no rule authorizing it.

## V70.2 R11 additions
- **GDPR deletion (Blaze) is now fail-closed and resumable.** Every erasure step goes through `commitInChunks()` (≤450 writes per batch, retried with a fresh batch) and NO step swallows its error; the Auth user is deleted only after all steps succeed. A failed run leaves the Auth account in place; the retry detects `deletedAt` ("resume mode"), skips the one-time guards (they would otherwise block the retry on the very listings still to be hidden) and re-runs the idempotent steps. Notifications previously used ONE `writeBatch` (500-write cap) with the error ignored.
- **Products are re-read after the profile write** so a listing created between the guard read and the sweep is not missed.
- **`getServerProfile()` refuses accounts with `deletedAt`** (all content-creating callables go through it), closing the Admin-SDK bypass of the client-side `ownerAccountActive()` rule and stopping the Auth-displayName fallback from re-attaching an erased identity.
- **Privacy policy** is now tier-aware (see `PrivacyPolicyView.tsx`) and discloses the Spark limits.
- **`functions/scripts/set-admin-claim.mjs`** bootstraps/revokes admin claims without Cloud Functions (MFA-gated by default).
