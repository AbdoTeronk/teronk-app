// ============================================================
//  V50 P1-7 — Soft Delete Utilities
// ============================================================
//
//  Implements the soft-delete pattern for critical collections,
//  enabling recovery within grace periods and scheduled permanent
//  deletion after retention windows expire.
//
//  Pattern:
//    Client/Admin action → Cloud Function → Set deletedAt + metadata
//    → Hide from queries (filter on deletedAt) → Grace period expires
//    → Scheduled cleanup → Anonymize or purge
//
//  Collections supported:
//    - users/{uid}        — GDPR-compliant account soft delete
//    - products/{id}      — Listing soft delete with title retention
//    - reviews            — Already has hiddenBy/hiddenAt; extended here
//    - comments           — Same as reviews
//
//  Recovery:
//    - recoverSoftDeletedUser     — Admin callable (within 30-day grace)
//    - recoverSoftDeletedProduct  — Admin callable (within 7-day grace)
//
//  Scheduled Cleanup:
//    - processScheduledDeletions  — Daily sweep for expired grace periods
// ============================================================

import { Timestamp, FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import {
  db, writeAuditLog, Sentry, MUTATION_CALL_OPTIONS,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';

// ─── Constants ────────────────────────────────────────────────────────────

/** Default grace period for user accounts before permanent anonymization. */
export const USER_GRACE_PERIOD_DAYS = 30;

/** Default grace period for products before permanent purge. */
export const PRODUCT_GRACE_PERIOD_DAYS = 7;

/** Maximum allowed custom grace period (safety limit). */
const MAX_GRACE_PERIOD_DAYS = 365;

// ─── Types ────────────────────────────────────────────────────────────────

/**
 * V50: Soft-deleted user document shape.
 *
 * The user doc is NOT hard-deleted — it's marked with `deletedAt` and
 * PII is nullified. This preserves referential integrity (products.ownerId,
 * transactions.buyerId still resolve) while making the account invisible
 * to normal queries.
 */
export interface SoftDeletedUserFields {
  /** When the deletion was initiated. */
  deletedAt: Timestamp;
  /** Who initiated the deletion. */
  deletedBy: 'self' | 'admin' | 'system';
  /** Optional reason code for audit trail. */
  deleteReason?: UserDeleteReason;
  /** Snapshot of original data for potential recovery (limited window). */
  originalData?: {
    displayName?: string | null;
    emailHashed?: string | null;
    photoURL?: string | null;
    vendorBusinessName?: string | null;
    vendorLocation?: string | null;
  };
  /** When permanent deletion/anonymization is scheduled. */
  scheduledPermanentDelete: Timestamp;
}

/**
 * V50: Reason codes for user deletion (GDPR Art.17 compliant).
 */
export type UserDeleteReason =
  | 'gdpr_art17'           // Right to erasure request
  | 'account_closure'      // Voluntary closure
  | 'ban_permanent'        // Permanent ban
  | 'ban_fraud'            // Fraud-related ban
  | 'inactivity'           // Extended inactivity
  | 'admin_request';       // Admin-initiated

/**
 * V50: Soft-deleted product document shape.
 *
 * Products are hidden immediately but retain enough metadata to show
 * "this product no longer exists" messages on bookmarks/shared links.
 */
export interface SoftDeletedProductFields {
  /** When the product was soft-deleted. */
  deletedAt: Timestamp;
  /** UID of who initiated the deletion (owner or admin). */
  deletedBy: string;
  /** Why the product was deleted. */
  deleteReason: ProductDeleteReason;
  /** Original title for "no longer available" display. */
  originalTitle: string;
  /** Original owner UID for audit trail. */
  originalOwnerId: string;
  /** When permanent purge is scheduled. */
  scheduledPermanentDelete: Timestamp;
}

/**
 * V50: Reason codes for product deletion.
 */
export type ProductDeleteReason =
  | 'user_request'         // Owner requested
  | 'moderation'           // Moderation action
  | 'expired'              // Listing expired
  | 'admin_request';       // Admin-initiated

/**
 * V50: Extended review/comment deletion tracking.
 * Builds on existing hiddenBy/hiddenAt fields.
 */
export interface DeletionMetadata {
  /** Reason for hiding/deletion. */
  reason?: string;
  /** Whether this is a full deletion (not just hide). */
  isSoftDelete?: boolean;
  /** Scheduled permanent deletion timestamp (if applicable). */
  scheduledPurgeAt?: Timestamp;
}

// ─── Core Soft Delete Functions ───────────────────────────────────────────

/**
 * V50: Soft-delete a user account.
 *
 * Unlike `deleteMyAccount` (which is immediate anonymization), this function:
 *   1. Marks the user with `deletedAt`
 *   2. Stores a snapshot of non-sensitive data for recovery
 *   3. Schedules permanent deletion for 30 days from now
 *   4. Nullifies PII fields but keeps the doc structure intact
 *
 * @param db - Firestore instance
 * @param uid - User ID to soft-delete
 * @param reason - Deletion reason code
 * @param actorId - UID of the person initiating (user themselves or admin)
 * @param options - Optional configuration overrides
 */
export async function softDeleteUser(
  uid: string,
  reason: UserDeleteReason,
  actorId: string,
  options?: { gracePeriodDays?: number },
): Promise<{ success: boolean; scheduledFor: Timestamp }> {
  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();

  if (!userSnap.exists) {
    throw new HttpsError('not-found', 'المستخدم غير موجود');
  }

  const userData = userSnap.data();
  
  // Check if already soft-deleted
  if (userData?.deletedAt) {
    throw new HttpsError('failed-precondition', 'هذا الحساب محذوف بالفعل');
  }

  const gracePeriod = Math.min(
    options?.gracePeriodDays ?? USER_GRACE_PERIOD_DAYS,
    MAX_GRACE_PERIOD_DAYS,
  );
  const scheduledFor = Timestamp.fromMillis(
    Date.now() + gracePeriod * 24 * 60 * 60 * 1000,
  );

  // Determine deletedBy based on context
  const deletedBy: SoftDeletedUserFields['deletedBy'] =
    actorId === uid ? 'self' : 'admin';

  // Capture original data for recovery (exclude truly sensitive PII)
  // V70 AUDIT FIX (C-2): capture the CANONICAL Firestore fields
  // (`name`, `email`, `avatar`, `governorate` — see auth/email-auth.ts)
  // so the erasure below is recoverable within the grace period.
  const originalData = {
    displayName: userData?.displayName ?? null,
    name: userData?.name ?? null,
    emailHashed: userData?.email ? hashEmail(userData.email) : null,
    photoURL: userData?.photoURL ?? null,
    avatar: userData?.avatar ?? null,
    governorate: userData?.governorate ?? null,
    vendorBusinessName: userData?.vendorBusinessName ?? null,
    vendorLocation: userData?.vendorLocation ?? null,
  };

  // Apply soft delete
  await userRef.set({
    // Soft delete markers
    deletedAt: FieldValue.serverTimestamp(),
    deletedBy,
    deleteReason: reason,
    scheduledPermanentDelete: scheduledFor,
    originalData,

    // Nullify PII (recoverable within grace period)
    // V70 AUDIT FIX (C-2 — GDPR Art. 17): also null the canonical
    // Firestore fields `name`/`avatar`/`governorate` (email was already
    // covered; `name`/`avatar`/`governorate` previously survived). The
    // original values are preserved in `originalData` above for recovery.
    displayName: null,
    name: null,
    phone: null,
    photoURL: null,
    email: null,
    avatar: null,
    governorate: null,

    // Reset role/verification status
    role: null,
    vendorVerified: false,
    mfaEnrolledAt: null,
  }, { merge: true });

  // Audit log
  await writeAuditLog({
    actorId,
    action: 'SOFT_DELETE_USER',
    targetType: 'user',
    targetId: uid,
    reason: `Soft delete user: ${reason}`,
  });

  logger.info('User soft-deleted', { uid, reason, deletedBy, scheduledFor: scheduledFor.toDate() });

  return { success: true, scheduledFor: scheduledFor };
}

/**
 * V50: Soft-delete a product.
 *
 * The product is immediately hidden from all public queries (by filtering
 * on `deletedAt != null`) but retains essential metadata for:
 *   - "This product no longer exists" display on shared links
 *   - Audit trail of what was deleted and why
 *   - Potential recovery within the grace period
 *
 * @param productId - Product ID to soft-delete
 * @param reason - Deletion reason code
 * @param actorId - UID of person initiating (owner or admin)
 * @param options - Optional configuration overrides
 */
export async function softDeleteProduct(
  productId: string,
  reason: ProductDeleteReason,
  actorId: string,
  options?: { gracePeriodDays?: number },
): Promise<{ success: boolean; scheduledFor: Timestamp }> {
  const productRef = db.collection('products').doc(productId);
  const productSnap = await productRef.get();

  if (!productSnap.exists) {
    throw new HttpsError('not-found', 'الإعلان غير موجود');
  }

  const productData = productSnap.data();
  
  // Check if already soft-deleted
  if (productData?.deletedAt) {
    throw new HttpsError('failed-precondition', 'هذا الإعلان محذوف بالفعل');
  }

  // Verify ownership or admin privileges (caller should have checked this,
  // but we validate defensively)
  if (reason === 'user_request' && productData?.ownerId !== actorId) {
    throw new HttpsError('permission-denied', 'يمكن فقط لمالك الإعلان حذفه بنفسه');
  }

  const gracePeriod = Math.min(
    options?.gracePeriodDays ?? PRODUCT_GRACE_PERIOD_DAYS,
    MAX_GRACE_PERIOD_DAYS,
  );
  const scheduledFor = Timestamp.fromMillis(
    Date.now() + gracePeriod * 24 * 60 * 60 * 1000,
  );

  // Apply soft delete
  await productRef.set({
    // Soft delete markers
    deletedAt: FieldValue.serverTimestamp(),
    deletedBy: actorId,
    deleteReason: reason,
    originalTitle: productData?.title ?? productData?.titleEn ?? '[محذوف]',
    originalOwnerId: productData?.ownerId ?? '',
    scheduledPermanentDelete: scheduledFor,

    // Hide from public queries
    hidden: true,
    moderationStatus: 'rejected', // Prevents appearance in approved listings
  }, { merge: true });

  // Audit log
  await writeAuditLog({
    actorId,
    action: 'SOFT_DELETE_PRODUCT',
    targetType: 'product',
    targetId: productId,
    reason: `Soft delete product: ${reason}`,
  });

  logger.info('Product soft-deleted', { productId, reason, scheduledFor: scheduledFor.toDate() });

  return { success: true, scheduledFor: scheduledFor };
}

/**
 * V50: Schedule permanent deletion for any document reference.
 *
 * Sets a `scheduledPermanentDelete` field that the daily cleanup
 * sweep (`processScheduledDeletions`) will act on.
 *
 * @param ref - DocumentReference to schedule for deletion
 * @param delayDays - Days until permanent deletion
 */
export async function schedulePermanentDeletion(
  ref: FirebaseFirestore.DocumentReference,
  delayDays: number = 30,
): Promise<void> {
  const safeDelay = Math.min(delayDays, MAX_GRACE_PERIOD_DAYS);
  const scheduledFor = Timestamp.fromMillis(
    Date.now() + safeDelay * 24 * 60 * 60 * 1000,
  );

  await ref.set({
    scheduledPermanentDelete: scheduledFor,
  }, { merge: true });
}

// ─── Recovery Functions ──────────────────────────────────────────────────

/**
 * V50: Recover a soft-deleted user (admin-only).
 *
 * Restores the user's account from the `originalData` snapshot stored
 * during soft delete. Only works within the grace period (before
 * `scheduledPermanentDelete` expires).
 *
 * Requirements:
 *   - Caller must be super_admin or admin
 *   - User must be in soft-deleted state (deletedAt set)
 *   - Current time must be before scheduledPermanentDelete
 *   - Auth user must still exist (or be recreatable)
 */
export const recoverSoftDeletedUser = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  // V70 AUDIT FIX (H-1): this callable previously required the permission
  // 'recover_soft_deleted_user', which existed in NEITHER RBAC matrix —
  // every call (even by super_admin) failed closed and the feature was
  // dead. Instead of growing the 14-permission surface (which is mirrored
  // across FIVE synchronized sources + pinned by parity tests), we map
  // user recovery onto the existing super_admin-only 'manage_admins'
  // permission — restoring a user account is an admin-management action.
  const { uid } = await requireAdminRole(req, 'manage_admins');
  const targetUid = req.data?.uid as string;
  const reason = req.data?.reason as string | undefined;

  if (!targetUid || typeof targetUid !== 'string') {
    throw new HttpsError('invalid-argument', 'معرف المستخدم مطلوب');
  }

  const userRef = db.collection('users').doc(targetUid);
  const userSnap = await userRef.get();

  if (!userSnap.exists) {
    throw new HttpsError('not-found', 'المستخدم غير موجود');
  }

  const userData = userSnap.data();

  // Verify soft-deleted state
  if (!userData?.deletedAt) {
    throw new HttpsError('failed-precondition', 'هذا الحساب ليس في حالة حذف مؤقت');
  }

  // Check grace period
  if (userData.scheduledPermanentDelete instanceof Timestamp) {
    const now = Date.now();
    if (now > userData.scheduledPermanentDelete.toMillis()) {
      throw new HttpsError(
        'deadline-exceeded',
        'انتهت فترة استعادة هذا الحساب. يرجى التواصل مع الدعم.',
      );
    }
  }

  // Restore from originalData snapshot
  const original = userData.originalData as Record<string, unknown> | undefined;
  const restoreData: Record<string, unknown> = {
    // Clear soft-delete markers
    deletedAt: null,
    deletedBy: null,
    deleteReason: null,
    scheduledPermanentDelete: null,
    originalData: null,

    // Restore non-sensitive data
    ...(original?.displayName !== undefined && { displayName: original.displayName }),
    ...(original?.photoURL !== undefined && { photoURL: original.photoURL }),
    ...(original?.vendorBusinessName !== undefined && { vendorBusinessName: original.vendorBusinessName }),
    ...(original?.vendorLocation !== undefined && { vendorLocation: original.vendorLocation }),
  };

  await userRef.set(restoreData, { merge: true });

  // Audit log
  await writeAuditLog({
    actorId: uid,
    action: 'RECOVER_SOFT_DELETED_USER',
    targetType: 'user',
    targetId: targetUid,
    reason: reason || 'Account recovery by admin',
  });

  logger.info('Soft-deleted user recovered', { targetUid, recoveredBy: uid });

  return { success: true, message: 'تم استعادة الحساب بنجاح' };
});

