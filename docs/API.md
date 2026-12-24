# API

> Reference for every Cloud Function callable in the Teronk Firebase
> marketplace, current as of V21 (27 onCall functions). Each entry
> covers the input schema (with a link to the Zod schema), auth
> requirement, RBAC permission, rate limit, output shape, error codes,
> and an example call.

## Conventions

- **Region:** every callable is deployed to `europe-west1`.
- **App Check:** every callable uses `enforceAppCheck: true` (verified
  by `tests/grep-appcheck-enforced.sh`).
- **Auth:** `req.auth.uid` is the caller's Firebase Auth uid. Callables
  that don't require auth are noted explicitly.
- **RBAC:** admin-gated callables call `requireAdminRole(req,
  permission)` which checks role + MFA + permission (see `docs/SECURITY.md`).
- **Rate limits:** per-(uid, action) sliding window, enforced via a
  Firestore transaction on `rate_limits/{uid}`.
- **Errors:** thrown as `HttpsError` with an Arabic message string. The
  V21-QUALITY Phase 34 client-side `parseHttpsError` maps the code to a
  typed `ExpectedError` subclass + a localized user-facing message.
- **Zod schemas:** the V21-QUALITY Phase 33 schemas in
  `src/lib/schemas/` mirror the server-side inline checks. The schemas
  are the canonical CLIENT-SIDE pre-flight; the server's inline checks
  remain authoritative.

## Categories

### 1. Auth

#### `markMfaEnrolled`

> Marks the caller as having just enrolled in MFA. Sets the `mfaEnabled:
> true` custom claim (the trigger does the same; this callable is a
> fallback for the token-refresh-lag window).

- **Auth:** required.
- **RBAC:** none (any signed-in user).
- **Rate limit:** `mfaCheck` (5/min).
- **Input:** none.
- **Output:** `{ ok: true }`.
- **Errors:** `unauthenticated` (no auth), `resource-exhausted` (rate).
- **Zod schema:** none (no input).

### 2. Admin RBAC

#### `updateUserRole`

> Promotes/demotes a user to `super_admin` / `admin` / `moderator` /
> regular user. `super_admin` only.

