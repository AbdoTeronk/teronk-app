// ============================================================
//  V22 Phase 15 — Products: manual moderation review
// ============================================================
//
//  reviewProductModeration — onCall (moderator+admin+super_admin).
//  Manually approves or rejects a product that was flagged by the
//  automated moderation pipeline (status == 'pending'). Approves →
//  visible to everyone. Rejects → hidden from everyone except the
//  owner; owner is notified with the reason so they can edit +
//  resubmit. Audit-logged.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  db, FieldValue, SEARCH_CALL_OPTIONS, assertDocId, assertString,
  writeAuditLog, notifyUser,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';
import { syncProductToSearchIndexInternal } from './search.js';

/**
 * V21 Phase 16 — Admin/moderator callable to manually review a product
 * that was flagged by the automated moderation pipeline (status ==
 * 'pending'). The admin can either:
 *
 *   - approve: set moderationStatus to 'approved' → the product
 *     becomes visible to everyone (firestore.rules read rule allows
 *     non-owner reads only when moderationStatus == 'approved').
 *   - reject:  set moderationStatus to 'rejected' → the product
 *     stays hidden from everyone except the owner; the owner is
 *     notified with the rejection reason so they can edit + resubmit.
 *
 * Permission: delete_product (moderator + admin + super_admin — same
 * permission that gates hard-deleting a product). Reusing this
 * permission avoids adding a new permission to ROLE_PERMISSIONS,
 * which would require updating firestore.rules' hasAdminPermission
 * matrix + tests/firestore.rules.test.ts (V21-QUALITY's domain).
 *
 * Audit-logged with before/after moderationStatus + the reason. The
 * owner is notified via push + in-app notification (so they know to
 * edit + resubmit, or that the listing is now live).
 */
export const reviewProductModeration = onCall(SEARCH_CALL_OPTIONS, async (req) => {
  const { uid: actorId } = await requireAdminRole(req, 'delete_product');
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const decision = req.data?.decision;
  const reason = assertString(req.data?.reason, 'reason', 500);
  if (decision !== 'approve' && decision !== 'reject') {
    throw new HttpsError('invalid-argument', 'decision يجب أن تكون approve أو reject');
  }

  const productRef = db.collection('products').doc(productId);
  let before: Record<string, unknown> | null = null;
  let ownerUid: string | null = null;
  const newStatus = decision === 'approve' ? 'approved' : 'rejected';

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(productRef);
    if (!snap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');
    const data = snap.data() || {};
    if (data.moderationStatus === newStatus) {
      throw new HttpsError('failed-precondition', 'الإعلان بالفعل في الحالة المطلوبة');
    }
    before = { moderationStatus: data.moderationStatus ?? null, moderationFlags: data.moderationFlags ?? null };
    ownerUid = typeof data.ownerId === 'string' ? data.ownerId : null;
    tx.update(productRef, {
      moderationStatus: newStatus,
      moderatedAt: FieldValue.serverTimestamp(),
      moderatedBy: actorId,
      ...(reason ? { moderationRejectionReason: reason } : {}),
    });
  });

  await writeAuditLog({
    actorId,
    action: decision === 'approve' ? 'ADMIN_APPROVED_PRODUCT_MODERATION' : 'ADMIN_REJECTED_PRODUCT_MODERATION',
    targetType: 'product',
    targetId: productId,
    before,
    after: { moderationStatus: newStatus, reason },
    reason,
  });

  // Notify the owner so they know to edit + resubmit (rejected) or that
  // the listing is now live (approved). Skip the notification if we
  // couldn't determine the owner (shouldn't happen — ownerId is set at
  // creation — but defensive).
  if (ownerUid) {
    await notifyUser({
      uid: ownerUid,
      type: 'system',
      titleAr: decision === 'approve' ? '✅ تمت الموافقة على إعلانك' : '❌ تم رفض إعلانك',
      titleEn: decision === 'approve' ? '✅ Your listing was approved' : '❌ Your listing was rejected',
      bodyAr: decision === 'approve'
        ? 'إعلانك أصبح مرئيًا للجميع في السوق.'
        : (reason || 'تم رفض إعلانك من فريق الإشراف. يمكنك تعديله وإعادة النشر.'),
      bodyEn: decision === 'approve'
        ? 'Your listing is now visible to everyone in the marketplace.'
        : (reason || 'Your listing was rejected by the moderation team. You can edit it and resubmit.'),
      targetTab: 'product_details',
      targetProductId: productId,
    });
  }

  // V23-BACKEND — on approve, re-sync the product to the search index
  // so it becomes discoverable (the moderationStatus_approved tag in
  // the Algolia object is what the searchProducts Algolia filter uses).
  // On reject, we still re-sync so the search backend can filter the
  // object OUT (moderationStatus_rejected tag) — though the Algolia
  // filter expression `moderationStatus_approved` already excludes it.
  // The sync helper is fire-and-forget (never throws).
  if (decision === 'approve') {
    await syncProductToSearchIndexInternal(productId);
  }

  return { productId, moderationStatus: newStatus };
});