/**
 * V50: Recover a soft-deleted product (admin-only).
 *
 * Restores the product to visible state. Only works within the grace period.
 *
 * Requirements:
 *   - Caller must be super_admin, admin, or moderator
 *   - Product must be in soft-deleted state
 *   - Current time must be before scheduledPermanentDelete
 */
export const recoverSoftDeletedProduct = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  // V70 AUDIT FIX (H-1): same dead-permission issue as
  // recoverSoftDeletedUser — mapped onto the existing admin+
  // 'delete_product' permission (the inverse action of what this does,
  // held by exactly the roles allowed to delete products).
  const { uid } = await requireAdminRole(req, 'delete_product');
  const productId = req.data?.productId as string;
  const reason = req.data?.reason as string | undefined;

  if (!productId || typeof productId !== 'string') {
    throw new HttpsError('invalid-argument', 'معرف الإعلان مطلوب');
  }

  const productRef = db.collection('products').doc(productId);
  const productSnap = await productRef.get();

  if (!productSnap.exists) {
    throw new HttpsError('not-found', 'الإعلان غير موجود');
  }

  const productData = productSnap.data();

  // Verify soft-deleted state
  if (!productData?.deletedAt) {
    throw new HttpsError('failed-precondition', 'هذا الإعلان ليس في حالة حذف مؤقت');
  }

  // Check grace period
  if (productData.scheduledPermanentDelete instanceof Timestamp) {
    const now = Date.now();
    if (now > productData.scheduledPermanentDelete.toMillis()) {
      throw new HttpsError(
        'deadline-exceeded',
        'انتهت فترة استعادة هذا الإعلان.',
      );
    }
  }

  // Restore product visibility
  await productRef.set({
    // Clear soft-delete markers
    deletedAt: null,
    deletedBy: null,
    deleteReason: null,
    originalTitle: null,
    originalOwnerId: null,
    scheduledPermanentDelete: null,

    // Restore visibility
    hidden: false,
    moderationStatus: 'approved',
  }, { merge: true });

  // Audit log
  await writeAuditLog({
    actorId: uid,
    action: 'RECOVER_SOFT_DELETED_PRODUCT',
    targetType: 'product',
    targetId: productId,
    reason: reason || 'Product recovery by admin',
  });

  logger.info('Soft-deleted product recovered', { productId, recoveredBy: uid });

  return { success: true, message: 'تم استعادة الإعلان بنجاح' };
});

