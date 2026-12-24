# Security hardening log

## v7 (as received)
Claimed: "Admin roles, stricter Firestore rules, Cloudinary-ready structure,
Firebase-first architecture roadmap." — **not accurate**: `firestore.rules`
allowed any signed-in user to update/delete any product, transport provider,
or service provider; the admin panel UI was visible to every user regardless
of role and only changed a local, per-browser `localStorage` value.

## v7.1 (this pass)
- `firestore.rules`: product/provider `update`/`delete` now require the
  caller to be the document's `ownerId` or an admin (`isAdmin()`).
  `isFeatured`/`isPromoted` can only be flipped by an admin.
- `users/{userId}`: a client can never set its own `role` to `admin`
  (blocked on both create and update) — closes the self-escalation path
  that any Firestore-based role check would otherwise be vulnerable to.
- `transport_providers` / `service_providers` writes restricted to admin
  (these models have no `ownerId` — confirm this matches intent; if
  companies should self-manage their own listing, add `ownerId` to the
  model first, then relax this rule).
- New `config/{doc}` collection (public read, admin-only write) backs the
  payment-number setting — see `paymentConfig.ts`.

## Still open (not done in this pass — needs your environment/decisions)
- Firebase Email Verification, App Check, Phone Auth, rate limiting —
  see `SECURITY_CHECKLIST.md`.
- True admin provisioning (custom claims via a trusted backend/Cloud
  Function) instead of a Firestore `role` field.
- `npm audit` — not run here (sandbox has no network access).

## v8.1 (this pass — admin panel + rules audit)
- **Fixed a real functional/security mismatch**: `products` `allow update`
  previously required `ownerId == request.auth.uid`, which meant liking or
  commenting on someone else's listing (`toggleLike`, `addComment`) was
  silently rejected by Firestore for every user except the product's own
  owner — the app just swallowed the error into `console.error`. Added
  `onlyTouchesEngagementFields()` so any signed-in user can update ONLY
  `likes` / `likedBy` / `comments` on someone else's product, and nothing
  else (price, description, ownerId, etc. still locked to the owner/admin).
- `ownerId` is now explicitly immutable on `update` — previously an owner
  (or a bug) could silently change a product's `ownerId` on any edit.
- Added `commentIsWellFormed()`: a comment-adding write must add exactly
  one comment, non-empty, ≤1000 chars, and `uid` must match the caller —
  stops someone forging a comment "from" another user or bulk-rewriting
  the array in one request.
- Added length caps on `products.title` (≤200) and `products.description`
  (≤5000) at create time, and on `vendor_verifications.idImageUrl` /
  `selfieUrl` (≤2000) — basic junk/storage-abuse guardrails. Firestore
  rules can't do true per-user rate limiting (e.g. "max 5 posts/hour")
  without an extra tracking collection + Cloud Function; that's still open.
- New `AdminPanel.tsx` (verification requests / comment moderation /
  product moderation / featured-ad approval) only renders for
  `currentUser.role === 'admin'` — but as always, the UI gate is
  convenience only; `firestore.rules` is the actual enforcement, and the
  panel's actions (`reviewVerification`, `deleteProduct`, `updateProduct`
  for `isFeatured`) all go through the already-restricted rules above.
- Found (but did NOT fix — needs your decision): `AddProductView.tsx` was
  writing `isFeatured`/`isPromoted: true` directly on listing creation,
  which the `create` rule explicitly forbids (`get('isFeatured', false) ==
  false`). That write would have failed against real Firestore and
  silently fallen back to local-only storage. Now creates with both
  `false` plus a new `promotionRequested` flag that the Admin Panel
  approves.

## Not fixable from this codebase (needs action in your provider dashboards)
- **Cloudinary dashboard state**: the client source now permits signed uploads only and fails closed if the callable signer is unavailable. This source change does not disable legacy unsigned presets already configured in the Cloudinary account. Disable or convert every legacy unsigned preset in the Cloudinary dashboard, then verify the result with a direct upload test. Firebase Spark cannot deploy the callable signer; secure uploads require a trusted server runtime (for example, an eligible Firebase Functions plan or an independently hosted signer).
- `npm audit` for dependency CVEs — still not run (no network access in
  this sandbox); run it in your own environment before shipping.
