# V57 Counter Architecture — Authoritative Server-Side Counters

## Overview

This document describes the authoritative counter architecture for Teronk V57, ensuring all aggregate fields (views, reviews, likes, comments) are **server-maintained only** and cannot be manipulated by clients.

## Architecture Pattern

```
┌─────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   Client    │───▶│  Cloud Function   │───▶│   Shards /       │
│   Action     │    │  Trigger          │    │   Subcollection  │
└─────────────┘    └──────────────────┘    └────────┬────────┘
                                                    │
                           ┌─────────────────────────┘
                           ▼
                   ┌──────────────────┐    ┌─────────────────┐
                   │  Scheduled       │───▶│  Parent Document │
                   │  Aggregator      │    │  (Cached Value)  │
                   └──────────────────┘    └─────────────────┘
```

**Key Principles:**
1. **Client NEVER writes counters** — All counter mutations happen server-side
2. **Source of truth is subcollection/shards** — Parent doc is a cache
3. **Atomic increments** — Using `FieldValue.increment()` or sharded patterns
4. **Scheduled aggregation** — Periodic reconciliation ensures consistency

---

## Counter Inventory

### 1. Product Views (`products/{id}.views`)

| Property | Value |
|----------|-------|
| **Field** | `products.{id}.views` |
| **Pattern** | Sharded counters (20 shards) |
| **Source of Truth** | `products/{id}/view_shards/{shardId}.count` |
| **Aggregation** | Every 15 minutes via `aggregateViewCounters` |
| **Write Path** | `recordProductView` → random shard increment |
| **Deduplication** | Per (product, user, day) via `product_views` collection |
| **Client Read** | ✅ Allowed (cached value) |
| **Client Write** | ❌ Blocked by firestore.rules |

**Implementation:** `functions/src/products/views.ts`

```typescript
// Shard structure: products/{productId}/view_shards/{0-19}
// Each shard has { count: number, updatedAt: Timestamp }
// Aggregator sums all shards → writes to product.views
```

### 2. Product Reviews Count (`products/{id}.reviewsCount`)

| Property | Value |
|----------|-------|
| **Field** | `products.{id}.reviewsCount` |
| **Pattern** | Trigger-based recomputation |
| **Source of Truth** | `products/{id}/reviews/` subcollection (where hidden != true) |
| **Aggregation** | Real-time via `onProductReviewWritten` trigger |
| **Write Path** | Trigger fires on create/update/delete of review docs |
| **Computed As** | Count of non-hidden reviews + average rating |
| **Client Read** | ✅ Allowed |
| **Client Write** | ❌ Blocked by firestore.rules |

**Implementation:** `functions/src/reviews/product-reviews.ts`

```typescript
// onProductReviewWritten trigger:
// 1. Queries products/{id}/reviews where hidden == false
// 2. Counts results → reviewsCount
// 3. Averages ratings → rating (rounded to 0.1)
// 4. Atomic update to parent product doc
```

### 3. Product Comment Count (`products/{id}.commentCount`)

| Property | Value |
|----------|-------|
| **Field** | `products.{id}.commentCount` |
| **Pattern** | Increment-on-create trigger |
| **Source of Truth** | `products/{id}/comments/` subcollection |
| **Aggregation** | Real-time via `onProductCommentAdded` trigger |
| **Write Path** | `+1` on each new comment creation |
| **Decrement** | ⚠️ Not yet implemented (known gap for hard deletes) |
| **Client Read** | ✅ Allowed |
| **Client Write** | ❌ Blocked by firestore.rules |

**Implementation:** `functions/src/comments/comments.ts`

```typescript
// onProductCommentAdded trigger:
// - Increments commentCount by 1 using FieldValue.increment(1)
// - Error is non-fatal (missed increment = slight over-count)
```

### 4. Product Likes (`products/{id}.likes`)

