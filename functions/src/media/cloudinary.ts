// ============================================================
//  V22 Phase 15 — Media: Cloudinary Asset Registry + upload signing
// ============================================================
//
//  buildCloudinaryAssetRecord — validates and prepares an asset record
//  that commits atomically with its owning product. Sensitive submissions
//  remain blocked until private delivery is deployed. Powers
//  the cleanupOrphanAssets sweep + server-side ownership and audit controls.
//
//  markLinkedAssetsOrphaned — internal helper. Called by the
//  onProductDeleted trigger to flip assets to status='orphaned' so
//  the sweep can reap them.
//
//  deleteCloudinaryAsset — internal helper. Best-effort Cloudinary
//  Admin API DELETE call. Used by the retention sweep + the orphan
//  sweep + GDPR self-delete (via the retention sweep).
//
//  createCloudinaryUploadSignature — onCall. Signs public product/avatar
//  uploads only. uploadSensitiveCloudinaryAsset — onCall. Proxies small
//  identity/payment images to Cloudinary's authenticated endpoint and
//  registers them as unlinked assets for 24-hour cleanup if abandoned. Direct uploads have no hard
//  per-file byte cap; browser checks are UX-only.
//
//  Deletion triggers for products, verifications and promotion requests
//  mark their linked assets as orphaned so the retryable sweep reaps them.
//
//  cleanupOrphanAssets — onSchedule('every 6 hours'). Deletes
//  orphaned Cloudinary assets + their Firestore registry docs.
// ============================================================

import { createHash } from 'node:crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, FUNCTION_REGION, MUTATION_CALL_OPTIONS,
  cloudinaryApiSecret, cloudinaryCloudName, cloudinaryApiKey, SENSITIVE_MEDIA_ENABLED,
  assertString, assertDocId, readRateLimit, writeRateLimit, writeAuditLog, Sentry,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';

/**
 * Parse and strictly validate a Cloudinary delivery URL. The URL must use
 * our configured cloud, HTTPS, the expected resource type, and a canonical
 * `teronk/...` folder. Query strings, fragments, credentials, alternate
 * hosts, unsupported formats, transformations, and path traversal are rejected.
 */
function parseOwnedCloudinaryUrl(
  value: string,
  expectedResourceType?: 'image' | 'video' | 'raw',
  expectedFolder?: string,
): { publicId: string; resourceType: 'image' | 'video' | 'raw'; folder: string; deliveryType: 'upload' | 'authenticated' } {
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error('Invalid Cloudinary URL'); }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com' || parsed.port ||
      parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Cloudinary URL origin or URL components are not allowed');
  }
  const parts = parsed.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  if (parts.some((part) => part === '.' || part === '..' || part.includes('/') || part.includes('\\'))) {
    throw new Error('Cloudinary URL contains an invalid path segment');
  }
  const configuredCloud = cloudinaryCloudName.value();
  if (!configuredCloud || parts[0] !== configuredCloud) throw new Error('Cloudinary URL belongs to another cloud');
  const resourceType = parts[1];
  const deliveryType = parts[2];
  if ((resourceType !== 'image' && resourceType !== 'video' && resourceType !== 'raw') || (expectedResourceType && resourceType !== expectedResourceType) || (deliveryType !== 'upload' && deliveryType !== 'authenticated')) {
    throw new Error('Cloudinary resource type is not allowed');
  }
  const content = parts.slice(3);
  if (/^v\d+$/.test(content[0] || '')) content.shift();
  if (content.length < 4 || content[0] !== 'teronk') throw new Error('Cloudinary asset is outside the TERONK namespace');
  const folderParts = content.slice(0, -1);
  const folder = folderParts.join('/');
  if (expectedFolder && folder !== expectedFolder) throw new Error('Cloudinary asset folder does not match the expected owner folder');
  const allowedFolders = new Set(['products', 'verifications', 'promotion-receipts', 'avatars']);
  if (folderParts.length !== 3 || typeof folderParts[1] !== 'string' || !allowedFolders.has(folderParts[1]) || typeof folderParts[2] !== 'string' || !folderParts[2]) {
    throw new Error('Cloudinary asset folder structure is invalid');
  }
  const filename = content.at(-1);
  if (!filename) throw new Error('Cloudinary asset filename is missing');
  const extension = filename.split('.').pop()?.toLowerCase() || '';
  const allowed = resourceType === 'image' ? new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']) : resourceType === 'video' ? new Set(['mp4', 'webm', 'mov']) : new Set(['pdf']);
  if (!allowed.has(extension) || filename.length <= extension.length + 1) throw new Error('Cloudinary asset extension is not allowed');
  const publicId = resourceType === 'raw' ? content.join('/') : content.join('/').replace(/\.[^.]+$/, '');
  return { publicId, resourceType, folder, deliveryType };
}

