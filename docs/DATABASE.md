# Database

> Reference for every Firestore collection in the Teronk marketplace,
> current as of V21. Each entry covers the schema, fields, indexes,
> retention, access rules, write volume estimate, and read patterns.

## Overview

- **Engine:** Firestore in Native mode.
- **Region:** `europe-west1` (matches the Cloud Functions region for
  low-latency callable reads/writes).
- **Top-level collections:** 17.
- **Subcollections:** 4 (`products/{id}/comments`, `products/{id}/reviews`,
  `products/{id}/view_shards`, `community_questions/{id}/answers`,
  `users/{uid}/devices`).
- **Rules:** `firestore.rules` (508 lines, see `docs/SECURITY.md`).
- **Indexes:** `firestore.indexes.json` (18 composite indexes).

## Collections

### `users/{uid}`

User profile + role + vendor status + fraud risk score.

| Field | Type | Notes |
|---|---|---|
| `uid` | string | = doc id. = Firebase Auth uid. |
| `role` | `'super_admin' \| 'admin' \| 'moderator' \| null` | Mirrored to the custom claim by `syncAdminClaim`. |
| `vendorVerified` | boolean | Set by `reviewVerificationRequest`. |
| `vendorVerifiedAt` | timestamp |  |
| `vendorRating` | number | Aggregate, server-maintained. |
| `vendorReviewsCount` | number | Aggregate, server-maintained. |
| `vendorBusinessName` | string? |  |
| `vendorLocation` | string? |  |
| `displayName` | string? | Anonymized to `null` on `deleteMyAccount`. |
| `photoURL` | string? | Anonymized to `null` on `deleteMyAccount`. |
| `phone` | string? | Anonymized to `null` on `deleteMyAccount`. |
| `email` | string? | From Auth; not stored in the doc directly. |
| `createdAt` | timestamp | Set on first sign-in (client writes the doc). |
| `mfaEnrolledAt` | timestamp? | Set by `onUserMfaEnrolled`. |
| `fcmTokens` | string[]? | Legacy push-token array (kept for back-compat). |
| `riskScore` | number (0-100) | V21 Phase 15. Server-authoritative. |
| `riskLevel` | `'low' \| 'medium' \| 'high'` | V21 Phase 15. |
| `riskScoredAt` | timestamp? | V21 Phase 15. |
| `deletedAt` | timestamp? | V20.2 GDPR Art. 17. Non-null = user is anonymized. |

- **Indexes:** `role` (single-field, for `enforceAdminMfa` sweep).
- **Retention:** indefinite (until user self-deletes or admin bans).
- **Access rules:** `read: if isOwner(uid) || readAdminData()`. `create: if isOwner(uid)` + cannot self-set `role`/`vendorVerified`/`mfaEnrolledAt`. `update: if isOwner(uid) && !touchesProtectedUserFields()` || `hasAdminPermission('manage_admins')` || `isSelfDelete()`.
- **Write volume:** ~1 per user (on first sign-in) + occasional profile edits + risk-score writes (server-only, every 60 min for active users).
- **Read patterns:** profile page (owner read), admin panel user list (admin read), `requireAdminRole` (admin claim fallback read).

#### `users/{uid}/devices/{deviceId}`

Push-notification device tokens. V20.1 added this subcollection to
replace the legacy `users/{uid}.fcmTokens` array (which had a 50k-byte
doc-size limit at ~500 tokens).

| Field | Type | Notes |
|---|---|---|
| `uid` | string |  |
| `token` | string | FCM token. 20-4096 chars. |
| `enabled` | boolean | False = soft-disabled (user opted out). |
| `lastSeenAt` | timestamp | Updated on each app open. |
| `platform` | string? | `'web' \| 'ios' \| 'android'`. |

