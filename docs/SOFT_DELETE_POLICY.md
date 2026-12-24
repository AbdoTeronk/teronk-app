# V57 Soft Delete Policy & Retention Guidelines

## Overview

This document defines the soft delete implementation, recovery mechanisms, and data retention policies for Teronk V57. It ensures GDPR compliance while providing operational flexibility for account and content management.

## Soft Delete Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                        SOFT DELETE LIFECYCLE                        │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│  ACTIVE STATE                                                        │
│  ┌──────────┐                                                       │
│  │ Document │  (visible in queries, fully functional)               │
│  └────┬─────┘                                                       │
│       │                                                             │
│       ▼  Delete action triggered                                    │
│  ┌──────────┐                                                       │
│  │ SOFT     │  deletedAt set, hidden from queries                   │
│  │ DELETED  │  originalData preserved for recovery                  │
│  └────┬─────┘  scheduledPermanentDelete = now + gracePeriod         │
│       │                                                             │
│       ├─────────────────┐                                           │
│       ▼                 ▼                                           │
│  ┌──────────┐    ┌──────────┐                                       │
│  │ RECOVERED│    │ EXPIRED  │  (grace period passed)                │
│  │          │    │          │                                       │
│  └──────────┘    └────┬─────┘                                       │
│                       ▼                                             │
│                 ┌──────────┐                                        │
│                 │ PERMANENT│  (anonymized/purged, no recovery)      │
│                 │ STATE    │                                        │
│                 └──────────┘                                        │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Collection-Specific Policies

### 1. Users (`users/{uid}`)

| Property | Value |
|----------|-------|
| **Grace Period** | 30 days |
| **Initial Action** | Mark `deletedAt`, nullify PII, store `originalData` |
| **During Grace Period** | Account invisible; admin can recover via `recoverSoftDeletedUser` |
| **After Grace Period** | Permanent anonymization; all PII wiped including `originalData` |
| **Legal Basis** | GDPR Art. 17 (Right to Erasure) |

#### Soft-Deleted User Shape

```typescript
interface SoftDeletedUser {
  // Deletion metadata
  deletedAt: Timestamp;
  deletedBy: 'self' | 'admin' | 'system';
  deleteReason: 'gdpr_art17' | 'account_closure' | 'ban_permanent' 
             | 'ban_fraud' | 'inactivity' | 'admin_request';
  
  // Recovery snapshot (wiped after grace period)
  originalData?: {
    displayName: string | null;
    emailHashed: string;  // Hashed, not reversible
    photoURL: string | null;
    vendorBusinessName: string | null;
    vendorLocation: string | null;
  };
  
  // Expiration
  scheduledPermanentDelete: Timestamp;  // deletedAt + 30 days
  
  // Nullified PII fields
  displayName: null;
  phone: null;
  photoURL: null;
  email: null;
  role: null;
}
```

#### What Happens to Related Data

| Related Collection | Action | Rationale |
|-------------------|--------|-----------|
| `products` owned by user | Hidden, not deleted | Tax/audit trail required |
| `verified_transactions` | Preserved | Financial records |
| `vendor_reviews` by user | Name anonymized | Review integrity |
| `community_questions` | Name anonymized | Content value remains |
| `notifications` | Hard-deleted | Operational only |
| `devices` (FCM) | Hard-deleted | No historical value |
| `vendor_verifications` | Images redacted | KYC retention (90d-7y) |

---

### 2. Products (`products/{id}`)

| Property | Value |
|----------|-------|
| **Grace Period** | 7 days |
| **Initial Action** | Set `deletedAt`, hide from all public queries |
| **During Grace Period** | Shows "no longer available"; admin can recover |
| **After Grace Period** | Permanent purge of content; minimal stub retained |
| **Legal Basis** | Platform terms; user agreement |

#### Soft-Deleted Product Shape

```typescript
interface SoftDeletedProduct {
  // Deletion metadata
  deletedAt: Timestamp;
  deletedBy: string;        // UID of deleter
  deleteReason: 'user_request' | 'moderation' | 'expired' | 'admin_request';
  
  // Display stub (kept permanently)
  originalTitle: string;    // For "this product no longer exists" messages
  originalOwnerId: string;  // For audit trail
  
  // Expiration
  scheduledPermanentDelete: Timestamp;  // deletedAt + 7 days
  
  // Visibility flags
  hidden: true;
  moderationStatus: 'rejected';  // Prevents approved-listing queries
}
```