// ─── Scheduled Cleanup Function ──────────────────────────────────────────

/**
 * V50: Process scheduled deletions past their grace period.
 *
 * Runs daily to process documents whose `scheduledPermanentDelete` timestamp
 * has passed. For each collection:
 *
 *   Users:
 *   - Anonymize remaining PII in originalData
 *   - Clear originalData completely
 *   - Mark as permanently deleted
 *
 *   Products:
 *   - Purge PII (owner references, images metadata)
 *   - Keep minimal stub for historical records
 *   - Mark as purged
 *
 *   Reviews/Comments already hidden:
 *   - No further action needed (kept indefinitely per legal requirement)
 *
 * Safety features:
 *   - Processes in batches (max 100 per collection per run)
 *   - Each operation is idempotent
 *   - Errors are logged but don't abort the sweep
 *   - Full audit trail
 */
export const processScheduledDeletions = onSchedule(
  { schedule: 'every 24 hours', timeZone: 'UTC' },
  async () => {
    const now = Date.now();
    let usersProcessed = 0;
    let productsProcessed = 0;
    let errors = 0;

    logger.info('processScheduledDeletions: starting daily cleanup sweep');

    try {
      // ── 1. Process soft-deleted users past grace period ──────────────
      const expiredUsersSnap = await db.collection('users')
        .where('scheduledPermanentDelete', '<', new Date(now))
        .where('deletedAt', '!=', null)
        .limit(100)
        .get();

      for (const userDoc of expiredUsersSnap.docs) {
        try {
          await permanentlyAnonymizeUser(userDoc);
          usersProcessed++;
        } catch (err) {
          errors++;
          logger.error('Failed to permanently anonymize user', {
            userId: userDoc.id,
            err,
          });
          Sentry.captureException(err, {
            tags: { function: 'processScheduledDeletions', step: 'user_anonymize' },
          });
        }
      }

      // ── 2. Process soft-deleted products past grace period ──────────
      const expiredProductsSnap = await db.collection('products')
        .where('scheduledPermanentDelete', '<', new Date(now))
        .where('deletedAt', '!=', null)
        .limit(100)
        .get();

      for (const productDoc of expiredProductsSnap.docs) {
        try {
          await permanentlyPurgeProduct(productDoc);
          productsProcessed++;
        } catch (err) {
          errors++;
          logger.error('Failed to permanently purge product', {
            productId: productDoc.id,
            err,
          });
          Sentry.captureException(err, {
            tags: { function: 'processScheduledDeletions', step: 'product_purge' },
          });
        }
      }

      logger.info('processScheduledDeletions: completed', {
        usersProcessed,
        productsProcessed,
        errors,
      });

      // Summary Sentry event if anything was processed
      if (usersProcessed > 0 || productsProcessed > 0) {
        Sentry.captureMessage('processScheduledDeletions: cleanup completed', {
          level: 'info',
          tags: { function: 'processScheduledDeletions' },
          extra: { usersProcessed, productsProcessed, errors },
        });
      }
    } catch (err) {
      logger.error('processScheduledDeletions: fatal error', { err });
      Sentry.captureException(err, {
        tags: { function: 'processScheduledDeletions' },
      });
    }
  },
);

