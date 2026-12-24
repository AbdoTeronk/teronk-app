// ============================================================
//  V22 Phase 15 — Reports: create + review + onCreate + onStatusChanged
// ============================================================
//
//  createReport — onCall. One report per (product, reporter).
//  Rate-limited. Server-trusted reporter name.
//
//  reviewReport — onCall (moderator+). Sets report status to
//  'reviewed' or 'dismissed'. Audit-logged.
//
//  onReportCreated — onDocumentCreated('reports/{reportId}').
//  Notifies all admin roles (super_admin/admin/moderator) of the new
//  report.
//
//  onReportStatusChanged — onDocumentUpdated('reports/{reportId}').
//  Notifies the original reporter when the report is resolved.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, assertDocId, assertString,
  readRateLimit, writeRateLimit, writeAuditLog, getServerProfile, notifyUser,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';

export const createReport = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const productId = assertDocId(req.data?.productId, 'productId', 128, true)!;
  const reason = req.data?.reason;
  const details = assertString(req.data?.details, 'details', 500);
  const allowedReasons = new Set(['spam', 'fraud', 'inappropriate', 'wrong_info', 'sold_elsewhere', 'other']);
  if (typeof reason !== 'string' || !allowedReasons.has(reason)) throw new HttpsError('invalid-argument', 'سبب البلاغ غير صالح');

  const productRef = db.collection('products').doc(productId);
  const reportRef = db.collection('reports').doc(`${productId}_${uid}`);
  const profile = await getServerProfile(uid);
  await db.runTransaction(async (tx) => {
    const [rateState, productSnap, existing] = await Promise.all([
      readRateLimit(tx, uid, 'report'),
      tx.get(productRef),
      tx.get(reportRef),
    ]);
    if (!productSnap.exists) throw new HttpsError('not-found', 'الإعلان غير موجود');
    const product = productSnap.data() || {};
    if (product.ownerId === uid) throw new HttpsError('permission-denied', 'لا يمكنك الإبلاغ عن إعلانك');
    if (existing.exists) throw new HttpsError('already-exists', 'لقد أبلغت عن هذا الإعلان مسبقًا');
    writeRateLimit(tx, rateState);
    tx.create(reportRef, {
      productId,
      productTitle: String(product.title || product.titleEn || '').slice(0, 200),
      productOwnerId: String(product.ownerId || ''),
      reporterId: uid,
      reporterName: profile.name,
      reason,
      ...(details ? { details } : {}),
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
    });
  });
  return { id: reportRef.id };
});

/**
 * New report submitted → notify every admin so it gets triaged quickly.
 */
export const reviewReport = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  // V20: RBAC + MFA — any admin role can review reports (moderator included).
  const { uid } = await requireAdminRole(req, 'review_report');
  const reportId = assertDocId(req.data?.reportId, 'reportId', 160, true)!;
  const status = req.data?.status;
  if (status !== 'reviewed' && status !== 'dismissed') throw new HttpsError('invalid-argument', 'حالة البلاغ غير صالحة');
  const ref = db.collection('reports').doc(reportId);
  let before: Record<string, unknown> | null = null;
  let after: Record<string, unknown> | null = null;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'البلاغ غير موجود');
    const data = snap.data() || {};
    if (data.status !== 'pending') throw new HttpsError('failed-precondition', 'تمت مراجعة البلاغ بالفعل');
    before = { status: data.status };
    tx.update(ref, { status, reviewedBy: uid, reviewedAt: FieldValue.serverTimestamp() });
    after = { status, reviewedBy: uid };
  });
  await writeAuditLog({ actorId: uid, action: status === 'reviewed' ? 'ADMIN_REVIEWED_REPORT' : 'ADMIN_DISMISSED_REPORT', targetType: 'report', targetId: reportId, before, after });
  return { status };
});

export const onReportCreated = onDocumentCreated('reports/{reportId}', async (event) => {
  const report = event.data?.data();
  if (!report) return;

  // V20.1: notify ALL admin roles (super_admin, admin, moderator) — V20
  // only queried `role == 'admin'`, so super_admins and moderators (both
  // have review_report per ROLE_PERMISSIONS) never received new-report
  // push notifications. The `in` query supports up to 30 values.
  const adminsSnap = await db.collection('users').where('role', 'in', ['super_admin', 'admin', 'moderator']).get();
  if (adminsSnap.empty) return;

  await Promise.all(adminsSnap.docs.map((adminDoc) => notifyUser({
    uid: adminDoc.id,
    type: 'report_update',
    titleAr: '🚩 بلاغ جديد على إعلان',
    titleEn: '🚩 New listing report',
    bodyAr: `${report.reporterName} أبلغ عن "${report.productTitle}" — السبب: ${report.reason}`,
    bodyEn: `${report.reporterName} reported "${report.productTitle}" — reason: ${report.reason}`,
    targetTab: 'profile',
  })));
});

/**
 * Report resolved/dismissed by an admin → let the original reporter know
 * their report was seen (in-app + push, no PII about the outcome beyond
 * status, to avoid tipping off report-farming).
 */
export const onReportStatusChanged = onDocumentUpdated('reports/{reportId}', async (event) => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  if (!before || !after) return;
  if (before.status === after.status || after.status === 'pending') return;

  const resolved = after.status === 'reviewed';
  await notifyUser({
    uid: after.reporterId,
    type: 'report_update',
    titleAr: resolved ? '✅ تمت مراجعة بلاغك' : 'ℹ️ تم إغلاق بلاغك',
    titleEn: resolved ? '✅ Your report was reviewed' : 'ℹ️ Your report was closed',
    bodyAr: `بلاغك على "${after.productTitle}" ${resolved ? 'تمت مراجعته من فريق تيرونك.' : 'تم إغلاقه.'}`,
    bodyEn: `Your report on "${after.productTitle}" was ${resolved ? 'reviewed' : 'closed'} by the Teronk team.`,
  });
});
