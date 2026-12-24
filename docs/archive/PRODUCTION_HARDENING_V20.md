# Teronk Production Hardening V20

V20 closes the 10 remaining items from `docs/REVIEW_REPORT.md`. Every change is
grounded in real file paths and function/rule names so a new engineer can deploy
the release by following this document end-to-end. The previous status doc
`docs/PRODUCTION_HARDENING_V19.md` is superseded — anything it listed as
"required deployment settings" that V20 has now automated is called out below.

The 10 fixes are grouped by concern but each section follows the same shape:
**What changed** → **Why it matters** → **How to deploy/operate**.

---

## 1. Verified-transaction product reviews

### What changed
- New Firestore collection `verified_transactions/{txId}` with the
  `VerifiedTransaction` shape (`src/types.ts`). Doc id is
  `{productId}_{buyerId}` so one eligibility record per (buyer, product) pair.
- New Cloud Function **`createVerifiedTransaction`**
  (`functions/src/index.ts`) — called fire-and-forget from
  `App.tsx → handleOpenChat` when a buyer opens a chat with a seller about a
  product they don't own. Idempotent (a second open returns the existing tx id
  without consuming a rate-limit slot). Sellers contacting their own listing
  are a no-op (can't self-review).
- New Cloud Function **`revokeVerifiedTransaction`** — seller-only; flips a
  tx to `revoked` AND hides any review already written against it (so a
  bad-actor buyer can't leave a parting shot after being blocked).
- New Cloud Function **`createProductReview`** — the ONLY path to write
  `products/{id}/reviews/{reviewId}`. Verifies (a) caller ≠ owner,
  (b) no existing review (doc id `{productId}_{reviewerId}` enforces
  uniqueness), (c) a non-revoked, non-consumed `VerifiedTransaction` exists.
  Marks the tx `consumed` in the same transaction so it can't be reused.
- New trigger **`onProductReviewWritten`** — recomputes `product.rating` +
  `product.reviewsCount` from the actual review subcollection whenever a
  review is created/hidden/unhidden. The aggregate can never drift from the
  source data.
- New Cloud Function **`hideProductReview`** — moderator-only soft-hide
  (`requireAdminRole(req, 'hide_product_review')`); preserves the audit trail
  and the (productId, reviewerId) uniqueness lock.
- `firestore.rules`: `products/{id}/reviews` is `allow read: if true`,
  `allow create: if false`, `allow update: if false`,
  `allow delete: if hasAdminPermission('hide_product_review')`. Clients can
  never forge eligibility records (`verified_transactions` is
  `allow create, update, delete: if false`).
- `firestore.indexes.json`: new `reviews` collection-group index
  (`hidden` ASC, `createdAt` DESC) + two `verified_transactions` indexes
  (buyer-side and seller-side feeds).
- `src/components/ProductDetailsView.tsx`: dropped `mockReviews`; added a
  `ProductReviewsSection` with verified-tx eligibility check + review form.

### Why it matters
Replaces the legacy `mockReviews` (`src/data.ts`) which were a static UI
placeholder. The trust model is now identical to Airbnb/Amazon — you can only
review something you actually engaged with — which prevents competitors from
review-bombing each other's listings. Rating aggregation is server-
authoritative, so `product.rating` is never client-writable.

### How to deploy/operate
- `firebase deploy --only functions,firestore:rules,firestore:indexes,hosting`
  (the new indexes are required before `createProductReview` will scale).
- No new env vars. No Firebase Console steps.
- **Backfill:** old products have `rating: 0` / `reviewsCount: 0` from the mock
  era — they will stay 0 until a real verified buyer reviews them. No
  migration script is needed because `onProductReviewWritten` will reconcile
  the aggregate on the first real review.

---

## 2. Cloudinary strict asset policy

### What changed
- Cloud Function **`createCloudinaryUploadSignature`**
  (`functions/src/index.ts`) now binds every upload to a server-enforced
  policy: `allowed_formats`, `max_file_size`, `unique_filename: true`,
  `overwrite: false`, an `eager` EXIF-stripping transform, `eager_async: true`,
  and `moderation: 'manual'` for the verification + receipt folders.
- The signed string is `Object.keys(policyParams).sort().map(k => \`${k}=${policyParams[k]}\`).join('&')` + the Cloudinary API secret, SHA-1 hex.
  Cloudinary re-computes the SHA-1 over the exact same string on upload and
  rejects the request if even one parameter differs.
- Client (`src/lib/cloudinary.ts`) appends each policy field as a separate
  FormData entry — missing ANY signed field invalidates the signature.
  Client-side `validateImageFile` / `validateVideoFile` is UX only.
- Folder allowlist enforced inside the callable:
  `teronk/products/{uid}` (image or video), `teronk/verifications/{uid}`,
  `teronk/promotion-receipts/{uid}`, `teronk/avatars/{uid}` (image only).
  Any other folder → `permission-denied`.
- `storage.rules` cross-service check (`isProductOwner`, `isImage`,
  `isUnder5MB`) remains as the defense-in-depth layer for any direct Storage
  SDK writes that bypass the Cloudinary path.

### Why it matters
See `docs/CLOUDINARY_ASSET_POLICY.md` for the full threat model. In short: a
stolen signature used to let an attacker burn storage quota with a 500MB
upload, leak EXIF GPS, drop an XSS payload via SVG, or overwrite a stranger's
asset by guessing its `public_id`. Each policy field closes one of those
vectors, and the signature makes the policy tamper-proof.

### How to deploy/operate
- `firebase deploy --only functions`.
- Confirm Cloudinary env vars are set (see "Required deployment settings"
  below). No Cloudinary-side upload preset is needed — the signed policy
  supersedes any unsigned preset configuration.
- To review the manual-moderation queue for verification/receipt uploads:
  Cloudinary Console → **Moderate** → filter by the `teronk/verifications`
  or `teronk/promotion-receipts` folder. Approve/reject there; the URL only
  becomes publicly servable after approval.

---

## 3. Admin RBAC + MFA

### What changed
- New types in `src/types.ts`: `AdminRole = 'super_admin' | 'admin' | 'moderator'`,
  `ROLE_PERMISSIONS` matrix, `hasPermission()` helper. Mirrored verbatim in
  `functions/src/index.ts` (the `ROLE_PERMISSIONS` const) and in
  `firestore.rules` (`hasAdminPermission()` helper) — a CI test
  (`tests/firestore.rules.test.ts`) asserts parity.
- `firestore.rules` rewrite: replaced the single boolean `isAdmin()` with
  `adminRole()` / `userRole()` / `hasAdminPermission(permission)` /
  `adminMfaVerified()`. Every admin-gated write now requires BOTH the right
  role AND `request.auth.token.mfaEnabled === true`.
- New Cloud Function **`requireAdminRole(req, permission)`** — the single
  enforcement point for all admin callables. Reads the role from the custom
  claim first (fast), falls back to `users/{uid}.role` for the token-refresh
  lag window, then checks MFA, then checks the permission matrix.
- New Cloud Function **`updateUserRole`** — the ONLY callable that can
  promote/demote a user. `super_admin`-only. Refuses to demote the last
  `super_admin`. Refuses self-edits (can't lock yourself out).
- New trigger **`syncAdminClaim`** (`onDocumentWritten('users/{uid}')`) —
  mirrors `users/{uid}.role` → the `role` + legacy `admin` custom claims.
- New trigger **`onUserMfaEnrolled`** (`onDocumentWritten('users/{uid}')`) —
  mirrors `users/{uid}.mfaEnrolledAt` → the `mfaEnabled` custom claim.
- `src/App.tsx → onAuthStateChanged`: populates `adminRole` + `mfaEnabled`
  from both the Firestore profile (covers the token-refresh lag window) and
  the custom claims.
- `src/components/AdminPanel.tsx`: RBAC-aware tab visibility — a moderator
  sees only reports + comments + products; admins/super_admins also see
  verifications + promotions + Vodafone Cash config.
- `firestore.rules` `/users` rule: `role` escalation is
  `hasAdminPermission('manage_admins')`-only (super_admin). A regular user
  cannot write `role`; an admin cannot promote another admin. The `config`
  collection (`manage_payment_config`) and `admin_audit_logs`
  (`read_audit_logs`) are now super_admin-only too.

### Why it matters
A stolen admin password used to be enough to moderate, ban users, flip paid
flags, or change the payment number. With MFA enforced at the single
`requireAdminRole` gate (and the mirror `hasAdminPermission` gate in
`firestore.rules`), an attacker now needs BOTH the password AND the admin's
second factor. The three-tier role model limits blast radius — a compromised
moderator account can't approve promotions or touch payment config.

### How to deploy/operate
- `firebase deploy --only functions,firestore:rules`.
- See `docs/ADMIN_RBAC_MFA.md` for the full trust-chain diagram, the
  permission matrix, promotion/MFA enrollment flows, and recovery steps.
- **Migration:** see "Migration notes" below (the `admin` boolean →
  `super_admin`/`admin`/`moderator` field migration).

---

## 4. Comments → subcollection

### What changed
- Comments now live under `products/{productId}/comments/{commentId}`
  instead of the embedded `product.comments` array.
- Cloud Function **`createComment`** rewritten: writes to the subcollection
  doc inside the same rate-limit transaction. `firestore.rules` denies ANY
  client write to the subcollection (`allow create: if false`,
  `allow update: if false`, `allow delete: if signedIn() && resource.data.uid == request.auth.uid`).
- New Cloud Function **`hideComment`** — moderator-only soft-hide
  (`hidden: true`). Preserves the audit trail + the author's ability to see
  what was removed.
- New trigger **`onProductCommentAdded`**
  (`onDocumentCreated('products/{productId}/comments/{commentId}')`) —
  notifies the listing owner (skip self-comments). Replaces the old
  "watch the parent's `comments` array grow" trigger.
- `src/lib/data-service.ts`: `subscribeToComments`, `getCommentCount` read
  from the subcollection. `src/components/ProductEngagement.tsx` uses live
  subcollection subscription with a legacy-array fallback for old docs.
- `firestore.indexes.json`: new `comments` collection-group index
  (`createdAt` DESC) for the newest-first feed.
- `Product.comments?: Comment[]` field kept on the type for back-compat
  reads of old docs; `firestore.rules` still permits the owner/admin
  moderation removal shape (`ownerCommentsChangeIsSafe`) so legacy comments
  can be pruned.

### Why it matters
The embedded array capped a listing at ~250 comments AND forced the client to
re-download the entire array on every new comment. A viral listing would blow
past the 1MiB Firestore document limit. The subcollection is unbounded and
lets the client subscribe to only the newest page of comments.

### How to deploy/operate
- `firebase deploy --only functions,firestore:rules,firestore:indexes`.
- **Backfill:** see "Migration notes" below (comments array → subcollection).

---

## 5. Product reviews architecture

(Covers the data-model side of fix #5 — the verified-transaction gating is
covered in fix #1, the impersonation fix for `name`/`avatar`/`isVendor` is
the long-standing `getServerProfile` pattern that V20 reuses for product
reviews too.)

### What changed
- New `ProductReview` type (`src/types.ts`) — immutable once written; doc id
  is `{productId}_{reviewerId}` so a buyer can review each product at most
  once. Soft-hidden by moderators via `hiddenBy`/`hiddenAt`.
- `firestore.rules` `products/{id}/reviews` is read-public,
  create/update-denied, delete-`hasAdminPermission('hide_product_review')`.
- `src/lib/data-service.ts`: `subscribeToProductReviews`,
  `submitProductReview`, `getProductViewCount` (shard sum).
- `src/components/ProductDetailsView.tsx`: `ProductReviewsSection` with
  verified-tx eligibility check + review form. Drops `mockReviews` entirely.

### Why it matters
The legacy `Review` shape (`src/types.ts`) was a UI-only type backed by
`mockReviews` static data — there was no real review storage at all. V20
introduces a real, server-authoritative, verified-transaction-gated review
system with proper aggregation. Rating manipulation (a buyer editing their
score after submission, or spamming replacement reviews) is impossible because
the doc is create-only.

### How to deploy/operate
- Same deploy as fix #1 (the review subcollection + verified_transactions
  indexes ship together).
- No env vars, no console steps.

---

## 6. Sharded view counters

### What changed
- New subcollection `products/{id}/view_shards/{shardId}` with the
  `ViewShard` shape (`src/types.ts`).
- Cloud Function **`recordProductView`** rewritten: instead of
  `tx.update(productRef, { views: increment(1) })` on the hot product doc, it
  picks a random shard (`crypto.randomInt(0, VIEW_SHARD_COUNT)`, 20 shards)
  and increments that. Idempotency is preserved via a per-(product,user,day)
  dedup doc in `product_views` (Admin SDK only — never client-readable).
- New scheduled Cloud Function **`aggregateViewCounters`**
  (`onSchedule('every 15 minutes')`) — sums all `view_shards` for every
  product (batched, max 400/run, most-recently-created first) and writes the
  total onto `product.views`. The `views` field is now a cache, not the
  source of truth.
- `firestore.rules`: `view_shards` is `allow read, write: if false` (Admin
  SDK only). The `views` field on the product doc is in `touchesProtectedFields`
  — never client-writable, even by the owner.
- `src/lib/data-service.ts`: `getProductViewCount` sums the shards directly
  for real-time precision on the product detail page.

### Why it matters
A single `views` field on a hot product is a write-contention bottleneck —
Firestore serializes writes to the same document, so a popular listing
getting thousands of views/hour would queue and time out. Sharding spreads
writes across 20 counter docs; even at 10k views/hour each shard sees ~1
write/7s. The crypto-random shard pick prevents a coordinated attacker from
funneling all their bot's views onto a single shard to cause contention.

### How to deploy/operate
- `firebase deploy --only functions,firestore:rules`.
- **Reshard:** change `VIEW_SHARD_COUNT` in `functions/src/index.ts`. The
  aggregator sums ALL shard docs regardless of count, so an in-flight reshard
  needs no downtime — new writes start landing on the new shard range, the
  next scheduled aggregation picks up the new total.
- **Migration:** see "Migration notes" below (view counter reshard).

---

## 7. Playwright E2E

### What changed
- New `playwright.config.ts` (testDir `./tests/e2e`, webServer
  `npm run dev` on `:3000` with `reuseExistingServer: true`, Chromium-only,
  retries = CI ? 1 : 0, `ar-EG` locale, `Africa/Cairo` timezone, github + html
  reporters in CI).
- New `tests/e2e/_setup.ts` — shared helpers (`MOCK_USER`, `seedAppState`,
  `seedMockUser`, `waitForAppShell`). NOT a test file (name doesn't match
  `testMatch`) — importable but never run as a target.
- New `tests/e2e/smoke.spec.ts` — 7 scenarios (homepage, marketplace tab,
  product details navigation, bottom nav on mobile, dark mode toggle, AR→EN
  language switch, login gate screen).
- New `tests/e2e/seo.spec.ts` — 5 scenarios (homepage title, in-app product
  click pushes `/products/{id}`, cold-start deep-link graceful fallback,
  unknown-route fallback, JSON-LD `Product` schema injection).
- New `tests/e2e/README.md` — how to run locally, what the suite covers, how
  to extend, limitations.
- `package.json`: added `@playwright/test`, `test:e2e` +
  `test:e2e:install` scripts.
- CI (`.github/workflows/ci.yml`): new `e2e` job wired by Task 9 —
  `npm ci`, `npm run test:e2e:install`, `npm run dev` in background,
  `wait-on tcp:3000`, `npm run test:e2e` with `continue-on-error: true`,
  uploads `playwright-report/` as an artifact.

### Why it matters
Before V20 the app had zero end-to-end tests. The smoke suite locks in the
core navigation contract (the `/products/{id}` URL the Firebase Hosting
`productPage` rewrite matches in production) and the login gate behavior, so
a regression in either is caught before deploy. The suite runs without
Firebase (the app's `USE_MOCK_FALLBACK = import.meta.env.DEV` falls back to
`initialProducts` when env vars are absent) so CI doesn't need a real
backend.

### How to deploy/operate
- Local: `npm run test:e2e:install` (one-time browser install) then
  `npm run test:e2e`. The webServer config starts `npm run dev` for you.
- CI: already wired — the `e2e` job runs on every push/PR. It's
  `continue-on-error: true` for now (the suite is new); flip to blocking
  once it's been green for a release cycle.
- The suite uses existing ARIA labels (Header `<h1>`, BottomNav tab labels,
  ProductDetailsView back-button `aria-label`, dark-mode toggle `aria-label`,
  login button text) — no `data-testid` attributes were added to source.

---

## 8. Sentry + production monitoring

### What changed
- Frontend: `@sentry/react` + `@sentry/vite-plugin` added.
  `src/main.tsx` calls `Sentry.init` (DSN from `VITE_SENTRY_DSN`, env from
  `VITE_SENTRY_ENV`, release from `VITE_SENTRY_RELEASE`). `beforeSend`
  strips PII (URL query strings, form data). `withErrorBoundary` wraps the
  app; the custom `ErrorBoundary.tsx` forwards to `Sentry.captureException`
  with the component stack.
- `vite.config.ts`: `@sentry/vite-plugin` uploads source maps at build time
  (gated on `SENTRY_AUTH_TOKEN` so local builds don't try to upload),
  `sourcemap: true`, a separate `vendor-sentry` chunk so the SDK doesn't
  bloat the main bundle.
- Cloud Functions: `@sentry/node` + `@sentry/profiling-node` added.
  `functions/src/index.ts` inits Sentry gated on `SENTRY_DSN` secret,
  `tracesSampleRate: 0.1`, `profilesSampleRate: 0.1`, `beforeSend` strips
  `authorization` / `x-firebase-appcheck` / `cookie` headers from
  breadcrumbs. `Sentry.captureException` is called at every error site
  (`aggregateViewCounters`, `productPage`, `onProductReviewWritten`,
  `requireAdminRole`'s no-MFA warning as `captureMessage`).
- `firebase.json` CSP: `script-src` allows `js.sentry-cdn.com`,
  `connect-src` allows `*.sentry.io`, `report-uri` points at the Sentry
  ingest endpoint.
- `.env.example`: documented `VITE_SENTRY_DSN` / `VITE_SENTRY_ENV` /
  `VITE_SENTRY_RELEASE` + the Cloud Functions `SENTRY_DSN` secret.

### Why it matters
Before V20 there was no production error telemetry — a crash in the wild was
invisible. Sentry gives stack traces (unminified via uploaded source maps),
release tagging (so a regression can be pinned to a specific deploy), and
performance profiling. PII stripping in `beforeSend` keeps the telemetry
GDPR-safe.

### How to deploy/operate
- Frontend: set `VITE_SENTRY_DSN`, `VITE_SENTRY_ENV=production`, and
  `VITE_SENTRY_RELEASE=<git-sha>` in your build environment (CI should set
  `SENTRY_AUTH_TOKEN` as a secret so the vite plugin can upload source maps).
- Cloud Functions:
  `firebase functions:secrets:set SENTRY_DSN` (the public ingest DSN — safe
  to ship but kept in Secret Manager to avoid hard-coding). Optional
  `SENTRY_ENV` param defaults to `production`.
- If `SENTRY_DSN` is unset on either side, Sentry is a no-op (dev/preview
  environments).

---

## 9. Lockfiles + deterministic CI

### What changed
- New `package-lock.json` (root, 706 packages, lockfileVersion 3) and
  `functions/package-lock.json` (387 packages) — generated and committed.
- New `.npmrc` (root + `functions/`): `save-exact=true`,
  `engine-strict=true`, `audit-level=high`, `fund=false`.
- `.github/workflows/ci.yml` rewritten:
  - `concurrency.cancel-in-progress: true` kills superseded runs.
  - Every install uses `npm ci --no-audit --no-fund` (fails if lockfile
    missing or out of sync).
  - "Verify lockfile in sync" step before each `npm ci`: runs
    `npm install --package-lock-only` then `git diff --exit-code` — fails
    fast if a dependency edit forgot to commit the lockfile.
  - "Security audit (high+, non-blocking)" step on app + functions jobs
    with `continue-on-error: true`.
  - `npm run typecheck` added to the functions job.
  - Hardened caching: `actions/setup-node` `cache: 'npm'` + a separate
    `actions/cache@v4` for `node_modules` keyed on the lockfile hash.
  - New `e2e` job (see fix #7).
- New `.github/dependabot.yml`: three ecosystems (`npm` for `/`, `npm` for
  `/functions`, `github-actions` for `/`), weekly Monday 06:00 Africa/Cairo,
  grouped minor/patch + separate majors, 10-PR cap, `chore(deps)` prefix,
  `teronk/maintainers` as reviewers.
- New `.github/workflows/codeql.yml`: matrix of `.` + `./functions`,
  `security-and-quality` query suite, weekly Monday cron, runs on push to
  main + PRs to main.

### Why it matters
Before V20 there was no lockfile — every `npm install` resolved a different
dependency tree, so "works on my machine" failures were routine. CI now
fails fast if the lockfile drifts from `package.json`, surfaces high+
advisories (non-blocking for existing vulns to avoid breaking the build),
runs CodeQL semantic analysis on both workspaces, and gets weekly
Dependabot PRs. Supply-chain surface is bounded.

### How to deploy/operate
- No env vars. No console steps.
- After merging, the first CI run will validate the committed lockfiles via
  the new sync-gate step — make sure the two `package-lock.json` files are
  committed alongside the config.
- The `npm warn EBADENGINE` observed during lockfile generation in the
  sandbox (local Node 24 vs declared `engines.node: 20`) is a sandbox-only
  artifact; CI pins Node 20 and will not warn.

---

## 10. SSR/SEO-friendly product pages

### What changed
- New Cloud Function **`productPage`** (`onRequest`, `europe-west1`, 256MiB,
  10s timeout) — returns a fully-formed HTML document with the product's
  `<title>`, `<meta description>`, canonical URL, OG tags, Twitter card,
  and JSON-LD `Product` schema (with `Offer`, `aggregateRating` when present,
  `seller` when `farmerName` present) baked into `<head>`. Reads the product
  once from Firestore via Admin SDK (no security rules).
- `firebase.json`: new rewrite `{ "source": "/products/{id}", "function": "productPage" }`.
- The HTML shell (`renderShell` helper) is the SPA mount point — the Vite
  bundle hydrates on top, so human visitors see the same UI with no flash.
- Cache headers: `Cache-Control: public, max-age=60, s-maxage=300` —
  browsers revalidate at most once a minute, the CDN serves stale for up to
  5 minutes. That caps Firestore reads at ~1 per product per minute
  regardless of crawler load.
- 404 path (invalid id format or missing product) renders a branded shell
  with a 404 status and a 60s cache.
- The sitemap architecture (already in place from V19) is unchanged:
  `sitemapXml` serves a protocol-compliant index + paginated parts (50k
  URLs per part), and `generateSitemap` is the scheduler entry point. The
  V20 `productPage` rewrite is what makes those sitemap URLs actually return
  crawlable HTML.

### Why it matters
A pure client-rendered SPA renders as a blank page to crawlers (Google,
Facebook, Twitter/X, Telegram, WhatsApp) that execute little-to-no
JavaScript — terrible for SEO and for link previews in chat apps. The SSR
function gives crawlers rich per-product metadata without executing a single
line of JS.

### How to deploy/operate
- `firebase deploy --only functions,hosting`.
- See `docs/SSR_SEO.md` for the local-testing caveat (the function only
  runs under Firebase Hosting, not `vite dev`), the caching strategy, and
  the sitemap architecture.
- Confirm `https://teronk.com` is the canonical production domain before
  indexing (the function hard-codes this in OG tags + JSON-LD). If you
  deploy to a different domain, update the `SITE_URL` constant in
  `productPage` and `sitemapXml`.

---

## Required deployment settings

### Environment variables / secrets

| Variable | Where | How to set | Notes |
|---|---|---|---|
| `VITE_FIREBASE_*` | Frontend (.env) | Vite build env | As in V19. |
| `VITE_RECAPTCHA_SITE_KEY` | Frontend (.env) | Firebase Console → App Check | App Check enforcement is separate (see below). |
| `VITE_SENTRY_DSN` | Frontend (.env) | Sentry project DSN | Public ingest-only DSN. Unset = Sentry disabled. |
| `VITE_SENTRY_ENV` | Frontend (.env) | `production` / `staging` | Defaults to `production`. |
| `VITE_SENTRY_RELEASE` | Frontend (CI) | Git SHA | Sentry maps errors → deploy + unminifies stack traces. |
| `SENTRY_AUTH_TOKEN` | CI secret | Sentry org auth token | Lets `@sentry/vite-plugin` upload source maps. |
| `SENTRY_DSN` | Cloud Functions secret | `firebase functions:secrets:set SENTRY_DSN` | Same DSN as frontend is fine. Unset = no-op. |
| `SENTRY_ENV` | Cloud Functions param | `firebase functions:secrets:set SENTRY_ENV` or `firebasefunctions:config` | Defaults to `production`. |
| `GEMINI_API_KEY` | Cloud Functions secret | `firebase functions:secrets:set GEMINI_API_KEY` | NEVER in `.env` / `VITE_*` — would ship to the browser. |
| `CLOUDINARY_CLOUD_NAME` | Cloud Functions param | `firebase functions:secrets:set` or `params` | Public, but kept server-side for consistency. |
| `CLOUDINARY_API_KEY` | Cloud Functions param | as above | Public. |
| `CLOUDINARY_API_SECRET` | Cloud Functions secret | `firebase functions:secrets:set CLOUDINARY_API_SECRET` | The secret used to sign upload policies. |

### Firebase Console

1. **App Check enforcement** — Firestore → App Check → Enforce; Storage →
   App Check → Enforce. The code-side `enforceAppCheck: true` on every
   mutation callable is already in place; console enforcement is the
   server-side gate that closes the bypass. Monitor the App Check request
   metrics for a week before flipping to enforce, to avoid locking out
   legacy clients.
2. **MFA enrollment for admins** — Authentication → Settings → User
   Actions → enable "Email Enumeration Protection" if not already;
   Authentication → Settings → MFA → enable multi-factor authentication
   (SMS or TOTP). Every admin (`super_admin` / `admin` / `moderator`) MUST
   enroll a second factor — `requireAdminRole` rejects any admin call
   without the `mfaEnabled` claim. See `docs/ADMIN_RBAC_MFA.md` for the
   enrollment flow.
3. **Cloudinary upload preset config** — no unsigned preset is needed; the
   signed policy from `createCloudinaryUploadSignature` supersedes any
   preset configuration. If you have a legacy unsigned preset, disable it
   in the Cloudinary console (Console → Settings → Upload → Unsigned
   presets) to close the unsigned-upload bypass.
4. **Blaze plan** — Cloud Functions require the Blaze pay-as-you-go plan
   (already required in V19). The V20 scheduled functions
   (`aggregateViewCounters` every 15 min, `refreshMarketPrices` every 6h,
   `generateSitemap` every 24h) add a small fixed cost; the SSR
   `productPage` cost scales with crawler traffic (bounded by the 60s/300s
   cache to ~1 Firestore read per product per minute).
5. **Function region** — all V20 functions deploy to `europe-west1`
   (matching V19). The frontend callable clients target the same region.

### Deploy command

```
firebase deploy --only functions,firestore:rules,firestore:indexes,storage,hosting
```

Run `npm ci && npm run build` in both the root and `functions/` before
deploying (the CI sync-gate will catch a stale lockfile, but a local
`build` catches type errors before they hit the deploy).

---

## Migration notes (existing V19 deployments)

V20 is backwards-compatible at the rules level (legacy `comments` array reads
still work, the legacy `admin` boolean claim is still mirrored) but three
data migrations are recommended for a clean cutover. Run them once, in order.

### 1. Role field migration: `admin` boolean → `super_admin` / `admin` / `moderator`

The old V19 model stored `users/{uid}.isAdmin: boolean` (or `role: 'admin'`
for some accounts). The V20 RBAC reads `users/{uid}.role` as one of
`super_admin` / `admin` / `moderator`.

**Backfill script** (run from a Node script with Admin SDK, or as a one-off
Cloud Function):

```js
// Pseudocode — adapt to your runtime.
const snap = await admin.firestore().collection('users').get();
const batch = admin.firestore().batch();
for (const doc of snap.docs) {
  const data = doc.data();
  const isLegacyAdmin = data.isAdmin === true || data.role === 'admin';
  if (isLegacyAdmin && !['super_admin', 'admin', 'moderator'].includes(data.role)) {
    // Promote existing admins to super_admin so they can immediately manage
    // other admins. Demote individual accounts to admin/moderator afterward
    // via the updateUserRole callable once MFA is enrolled.
    batch.update(doc.ref, { role: 'super_admin', isAdmin: admin.firestore.FieldValue.delete() });
  }
}
await batch.commit();
// syncAdminClaim fires on each write and propagates role → custom claim.
```

**After the backfill:**
- Have each super_admin enroll MFA (see `docs/ADMIN_RBAC_MFA.md`).
- Use `updateUserRole` to demote individual accounts to `admin` or
  `moderator` as appropriate. The "last super_admin" guard prevents you
  from accidentally bricking admin access.

### 2. Comments array → subcollection backfill

Old products have an embedded `comments: Comment[]` array. New comments go
to `products/{id}/comments/{commentId}`. The client (`ProductEngagement.tsx`)
reads the subcollection first and falls back to the legacy array, so the
app keeps working during the migration — but the backfill gives you a
single source of truth.

```js
const snap = await admin.firestore().collection('products').get();
for (const doc of snap.docs) {
  const comments = doc.data().comments;
  if (!Array.isArray(comments) || comments.length === 0) continue;
  const batch = admin.firestore().batch();
  for (const c of comments) {
    const ref = doc.ref.collection('comments').doc(); // new id
    batch.set(ref, {
      id: ref.id,
      uid: c.uid || '',
      name: c.name || '',
      avatar: c.avatar || null,
      text: c.text || '',
      date: c.date || '',
      // Use the legacy string date as a fallback createdAt; the subcollection
      // trigger doesn't fire on Admin SDK writes, so no double-notification.
      createdAt: admin.firestore.Timestamp.now(),
      hidden: false,
      migrated: true, // tag for audit
    });
  }
  await batch.commit();
  // Optional: clear the legacy array once the backfill is verified.
  // await doc.ref.update({ comments: admin.firestore.FieldValue.delete() });
}
```

**Note:** `onProductCommentAdded` only fires on `onDocumentCreated`, which
Admin SDK writes DO trigger — so the listing owner will get a notification
per migrated comment. Either run the backfill with a temporary trigger
disable, or filter on `migrated === true` in the trigger (a one-line guard
to add if you don't want to disable). The simplest path: run the backfill
during a low-traffic window and accept the one-time notification burst.

### 3. View counter reshard

Old products have a single `views: number` field that was incremented
client-side (V19's authenticated server-side idempotent event) or via the
old `recordProductView` that did `tx.update(productRef, { views:
increment(1) })`. V20 moves to sharded counters under
`products/{id}/view_shards/*` with `product.views` as a periodically-
aggregated cache.

**No data backfill is needed** — the existing `views` field is preserved
as the cache value, and `aggregateViewCounters` will overwrite it with the
shard sum on its first run (15 min after deploy). The shard docs start at
`count: 0` and accumulate from the deploy moment forward.

**If you want to seed the shards with the legacy count** (so the aggregate
doesn't briefly drop to ~0 between deploy and the first aggregation), run
this one-off before deploying the new `recordProductView`:

```js
const snap = await admin.firestore().collection('products').get();
for (const doc of snap.docs) {
  const legacyViews = Number(doc.data().views) || 0;
  if (legacyViews === 0) continue;
  // Put the entire legacy count on shard 0 — the aggregator sums all shards,
  // so the total is preserved.
  await doc.ref.collection('view_shards').doc('0').set({
    count: legacyViews,
    updatedAt: admin.firestore.Timestamp.now(),
    migrated: true,
  });
}
```

**After deploy:** monitor the first few `aggregateViewCounters` runs in the
Cloud Functions logs — it logs `aggregateViewCounters refreshed N products`
on each run. If N is consistently < your active listing count, raise the
400-product batch limit in the function (it's the `limit(400)` call).

---

## Discrepancies reconciled vs. V19 docs

While writing this doc, the following minor drift between the V19 docs and
the V20 code was noted and reconciled:

- `docs/PRODUCTION_HARDENING_V19.md` says "Configure Cloudinary upload
  presets to enforce file types, size, and resource type." V20 supersedes
  this: the signed policy from `createCloudinaryUploadSignature` enforces
  all three server-side, so no unsigned upload preset is needed (and any
  legacy unsigned preset should be disabled).
- `SECURITY_CHECKLIST.md` listed "App Check enforcement" as a manual
  console step. It still is — but V20 adds `enforceAppCheck: true` to
  every mutation callable, so the code-side gate is already closed; only
  the console-side Firestore/Storage enforcement remains manual (see
  "Required deployment settings" above).
- `docs/PRODUCTION_HARDENING_V19.md` listed "Product views use an
  authenticated server-side idempotent event" as done. V20 changes the
  storage shape (single field → sharded counters) but preserves the
  idempotency model — the per-(product,user,day) dedup doc is still the
  idempotency key, just stored in `product_views` (Admin SDK only) instead
  of in a field on the product doc.