export interface CloudinaryAssetInput {
  uid: string;
  url: string;
  resourceType: 'image' | 'video' | 'raw';
  folder: string;
  linkedResourceId: string;
  linkedResourceType: 'product' | 'verification' | 'promotion';
  requireAuthenticated?: boolean;
}

/** Build a deterministic, validated registry record for inclusion in the
 * SAME Firestore transaction as its owning resource. Sensitive records are
 * accepted only when their URL uses authenticated delivery. */
export function buildCloudinaryAssetRecord(input: CloudinaryAssetInput): {
  id: string;
  data: Record<string, unknown>;
} {
  if (!input.uid || !input.linkedResourceId || input.uid.length > 128 || input.linkedResourceId.length > 128) {
    throw new Error('Cloudinary asset ownership metadata is invalid');
  }
  const parsed = parseOwnedCloudinaryUrl(input.url, input.resourceType, input.folder);
  if (input.requireAuthenticated && parsed.deliveryType !== 'authenticated') throw new Error('Sensitive Cloudinary assets must use authenticated delivery');
  if (!input.folder.endsWith(`/${input.uid}`)) throw new Error('Cloudinary folder UID does not match authenticated owner');
  const id = createHash('sha256').update(`${parsed.resourceType}:${parsed.publicId}`).digest('hex');
  return {
    id,
    data: {
      ownerId: input.uid,
      url: input.url,
      publicId: parsed.publicId,
      resourceType: parsed.resourceType,
      deliveryType: parsed.deliveryType,
      folder: parsed.folder,
      linkedResourceId: input.linkedResourceId,
      linkedResourceType: input.linkedResourceType,
      status: 'active',
      moderationStatus: 'not_scanned',
      createdAt: FieldValue.serverTimestamp(),
    },
  };
}

/**
 * Mark all assets linked to a Firestore resource as orphaned.
 * Called by product, verification and promotion deletion triggers and by
 * GDPR/retention redaction. The scheduled sweep is the only place that
 * deletes Cloudinary assets and their Firestore registry records.
 *
 * `linkedResourceId` is the Firestore doc id of the deleted/hid resource
 * (e.g. the product id). The query `assets.where('linkedResourceId','==',X)`
 * is covered by a single-field index (auto-created by Firestore), so no
 * composite index is needed here.
 */
export async function markLinkedAssetsOrphaned(
  linkedResourceId: string,
  linkedResourceType: 'product' | 'verification' | 'promotion',
): Promise<void> {
  const snap = await db.collection('assets').where('linkedResourceId', '==', linkedResourceId).get();
  const expectedFolder = linkedResourceType === 'product' ? 'teronk/products/'
    : linkedResourceType === 'verification' ? 'teronk/verifications/' : 'teronk/promotion-receipts/';
  const matching = snap.docs.filter((doc) => {
    const data = doc.data();
    return data.linkedResourceType === linkedResourceType ||
      (!data.linkedResourceType && typeof data.folder === 'string' && data.folder.startsWith(expectedFolder));
  });
  for (let i = 0; i < matching.length; i += 450) {
    const batch = db.batch();
    for (const doc of matching.slice(i, i + 450)) {
      batch.update(doc.ref, { status: 'orphaned', orphanedAt: FieldValue.serverTimestamp() });
    }
    await batch.commit();
  }
  logger.info('Cloudinary assets marked orphaned', { linkedResourceType, count: matching.length });
}

