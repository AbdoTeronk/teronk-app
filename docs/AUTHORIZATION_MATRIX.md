# Teronk Authorization Matrix

> Generated from `firestore.rules` (V46). This matrix documents the
> access control for every Firestore collection. **Legend:**
>
> - ✅ = Allowed
> - ❌ = Denied
> - 🔒 = Server-only (Admin SDK bypasses rules; no client access)
> - ☐ = Not applicable
>
> **MFA note:** All admin/moderator/super_admin operations require
> `mfaEnabled: true` on the ID token. An admin *without* MFA is treated
> as a regular signed-in user for all admin-gated reads/writes.

## Role Definitions

| Role | Permissions (via `hasAdminPermission`)
|------|----------------------------------------------------------|
| **super_admin** | ALL permissions (catch-all)
| **admin** | `review_report`, `hide_comment`, `hide_product_review`, `delete_product`, `review_verification`, `review_promotion`, `manage_transport`, `manage_service`, `delete_vendor_review`, `ban_user`
| **moderator** | `review_report`, `hide_comment`, `hide_product_review`, `delete_product`
| **user** | No admin permissions
| **anonymous** | No auth context |

---

## Collections

### products/{id}

| Operation | Anonymous | User | Owner | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|-------|-----------------|-------------|-------------------|
| read (approved) | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| read (pending/rejected) | ❌ | ❌ | ✅ (own) | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update (owner fields) | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |
| update (admin delete_product) | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| update (isFeatured/isPromoted) | ❌ | ❌ | ❌ | ❌ | ✅ (review_promotion) | ✅ |
| update (protected fields)* | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| like/unlike (engagement) | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| delete | ❌ | ❌ | ✅ (own) | ✅ | ✅ | ✅ |

*Protected fields: `rating`, `reviewsCount`, `farmerRating`, `farmerReviewsCount`, `farmerName`, `farmerAvatar`, `ownerVerified`, `createdAt`, `updatedAt`, `views`, `comments`, `commentCount`, `moderationStatus`, `moderatedAt`, `moderatedBy`, `moderationFlags`, `moderationRejectionReason`

### products/{id}/comments/{commentId}

| Operation | Anonymous | User | Author | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|--------|-----------------|-------------|-------------------|
| read (visible) | ❌* | ✅ | ✅ | ✅ | ✅ | ✅ |
| read (hidden) | ❌ | ❌ | ✅ (own) | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ✅ (own) | ❌ | ❌ | ❌ |

*Comments require the parent product to be accessible. Hidden comments (V46) are blocked from regular users.

### products/{id}/reviews/{reviewId}

| Operation | Anonymous | User | Reviewer | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|----------|-----------------|-------------|-------------------|
| read (visible) | ❌* | ✅ | ✅ | ✅ | ✅ | ✅ |
| read (hidden) | ❌ | ❌ | ✅ (own) | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ❌ | ✅ (hide_product_review) | ✅ (hide_product_review) | ✅ |

*Reviews require the parent product to be accessible. Hidden reviews (V46) are blocked from regular users.

### products/{id}/view_shards/{shardId}

| Operation | Anonymous | User | Owner | Moderator | Admin | Super Admin |
|-----------|-----------|------|-------|-----------|-------|-------------|
| read | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### verified_transactions/{txId}

| Operation | Anonymous | User | Buyer/Seller | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|-------------|-----------------|-------------|-------------------|
| read | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### transport_providers/{id}

| Operation | Anonymous | User | Owner | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|-------|-----------------|-------------|-------------------|
| read | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ✅ (manage_transport) | ✅ |
| update | ❌ | ❌ | ❌ | ❌ | ✅ (manage_transport) | ✅ |
| delete | ❌ | ❌ | ❌ | ❌ | ✅ (manage_transport) | ✅ |

### service_providers/{id}

| Operation | Anonymous | User | Owner | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|-------|-----------------|-------------|-------------------|
| read | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ✅ (manage_service) | ✅ |
| update | ❌ | ❌ | ❌ | ❌ | ✅ (manage_service) | ✅ |
| delete | ❌ | ❌ | ❌ | ❌ | ✅ (manage_service) | ✅ |

### users/{userId}

| Operation | Anonymous | User | Self | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|------|-----------------|-------------|-------------------|
| read | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ✅* | ❌ | ❌ | ❌ |
| update (profile) | ❌ | ❌ | ✅† | ❌ | ❌ | ❌ |
| update (role change) | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (manage_admins) |
| update (GDPR self-delete) | ❌ | ❌ | ✅‡ | ❌ | ❌ | ❌ |

*Create: must not set admin roles, `vendorVerified=false`, `mfaEnrolledAt=null`
†Update: must keep same uid, cannot touch protected fields (`role`, `vendorVerified`, `vendorVerifiedAt`, `vendorRating`, `vendorReviewsCount`, `createdAt`, `uid`, `mfaEnrolledAt`, `riskScore`, `riskLevel`, `riskScoredAt`), cannot change `role`
‡GDPR self-delete: must set exactly `{deletedAt, displayName:null, phone:null, photoURL:null, vendorVerified:false, role:null, adminRole:null, mfaEnrolledAt:null, vendorBusinessName, vendorLocation}`

### users/{userId}/devices/{deviceId}

| Operation | Anonymous | User | Self | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|------|-----------------|-------------|-------------------|
| read | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| create/update | ❌ | ❌ | ✅* | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |

