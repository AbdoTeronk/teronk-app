# v38 Fixes Applied (Round 3 — applied via chat, NOT build/test-verified)

⚠️ **Verification status**: every change below was verified by direct static
inspection of the source (grep + manual read of surrounding context), NOT by
running `tsc`/`eslint`/`vite build`/`vitest`. This sandbox has no network
access to the npm registry, so `npm install` fails (403) and none of the
project's own tooling could be executed. Treat this file as "changes applied
and spot-checked," not as "build-verified" — run the full verification
matrix (see FIXES_v38_round2.md) locally or via Claude Code before shipping.

## Security fix: unsafe media URL gap closed in 10 components

`OptimizedImage.tsx` already gated `src` through `isSafeMediaUrl()` (allowlist:
`res.cloudinary.com`, `firebasestorage.googleapis.com`,
`lh3.googleusercontent.com`). 10 components rendered user-controlled URLs
(avatars, product images, ID verification docs, payment receipts) via raw
`<img src={...}>` with no such gate — an attacker-controlled avatar/product-
image URL would render unfiltered for every viewer, including in the admin
panel (ID docs, payment proofs).

Fixed (gated via `safeMediaUrl()`/`isSafeMediaUrl()` + the new shared
`SAFE_MEDIA_FALLBACK_SVG` constant, added to `src/lib/url-safety.ts`):

- `VendorVerificationPanel.tsx` — ID image, selfie
- `Header.tsx` — user avatar
- `AddProductView.tsx` — product image preview
- `AdminPanel.tsx` — vendor ID doc, 2x product thumbnail (moderation queues)
- `ProductEngagement.tsx` — commenter avatar, current-user avatar
- `ProfileView.tsx` — 2x product thumbnail (favorites / my listings)
- `VendorRatingModal.tsx` — reviewer avatar
- `ProductDetailsView.tsx` — image-gallery thumbnail, reviewer avatar
- `ProfileEditor.tsx` — avatar preview

**Intentionally left ungated** (confirmed local-only, not remote/cross-user
data — gating would break the feature): `ProfileView.tsx`'s
`paymentReceipt.adMediaFile`, `adMediaFile`, `profileReceiptPhoto` — all three
are `blob:`/`data:` URLs from the current user's own in-progress file input
(via `URL.createObjectURL` / `FileReader`), never persisted-then-reloaded
remote URLs, so `isSafeMediaUrl`'s `https://`-only allowlist would break the
pre-upload preview. `ChatModal.tsx` and one `AdminPanel.tsx` avatar path
(`v.idImageUrl`/`v.selfieUrl`) were already gated before this round.

Deduplicated `FALLBACK_SVG` into `SAFE_MEDIA_FALLBACK_SVG` (exported from
`url-safety.ts`) so `OptimizedImage.tsx` and all 10 fixed call sites share
one constant instead of each defining their own copy.

## Lint cleanup: unused lucide-react icon imports removed

Removed confirmed-unused (zero references in file body, verified by regex
scan across every `.tsx` file, not just the two files the round-2 report
flagged):

| File | Removed |
|---|---|
| `ProfileView.tsx` | `ShieldAlert, Star, Mail, ChevronLeft, ChevronRight, FileText, CreditCard, Image as ImageIcon, Settings` |
| `TeronkLogin.tsx` | `Sparkles, MessageCircle, ExternalLink, UserPlus, Globe, Check, HelpCircle, RefreshCw` |
| `App.tsx` | `Smartphone` |
| `LandsView.tsx` | `Filter` |
| `AdminPanel.tsx` | `ChevronDown` |
| `ChatModal.tsx` | `MessageSquare` |
| `TransportView.tsx` | `CheckCircle2` |
| `ServicesView.tsx` | `Briefcase, ShieldAlert` |
| `ProductDetailsView.tsx` | `Sparkles, MessageCircle, Video` |

Post-cleanup scan confirms 0 unused `lucide-react` imports remain anywhere
in `src/**/*.tsx`. This should account for most/all of the ~36 ESLint
warnings the round-2 report flagged as deferred (unverified — no `eslint`
run possible here).

## `any`-type audit: already clean

Re-scanned `src` for real TypeScript `any` usage (`: any`, `<any>`, `as any`)
as opposed to the English word "any" in comments/strings. Result: **zero**
real `any`-type usages remain in `src`. The earlier count of ~71→~20 across
sessions was dominated by the plain word "any" in JSX text/comments, not
actual type-safety gaps — no further action needed here.