/**
 * Delete a validated TERONK Cloudinary asset through the Admin API.
 * A provider 404 is treated as idempotent success. Other failures throw so
 * the caller retains the registry record and can retry safely.
 */
export async function deleteCloudinaryAsset(secureUrl: string): Promise<void> {
  const parsed = parseOwnedCloudinaryUrl(secureUrl);
  const cloudName = cloudinaryCloudName.value();
  const apiKey = cloudinaryApiKey.value();
  const apiSecret = cloudinaryApiSecret.value();
  if (!cloudName || !apiKey || !apiSecret) throw new Error('Cloudinary Admin API credentials are not configured');
  const endpoint = `https://api.cloudinary.com/v1_1/${cloudName}/resources/${parsed.resourceType}/${parsed.deliveryType}`;
  const body = new URLSearchParams();
  body.append('public_ids[]', parsed.publicId);
  body.append('invalidate', 'true');
  const authorization = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`;
  const response = await fetch(endpoint, {
    method: 'DELETE',
    headers: { Authorization: authorization, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 404) return; // already deleted; idempotent success
  if (!response.ok) {
    // Do not include response body or user asset URL in logs/errors.
    throw new Error(`Cloudinary asset deletion failed with HTTP ${response.status}`);
  }
}

/** Admin-only short-lived read URL. Never accepts an arbitrary URL from the client. */
export const getSensitiveCloudinaryReadUrl = onCall({
  enforceAppCheck: true, region: FUNCTION_REGION,
  secrets: [cloudinaryApiSecret, cloudinaryApiKey],
}, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  if (SENSITIVE_MEDIA_ENABLED.value() !== 'true') throw new HttpsError('failed-precondition', 'عرض المستندات الخاصة لم يُفعّل بعد اجتياز اختبارات الصلاحيات');
  const kind = req.data?.kind;
  const documentId = assertDocId(req.data?.documentId, 'documentId', 128, true)!;
  const field = req.data?.field;
  let permission: 'review_verification' | 'review_promotion';
  let collectionName: 'vendor_verifications' | 'promotion_requests';
  if (kind === 'verification' && (field === 'idImageUrl' || field === 'idBackUrl' || field === 'selfieUrl')) {
    permission = 'review_verification'; collectionName = 'vendor_verifications';
  } else if (kind === 'promotion' && field === 'paymentProofUrl') {
    permission = 'review_promotion'; collectionName = 'promotion_requests';
  } else {
    throw new HttpsError('invalid-argument', 'نوع المستند أو الحقل غير صالح');
  }
  const { uid, role } = await requireAdminRole(req, permission);
  const actorProfile = await db.collection('users').doc(uid).get();
  if (!actorProfile.exists || actorProfile.get('deletedAt') || actorProfile.get('role') !== role) {
    throw new HttpsError('permission-denied', 'الحساب الإداري غير نشط أو تغيرت صلاحياته');
  }
  const snap = await db.collection(collectionName).doc(documentId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'الطلب غير موجود');
  const record = snap.data() || {};
  const ownerId = kind === 'verification'
    ? (typeof record.userId === 'string' ? record.userId : documentId)
    : (typeof record.uid === 'string' ? record.uid : '');
  if (!ownerId) throw new HttpsError('failed-precondition', 'ملكية الطلب غير مكتملة');
  const secureUrl = record[field];
  if (typeof secureUrl !== 'string' || secureUrl.length > 2048) throw new HttpsError('not-found', 'لا يوجد مستند مرفق');
  let parsed: URL;
  try { parsed = new URL(secureUrl); } catch { throw new HttpsError('failed-precondition', 'مرجع الملف غير صالح'); }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com' || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new HttpsError('failed-precondition', 'مصدر الملف غير موثوق');
  }
  const parts = parsed.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  const cloudName = cloudinaryCloudName.value();
  if (!cloudName || parts[0] !== cloudName || parts[2] !== 'authenticated') {
    throw new HttpsError('failed-precondition', 'الملف لم يُحوّل بعد إلى التخزين الخاص');
  }
  const resourceType = parts[1];
  if (resourceType !== 'image' && resourceType !== 'raw') throw new HttpsError('failed-precondition', 'نوع الملف غير مدعوم');
  const content = parts.slice(3);
  if (/^v\d+$/.test(content[0] || '')) content.shift();
  const expectedFolder = kind === 'verification' ? `teronk/verifications/${ownerId}` : `teronk/promotion-receipts/${ownerId}`;
  if (content.length < 4 || content[0] !== 'teronk' || content.slice(0, -1).join('/') !== expectedFolder) {
    throw new HttpsError('permission-denied', 'الملف لا يطابق مجلد الطلب');
  }
  const filename = content.at(-1);
  if (!filename) throw new HttpsError('failed-precondition', 'اسم الملف غير صالح');
  const format = filename.split('.').pop()?.toLowerCase() || '';
  const allowed = resourceType === 'image' ? ['jpg', 'jpeg', 'png', 'webp'] : ['pdf'];
  if (!allowed.includes(format)) throw new HttpsError('failed-precondition', 'امتداد المستند غير مسموح');
  const publicId = resourceType === 'raw' ? content.join('/') : content.join('/').replace(/\.[^.]+$/, '');
  const assetId = createHash('sha256').update(`${resourceType}:${publicId}`).digest('hex');
  const assetRef = db.collection('assets').doc(assetId);
  const expectedLinkedType = kind === 'verification' ? 'verification' : 'promotion';
  await db.runTransaction(async (tx) => {
    const [assetSnap, state] = await Promise.all([
      tx.get(assetRef), readRateLimit(tx, uid, 'sensitiveMediaRead'),
    ]);
    const asset = assetSnap.data() || {};
    if (!assetSnap.exists || asset.ownerId !== ownerId || asset.url !== secureUrl || asset.resourceType !== resourceType ||
        asset.deliveryType !== 'authenticated' || asset.folder !== expectedFolder || asset.linkedResourceId !== documentId ||
        asset.linkedResourceType !== expectedLinkedType || asset.status !== 'active') {
      throw new HttpsError('permission-denied', 'سجل الأصل الخاص غير متطابق مع الطلب');
    }
    writeRateLimit(tx, state);
  });
  const apiKey = cloudinaryApiKey.value(); const apiSecret = cloudinaryApiSecret.value();
  if (!apiKey || !apiSecret) throw new HttpsError('unavailable', 'خدمة الملفات الخاصة غير مهيأة');
  const timestamp = Math.floor(Date.now() / 1000); const expiresAt = timestamp + 120;
  const params: Record<string, string> = { expires_at: String(expiresAt), format, public_id: publicId, timestamp: String(timestamp), type: 'authenticated' };
  const canonical = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join('&');
  const signature = createHash('sha1').update(`${canonical}${apiSecret}`).digest('hex');
  const query = new URLSearchParams({ ...params, api_key: apiKey, signature });
  await writeAuditLog({ actorId: uid, action: 'SENSITIVE_MEDIA_READ_URL_ISSUED', targetType: kind === 'verification' ? 'vendor_verification' : 'promotion_request', targetId: documentId, after: { field, expiresInSeconds: 120 } });
  return { url: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/download?${query}`, expiresAt, expiresInSeconds: 120, format };
});