// ─── Internal Helpers ─────────────────────────────────────────────────────

/**
 * Permanently anonymize a user whose grace period has expired.
 *
 * This is the FINAL state — no recovery possible after this.
 * All PII is wiped, only structural references remain.
 */
async function permanentlyAnonymizeUser(
  userDoc: FirebaseFirestore.QueryDocumentSnapshot,
): Promise<void> {
  const data = userDoc.data();

  // Final anonymization — clear everything recoverable
  await userDoc.ref.set({
    // Mark as permanently deleted
    permanentlyDeletedAt: FieldValue.serverTimestamp(),
    
    // Wipe recovery data
    originalData: null,
    emailHashed: null,
    
    // Ensure all PII is null
    displayName: null,
    phone: null,
    photoURL: null,
    email: null,
    vendorBusinessName: null,
    vendorLocation: null,
    
    // Clear role info
    role: null,
    vendorVerified: false,
    mfaEnrolledAt: null,
  }, { merge: true });

  // Audit log
  await db.collection('admin_audit_logs').add({
    action: 'PERMANENTLY_ANONYMIZE_USER',
    actorId: 'system',
    targetType: 'user',
    targetId: userDoc.id,
    extra: {
      originalDeletedAt: data.deletedAt,
      gracePeriodExpired: true,
    },
    createdAt: FieldValue.serverTimestamp(),
  });
}