- **Indexes:** none (always queried by `uid` parent).
- **Retention:** pruned when `lastSeenAt` > 90 days (future enhancement; today they accumulate).
- **Access rules:** same as parent `users/{uid}` — `read`/`delete` `if isOwner(uid) || readAdminData()`. `create`/`update` `if isOwner(uid)`.
- **Write volume:** ~1 per device per app install + 1 per app open (`lastSeenAt` update).
- **Read patterns:** `notifyUser` (server-side, queries `where('enabled','==',true).limit(100)`).

### `products/{id}`

Marketplace listings.

| Field | Type | Notes |
|---|---|---|
| `ownerId` | string | = `users/{uid}`. |
| `title`, `titleEn` | string |  |
| `category` | `ProductCategory` |  |
| `listingType` | string? |  |
| `price` | number \| null | Null = "contact for price". |
| `unit`, `unitEn` | string |  |
| `location`, `locationEn` | string |  |
| `rating` | number | Aggregate, server-maintained. |
| `reviewsCount` | number | Aggregate, server-maintained. |
| `farmerName` | string |  |
| `farmerAvatar` | string? |  |
| `ownerVerified` | boolean? |  |
| `farmerRating` | number |  |
| `farmerReviewsCount` | number |  |
| `quantityAvailable` | number |  |
| `quantityUnit`, `quantityUnitEn` | string |  |
| `harvestDate`, `harvestDateEn` | string |  |
| `description`, `descriptionEn` | string |  |
| `images` | string[] | Cloudinary URLs (max 10). |
| `videoUrl` | string? | Cloudinary URL. |
| `phone` | string? |  |
| `countryCode` | string |  |
| `currency` | string |  |
| `lat`, `lng` | number? | Geo query. |
| `likes` | number? |  |
| `likedBy` | string[]? |  |
| `views` | number? | Cached aggregate from sharded counters. |
| `commentCount` | number | V21. Server-maintained subcollection counter. |
| `moderationStatus` | `'approved' \| 'pending' \| 'rejected'` | V21 Phase 16. Default `'approved'` for back-compat. |
| `moderatedAt` | timestamp? |  |
| `moderatedBy` | string? |  |
| `moderationFlags` | string[]? |  |
| `moderationRejectionReason` | string? |  |
| `createdAt` | timestamp |  |

- **Indexes:** `(ownerId, createdAt asc)`, `(moderationStatus, createdAt desc)`.
- **Retention:** indefinite (until owner deletes or admin hard-deletes).
- **Access rules:** `read` if owner OR `moderationStatus == 'approved'` OR `readAdminData()`. `create: if false` (must go through `createProduct`). `update` if owner + `!touchesProtectedFields()` + `!touchesPaidFields()`, OR admin with `delete_product` permission, OR stranger doing only engagement (`likes`/`likedBy`). `delete` if owner OR admin with `delete_product`.
- **Write volume:** ~1 per product (creation) + occasional edits + engagement toggles (high frequency).
- **Read patterns:** marketplace feed (ordered by `createdAt desc`), owner's listings (by `ownerId`), product detail page (by `id`).

#### `products/{id}/comments/{commentId}`

V20 subcollection. Replaces the legacy embedded `comments` array.

| Field | Type | Notes |
|---|---|---|
| `productId` | string |  |
| `uid` | string | Author. |
| `name` | string | Author name (server-derived). |
| `avatar` | string? |  |
| `text` | string | Max 500 chars. |
| `hidden` | boolean? | Soft-hide by moderator. |
| `hiddenBy` | string? |  |
| `hiddenAt` | timestamp? |  |
| `createdAt` | timestamp |  |

- **Indexes:** `createdAt` desc (collection-group, for the global moderation feed).
- **Retention:** indefinite.
- **Access rules:** `read: if true`. `create: if false`. `update: if false`. `delete: if signedIn() && resource.data.uid == request.auth.uid`.
- **Write volume:** ~1 per comment.
- **Read patterns:** product detail page (subcollection query by `createdAt desc`), admin moderation feed (collection-group).

#### `products/{id}/reviews/{reviewId}`

V20 product reviews (verified-transaction-gated).