/**
 * Sensitive uploads are proxied through Functions so the REST endpoint's
 * authenticated delivery type cannot be downgraded by changing a browser URL.
 * The file is size-limited, magic-byte checked, and stored as authenticated.
 */
export const uploadSensitiveCloudinaryAsset = onCall({
  ...MUTATION_CALL_OPTIONS,
  secrets: [cloudinaryApiSecret, cloudinaryApiKey],
}, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  if (SENSITIVE_MEDIA_ENABLED.value() !== 'true') {
    throw new HttpsError('failed-precondition', 'رفع المستندات الحساسة متوقف حتى اكتمال اختبارات الصلاحيات والترحيل');
  }
  if (req.auth.token.email_verified !== true && typeof req.auth.token.phone_number !== 'string') {
    throw new HttpsError('permission-denied', 'يجب توثيق البريد الإلكتروني أو رقم الهاتف');
  }
  const kind = req.data?.kind;
  if (kind !== 'verification' && kind !== 'promotion') throw new HttpsError('invalid-argument', 'نوع المستند غير صالح');
  const mimeType = req.data?.mimeType;
  const extByMime: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  if (typeof mimeType !== 'string' || !extByMime[mimeType]) throw new HttpsError('invalid-argument', 'نوع الصورة غير مدعوم');
  const encoded = assertString(req.data?.fileBase64, 'fileBase64', 7_100_000, true)!;
  if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new HttpsError('invalid-argument', 'بيانات الصورة غير صالحة');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > 5 * 1024 * 1024 || bytes.toString('base64') !== encoded) {
    throw new HttpsError('invalid-argument', 'حجم الصورة غير صالح أو يتجاوز 5MB');
  }
  const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isWebp = bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if ((mimeType === 'image/jpeg' && !isJpeg) || (mimeType === 'image/png' && !isPng) || (mimeType === 'image/webp' && !isWebp)) {
    throw new HttpsError('invalid-argument', 'محتوى الصورة لا يطابق نوع الملف');
  }

  const profile = await db.collection('users').doc(uid).get();
  if (!profile.exists || profile.get('deletedAt')) throw new HttpsError('permission-denied', 'الحساب غير نشط');
  const folder = kind === 'verification' ? `teronk/verifications/${uid}` : `teronk/promotion-receipts/${uid}`;
  await db.runTransaction(async (tx) => {
    const rateState = await readRateLimit(tx, uid, 'mediaUpload');
    writeRateLimit(tx, rateState);
  });

  const cloudName = cloudinaryCloudName.value();
  const apiKey = cloudinaryApiKey.value();
  const apiSecret = cloudinaryApiSecret.value();
  if (!cloudName || !apiKey || !apiSecret) throw new HttpsError('unavailable', 'خدمة الملفات الخاصة غير مهيأة');
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: mimeType }), `document.${extByMime[mimeType]}`);
  form.append('folder', folder);
  form.append('allowed_formats', 'jpg,png,webp');
  form.append('overwrite', 'false');
  form.append('transformation', 'fl_force_strip');
  const authHeader = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`;
  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/authenticated`, {
    method: 'POST',
    headers: { Authorization: authHeader },
    body: form,
    signal: AbortSignal.timeout(30_000),
  });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    logger.error('Sensitive Cloudinary upload failed', { status: response.status, kind });
    throw new HttpsError('unavailable', 'تعذّر رفع المستند الآمن');
  }
  const secureUrl = typeof result.secure_url === 'string' ? result.secure_url : '';
  const publicId = typeof result.public_id === 'string' ? result.public_id : '';
  const cleanupUnexpectedAsset = async () => {
    if (!secureUrl) return;
    try { await deleteCloudinaryAsset(secureUrl); return; } catch { /* retain a retry record below */ }
    try {
      const parsedOrphan = parseOwnedCloudinaryUrl(secureUrl, 'image', folder);
      const orphanId = createHash('sha256').update(`image:${parsedOrphan.publicId}`).digest('hex');
      await db.collection('assets').doc(orphanId).set({
        ownerId: uid, url: secureUrl, publicId: parsedOrphan.publicId, resourceType: 'image',
        deliveryType: parsedOrphan.deliveryType, folder, linkedResourceId: null,
        linkedResourceType: kind === 'verification' ? 'verification' : 'promotion',
        status: 'orphaned', moderationStatus: 'not_scanned', createdAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    } catch (cleanupError) {
      logger.error('Unexpected Cloudinary asset could not be queued for cleanup', { uid, kind, cleanupError });
    }
  };
  if (!secureUrl || !publicId || result.type !== 'authenticated' || result.resource_type !== 'image') {
    await cleanupUnexpectedAsset();
    throw new HttpsError('internal', 'استجابة تخزين المستند غير صالحة');
  }
  let parsed: ReturnType<typeof parseOwnedCloudinaryUrl>;
  try { parsed = parseOwnedCloudinaryUrl(secureUrl, 'image', folder); }
  catch {
    await cleanupUnexpectedAsset();
    throw new HttpsError('internal', 'لم يتم تأكيد خصوصية الملف المرفوع');
  }
  if (parsed.deliveryType !== 'authenticated' || parsed.publicId !== publicId) {
    await cleanupUnexpectedAsset();
    throw new HttpsError('internal', 'لم يتم تأكيد نوع تسليم الملف');
  }
  const assetId = createHash('sha256').update(`image:${publicId}`).digest('hex');
  try {
    await db.collection('assets').doc(assetId).create({
      ownerId: uid, url: secureUrl, publicId, resourceType: 'image', deliveryType: 'authenticated',
      folder, linkedResourceId: null, linkedResourceType: kind === 'verification' ? 'verification' : 'promotion',
      status: 'active', moderationStatus: 'not_scanned', createdAt: FieldValue.serverTimestamp(),
    });
  } catch (error) {
    try { await deleteCloudinaryAsset(secureUrl); }
    catch {
      await db.collection('assets').doc(assetId).set({
        ownerId: uid, url: secureUrl, publicId, resourceType: 'image', deliveryType: 'authenticated',
        folder, linkedResourceId: null, linkedResourceType: kind === 'verification' ? 'verification' : 'promotion',
        status: 'orphaned', moderationStatus: 'not_scanned', createdAt: FieldValue.serverTimestamp(),
      }, { merge: true }).catch((registryError) => logger.error('Sensitive asset cleanup queue failed', { uid, assetId, registryError }));
    }
    logger.error('Sensitive asset registry create failed', { uid, kind, assetId, error });
    throw new HttpsError('internal', 'تعذّر تسجيل المستند الآمن');
  }
  return { url: secureUrl, format: extByMime[mimeType], assetId };
});