- **Auth:** required.
- **RBAC:** `manage_admins` (super_admin + MFA).
- **Rate limit:** none (admin action; audited).
- **Input:** `{ targetUid: string, role: AdminRole | null }`.
- **Output:** `{ ok: true, targetUid, role }`.
- **Errors:** `unauthenticated`, `permission-denied` (no `manage_admins`
  or no MFA), `invalid-argument` (bad role), `not-found` (target user
  doesn't exist).

#### `refreshRiskScore` (V21 Phase 15)

> Recomputes the fraud risk score for one user (targetUid) or all users
> (no targetUid — bulk path runs in batches of 500).

- **Auth:** required.
- **RBAC:** `read_audit_logs` (super_admin + MFA).
- **Rate limit:** none.
- **Input:** `{ targetUid?: string }` (Zod: `RefreshRiskScoreSchema`).
- **Output:** `{ refreshed: number, targetUid?: string, riskScore?: number, riskLevel?: 'low' | 'medium' | 'high' }`.
- **Errors:** `unauthenticated`, `permission-denied`, `invalid-argument`
  (bad targetUid format), `not-found` (target user doesn't exist when
  targetUid is specified).

#### `reviewProductModeration` (V21 Phase 16)

> Approves or rejects a pending/rejected product. Approve → visible
> immediately. Reject → owner is notified with the reason, product stays
> hidden from everyone except the owner + admins.

- **Auth:** required.
- **RBAC:** `delete_product` (moderator + admin + super_admin + MFA).
- **Rate limit:** none.
- **Input:** `{ productId: string, decision: 'approve' | 'reject', reason?: string }`
  (Zod: `ReviewProductModerationSchema`).
- **Output:** `{ ok: true, productId, decision }`.
- **Errors:** `unauthenticated`, `permission-denied`, `invalid-argument`,
  `not-found` (product doesn't exist).

### 3. Products

#### `createProduct`

> Creates a new product listing. Runs the moderation pipeline +
> registers the uploaded images in the `assets` collection.

- **Auth:** required.
- **RBAC:** none (any signed-in user).
- **Rate limit:** implicit via the `createProduct` callable's own
  per-user daily cap (not in `RATE_WINDOWS`; it's an ad-hoc check
  reading `products.where('ownerId','==',uid).where('createdAt','>',dayAgo)`).
- **Input:** `CreateProductSchema` (see `src/lib/schemas/product.schema.ts`).
- **Output:** `{ id: string }`.
- **Errors:** `unauthenticated`, `invalid-argument` (bad fields, bad
  Cloudinary URLs, bad price/quantity/lat/lng), `resource-exhausted`
  (daily cap).

### 4. Comments

#### `createComment`

> Adds a comment to a product's `comments` subcollection.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** none specific (the daily comment cap is enforced via
  the moderation pipeline's velocity check).
- **Input:** `CreateCommentSchema` (see `src/lib/schemas/comment.schema.ts`).
- **Output:** `{ id: string }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `not-found`
  (product doesn't exist).

#### `hideComment`

> Soft-hides a comment (sets `hidden: true`). Moderator+ only.

- **Auth:** required.
- **RBAC:** `hide_comment` (moderator + admin + super_admin + MFA).
- **Rate limit:** none.
- **Input:** `{ commentId: string, productId: string, reason?: string }`.
- **Output:** `{ ok: true }`.
- **Errors:** `unauthenticated`, `permission-denied`, `not-found`.

### 5. Reviews

#### `createProductReview`

> Creates a product review (verified-transaction-gated).

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `productReview` (10/day).
- **Input:** `CreateProductReviewSchema`.
- **Output:** `{ id: string }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `permission-denied`
  (no eligible verified transaction), `already-exists` (already reviewed
  this product), `resource-exhausted` (rate).

#### `createVendorReview`

> Creates a vendor (seller) review.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `vendorReview` (5/day).
- **Input:** `CreateVendorReviewSchema`.
- **Output:** `{ id: string }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `already-exists`,
  `resource-exhausted`.

#### `hideProductReview`

> Soft-hides a product review. Moderator+ only.

- **Auth:** required.
- **RBAC:** `hide_product_review`.
- **Input:** `{ reviewId: string, productId: string, reason?: string }`.
- **Output:** `{ ok: true }`.
- **Errors:** `unauthenticated`, `permission-denied`, `not-found`.

### 6. Verified transactions

#### `createVerifiedTransaction`

> Creates a verified-transaction record when a buyer first contacts a
> seller through in-app chat. Unlocks product-review eligibility.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `verifiedTransaction` (30/day).
- **Input:** `{ productId: string }`.
- **Output:** `{ txId: string }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `not-found`,
  `already-exists` (already initiated), `resource-exhausted`.

#### `revokeVerifiedTransaction`

> Seller reports a contact as spam. Marks the verified-transaction as
> `revoked`, which unlinks any review written against it.

- **Auth:** required.
- **RBAC:** none (caller must be the product owner).
- **Rate limit:** `revoke` (10/min).
- **Input:** `{ txId: string }`.
- **Output:** `{ ok: true }`.
- **Errors:** `unauthenticated`, `permission-denied` (not the product
  owner), `not-found`, `invalid-argument`.

### 7. Reports

#### `createReport`

> Submits an abuse report for a product.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `report` (5/hour).
- **Input:** `CreateReportSchema`.
- **Output:** `{ id: string }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `not-found`,
  `resource-exhausted`.

#### `reviewReport`

> Moderator triages a report (resolves or dismisses).

- **Auth:** required.
- **RBAC:** `review_report`.
- **Input:** `{ reportId: string, decision: 'reviewed' | 'dismissed', notes?: string }`.
- **Output:** `{ ok: true }`.
- **Errors:** `unauthenticated`, `permission-denied`, `not-found`.

### 8. Promotion

#### `submitPromotionRequest`

> Submits a promotion request with manual-payment proof.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `promotion` (3/day).
- **Input:** `SubmitPromotionSchema`.
- **Output:** `{ id: string }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `not-found`
  (product doesn't exist or not owned by caller), `resource-exhausted`.

#### `reviewPromotionRequest`

> Admin approves/rejects a promotion request. Approve → linked
> product's `isFeatured` / `isPromoted` flipped.

- **Auth:** required.
- **RBAC:** `review_promotion`.
- **Input:** `{ requestId: string, decision: 'approve' | 'reject', reason?: string }`.
- **Output:** `{ ok: true }`.
- **Errors:** `unauthenticated`, `permission-denied`, `not-found`.

### 9. Verification

#### `submitVerificationRequest`

> Submits vendor verification (national ID + selfie upload).

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `verification` (2/day).
- **Input:** `SubmitVerificationSchema`.
- **Output:** `{ id: string }`.
- **Errors:** `unauthenticated`, `invalid-argument` (bad Cloudinary
  URLs), `resource-exhausted`.

#### `reviewVerificationRequest`

> Admin approves/rejects a vendor verification.

- **Auth:** required.
- **RBAC:** `review_verification`.
- **Input:** `{ requestId: string, decision: 'approve' | 'reject', reason?: string }`.
- **Output:** `{ ok: true, userId, vendorVerified }`.
- **Errors:** `unauthenticated`, `permission-denied`, `not-found`.

### 10. Community Q&A

#### `createQuestion`

> Creates a community question.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `question` (5/hour).
- **Input:** `{ title: string, body?: string, category?: string }`.
- **Output:** `{ id: string }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `resource-exhausted`.

#### `createAnswer`

> Posts an answer to a community question.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `answer` (20/hour).
- **Input:** `{ questionId: string, text: string }`.
- **Output:** `{ id: string }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `not-found`,
  `resource-exhausted`.

### 11. Media

#### `createCloudinaryUploadSignature`

> Mints a signed Cloudinary upload policy for public product/avatar media only.
> Identity/payment folders are rejected by this signer.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `mediaUpload` (40/day).
- **Input:** `{ folder: 'products' | 'verifications' | 'promotions', resourceType: 'image' | 'video' }`.
- **Output:** `{ signature, timestamp, api_key, cloud_name, folder, resource_type, allowed_formats, max_file_size }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `resource-exhausted`.
- **Note:** uses the `CLOUDINARY_API_SECRET` secret — never sent to the client.

#### `recordProductView`

> Records a product view (increments a random shard in the product's
> `view_shards` subcollection).

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `view` (60/min).
- **Input:** `{ productId: string }`.
- **Output:** `{ ok: true }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `not-found`.

#### `getProductViewCount` (V21)

> Returns the live view count for a product (sum of all shards). Use
> this for real-time precision on a product detail page; the cached
> `product.views` field is updated every 15 minutes by
> `aggregateViewCounters`.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `view` (60/min, shared with `recordProductView`).
- **Input:** `{ productId: string }`.
- **Output:** `{ count: number }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `not-found`.

### 12. AI

#### `askGemini`

> Calls the Gemini API via the `callAiGateway` internal helper. Used
> for product-description generation, vendor help, etc.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `aiGateway` (20/day).
- **Input:** `{ prompt: string, category?: string }`.
- **Output:** `{ text: string }`.
- **Errors:** `unauthenticated`, `invalid-argument`, `resource-exhausted`
  (daily cap), `internal` (Gemini API failure).
- **Note:** PII is redacted from the prompt before sending to Gemini;
  the redacted prompt is logged to `ai_usage/{docId}` for abuse debugging.

### 13. Compliance

#### `exportMyData` (GDPR Art. 20)

> Exports the caller's full data, served in pages (no size cap).

- **Auth:** required.
- **RBAC:** none (caller exports their OWN data).
- **Rate limit:** `export` (1 completed export/day) + `exportPage` (400 pages/day).
- **Input:** `{}` for the first page, then `{ cursor: <previous response's next> }`.
- **Output (per page):** `{ schemaVersion: 2, uid, exportedAt, items: { <key>: doc[] }, next: cursor | null, docCount }`. Follow `next` until it is `null`; `src/lib/export-merge.ts` merges the pages into one JSON file with `complete: true`. Includes product comments + reviews written on other users' pages.
- **Errors:** `unauthenticated`, `invalid-argument` (bad cursor), `resource-exhausted`.

#### `deleteMyAccount` (GDPR Art. 17)

> Anonymizes the caller's profile + deletes their Auth user.

- **Auth:** required.
- **RBAC:** none.
- **Rate limit:** `deleteAccount` (3/day — idempotent retries).
- **Input:** `{ confirm: 'DELETE' }` (Zod: `DeleteMyAccountSchema`).
- **Output:** `{ success: true, anonymizedDocs, deletedAuthUser }`.
- **Re-auth:** login ≤ 5 min old; no MFA is required of a user who has no second factor (privileged roles and users with an enrolled factor must prove it).
- **Errors:** `unauthenticated`, `invalid-argument` (confirm != 'DELETE'), `failed-precondition` (stale login / guards), `resource-exhausted`.

### 14. Observability

#### `verifySentryProduction`

> Emits a synthetic Sentry event with a known fingerprint for the
> production-verification runbook. Super_admin + MFA only.

- **Auth:** required.
- **RBAC:** `read_audit_logs` (super_admin + MFA).
- **Input:** none.
- **Output:** `{ ok: true, eventId: string }`.
- **Errors:** `unauthenticated`, `permission-denied`.
- **Verification:** within 60 seconds, the synthetic event appears in
  Sentry with the expected fingerprint.

## Triggers + scheduled functions (not onCall)

These are NOT callable from the client; they're triggered by Firestore
events or by a schedule.

| Function | Trigger | Purpose |
|---|---|---|
| `syncAdminClaim` | `onDocumentWritten('users/{uid}')` | Mirror `users/{uid}.role` to the custom claim. |
| `onUserMfaEnrolled` | `onDocumentWritten('users/{uid}')` | Set/clear `mfaEnabled` claim based on `mfaEnrolledAt`. |
| `onProductCommentAdded` | `onDocumentCreated('products/{id}/comments/{cId}')` | Increment `product.commentCount`. |
| `onVendorReviewWritten` | `onDocumentWritten('vendor_reviews/{rId}')` | Update vendor's aggregate rating. |
| `onProductReviewWritten` | `onDocumentWritten('products/{id}/reviews/{rId}')` | Update product's aggregate rating. |
| `onReportCreated` | `onDocumentCreated('reports/{rId}')` | Push-notify admins. |
| `onReportStatusChanged` | `onDocumentUpdated('reports/{rId}')` | Push-notify reporter. |
| `onAnswerDeleted` | `onDocumentDeleted('community_questions/{qId}/answers/{aId}')` | Decrement question's `answersCount`. |
| `onProductDeleted` | `onDocumentDeleted('products/{id}')` | Mark linked assets as orphaned. |
| ~~`generateSitemap`~~ | REMOVED (V70.2 R9) | Was a no-op scheduled stub — `sitemapXml` serves on-demand with a 1h CDN cache. |
| `sitemapXml` | `onRequest` | Serves sitemap XML. |
| `productPage` | `onRequest` | SSR for `/products/{id}` (SEO). |
| `healthCheck` | `onRequest` | Health endpoint for uptime monitoring. |
| `aggregateViewCounters` | every 15 min | Sum sharded view counters → `product.views`. |
| `refreshMarketPrices` | every 6 hours | Pull external price feed. |
| `enforceAdminMfa` | every 6 hours | Force-revoke admins who lost MFA. |
| `purgeExpiredSensitiveDocs` | every 24 hours | GDPR retention: 90d verifications, 180d promotion receipts. |
| `cleanupOrphanAssets` | every 6 hours | Reap orphaned Cloudinary assets. |
| `enforceRiskScoring` | every 60 min | Recompute risk score for active users. |

## Example client-side call

```typescript
import { getFunctions, httpsCallable } from 'firebase/functions';
import { getFirebaseApp } from '@/lib/firebase';
import { getFunctionsInstance } from '@/lib/firebase';
import { CreateProductSchema, type CreateProductInput } from '@/lib/schemas';
import { parseHttpsError, toUserMessage } from '@/lib/errors';
import { useLocale } from '@/lib/i18n';

const functions = getFunctionsInstance();
const createProductRemote = httpsCallable<CreateProductInput, { id: string }>(
  functions,
  'createProduct',
);

async function publishProduct(input: CreateProductInput) {
  // Client-side pre-flight (gives inline form errors before the network call).
  const parsed = CreateProductSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? 'Invalid input');
  }

  try {
    const res = await createProductRemote(parsed.data);
    return res.data.id;
  } catch (err) {
    const typed = parseHttpsError(err);
    const { locale, t } = useLocale();
    const userMessage = toUserMessage(typed, locale);
    showToast(userMessage, 'error');
    throw typed;
  }
}
```