#### Post-Purge Stub

After permanent deletion, products retain:
```typescript
{
  permanentlyPurgedAt: Timestamp,
  originalTitle: string,        // "[purged]" if unavailable
  originalOwnerId: '[anonymized]',
  
  // All content fields nulled
  title: null,
  description: null,
  images: [],
  // ... etc
}
```

---

### 3. Reviews (`products/{id}/reviews/{reviewId}`)

| Property | Value |
|----------|-------|
| **Soft Delete?** | No — uses existing `hidden` field |
| **Retention** | Indefinite (legal requirement) |
| **Deletion Method** | `hideProductReview` (moderator-only) |
| **Recovery** | Via `unhide` (moderator-only) |

#### Existing Fields (Extended)

```typescript
interface ProductReview {
  // ... existing fields ...
  
  // Moderation/hiding (existing)
  hidden: boolean;
  hiddenBy?: string;       // Moderator UID
  hiddenAt?: Timestamp;
  hideReason?: string;     // V53: Added reason tracking
  
  // V53 additions for deletion tracking
  isSoftDelete?: boolean;  // true if this is a deletion (not just hide)
  scheduledPurgeAt?: Timestamp;  // Not used — reviews kept indefinitely
}
```

**Why No Grace Period for Reviews?**
- Reviews are evidence of transactions (gated by `verified_transactions`)
- Legal requirement to maintain review integrity for dispute resolution
- Hiding is sufficient for content moderation needs

---

### 4. Comments (`products/{id}/comments/{commentId}`)

| Property | Value |
|----------|-------|
| **Soft Delete?** | No — uses existing `hidden` field |
| **Retention** | Indefinite (or until product purged) |
| **Deletion Method** | `hideComment` (moderator-only) |
| **Recovery** | Via `unhide` (moderator-only) |

Same pattern as reviews — comments use the established `hidden`/`hiddenBy`/`hiddenAt` pattern with optional `hideReason`.

---

### 5. Reports (`reports/{id}`)

| Property | Value |
|----------|-------|
| **Grace Period** | N/A (not soft-deleted) |
| **Retention** | 1 year after resolution |
| **Status-Based Lifecycle** | `pending` → `reviewed` → `dismissed` |
| **Purge Method** | Scheduled sweep (see retention.ts) |

Reports follow a status workflow rather than soft-delete. After resolution, they're retained for 1 year for appeals processing.

---

### 6. Payments (`payment_transactions/{id}`)

| Property | Value |
|----------|-------|
| **Grace Period** | N/A (never deleted) |
| **Retention** | 7 years (tax/legal requirement) |
| **Deletion** | Never — immutable audit trail |
| **Redaction** | None — full record preserved |

Payment records are **immutable** and never deleted or redacted. This is a legal requirement for tax compliance and financial auditing.

---

## Recovery Mechanisms

### Admin Recovery Callables

#### `recoverSoftDeletedUser`

```typescript
// Callable: recoverSoftDeletedUser
// Auth: super_admin or admin
// Requirements:
//   - User must have deletedAt set
//   - Current time < scheduledPermanentDelete
//   - Auth user record must exist (or be recreatable)

const result = await call('recoverSoftDeletedUser', {
  uid: 'target-user-uid',
  reason: 'Account recovered per user request #12345'
});
// Returns: { success: true, message: 'تم استعادة الحساب بنجاح' }
```

#### `recoverSoftDeletedProduct`

```typescript
// Callable: recoverSoftDeletedProduct
// Auth: super_admin, admin, or moderator
// Requirements:
//   - Product must have deletedAt set
//   - Current time < scheduledPermanentDelete

const result = await call('recoverSoftDeletedProduct', {
  productId: 'product-abc123',
  reason: 'Restored per seller appeal'
});
// Returns: { success: true, message: 'تم استعادة الإعلان بنجاح' }
```

### Recovery Limitations

| Scenario | Recoverable? | Notes |
|----------|-------------|-------|
| Within grace period | ✅ Yes | Full restoration from `originalData` |
| After grace period (user) | ❌ No | PII permanently anonymized |
| After grace period (product) | ❌ No | Content purged, only stub remains |
| Auth user deleted | ⚠️ Limited | Can restore Firestore doc, but Auth must be recreated |
| Linked data modified | ⚠️ Partial | Products/reviews created during deletion remain |

---

## Scheduled Cleanup Function

### `processScheduledDeletions`