| Field | Type | Notes |
|---|---|---|
| `productId` | string |  |
| `reviewerId` | string | = buyer uid. |
| `reviewerName` | string | Server-derived. |
| `reviewerAvatar` | string? |  |
| `rating` | number | 1-5. |
| `comment` | string |  |
| `commentEn` | string? |  |
| `transactionId` | string | The VerifiedTransaction that unlocked this review. |
| `hiddenBy` | string? |  |
| `hiddenAt` | timestamp? |  |
| `createdAt` | timestamp |  |

- **Indexes:** `(hidden, createdAt desc)` collection-group, `(productId, hidden, createdAt desc)` collection-group.
- **Retention:** indefinite.
- **Access rules:** `read: if true`. `create: if false`. `update: if false`. `delete: if hasAdminPermission('hide_product_review')`.
- **Write volume:** ~1 per review (gated by verified-transaction eligibility + 10/day rate cap).
- **Read patterns:** product detail page (subcollection query), admin moderation feed (collection-group by `productId`).

#### `products/{id}/view_shards/{shardId}`

V20 sharded view counters. ~10 shards per product, randomly picked by
`recordProductView`.

| Field | Type | Notes |
|---|---|---|
| `count` | number |  |
| `updatedAt` | timestamp |  |

- **Indexes:** none (always queried by parent product + shard id).
- **Retention:** indefinite (with the parent product).
- **Access rules:** `read, write: if false` (Admin SDK only).
- **Write volume:** ~1 per product view (high frequency on hot products).
- **Read patterns:** `aggregateViewCounters` (scheduled, sums all shards for all products every 15 min), `getProductViewCount` (callable, sums shards for one product).

### `verified_transactions/{txId}`

V20. Created by `createVerifiedTransaction` when a buyer first contacts a
seller through in-app chat. Gates product-review eligibility.

| Field | Type | Notes |
|---|---|---|
| `productId` | string |  |
| `productOwnerId` | string |  |
| `buyerId` | string |  |
| `status` | `'initiated' \| 'consumed' \| 'revoked'` |  |
| `initiatedAt` | timestamp |  |
| `consumedAt` | timestamp? | Set when a ProductReview is written against this tx. |
| `revokedAt` | timestamp? | Set if the seller reports the contact as spam. |
| `revokedBy` | string? |  |

- **Indexes:** `(buyerId, status, initiatedAt desc)`, `(productId, initiatedAt desc)`.
- **Retention:** 7 years (financial transaction record — preserves the audit trail for fraud investigation).
- **Access rules:** `read` if buyer OR product owner OR `readAdminData()`. `create, update, delete: if false`.
- **Write volume:** ~1 per buyer-seller first-contact.
- **Read patterns:** buyer's eligibility feed (by `buyerId`), seller's contact list (by `productId`).

### `vendor_verifications/{docId}`

| Field | Type | Notes |
|---|---|---|
| `userId` | string |  |
| `userName` | string |  |
| `idImageUrl` | string | Cloudinary URL. |
| `idBackUrl` | string? | Cloudinary URL. |
| `selfieUrl` | string? | Cloudinary URL. |
| `status` | `'pending' \| 'approved' \| 'rejected'` |  |
| `rejectionReason` | string? |  |
| `submittedAt` | timestamp |  |
| `reviewedAt` | timestamp? |  |
| `reviewedBy` | string? |  |

- **Indexes:** `(status, submittedAt asc)`, `reviewedAt` (single-field, for the retention sweep).
- **Retention:** 90 days after `reviewedAt` (GDPR + Egyptian PDPL — ID images are sensitive PII). `purgeExpiredSensitiveDocs` deletes the doc + the Cloudinary asset.
- **Access rules:** `read` if `userId == auth.uid` OR `readAdminData()`. `create, update, delete: if false`.
- **Write volume:** ~1 per verification request (2/day rate cap per user).
- **Read patterns:** admin verification queue (by `status == 'pending'`).

