// ============================================================
//  V22 Phase 15 — Verification: vendor verification requests
// ============================================================
//
//  submitVerificationRequest — onCall. Accepts only authenticated Cloudinary
//  documents and registers them atomically with the verification request.
//
//  reviewVerificationRequest — onCall (admin/super_admin only).
//  Approves or rejects a pending verification. On approval, sets
//  users/{uid}.vendorVerified=true + vendorVerifiedAt. Notifies the
//  user. Audit-logged.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, assertDocId, assertString, SENSITIVE_MEDIA_ENABLED,
  writeAuditLog, notifyUser,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';
import { buildCloudinaryAssetRecord } from '../media/cloudinary.js';

export const submitVerificationRequest = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  if (SENSITIVE_MEDIA_ENABLED.value() !== 'true') throw new HttpsError('failed-precondition', 'رفع مستندات التوثيق متوقف حتى اكتمال اختبارات الصلاحيات والترحيل');
  if (req.auth.token.email_verified !== true && typeof req.auth.token.phone_number !== 'string') {
    throw new HttpsError('permission-denied', 'يجب توثيق البريد الإلكتروني أو رقم الهاتف');
  }
  const idImageUrl = assertString(req.data?.idImageUrl, 'idImageUrl', 2048, true)!;
  const selfieUrl = req.data?.selfieUrl == null ? null : assertString(req.data.selfieUrl, 'selfieUrl', 2048, true)!;
  const idAsset = buildCloudinaryAssetRecord({
    uid, url: idImageUrl, resourceType: 'image', folder: `teronk/verifications/${uid}`,
    linkedResourceId: uid, linkedResourceType: 'verification', requireAuthenticated: true,
  });
  const selfieAsset = selfieUrl ? buildCloudinaryAssetRecord({
    uid, url: selfieUrl, resourceType: 'image', folder: `teronk/verifications/${uid}`,
    linkedResourceId: uid, linkedResourceType: 'verification', requireAuthenticated: true,
  }) : null;
  if (selfieAsset?.id === idAsset.id) throw new HttpsError('invalid-argument', 'يجب رفع صورة مستقلة لكل مستند');

  const profileRef = db.collection('users').doc(uid);
  const verificationRef = db.collection('vendor_verifications').doc(uid);
  const idAssetRef = db.collection('assets').doc(idAsset.id);
  const selfieAssetRef = selfieAsset ? db.collection('assets').doc(selfieAsset.id) : null;
  await db.runTransaction(async (tx) => {
    const [profileSnap, verificationSnap, oldAssets, idAssetSnap, selfieAssetSnap] = await Promise.all([
      tx.get(profileRef), tx.get(verificationRef),
      tx.get(db.collection('assets').where('linkedResourceId', '==', uid)),
      tx.get(idAssetRef),
      selfieAssetRef ? tx.get(selfieAssetRef) : Promise.resolve(null),
    ]);
    if (!profileSnap.exists || profileSnap.get('deletedAt')) throw new HttpsError('permission-denied', 'الحساب غير نشط');
    const status = verificationSnap.exists ? verificationSnap.get('status') : null;
    if (status === 'pending') throw new HttpsError('already-exists', 'طلب التوثيق قيد المراجعة بالفعل');
    if (status === 'approved') throw new HttpsError('failed-precondition', 'حسابك موثّق بالفعل');
    const verifyPendingAsset = (snap: { id: string; exists: boolean; data: () => Record<string, unknown> | undefined } | null, expectedUrl: string, expectedId: string) => {
      if (!snap?.exists) throw new HttpsError('failed-precondition', 'انتهت صلاحية رفع المستند؛ أعد رفعه');
      const asset = snap.data() || {};
      if (snap.id !== expectedId || asset.ownerId !== uid || asset.url !== expectedUrl || asset.folder !== `teronk/verifications/${uid}` ||
          asset.resourceType !== 'image' || asset.deliveryType !== 'authenticated' || asset.status !== 'active' ||
          (asset.linkedResourceId != null && asset.linkedResourceId !== uid)) {
        throw new HttpsError('permission-denied', 'ملف التوثيق غير مرتبط بحسابك أو لم يُرفع بصورة خاصة');
      }
    };
    verifyPendingAsset(idAssetSnap, idImageUrl, idAsset.id);
    if (selfieAsset && selfieUrl) verifyPendingAsset(selfieAssetSnap, selfieUrl, selfieAsset.id);
    for (const old of oldAssets.docs) {
      if (old.id !== idAsset.id && old.id !== selfieAsset?.id) {
        tx.update(old.ref, { status: 'orphaned', orphanedAt: FieldValue.serverTimestamp() });
      }
    }
    tx.update(idAssetRef, { linkedResourceId: uid, linkedResourceType: 'verification', linkedAt: FieldValue.serverTimestamp() });
    if (selfieAssetRef) tx.update(selfieAssetRef, { linkedResourceId: uid, linkedResourceType: 'verification', linkedAt: FieldValue.serverTimestamp() });
    tx.set(verificationRef, {
      userId: uid,
      userName: profileSnap.get('displayName') || profileSnap.get('name') || 'مستخدم',
      idImageUrl, ...(selfieUrl ? { selfieUrl } : { selfieUrl: null }),
      status: 'pending', submittedAt: FieldValue.serverTimestamp(), reviewedAt: null, rejectionReason: null,
    });
  });
  return { id: uid, status: 'pending' };
});

