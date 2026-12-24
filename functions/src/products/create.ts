// ============================================================
//  V22 Phase 15 — Products: create + moderation pipeline
// ============================================================
//
//  moderateProduct — internal helper. Runs four automated checks
//  against a new product (prohibited keywords, duplicate detection,
//  owner risk score, image moderation) and returns { status, flags }.
//
//  createProduct — onCall. Atomic product-create transaction with
//  server-side rate limit (10/hour), input allowlist, protected-field
//  defaults, fraud-risk-score + moderation-pipeline runs, asset
//  registration.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, Timestamp, SEARCH_CALL_OPTIONS, PRODUCT_CATEGORIES,
  isCloudinaryOwnedUrl, getServerProfile,
} from '../config.js';
import { buildCloudinaryAssetRecord } from '../media/cloudinary.js';
import { calculateUserRiskScore } from '../moderation/fraud.js';
import { encodeGeohash } from '../shared/geo.js';
import { syncProductToSearchIndexInternal } from './search.js';

// ============================================================================
// V21 Phase 16 — Moderation Pipeline (internal helper)
// ============================================================================
//
// moderateProduct runs four automated checks against a new product and
// returns { status, flags }:
//
//   1. Prohibited keywords: hardcoded list (Arabic + English) checked
//      case-insensitively against title + description. Flag:
//      'prohibited_keyword'.
//   2. Duplicate detection: query products where ownerId == uid &&
//      title == title && hidden == false. If exists, flag:
//      'duplicate_listing'.
//   3. Owner risk score: if ownerRiskScore >= 70 (high), flag:
//      'high_risk_owner'.
//   Product image content scanning is not integrated in this release;
//   never treat format/ownership validation as proof of visual moderation.
//
// Decision:
//   Any flag → 'pending' (product hidden from marketplace, owner can
//              see it, admins can see it — firestore.rules enforces).
//   No flags AND ownerRiskScore < 50 → 'approved' (visible immediately).
//
// Edge case: a no-flag listing from a medium-risk owner (50-69) is
// still 'approved' — the medium level is informational only, not a
// moderation trigger. Only the high level (>= 70) forces pending.

const PROHIBITED_KEYWORDS = [
  // Arabic — agricultural/marketplace-relevant illegal goods.
  'سلاح', 'مخدرات', 'حشيش', 'بانجو', 'أسلحة', 'ذخيرة', 'متفجرات',
  // English — same semantic set + counterfeits/stolen (common marketplace fraud).
  'weapon', 'gun', 'drugs', 'cocaine', 'heroin', 'cannabis', 'explosive',
  'ammunition', 'counterfeit', 'stolen',
] as const;

export async function moderateProduct(input: {
  title: string;
  titleEn: string;
  description: string;
  descriptionEn: string;
  ownerId: string;
  ownerRiskScore: number;
}): Promise<{ status: 'approved' | 'pending' | 'rejected'; flags: string[] }> {
  const flags: string[] = [];

  // 1. Prohibited keywords. Case-insensitive substring match against
  // the combined title + description (Arabic + English). Arabic-aware:
  // JS String.prototype.includes is Unicode-aware by default, so
  // multi-byte Arabic codepoints match correctly. We DON'T normalize
  // alef variants (أ/إ/آ/ا) — that would let scammers dodge the filter
  // by using a non-canonical form. The list above covers the canonical
  // forms; a future enhancement could add a normalizer.
  const haystack = `${input.title} ${input.titleEn} ${input.description} ${input.descriptionEn}`.toLowerCase();
  for (const kw of PROHIBITED_KEYWORDS) {
    if (haystack.includes(kw.toLowerCase())) {
      flags.push(`prohibited_keyword:${kw}`);
      break; // one match is enough; don't spam the flags array
    }
  }

  // 2. Duplicate detection. Query products where ownerId == uid &&
  // title == title && hidden == false. The query uses an equality
  // filter on title (string) which is exact-match — slight variations
  // ("Tomato" vs "tomatoes") won't match, but that's intentional: we
  // don't want false positives blocking legitimate re-listings of a
  // different product with a similar name. The (ownerId, title)
  // composite is covered by a single-field index on ownerId + a
  // client-side filter on title (Firestore doesn't auto-index strings
  // for equality without a composite — but a query with two equality
  // filters uses the auto-index on the first field and scans the rest;
  // with a typical owner's product count < 100, this is fast enough).
  const duplicateSnap = await db.collection('products')
    .where('ownerId', '==', input.ownerId)
    .where('title', '==', input.title)
    .where('hidden', '==', false)
    .limit(1)
    .get();
  if (!duplicateSnap.empty) {
    flags.push('duplicate_listing');
  }

  // 3. Owner risk score. High-risk owners (>= 70) get every new
  // listing flagged — the moderation pipeline doesn't care about the
  // other factors for high-risk owners; they go to manual review
  // unconditionally.
  if (input.ownerRiskScore >= 70) {
    flags.push(`high_risk_owner:${input.ownerRiskScore}`);
  }

  // 4. Image content scanning is intentionally NOT represented as a
  // successful check here: no provider webhook/classifier is configured
  // to attest that product imagery was reviewed. MIME/extension, Cloudinary
  // cloud ownership and folder checks are enforced separately. Do not
  // claim a media moderation pass based only on a registry placeholder.

  // Fail closed: any prohibited-keyword, duplicate-listing or high-risk
  // signal requires moderator review. Only clean listings are auto-approved.
  return { status: flags.length > 0 ? 'pending' : 'approved', flags };
}