### `vendor_reviews/{reviewId}`

| Field | Type | Notes |
|---|---|---|
| `vendorId` | string | = seller uid. |
| `reviewerId` | string | = buyer uid. |
| `reviewerName` | string |  |
| `reviewerAvatar` | string? |  |
| `rating` | number | 1-5. |
| `comment` | string |  |
| `commentEn` | string? |  |
| `createdAt` | timestamp |  |

- **Indexes:** `(vendorId, createdAt desc)`, `vendorId` (single-field).
- **Retention:** indefinite.
- **Access rules:** `read: if true`. `create: if false`. `delete: if hasAdminPermission('delete_vendor_review')`.
- **Write volume:** ~1 per vendor review (5/day rate cap per buyer).
- **Read patterns:** vendor profile page (by `vendorId`).

### `reports/{reportId}`

| Field | Type | Notes |
|---|---|---|
| `productId` | string |  |
| `productTitle` | string |  |
| `productOwnerId` | string |  |
| `reporterId` | string |  |
| `reporterName` | string |  |
| `reason` | `ReportReason` |  |
| `details` | string? | Max 1000 chars. |
| `status` | `'pending' \| 'reviewed' \| 'dismissed'` |  |
| `createdAt` | timestamp |  |
| `reviewedAt` | timestamp? |  |
| `reviewedBy` | string? |  |

- **Indexes:** `(productId, reporterId)` (to detect duplicate reports).
- **Retention:** 1 year after `reviewedAt` (then auto-deleted; the audit log preserves the moderation decision).
- **Access rules:** `read: if readAdminData()`. `create, update, delete: if false`.
- **Write volume:** ~1 per report (5/hour rate cap per user).
- **Read patterns:** admin report queue (by `status == 'pending'`).

### `promotion_requests/{requestId}`

| Field | Type | Notes |
|---|---|---|
| `uid` | string | Requester. |
| `productId` | string |  |
| `productTitle` | string? |  |
| `packageId` | string |  |
| `amount` | number |  |
| `paymentMethod` | `'vodafone' \| 'instapay' \| 'bank'` |  |
| `transactionId` | string | Manual-payment receipt number. |
| `senderInfo` | string? |  |
| `receiptUrl` | string? | Cloudinary URL. |
| `status` | `'pending' \| 'approved' \| 'rejected' \| 'cancelled'` |  |
| `rejectionReason` | string? |  |
| `sensitiveRedacted` | boolean? | Set by `purgeExpiredSensitiveDocs`. |
| `createdAt` | timestamp |  |
| `reviewedAt` | timestamp? |  |
| `reviewedBy` | string? |  |

- **Indexes:** `(uid, transactionId)`, `(uid, createdAt desc)`, `(sensitiveRedacted, createdAt asc)`.
- **Retention:** 180 days after `createdAt`. `purgeExpiredSensitiveDocs` redacts `transactionId` + `receiptUrl` (sets `sensitiveRedacted: true`); the doc itself is kept for the audit trail.
- **Access rules:** `read` if `uid == auth.uid` OR `readAdminData()`. `create: if false`. `update` if owner + only `status` → `'cancelled'`. `delete: if false`.
- **Write volume:** ~1 per promotion request (3/day rate cap per user).
- **Read patterns:** admin promotion queue (by `status == 'pending'`), user's own requests (by `uid`).

### `admin_audit_logs/{logId}`

| Field | Type | Notes |
|---|---|---|
| `actorId` | string | Admin uid. |
| `action` | string | e.g. `'review_verification.approve'`. |
| `targetType` | string |  |
| `targetId` | string |  |
| `before` | object? | Snapshot. PII-stripped. |
| `after` | object? | Snapshot. PII-stripped. |
| `reason` | string? | Max 500 chars. |
| `createdAt` | timestamp |  |