/**
 * Returns a signed Cloudinary upload policy so the client can upload
 * directly to Cloudinary without ever seeing the API secret. This callable is
 * restricted to public product media and avatars; sensitive files use the
 * server-proxied authenticated upload callable above.
 *
 * V20.1 hardening:
 *   - Only product and avatar folders are accepted. Sensitive folders are
 *     rejected and handled by the dedicated server-side authenticated upload.
 *   - resource_type is validated server-side; the policy binds
 *     allowed_formats so a tampered FormData with a different format
 *     fails the signature check at Cloudinary's edge.
 *   - File-size checks in the browser are UX-only; they are not a security
 *     boundary. Cloudinary does not expose a per-request max_file_size field.
 */
export const createCloudinaryUploadSignature = onCall({ secrets: [cloudinaryApiSecret, cloudinaryApiKey], enforceAppCheck: true, region: FUNCTION_REGION }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  if (req.auth.token.email_verified !== true && typeof req.auth.token.phone_number !== 'string') {
    throw new HttpsError('permission-denied', 'يجب توثيق البريد الإلكتروني أو رقم الهاتف قبل رفع الملفات');
  }
  const profile = await db.collection('users').doc(req.auth.uid).get();
  if (!profile.exists || profile.get('deletedAt')) throw new HttpsError('permission-denied', 'الحساب غير نشط ولا يمكنه رفع الملفات');
  const folder = assertString(req.data?.folder, 'folder', 120, true)!;
  const resourceType = req.data?.resourceType;
  if (resourceType !== 'image' && resourceType !== 'video') throw new HttpsError('invalid-argument', 'نوع الوسائط غير صالح');
  const uid = req.auth.uid;
  const productPrefix = `teronk/products/${uid}`;
  const avatarPrefix = `teronk/avatars/${uid}`;
  // This signer is only for public product media and avatars. Sensitive
  // identity/payment files use uploadSensitiveCloudinaryAsset over the server.
  if (folder !== productPrefix && !(resourceType === 'image' && folder === avatarPrefix)) {
    throw new HttpsError('permission-denied', 'مسار الرفع غير مسموح');
  }
  await db.runTransaction(async (tx) => {
    const rateState = await readRateLimit(tx, uid, 'mediaUpload');
    writeRateLimit(tx, rateState);
  });
  const timestamp = Math.floor(Date.now() / 1000);

  // ─── V20: Cloudinary strict asset policy ─────────────────────────────
  // The signature now binds EVERY upload to a server-enforced policy:
  //   - allowed_formats: only JPEG/PNG/WebP/GIF for images, MP4/WebM for
  //     video. Cloudinary rejects any other format server-side even if the
  //     client tampers with the FormData — the signature won't match.
  //   - File size is NOT cryptographically capped by this direct-upload
  //     signature. Browser validation is UX-only; enforce quotas through
  //     trusted account controls or a server-side streaming upload proxy.
  //   - transformation=fl_force_strip: strips embedded image/video metadata
  //     on the incoming original before it is stored.
  //   - No client public_id is accepted; Cloudinary generates random IDs.
  //   - Sensitive identity/finance folders require authenticated delivery;
  //     a signed public-delivery URL is not an acceptable substitute.
  // The signed string MUST be alphabetically sorted and joined with '&' —
  // Cloudinary re-computes the SHA-1 over the exact same string and
  // rejects the upload if even one parameter differs.
  const IMAGE_ALLOWED = 'jpg,jpeg,png,webp,gif';
  const VIDEO_ALLOWED = 'mp4,webm,mov';
  const policyParams: Record<string, string> = {
    folder,
    timestamp: String(timestamp),
    allowed_formats: resourceType === 'image' ? IMAGE_ALLOWED : VIDEO_ALLOWED,
    // Do not supply public_id: Cloudinary generates a random identifier.
    // Explicitly prevent replacement if a future caller adds a public_id.
    overwrite: 'false',
    // Incoming transformation strips embedded metadata BEFORE the original
    // is stored. `eager` would only strip a derivative and retain the original.
    transformation: 'fl_force_strip',
  };
  // Cloudinary requires the signed string to be `param=value` pairs sorted
  // alphabetically by key, joined with '&', excluding `file`, `api_key`,
  // `signature`, and `resource_type`. The REST delivery type is encoded in
  // the endpoint path and is also included in the signature policy.
  const signedString = Object.keys(policyParams).sort()
    .map((k) => `${k}=${policyParams[k]}`)
    .join('&');
  const signature = createHash('sha1').update(`${signedString}${cloudinaryApiSecret.value()}`).digest('hex');

  return {
    cloudName: cloudinaryCloudName.value(),
    apiKey: cloudinaryApiKey.value(),
    timestamp,
    signature,
    folder,
    resourceType,
    // Echo the policy back so the client appends each as a separate
    // FormData field (Cloudinary expects them that way, not re-serialized).
    policy: policyParams,
  };
});