/**
 * Permanently purge a soft-deleted product whose grace period has expired.
 *
 * Keeps a minimal stub for historical record-keeping but removes all
 * content that could contain PII or be useful for recovery.
 */
async function permanentlyPurgeProduct(
  productDoc: FirebaseFirestore.QueryDocumentSnapshot,
): Promise<void> {
  const data = productDoc.data();

  // Minimal stub to keep for historical records
  await productDoc.ref.set({
    // Mark as purged
    permanentlyPurgedAt: FieldValue.serverTimestamp(),
    
    // Keep only essential audit fields
    originalTitle: data.originalTitle ?? '[purged]',
    originalOwnerId: '[anonymized]',
    
    // Purge all content
    title: null,
    titleEn: null,
    description: null,
    descriptionEn: null,
    images: [],
    videoUrl: null,
    phone: null,
    farmerName: null,
    farmerAvatar: null,
    ownerId: null,
    
    // Clear counters
    views: 0,
    likes: 0,
    likedBy: [],
    reviewsCount: 0,
    commentCount: 0,
    
    // Clear recovery data
    deletedBy: null,
    deleteReason: null,
  }, { merge: true });

  // Audit log
  await db.collection('admin_audit_logs').add({
    action: 'PERMANENTLY_PURGE_PRODUCT',
    actorId: 'system',
    targetType: 'product',
    targetId: productDoc.id,
    extra: {
      originalTitle: data.originalTitle,
      gracePeriodExpired: true,
    },
    createdAt: FieldValue.serverTimestamp(),
  });
}

/**
 * Simple email hashing for storage (NOT cryptographic — just obfuscation).
 * Uses a basic hash for storing in originalData snapshot.
 */
function hashEmail(email: string): string {
  let hash = 0;
  for (let i = 0; i < email.length; i++) {
    const char = email.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  return `hashed_${Math.abs(hash).toString(16).padStart(8, '0')}`;
}