*Create/update: must match `uid == request.auth.uid`, token must be string with 20 < size <= 4096

### vendor_verifications/{docId}

| Operation | Anonymous | User | Self | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|------|-----------------|-------------|-------------------|
| read | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### vendor_reviews/{reviewId}

| Operation | Anonymous | User | Reviewer | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|----------|-----------------|-------------|-------------------|
| read (visible) | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| read (hidden) | ❌ | ❌ | ✅ (own) | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ❌ | ❌ | ✅ (delete_vendor_review) | ✅ |

### admin_audit_logs/{logId}

| Operation | Anonymous | User | Owner | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|-------|-----------------|-------------|-------------------|
| read | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (read_audit_logs) |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### payment_transaction_locks/{lockId}

| Operation | Anonymous | User | Owner | Moderator | Admin | Super Admin |
|-----------|-----------|------|-------|-----------|-------|-------------|
| read | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### payment_transactions/{txId}

| Operation | Anonymous | User | Self | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|------|-----------------|-------------|-------------------|
| read | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### global_quotas/{quotaId}

| Operation | Anonymous | User | Owner | Moderator | Admin | Super Admin |
|-----------|-----------|------|-------|-----------|-------|-------------|
| read | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### config/{doc}

| Operation | Anonymous | User | Owner | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|-------|-----------------|-------------|-------------------|
| read | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (manage_payment_config) |

### config/legal

| Operation | Anonymous | User | Owner | Moderator | Admin | Super Admin |
|-----------|-----------|------|-------|-----------|-------|-------------|
| read | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### market_prices/{doc}

| Operation | Anonymous | User | Owner | Moderator | Admin | Super Admin |
|-----------|-----------|------|-------|-----------|-------|-------------|
| read | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### rate_limits/{uid}

| Operation | Anonymous | User | Owner | Moderator | Admin | Super Admin |
|-----------|-----------|------|-------|-----------|-------|-------------|
| read | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### promotion_requests/{requestId}

| Operation | Anonymous | User | Self | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|------|-----------------|-------------|-------------------|
| read | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update (cancel own) | ❌ | ❌ | ✅* | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

*Cancel: must be `status=='pending'`, only `status` field changed, new value must be `'cancelled'`

### reports/{reportId}

| Operation | Anonymous | User | Owner | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|-------|-----------------|-------------|-------------------|
| read | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### notifications/{notifId}

| Operation | Anonymous | User | Self | Moderator | Admin | Super Admin |
|-----------|-----------|------|------|-----------|-------|-------------|
| read | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |
| update (mark read) | ❌ | ❌ | ✅* | ❌ | ❌ | ❌ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

*Mark read: only `read` field (bool) can be changed

### community_questions/{questionId}

| Operation | Anonymous | User | Author | Moderator | Admin | Super Admin |
|-----------|-----------|------|--------|-----------|-------|-------------|
| read | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update (edit) | ❌ | ❌ | ✅* | ❌ | ❌ | ❌ |
| delete (no answers) | ❌ | ❌ | ✅† | ❌ | ❌ | ❌ |

*Edit: only `title`, `body`, `category` fields
†Delete: only if `answersCount == 0`

### community_questions/{questionId}/answers/{answerId}

| Operation | Anonymous | User | Author | Moderator | Admin | Super Admin |
|-----------|-----------|------|--------|-----------|-------|-------------|
| read | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| create | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| update | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| delete | ❌ | ❌ | ✅ (own) | ❌ | ❌ | ❌ |

### assets/{assetId}

| Operation | Anonymous | User | Owner | Moderator | Admin | Super Admin |
|-----------|-----------|------|-------|-----------|-------|-------------|
| read | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### ai_usage/{docId}

| Operation | Anonymous | User | Owner | Moderator (MFA) | Admin (MFA) | Super Admin (MFA) |
|-----------|-----------|------|-------|-----------------|-------------|-------------------|
| read | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (read_audit_logs) |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### user_consents/{uid}

| Operation | Anonymous | User | Self | Moderator | Admin | Super Admin |
|-----------|-----------|------|------|-----------|-------|-------------|
| read | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### user_consents/{uid}/records/{recordId}

| Operation | Anonymous | User | Self | Moderator | Admin | Super Admin |
|-----------|-----------|------|------|-----------|-------|-------------|
| read | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### captcha_verifications/{verificationId}

| Operation | Anonymous | User | Owner | Moderator | Admin | Super Admin |
|-----------|-----------|------|-------|-----------|-------|-------------|
| read | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### push_tokens/{uid}

| Operation | Anonymous | User | Self | Moderator | Admin | Super Admin |
|-----------|-----------|------|------|-----------|-------|-------------|
| read | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |
| write | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

---

## Summary: Server-Only Collections (no client access)

These collections are written and read exclusively by Cloud Functions via the Admin SDK:

| Collection | Reason |
|-----------|--------|
| `products/{id}/view_shards` | Internal sharded counter mechanism |
| `global_quotas` | System-wide rate limits, server-managed |
| `payment_transaction_locks` | Distributed lock for payment idempotency |
| `config/legal` | Contains tax ID — accessed via `getLegalConfig`/`seedLegalConfig` callables |
| `rate_limits` | Per-user rate limit counters, server-managed |
| `assets` | Cloudinary asset registry (contains verification + receipt URLs) |
| `captcha_verifications` | Contains IP addresses — bot-protection audit log |
| `push_tokens` | FCM tokens — server-only write (token validation required) |

---

*Last updated: V46*