| Property | Value |
|----------|-------|
| **Field** | `products.{id}.likes` |
| **Pattern** | Array-based (legacy) |
| **Source of Truth** | `products.{id}.likedBy[]` array length |
| **Aggregation** | None (should equal likedBy.length) |
| **Write Path** | ⚠️ Currently client-side (SECURITY ISSUE) |
| **Validation** | Via `validate-counters.mjs` script |
| **Client Read** | ✅ Allowed |
| **Client Write** | ⚠️ Needs migration to server-side |

**Status:** ⚠️ **REQUIRES HARDENING**

The `likes` and `likedBy` fields are currently initialized in `createProduct` but lack a dedicated server-side management function. The validation script checks consistency between `likes` count and `likedBy` array length.

**Recommended Fix:**
```typescript
// TODO: Create toggleProductLike onCall function:
// 1. Transaction: read current likedBy array
// 2. If uid not in array: add it, increment likes
// 3. If uid in array: remove it, decrement likes
// 4. Block client writes to likes/likedBy in firestore.rules
```

### 5. Vendor Reviews Count (`users/{uid}.vendorReviewsCount`)

| Property | Value |
|----------|-------|
| **Field** | `users.{uid}.vendorReviewsCount` |
| **Pattern** | Trigger-based aggregation |
| **Source of Truth** | `vendor_reviews/` where reviewerId == uid |
| **Aggregation** | Via `onVendorReviewWritten` trigger |
| **Write Path** | Trigger on vendor review create/hide |
| **Client Read** | ✅ Allowed (profile display) |
| **Client Write** | ❌ Blocked by firestore.rules |

**Implementation:** `functions/src/reviews/vendor-reviews.ts`

---

## Security Rules Summary

All counter fields are protected by firestore.rules:

```rules_version = '2'
// Example from firestore.rules:
match /products/{productId} {
  allow read: if true;
  allow write: if false; // Clients can NEVER write products
  
  // Counter-specific protections:
  // views, reviewsCount, commentCount, likes are all server-only fields
  // touchedProtectedCounterFields() helper blocks client writes
}
```

---

## Validation Script

Use `scripts/validate-counters.mjs` to detect drift:

```bash
# Dry run (read-only, safe for production):
node scripts/validate-counters.mjs

# Auto-fix mismatches:
node scripts/validate-counters.mjs --fix

# Validate specific collection:
node scripts/validate-counters.mjs --collection=products

# Single product:
node scripts/validate-counters.mjs --productId=abc123

# JSON output for CI/CD:
node scripts/validate-counters.mjs --json
```

**Exit Codes:**
- `0`: All counters consistent (or all fixed)
- `1`: Unresolved mismatches detected
- `2`: Usage error or initialization failure

---

## Known Issues & Technical Debt

| Issue | Severity | Status | Fix |
|-------|----------|--------|-----|
| No server-side like toggle | 🔴 High | Open | Create `toggleProductLike` onCall |
| CommentCount no decrement | 🟡 Medium | Open | Add `onCommentDeleted` trigger |
| Views aggregation limit | 🟢 Low | Monitored | 400 products/run; sufficient for current scale |
| No salesCount field | 🟢 Info | N/A | Not implemented (no e-commerce transactions yet) |

---

## Monitoring & Alerts

Recommended Cloud Monitoring metrics:

1. **Counter Drift Detection**: Run `validate-counters.mjs --json` daily via Cloud Scheduler
2. **Shard Contention**: Alert if any view_shard doc exceeds 10 writes/minute
3. **Aggregation Latency**: Monitor `aggregateViewCounters` execution time
4. **Trigger Failures**: Sentry alerts for `onProductReviewWritten`, `onProductCommentAdded` failures

---

## Related Documentation

- [Soft Delete Policy](./SOFT_DELETE_POLICY_V50.md)
- [Retention Policies](../functions/src/compliance/retention.ts)
- [Firestore Rules](../firestore.rules)
- [Security Hardening](./SECURITY_HARDENING_V50.md)

---

*Last updated: V57 P1-7*