/**
 * V21 Phase 5 — Fires when a product doc is deleted. Marks all linked
 * assets as 'orphaned' so the cleanupOrphanAssets sweep can reap them
 * (delete the Cloudinary asset + the Firestore registry doc). The
 * trigger reads the product's images + videoUrl from the BEFORE
 * snapshot, then queries the assets registry by linkedResourceId
 * (which was set to the product id by createProduct). The two paths
 * overlap (images are also queryable by URL), but linkedResourceId is
 * the canonical link — it survives URL edits on the product doc.
 */
export const onProductDeleted = onDocumentDeleted({ document: 'products/{productId}', retry: true }, async (event) => {
  if (!event.data) return;
  await markLinkedAssetsOrphaned(event.params.productId, 'product');
});

export const onVerificationDeleted = onDocumentDeleted({ document: 'vendor_verifications/{verificationId}', retry: true }, async (event) => {
  if (!event.data) return;
  await markLinkedAssetsOrphaned(event.params.verificationId, 'verification');
});

export const onPromotionRequestDeleted = onDocumentDeleted({ document: 'promotion_requests/{promotionId}', retry: true }, async (event) => {
  if (!event.data) return;
  await markLinkedAssetsOrphaned(event.params.promotionId, 'promotion');
});

/**
 * V21 Phase 5 — Scheduled sweep that deletes orphaned Cloudinary assets.
 *
 * Runs every 6 hours. Queries the `assets` collection for docs where
 * `status == 'orphaned'` (set by onProductDeleted) OR where
 * `status == 'active' AND createdAt < 24h-ago AND linkedResourceId == null`
 * (assets registered but never linked to a product/verification/
 * promotion — shouldn't happen with the current call sites, but
 * defense-in-depth: an asset that's been "active" with no link for
 * 24h is treated as orphaned).
 *
 * For each orphan:
 *   1. Delete the asset from Cloudinary; keep the registry if this fails.
 *   2. Write an audit entry after provider deletion succeeds.
 *   3. Delete the Firestore asset doc only after the previous steps succeed.
 *
 * Batched to 100 per run (configurable) so the sweep never burns more
 * than ~100 Cloudinary Admin API calls per 6h cycle.
 */