- **Indexes:** none today (admin panel reads the most recent 100 via `orderBy('createdAt','desc').limit(100)`; a future analytics dashboard would need `(actorId, createdAt desc)`).
- **Retention:** 7 years (regulatory + investigation trail).
- **Access rules:** `read: if hasAdminPermission('read_audit_logs')` (super_admin only). `create, update, delete: if false`.
- **Write volume:** ~1 per admin action.
- **Read patterns:** super_admin audit log viewer.

### `notifications/{notifId}`

| Field | Type | Notes |
|---|---|---|
| `uid` | string | Recipient. |
| `type` | `NotificationType` |  |
| `titleAr`, `titleEn` | string |  |
| `bodyAr`, `bodyEn` | string |  |
| `targetTab` | string? |  |
| `targetProductId` | string? |  |
| `read` | boolean |  |
| `createdAt` | timestamp |  |

- **Indexes:** `(uid, createdAt desc)`, `(uid, read)`.
- **Retention:** 90 days (auto-deleted by a future sweep).
- **Access rules:** `read` if `uid == auth.uid`. `update` if owner + only `read`. `create, delete: if false`.
- **Write volume:** ~1 per notification (comment, like, report update, etc.).
- **Read patterns:** user's notification feed (by `uid`, ordered by `createdAt desc`).

### `assets/{assetId}` (V21 Phase 5)

Cloudinary asset registry.

| Field | Type | Notes |
|---|---|---|
| `publicId` | string | Cloudinary public_id. |
| `url` | string | Cloudinary secure_url. |
| `resourceType` | `'image' \| 'video'` |  |
| `folder` | string | e.g. `teronk/products/{uid}`. |
| `ownerId` | string |  |
| `linkedResourceId` | string | Product id, verification doc id, or promotion id. |
| `linkedResourceType` | `'product' \| 'verification' \| 'promotion'` | Resource class used by orphan lifecycle triggers. |
| `status` | `'active' \| 'orphaned'` | Provider cleanup lifecycle. |
| `moderationStatus` | string | `not_scanned`; does not imply image-content moderation. |
| `createdAt` | timestamp |  |
| `orphanedAt` | timestamp? | Set when the linked doc was deleted. |

- **Doc id:** SHA-256 of `resourceType:publicId` (stable, collision-resistant Firestore id).
- **Indexes:** `(status, createdAt asc)` (for the `cleanupOrphanAssets` sweep).
- **Retention:** deleted by `cleanupOrphanAssets` once `status == 'orphaned'` AND the Cloudinary asset is deleted.
- **Access rules:** client read and write are denied; Admin SDK only.
- **Write volume:** product + media registry are committed atomically in `createProduct`; sensitive verification/payment uploads use the authenticated server proxy and remain gated by `SENSITIVE_MEDIA_ENABLED=false` until staging tests and legacy migration pass.
- **Read patterns:** `cleanupOrphanAssets` and server-side retention only; no client access.

### `ai_usage/{docId}` (V21 Phase 17)

AI Gateway per-call usage log.

| Field | Type | Notes |
|---|---|---|
| `uid` | string | Caller. |
| `category` | string | e.g. `'product_description'`. |
| `model` | string | e.g. `'gemini-2.0-flash'`. |
| `promptTokens` | number |  |
| `outputTokens` | number |  |
| `cost` | number | USD. |
| `ts` | timestamp |  |
| `redactedPrompt` | string? | PII-redacted. |
| `redactedOutput` | string? | PII-redacted. |

- **Indexes:** `(uid, ts desc)`.
- **Retention:** 90 days (cost-analytics window).
- **Access rules:** `read: if hasAdminPermission('read_audit_logs')`. `write: if false`.
- **Write volume:** ~1 per AI Gateway call (20/day rate cap per user).
- **Read patterns:** admin cost dashboard (by `uid` for per-user, by `ts` for aggregate).

### `community_questions/{questionId}` + `community_questions/{qid}/answers/{answerId}`

Community Q&A (Stack-Overflow-lite).