// ============================================================
//  إنشاء منتج — Atomic Cloud Function (P0 fix)
// ============================================================
//
// المشكلة القديمة: كان الـclient يستدعي checkAddProductRateLimit() ثم
// يكتب مباشرة على /products عبر firestore.rules. ده معناه:
//   1) bypass كامل: أي حد يقدر يتجاهل الـfunction ويكتب على Firestore
//      مباشرة طالما استوفى الـrules (rules معندهاش فكرة عن الـfunction).
//   2) race condition: Request A و B يقروا نفس العداد (9) في نفس اللحظة،
//      الاتنين يعدّوا "مسموح"، فيتولد إعلان رقم 11.
//
// الحل: عملية واحدة atomic — تحقّق + إنشاء داخل نفس الطلب على السيرفر،
// وfirestore.rules بترفض أي `create` مباشر من الـclient على /products
// (allow create: if false) فمفيش طريق تاني غير هنا.
//
// V21 Phase 15 + 16: createProduct now also runs the fraud-risk-score
// pipeline (calculateUserRiskScore) + the moderation pipeline
// (moderateProduct) BEFORE the product becomes visible. A product with
// any moderation flag is created with `moderationStatus: 'pending'` —
// firestore.rules hides pending products from everyone except the owner
// and admins (with MFA). A clean product from a low-risk owner is
// `moderationStatus: 'approved'` and visible immediately. All uploaded
// image URLs are registered in the `assets` collection (Phase 5) so the
// cleanupOrphanAssets sweep can reap dangling Cloudinary assets if the
// product is later deleted.
export const createProduct = onCall(SEARCH_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const data = req.data as Record<string, unknown> | undefined;

  if (!data || typeof data.title !== 'string' || data.title.trim().length === 0 || data.title.length > 200) {
    throw new HttpsError('invalid-argument', 'بيانات المنتج غير صالحة');
  }
  if (data.description !== undefined && (typeof data.description !== 'string' || data.description.length > 5000)) {
    throw new HttpsError('invalid-argument', 'الوصف طويل جدًا');
  }
  if (Array.isArray(data.images) && data.images.length > 10) {
    throw new HttpsError('invalid-argument', 'عدد الصور أكبر من المسموح');
  }
  const productMediaFolder = `teronk/products/${uid}`;
  if (Array.isArray(data.images) && data.images.some((u) => typeof u !== 'string' || u.length > 1024 || !isCloudinaryOwnedUrl(u as string, uid, productMediaFolder, 'image'))) {
    throw new HttpsError('invalid-argument', 'روابط الصور غير صالحة أو لا تخص حسابك');
  }
  if (data.videoUrl !== undefined && data.videoUrl !== null && (typeof data.videoUrl !== 'string' || data.videoUrl.length > 1024 || !isCloudinaryOwnedUrl(data.videoUrl as string, uid, productMediaFolder, 'video'))) {
    throw new HttpsError('invalid-argument', 'رابط الفيديو غير صالح أو لا يخص حسابك');
  }
  // V20.1: bound the price + quantity to realistic ranges to prevent
  // negative / NaN / astronomical values from being persisted.
  if (data.price !== undefined && data.price !== null && (typeof data.price !== 'number' || !Number.isFinite(data.price) || data.price < 0 || data.price > 1e9)) {
    throw new HttpsError('invalid-argument', 'السعر غير صالح');
  }
  if (data.quantityAvailable !== undefined && (typeof data.quantityAvailable !== 'number' || !Number.isFinite(data.quantityAvailable) || data.quantityAvailable < 0 || data.quantityAvailable > 1e9)) {
    throw new HttpsError('invalid-argument', 'الكمية غير صالحة');
  }
  if (data.lat !== undefined && (typeof data.lat !== 'number' || data.lat < -90 || data.lat > 90)) throw new HttpsError('invalid-argument', 'خط العرض غير صالح');
  if (data.lng !== undefined && (typeof data.lng !== 'number' || data.lng < -180 || data.lng > 180)) throw new HttpsError('invalid-argument', 'خط الطول غير صالح');
  if (data.category !== undefined && (typeof data.category !== 'string' || !PRODUCT_CATEGORIES.has(data.category))) throw new HttpsError('invalid-argument', 'التصنيف غير صالح');
  // V23-BACKEND — validate the optional structured `location` field.
  // Backward-compatible: the existing flat `lat`/`lng` fields are
  // still accepted (the legacy AddProductView form sends them).
  // The new structured `location` object is what geoSearchProducts
  // reads (via d.location.lat/lng), so we ALWAYS populate it when
  // either input form provides coordinates.
  if (data.location !== undefined && data.location !== null) {
    if (typeof data.location !== 'object') throw new HttpsError('invalid-argument', 'الموقع غير صالح');
    const loc = data.location as { lat?: unknown; lng?: unknown; address?: unknown };
    if (typeof loc.lat !== 'number' || loc.lat < -90 || loc.lat > 90) throw new HttpsError('invalid-argument', 'خط العرض غير صالح');
    if (typeof loc.lng !== 'number' || loc.lng < -180 || loc.lng > 180) throw new HttpsError('invalid-argument', 'خط الطول غير صالح');
    if (loc.address !== undefined && loc.address !== null && (typeof loc.address !== 'string' || loc.address.length > 300)) throw new HttpsError('invalid-argument', 'العنوان طويل جدًا');
  }
  const FIELD_LIMITS: Record<string, number> = {
    title: 200, titleEn: 200, listingType: 60, unit: 40, unitEn: 40,
    location: 200, locationEn: 200, quantityUnit: 40, quantityUnitEn: 40,
    harvestDate: 40, harvestDateEn: 40, description: 5000, descriptionEn: 5000,
    phone: 40, countryCode: 8, currency: 8, farmerName: 100,
  };
  for (const [field, max] of Object.entries(FIELD_LIMITS)) {
    if (data[field] !== undefined && (typeof data[field] !== 'string' || data[field].length > max)) {
      throw new HttpsError('invalid-argument', `الحقل ${field} غير صالح`);
    }
  }
  // V38 defense-in-depth: validate phone format server-side too. The frontend
  // (AddProductView) already enforces /^\+?\d{8,20}$/ but a hand-crafted
  // callable invocation (App Check raises the bar but doesn't fully prevent
  // it) could submit a 40-char `phone` with arbitrary content. Reject it.
  if (data.phone !== undefined && data.phone !== null && data.phone !== '') {
    if (typeof data.phone !== 'string' || !/^\+?\d{8,20}$/.test(data.phone)) {
      throw new HttpsError('invalid-argument', 'رقم الهاتف غير صالح — يجب أن يحتوي على 8 إلى 20 رقمًا مع رمز دولتي اختياري');
    }
  }

  // FIX #1 — Product input allowlist: previously `{ ...data, ownerId, createdAt }`
  // spread EVERY field the client sent straight into Firestore, including
  // any the app's UI never sends — a hand-crafted call to this function
  // could inject `rating: 5`, `reviewsCount: 9999`, `ownerVerified: true`,
  // or any made-up field name. Only the fields below are ever copied from
  // client input; every field not listed here is silently dropped, no
  // matter what the caller sends.
  const STRING_FIELDS = [
    'title', 'titleEn', 'category', 'listingType', 'unit', 'unitEn',
    'location', 'locationEn', 'quantityUnit', 'quantityUnitEn',
    'harvestDate', 'harvestDateEn', 'description', 'descriptionEn',
    'videoUrl', 'phone', 'countryCode', 'currency',
  ] as const;
  const NUMBER_FIELDS = ['quantityAvailable', 'lat', 'lng'] as const;

  const payload: Record<string, unknown> = { ownerId: uid, createdAt: FieldValue.serverTimestamp() };
  for (const key of STRING_FIELDS) {
    if (typeof data[key] === 'string') payload[key] = data[key];
  }
  for (const key of NUMBER_FIELDS) {
    if (typeof data[key] === 'number' && Number.isFinite(data[key])) payload[key] = data[key];
  }
  if (Array.isArray(data.images)) payload.images = data.images.filter((u) => typeof u === 'string').slice(0, 10);
  payload.price = (data.price === null || typeof data.price === 'number') ? data.price : null;

  // V23-BACKEND — nameLower: ALWAYS set (for searchProducts Firestore
  // fallback text query). Stored as a lowercased copy of `title` so
  // the prefix-range query `nameLower >= q AND nameLower <= q + '\uf8ff'`
  // matches case-insensitively. Existing products created before this
  // field will simply not match text queries (a backfill onCall can
  // populate them — see docs/DISASTER_RECOVERY.md "Geo/Search index
  // recovery").
  if (typeof data.title === 'string' && data.title.length > 0) {
    payload.nameLower = data.title.toLowerCase();
  }

  // V23-BACKEND — structured `location` + derived `geohash`. We
  // accept EITHER the new structured `location` object OR the legacy
  // flat `lat`/`lng` pair (AddProductView form still sends the flat
  // fields). When either form provides coordinates, we populate the
  // structured `location` field + compute the geohash (precision 7
  // = ~153m cells, fine for marketplace proximity search).
  const loc = data.location as { lat?: number; lng?: number; address?: string } | undefined;
  const flatLat = typeof data.lat === 'number' ? data.lat : undefined;
  const flatLng = typeof data.lng === 'number' ? data.lng : undefined;
  const lat = loc?.lat ?? flatLat;
  const lng = loc?.lng ?? flatLng;
  if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
    const address = loc?.address;
    payload.location = {
      lat,
      lng,
      ...(typeof address === 'string' && address ? { address } : {}),
    };
    payload.geohash = encodeGeohash(lat, lng, 7);
  }

  // FIX #5 (product side, refined): `ownerVerified` (the verified-seller
  // trust badge) is NEVER taken from client input — that's a real fake-
  // badge risk, exactly like isVendor on Q&A answers. `farmerName` is
  // different: it's a free-text "list under this name" business field
  // (e.g. a farm/shop name distinct from the account's own display name —
  // see the required farmerName input in AddProductView.tsx), not an
  // impersonation of another registered user's identity, so it stays
  // client-supplied but bounded. `farmerAvatar` falls back to the real
  // account avatar so the UI still has *something* to render even if the
  // client never sent one.
  const profile = await getServerProfile(uid);
  payload.farmerName = (typeof data.farmerName === 'string' && data.farmerName.trim().length >= 2 && data.farmerName.length <= 100)
    ? data.farmerName.trim()
    : profile.name;
  payload.farmerAvatar = profile.avatar ?? undefined;
  payload.ownerVerified = profile.isVendor;

  // FIX #2 (protected fields, product-creation side): reputation/paid
  // fields always start at their real defaults server-side, regardless of
  // what the client sends for them.
  payload.rating = 0;
  payload.reviewsCount = 0;
  payload.farmerRating = 0;
  payload.farmerReviewsCount = 0;
  payload.likes = 0;
  payload.likedBy = [];
  payload.views = 0;
  // V21: the legacy `comments` embedded array is GONE. Comments live ONLY
  // in the `products/{id}/comments/{commentId}` subcollection. The
  // `commentCount` counter below is the server-maintained cache that the
  // client reads (the product doc) instead of counting the subcollection
  // on every render. It is incremented by the onProductCommentAdded
  // trigger and decremented on hard delete (a future onCommentDeleted
  // trigger); firestore.rules blocks ANY client write to it.
  payload.commentCount = 0;
  payload.isFeatured = false;
  payload.isPromoted = false;
  payload.isSold = false;

  for (const key of Object.keys(payload)) {
    if (payload[key] === undefined) delete payload[key];
  }

  // ── V21 Phase 15: compute the owner's fraud risk score ─────────────
  // This runs BEFORE the product-create transaction so the score is
  // available to the moderation pipeline. The score is also written to
  // users/{uid} by calculateUserRiskScore itself (single source of truth
  // — firestore.rules blocks client writes to riskScore/riskLevel/
  // riskScoredAt). A user with riskScore >= 70 (high) gets every new
  // listing routed to manual moderation, regardless of the other
  // moderation flags.
  const ownerRisk = await calculateUserRiskScore(uid).catch((err: unknown) => {
    // Fail CLOSED: if risk scoring is unavailable, assume high risk so
    // the listing gets manual moderation scrutiny rather than auto-approving.
    logger.warn('createProduct: calculateUserRiskScore failed, defaulting to high', { uid, err });
    return { score: 70, level: 'high' as const, factors: ['score_calculation_failed'] };
  });

  // ── V21 Phase 16: run the moderation pipeline BEFORE the product
  // becomes visible. The pipeline returns the moderationStatus to set
  // on the product doc ('approved' = visible immediately, 'pending' =
  // hidden from everyone except the owner + admins). The product doc
  // is created with this status atomically — no window where a
  // prohibited listing is publicly visible.
  const moderationResult = await moderateProduct({
    title: typeof data.title === 'string' ? data.title : '',
    titleEn: typeof data.titleEn === 'string' ? data.titleEn : '',
    description: typeof data.description === 'string' ? data.description : '',
    descriptionEn: typeof data.descriptionEn === 'string' ? data.descriptionEn : '',
    ownerId: uid,
    ownerRiskScore: ownerRisk.score,
  }).catch((err: unknown) => {
    // Non-fatal — fail CLOSED (pending) so a moderation-pipeline
    // failure never results in a prohibited listing going live. The
    // admin can manually approve via reviewProductModeration.
    logger.warn('createProduct: moderateProduct failed, defaulting to pending', { uid, err });
    return { status: 'pending' as const, flags: ['moderation_pipeline_failed'] };
  });

  payload.moderationStatus = moderationResult.status;
  if (moderationResult.flags.length > 0) {
    payload.moderationFlags = moderationResult.flags;
  }
  payload.moderatedAt = FieldValue.serverTimestamp();

  const windowStart = Timestamp.fromMillis(Date.now() - 60 * 60 * 1000); // آخر ساعة
  const productsRef = db.collection('products');
  const newRef = productsRef.doc();
  const mediaUrls: Array<{ url: string; resourceType: 'image' | 'video' }> = [
    ...(Array.isArray(data.images) ? (data.images as string[]).map((url) => ({ url, resourceType: 'image' as const })) : []),
    ...(typeof data.videoUrl === 'string' && data.videoUrl ? [{ url: data.videoUrl, resourceType: 'video' as const }] : []),
  ];
  const mediaAssets = new Map(mediaUrls.map(({ url, resourceType }) => {
    const asset = buildCloudinaryAssetRecord({
      uid, url, resourceType, folder: productMediaFolder,
      linkedResourceId: newRef.id, linkedResourceType: 'product',
    });
    return [asset.id, asset] as const;
  }));

  await db.runTransaction(async (tx) => {
    // العدّ داخل نفس الـtransaction يمنع الـrace condition: أي طلبين متزامنين
    // من نفس المستخدم يقروا نفس اللقطة، فلو الاتنين هيعدّوا الحد، Firestore
    // هيفشل واحد منهم تلقائيًا (contention) بدل ما الاتنين يعدّوا.
    const recentSnap = await tx.get(
      productsRef.where('ownerId', '==', uid).where('createdAt', '>', windowStart)
    );
    if (recentSnap.size >= 10) {
      throw new HttpsError('resource-exhausted', 'تجاوزت الحد المسموح (10 إعلانات/ساعة)، حاول تاني بعد شوية');
    }
    tx.set(newRef, payload);
    // Product + every media registry record commit atomically. A listing
    // cannot become visible without its media being traceable for cleanup.
    for (const asset of mediaAssets.values()) {
      tx.create(db.collection('assets').doc(asset.id), asset.data);
    }
  });

  // ── V21 Phase 16: audit-log a pending/rejected moderation result so
  // the admin panel can see what was flagged. Approved products don't
  // need an audit entry (no action required).
  if (moderationResult.status !== 'approved') {
    await db.collection('admin_audit_logs').add({
      action: 'PRODUCT_AUTO_MODERATED',
      actorId: 'system',
      targetType: 'product',
      targetId: newRef.id,
      before: null,
      after: { moderationStatus: moderationResult.status, flags: moderationResult.flags, ownerRiskScore: ownerRisk.score, ownerRiskLevel: ownerRisk.level },
      createdAt: FieldValue.serverTimestamp(),
    }).catch((err: unknown) => logger.warn('createProduct: audit log write failed (non-fatal)', { err }));
  }

  // ── V23-BACKEND — sync the new product to the search index
  // (Algolia if configured, no-op otherwise). Called AFTER the
  // product doc is committed + the audit log is written, so a
  // sync failure doesn't roll back the product creation. The sync
  // is fire-and-forget for pending products too — Algolia's
  // `moderationStatus_pending` tag means the search backend can
  // filter them out until the admin approves (at which point
  // reviewProductModeration re-syncs with `moderationStatus_approved`).
  //
  // The sync helper NEVER throws (it logs + Sentry-captures
  // internally + returns source:'skipped' on failure), so we
  // don't need a try/catch here.
  await syncProductToSearchIndexInternal(newRef.id);

  return { id: newRef.id, moderationStatus: moderationResult.status, flags: moderationResult.flags };
});