export const cleanupOrphanAssets = onSchedule({ schedule: 'every 6 hours', region: FUNCTION_REGION, secrets: [cloudinaryApiSecret, cloudinaryApiKey] }, async () => {
  try {
    const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
    const cutoffDate = new Date(cutoffMs);

    // Query 1: assets explicitly marked orphaned by resource deletion/redaction triggers.
    const orphanedSnap = await db.collection('assets')
      .where('status', '==', 'orphaned')
      .limit(50)
      .get();

    // Query 2: assets that have been active with no link for > 24h.
    // The composite index (status, createdAt) covers this. The
    // linkedResourceId == null filter is applied client-side after the
    // indexed query (a 3-field composite would work too but this is
    // the canonical pattern).
    const staleActiveSnap = await db.collection('assets')
      .where('status', '==', 'active')
      .where('createdAt', '<', cutoffDate)
      .limit(50)
      .get();
    const staleActive = staleActiveSnap.docs.filter((d) => !d.data()?.linkedResourceId);

    const toPurge = [...orphanedSnap.docs, ...staleActive];
    let purged = 0;
    for (const doc of toPurge) {
      const data = doc.data() as { url?: string; publicId?: string; deleteAttempts?: number };
      try {
        if (!data.url) throw new Error('Asset registry record has no URL');
        // Keep the registry record until the provider confirms deletion.
        // Failed deletions remain orphaned and are retried on the next sweep.
        await deleteCloudinaryAsset(data.url);
        await db.collection('admin_audit_logs').add({
          action: 'ASSET_ORPHAN_PURGED',
          actorId: 'system',
          targetType: 'asset',
          targetId: doc.id,
          extra: { publicId: data.publicId ?? null, resourceType: doc.get('resourceType') ?? null },
          createdAt: FieldValue.serverTimestamp(),
        });
        await doc.ref.delete();
        purged++;
      } catch (err) {
        await doc.ref.update({
          deleteAttempts: (data.deleteAttempts ?? 0) + 1,
          lastDeleteAttemptAt: FieldValue.serverTimestamp(),
          lastDeleteError: 'provider_delete_failed',
        }).catch(() => undefined);
        logger.warn('cleanupOrphanAssets: deletion deferred for retry', { assetId: doc.id, err });
      }
    }
    logger.info(`cleanupOrphanAssets: purged ${purged} orphaned assets (${orphanedSnap.size} explicit + ${staleActive.length} stale-active)`);
  } catch (err) {
    logger.error('cleanupOrphanAssets sweep failed', { err });
    Sentry.captureException(err, { tags: { function: 'cleanupOrphanAssets' } });
  }
});