**Schedule:** Every 24 hours (UTC midnight)  
**Implementation:** `functions/src/shared/soft-delete.ts`

```typescript
export const processScheduledDeletions = onSchedule(
  { schedule: 'every 24 hours', timeZone: 'UTC' },
  async () => {
    // 1. Find users where scheduledPermanentDelete < now
    //    → Permanently anonymize (wipe originalData, confirm PII null)
    
    // 2. Find products where scheduledPermanentDelete < now
    //    → Permanently purge (keep stub, wipe content)
    
    // 3. Log summary to Sentry + Cloud Logging
  }
);
```

**Safety Features:**
- Batched processing (max 100 docs per collection per run)
- Idempotent operations (safe to re-run)
- Error isolation (one failure doesn't abort sweep)
- Full audit trail (`admin_audit_logs`)

---

## Retention Policy Summary

| Collection | Retention Period | Legal Basis | Final State |
|------------|-----------------|-------------|-------------|
| `users` (active) | Indefinite | Account active | Normal |
| `users` (soft-deleted) | 30 days grace | GDPR Art.17 | Anonymized |
| `products` (active) | Indefinite | Listing live | Normal |
| `products` (soft-deleted) | 7 days grace | Platform terms | Purged stub |
| `reviews` | Indefinite | Transaction evidence | Hidden if moderated |
| `comments` | Indefinite | Until product purged | Hidden if moderated |
| `reports` | 1 year post-resolution | Appeals process | Archived |
| `payments` | 7 years | Tax law | Immutable |
| `vendor_verifications` (approved) | 7 years | KYC/AML | Secure archive |
| `vendor_verifications` (rejected) | 2 years | Compliance | Deleted |
| `vendor_verifications` (pending) | 90 days | Abandoned | Deleted |
| `promotions` | 180 days | Payment PII | Redacted |
| `notifications` | 90 days | Operational | Deleted |
| `rate_limits` | 7 days | Ephemeral | Auto-rotated |
| `captcha_verifications` | 30 days | Bot protection | Deleted |
| `ai_usage` | 1 year | Billing | Archived |
| `audit_logs` | 7 years | Compliance | Immutable |

---

## Implementation Checklist

### Completed ✅

- [x] `functions/src/shared/soft-delete.ts` — Core utilities
- [x] `recoverSoftDeletedUser` — Admin callable for user recovery
- [x] `recoverSoftDeletedProduct` — Admin callable for product recovery
- [x] `processScheduledDeletions` — Daily cleanup scheduler
- [x] Type definitions for `SoftDeletedUserFields`, `SoftDeletedProductFields`
- [x] Documentation (this file)

### Pending / Future 🔄

- [ ] Integrate `softDeleteUser` into `deleteMyAccount` flow (GDPR path)
- [ ] Add `deleteMyProduct` callable using `softDeleteProduct`
- [ ] Create server-side `toggleProductLike` function (counter security)
- [ ] Add `onCommentDeleted` trigger for commentCount decrement
- [ ] Cloud Scheduler deployment for `processScheduledDeletions`
- [ ] Admin dashboard UI for viewing/managing soft-deleted items
- [ ] User-facing "undo delete" button (within grace period window)

---

## Security Considerations

### Prevention of Unauthorized Recovery

1. **Admin-only access**: Recovery callables require `super_admin` or `admin` role
2. **MFA enforcement**: Consider requiring MFA for recovery operations
3. **Audit logging**: All recoveries logged to `admin_audit_logs`
4. **Reason required**: Administrators must provide justification

### Data Exposure During Grace Period

- Soft-deleted users/products are filtered from normal queries
- Direct document access still possible with doc ID (by design for recovery)
- Admin tools explicitly show soft-deleted items
- `originalData` contains limited PII (email hashed, not plaintext)

### Post-Expiration Safety

- `permanentlyDeletedAt` / `permanentlyPurgedAt` timestamps prevent double-processing
- Original data is definitively wiped (null, not just cleared)
- Audit log entry records the permanent action

---

## Related Documentation

- [Counter Architecture](./COUNTERS_V50.md)
- [GDPR Compliance](../functions/src/compliance/gdpr.ts)
- [Retention Policies](../functions/src/compliance/retention.ts)
- [Firestore Rules](../firestore.rules)
- [Security Hardening](./SECURITY_HARDENING_V50.md)

---

*Last updated: V57 P1-7*
*Compliance: GDPR Art. 17, Egyptian Data Protection Law, PCI-DSS (for payments)*