## Deliberately NOT touched this round (risk vs. verification tradeoff)

- **`messagingInstance` singleton duplication** (`push-notifications.ts` vs
  `firebase/messaging.ts`): inspected both — they expose genuinely different
  public APIs (`push-notifications.ts` → hook-based permission UI, used only
  by `PushPermissionPrompt.tsx`; `firebase/messaging.ts` → simple
  `requestPushToken`/`onForegroundPush`, used by `notifications.ts` +
  `App.tsx`). Firebase's `getMessaging()` is itself idempotent per app, so
  this is a maintainability/DRY issue, not a confirmed running bug. Merging
  two independently-consumed public APIs without the ability to run
  `tsc`/`vitest` here to catch a broken call site was judged higher-risk
  than the problem it fixes. Left deferred, as the round-2 report already
  flagged.
- **i18n migration** (26 components, 730+ `isRtl ? 'ar' : 'en'` occurrences):
  explicitly out of scope for the same reason as round 2 — multi-day,
  high-blast-radius refactor that needs its own sprint with real test runs.
- **`React.memo` on top-level views / motion→CSS splash swap**: performance
  refactors from round 2's deferred list, not attempted here — same
  verification constraint.

## What still must happen before shipping

1. Run `npm install && npx tsc --noEmit && npx eslint src --ext .ts,.tsx && npx vite build && npx vitest run` in an environment with registry access (Claude Code, CI, or locally) and confirm 0 errors / the lint-warning count actually dropped / all tests still pass.
2. Re-run `tests/grep-appcheck-enforced.sh` and the Firestore Rules emulator suite — untouched this round, but not re-verified either.
3. Check git history for any real secret ever committed to the old `.env` (flagged in a previous review turn, still the user's action item).

---

## Round 4 (this turn) — Stripe webhook reconciliation: skeleton → real test

Following a discussion of the remaining 🔴/🟠/🟡 gaps (production legal
config, production env verification, live CI gate runs, payments staging
verification, DR drill execution, staging E2E release policy, component
size, CSP hardening), one item was concretely actionable from chat: the
Stripe webhook-reconciliation E2E test was a **permanent** `test.skip(...)`
with no path to ever running — implemented for real this round. Everything
else in that list needs real infrastructure/legal access (a live GitHub
Actions run, a real production Firebase project, a legal review, an actual
measured DR drill) that cannot be done from a chat sandbox — see the
opinion given in-conversation for why each of those stays a human/infra
action item, not a code change.

**What changed:**

- `tests/e2e/staging-setup.ts` — added `STAGING_STRIPE_WEBHOOK_SECRET` env
  var + `STAGING_WEBHOOK_AVAILABLE`/`STAGING_WEBHOOK_SKIP_REASON`, and
  `computeStripeSignatureHeader()`: a pure Node `crypto` (HMAC-SHA256)
  reproduction of Stripe's documented webhook-signing scheme. No new
  dependency — the original skeleton's stated blocker ("would need the
  Stripe SDK, violates no-new-deps") turned out to be avoidable; Stripe's
  signature scheme is public and simple enough to reproduce with the
  built-in `crypto` module.
- `tests/e2e/staging-payments.spec.ts` — test 2 now captures the real
  `packageId` (from the outgoing `createStripePaymentIntent` request) and
  `paymentIntentId` (from its response) via Playwright network
  interception, best-effort (falls back to a clean skip in test 4 if the
  capture doesn't match). Test 4 replaced the permanent skeleton: builds a
  synthetic `payment_intent.succeeded` event matching what
  `handleStripeWebhook` actually reads (verified against
  `functions/src/payments/stripe.ts` directly — metadata shape is
  `{ uid, productId, packageId, source }`), signs it, POSTs it to
  `{STAGING_URL}/stripe-webhook`, asserts `200`, then verifies the
  Firestore update via the seller's own authenticated UI session (Firestore
  rules already let a user read their own `promotion_requests` doc — see
  `firestore.rules` `/promotion_requests/{requestId}` — so this avoids
  needing a raw REST call to the admin-only, App-Check-enforced
  `getPromotionRequestByIdRemote` callable, which a bare `fetch()` couldn't
  authenticate through anyway).
- `tests/unit/stripe-signature.test.ts` (new) — unit tests for
  `computeStripeSignatureHeader` in isolation: header format, determinism,
  secret/payload sensitivity, default-timestamp behavior, and an
  independent re-derivation via `node:crypto` directly (not through the
  helper) that would catch a construction mistake a self-consistency check
  alone couldn't. This is the one piece of the whole change that's pure
  logic with no live-staging dependency, so it's the one piece actually
  exercised by `npx vitest run` without any external environment.
- `tests/e2e/STAGING_README.md` + `.github/workflows/staging-e2e.yml` —
  documented the new env var and wired it into the CI workflow (as an
  optional GitHub secret — every other staging test is unaffected if it's
  absent).

**What was explicitly NOT attempted, and why:** an earlier design draft of
test 4 tried to verify the Firestore write via a raw `fetch()` call to the
admin-only `getPromotionRequestByIdRemote` callable using the Identity
Toolkit REST API for auth. That callable enforces App Check
(`MUTATION_CALL_OPTIONS = { enforceAppCheck: true, ... }`) — a bare
server-to-server `fetch()` cannot attach a valid App Check token the way
the app's own initialized Firebase SDK does in the browser, so that
approach would have shipped a test that fails for a reason unrelated to
the thing being tested (working App Check enforcement, not a real bug).
Rather than ship that or quietly work around App Check for test
convenience — which would cut directly against "Never trust the client" —
the design was changed to verify through the real UI/session instead.

**Verification status — same caveat as every other round:** this was
written and reasoned through via static inspection (reading
`functions/src/payments/stripe.ts`, `firestore.rules`, `firebase.json`,
existing test patterns) and cross-checked against Stripe's publicly
documented signature-verification algorithm (fetched via web search this
round, since the exact HMAC construction needed to be right — not
assumed). It has **not** been run against a live staging Stripe/Firebase
project, because this sandbox has neither. The one part that IS verified
by actual test execution, once someone runs `npx vitest run` in an
environment with dependencies installed, is `stripe-signature.test.ts` —
pure logic, no staging dependency. Before relying on test 4 in a real
release gate, run it once against real staging and fix whatever the first
live run surfaces (expected for any first live E2E run — a mismatched
button label, a slightly different callable response envelope, etc. —
not a sign the design is wrong).

---

## Round 5 (this turn) — messagingInstance dedup, done safely

Earlier rounds explicitly deferred this (flagged as "merge risk — two
independently-consumed public APIs"). Re-examined it: the duplication was
never in the *public* APIs (those stayed genuinely different and are
untouched) — it was two private, internal `getMessagingInstance()` helper
functions with their own `let messagingInstance` cache, one in
`src/lib/firebase/messaging.ts`, one in `src/lib/push-notifications.ts`,
both wrapping the same `getFirebaseApp()` singleton (confirmed:
`push-notifications.ts` imports `getFirebaseApp` via `./firebase` →
`export * from './firebase/index'` → same module as `firebase/messaging.ts`
imports directly from `./app`).

**What changed:**
- `src/lib/firebase/messaging.ts` — `getMessagingInstance()` is now
  `export`ed (was private) and adopts the more efficient early-return
  pattern from the `push-notifications.ts` copy (skip the async
  `isSupported()` re-check once the instance is already cached).
- `src/lib/push-notifications.ts` — its own duplicate `messagingInstance`
  variable + `getMessagingInstance()` function removed; imports the shared
  one from `firebase/messaging.ts` instead. Dropped the now-unused
  `getMessaging`, `isSupported`, `Messaging` (type), and `getFirebaseApp`
  imports. `getToken`/`onMessage` (still used directly at their existing
  call sites) stay imported from the `firebase/messaging` SDK package as
  before.

**Why this was safe to do (unlike the deferred version):** zero change to
either file's exported public surface — `requestPushToken`,
`onForegroundPush` (messaging.ts) and `getFcmToken`, `useForegroundPush`,
`getNotificationPermission`, `requestNotificationPermission`
(push-notifications.ts) keep identical signatures and behavior. Every
caller (`PushPermissionPrompt.tsx`, `Header.tsx`, `App.tsx`,
`notifications.ts`) is unaffected — none of them touch
`getMessagingInstance` directly, only the higher-level exports. Verified
by grep that no other file references either module's internal
`messagingInstance`/`getMessagingInstance` names, and re-ran the brace/
import balance checks on both edited files.

**Same caveat as everything else this session:** verified by static
reading + grep, not by running `tsc`/`vitest`/`vite build` — no network
in this sandbox. Also re-ran the round-3 regression checks (unsafe `<img>`
scan, real `any`-type scan, unused lucide-react import scan) before
packaging this round — all still clean, no regressions introduced.