export const reviewVerificationRequest = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  // V20: RBAC + MFA enforcement (admin or super_admin only; moderator cannot).
  const { uid } = await requireAdminRole(req, 'review_verification');
  const userId = assertDocId(req.data?.userId, 'userId', 128, true)!;
  const decision = req.data?.decision;
  const rejectionReason = assertString(req.data?.rejectionReason, 'rejectionReason', 500);
  if (decision !== 'approved' && decision !== 'rejected') throw new HttpsError('invalid-argument', 'قرار غير صالح');

  const verificationRef = db.collection('vendor_verifications').doc(userId);
  const userRef = db.collection('users').doc(userId);
  let before: Record<string, unknown> | null = null;
  let after: Record<string, unknown> | null = null;
  await db.runTransaction(async (tx) => {
    const [verificationSnap, userSnap] = await Promise.all([tx.get(verificationRef), tx.get(userRef)]);
    if (!verificationSnap.exists) throw new HttpsError('not-found', 'طلب التوثيق غير موجود');
    const current = verificationSnap.data() || {};
    if (current.status !== 'pending') throw new HttpsError('failed-precondition', 'تمت مراجعة الطلب بالفعل');
    if (!userSnap.exists) throw new HttpsError('not-found', 'المستخدم غير موجود');
    before = { status: current.status, userId, vendorVerified: userSnap.data()?.vendorVerified === true };
    tx.update(verificationRef, {
      status: decision,
      reviewedAt: FieldValue.serverTimestamp(),
      reviewedBy: uid,
      ...(decision === 'rejected' ? { rejectionReason: rejectionReason || 'لم يتم اجتياز متطلبات التوثيق' } : { rejectionReason: null }),
    });
    tx.update(userRef, { vendorVerified: decision === 'approved', vendorVerifiedAt: FieldValue.serverTimestamp() });
    after = { status: decision, userId, vendorVerified: decision === 'approved' };
  });
  await writeAuditLog({ actorId: uid, action: decision === 'approved' ? 'ADMIN_APPROVED_VENDOR' : 'ADMIN_REJECTED_VENDOR', targetType: 'vendor_verification', targetId: userId, before, after, reason: rejectionReason });
  await notifyUser({
    uid: userId,
    type: 'vendor_verification',
    titleAr: decision === 'approved' ? '✅ تم توثيق حسابك' : '❌ لم يتم قبول التوثيق',
    titleEn: decision === 'approved' ? '✅ Your account is verified' : '❌ Verification was not approved',
    bodyAr: decision === 'approved' ? 'أصبح حسابك مؤهلاً لعلامة البائع الموثّق.' : (rejectionReason || 'يمكنك مراجعة البيانات وإعادة التقديم.'),
    bodyEn: decision === 'approved' ? 'Your account is now eligible for the verified seller badge.' : (rejectionReason || 'Review your documents and submit again.'),
    targetTab: 'profile',
  });
  return { status: decision };
});