| Question field | Type | Notes |
|---|---|---|
| `authorId` | string |  |
| `authorName` | string |  |
| `authorAvatar` | string? |  |
| `title` | string |  |
| `body` | string? |  |
| `category` | `Category \| 'general'`? |  |
| `answersCount` | number | Server-maintained. |
| `createdAt` | timestamp |  |

- **Question indexes:** none (collection-group reads by `createdAt desc`).
- **Question access:** `read: if true`. `create: if false`. `update` if owner + only `title`/`body`/`category`. `delete` if owner + `answersCount == 0`.
- **Answer access:** `read: if true`. `create: if false`. `update: if false`. `delete` if owner (`authorId == auth.uid`).
- **Retention:** indefinite.
- **Write volume:** ~1 per question + ~N per answer.

### `transport_providers/{id}` + `service_providers/{id}`

Admin-managed market data (transport + service providers).

- **Access rules:** `read: if true`. `create, update, delete: if hasAdminPermission('manage_transport')` / `'manage_service'`.
- **Write volume:** low (admin-only edits).

### `market_prices/{doc}`

External price feed (refreshed every 6 hours by `refreshMarketPrices`).

- **Access rules:** `read: if true`. `write: if false`.
- **Write volume:** ~1 per price refresh (24 docs every 6 hours).

### `config/{doc}`

Global config (Vodafone Cash number, promotion discount, etc.).

- **Access rules:** `read: if true`. `write: if hasAdminPermission('manage_payment_config')` (super_admin only).
- **Write volume:** very low (manual admin edits).

### `rate_limits/{uid}`

Per-user rate-limit counters (one doc per user, with one field per
action: `{action}WindowStart`, `{action}Count`).

- **Access rules:** `read, write: if false` (Admin SDK only, inside transactions).
- **Write volume:** ~1 per rate-limited callable invocation.
- **Read patterns:** `readRateLimit` (server-side, inside a transaction).

### `payment_transaction_locks/{lockId}` + `global_quotas/{quotaId}`

Server-side dedup / quota locks.

- **Access rules:** `read, write: if false`.
- **Write volume:** low.

## Data modeling decisions

### Why subcollections for comments/reviews (not embedded arrays)?

V20 migrated comments from an embedded `products/{id}.comments` array to
a `products/{id}/comments/{commentId}` subcollection. The reason: a
viral listing could accumulate >250 comments (the array cap), forcing the
client to re-download the entire 1MiB document on every new comment. The
subcollection supports unbounded comments + paginated reads.

### Why sharded view counters?

A single `products/{id}.views` field is a write-contention bottleneck —
Firestore serializes writes to the same document, so a popular listing
getting thousands of views/hour would queue and time out. Sharding
spreads writes across ~10 counter docs (randomly picked); the aggregate
is computed once per read by the client (or cached on the product doc by
a scheduled aggregator).

### Why server-authoritative aggregates?

`product.rating`, `product.reviewsCount`, `product.views`,
`product.commentCount`, `user.vendorRating`, `user.vendorReviewsCount`,
`user.riskScore` — all server-authoritative. firestore.rules blocks
client writes to these fields via `touchesProtectedFields()` /
`touchesProtectedUserFields()`. The reason: a client that could write
its own `rating` could self-promote; a client that could write its own
`riskScore` could dodge the moderation pipeline.

### Why Cloudinary (not Firebase Storage)?

- Strict asset policy: Cloudinary's `allowed_formats`, `max_file_size`,
  EXIF strip, and manual-moderation queue are configured per upload
  preset. Firebase Storage has none of these — it's a generic blob store.
- CDN: Cloudinary's global CDN serves images faster than Firebase
  Storage's single-region bucket.
- Transformations: Cloudinary can resize/crop/format-convert on the fly
  via URL params. Useful for thumbnails + WebP delivery.
- The tradeoff: Cloudinary is a separate vendor + a separate cost. The
  Firestore `assets` registry + the `cleanupOrphanAssets` sweep manage
  the lifecycle so we don't pay for orphaned uploads.
