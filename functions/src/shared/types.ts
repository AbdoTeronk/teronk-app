// ============================================================
//  V21 Phase 32 — Shared TypeScript types for Cloud Functions
// ============================================================
//
//  This module centralizes the canonical Firestore document shapes
//  used by `functions/src/index.ts`. Today, index.ts declares these
//  inline (or relies on `Record<string, unknown>` for callables
//  whose input it validates by hand); the goal of this file is to
//  give every callable a single, named, exported type so:
//    - Inputs and outputs are documented at the type level.
//    - The Zod schemas in `src/lib/schemas/` (V21-QUALITY Phase 33)
//      can `z.infer<typeof XSchema>` against the SAME type this
//      module exports, so a client-side form and a server-side
//      callable never drift apart.
//    - Future refactors of index.ts (per the MIGRATION_GUIDE) can
//      import these types instead of re-declaring them.
//
//  IMPORTANT: this file is a REFERENCE module. index.ts is NOT
//  modified to import from it (that's a deliberate future task —
//  see MIGRATION_GUIDE.md). The types below mirror what index.ts
//  currently expects; if you change one, update the other.
//
//  Source-of-truth for the production schema today:
//    - functions/src/index.ts (inline doc-blocks per callable)
//    - src/types.ts (client-side shared types — for the legacy
//      TS types the React app imports)
//    - firestore.rules (the actual access-control contract)
// ============================================================

// ── Enums / closed string sets ─────────────────────────────────────────────

/** Admin RBAC roles (V20+). Mirrors `AdminRole` in src/types.ts. */
export type AdminRole = 'super_admin' | 'admin' | 'moderator';

/** UI locale codes (V21 Phase 20). */
export type Locale = 'ar' | 'en' | 'fr' | 'tr';

/** Product categories accepted by createProduct. Mirrors PRODUCT_CATEGORIES. */
export type ProductCategory =
  | 'fruits'
  | 'vegetables'
  | 'grains'
  | 'equipment'
  | 'irrigation'
  | 'fertilizers'
  | 'lands'
  | 'transport'
  | 'services'
  | 'others';

/**
 * V21 Phase 16 — moderation pipeline status. Set by the moderateProduct
 * helper inside createProduct (initial state) and by reviewProductModeration
 * (admin decision). Default for pre-V21 docs is treated as 'approved'
 * by firestore.rules (resource.data.get('moderationStatus', 'approved')).
 */
export type ModerationStatus = 'approved' | 'pending' | 'rejected';

/** V21 Phase 15 — fraud risk level bucketed from the 0-100 score. */
export type RiskLevel = 'low' | 'medium' | 'high';

/** Cloudinary asset lifecycle. Failed deletes remain `orphaned` until a
 * later cleanup pass succeeds; moderation state is tracked separately. */
export type AssetStatus = 'active' | 'orphaned';
export type AssetModerationStatus = 'not_scanned';

// ── User / Profile ─────────────────────────────────────────────────────────

/**
 * users/{uid} document. The fields below are the ones the Cloud
 * Functions read or write; the actual Firestore doc may carry more
 * (displayName, photoURL, fcmTokens, devices subcollection) — those
 * are managed by Auth triggers and the client SDK, not by the
 * callables.
 */
export interface UserProfile {
  uid: string;
  role: AdminRole | null; // null = regular user
  vendorVerified: boolean;
  vendorVerifiedAt: Timestamp | null;
  vendorRating: number;
  vendorReviewsCount: number;
  vendorBusinessName?: string;
  vendorLocation?: string;
  createdAt: Timestamp | null;
  mfaEnrolledAt: Timestamp | null;
  // V21 Phase 15 — fraud risk score. Server-authoritative: only the
  // Admin SDK inside calculateUserRiskScore / refreshRiskScore /
  // enforceRiskScoring can write these. firestore.rules blocks all
  // client writes via touchesProtectedUserFields().
  riskScore: number;
  riskLevel: RiskLevel;
  riskScoredAt: Timestamp | null;
  // V20.2 — GDPR Art. 17 self-delete marker. deleteMyAccount sets
  // deletedAt + nulls the PII fields. Read path treats a non-null
  // deletedAt as "user is gone".
  deletedAt: Timestamp | null;
}

// ── Product / Listing ──────────────────────────────────────────────────────

export interface Product {
  id: string;
  ownerId: string;
  title: string;
  titleEn: string;
  category: ProductCategory | 'general';
  listingType?: string;
  price: number | null;
  unit: string;
  unitEn: string;
  location: string;
  locationEn: string;
  rating: number;       // server-maintained aggregate
  reviewsCount: number; // server-maintained aggregate
  farmerName: string;
  farmerAvatar?: string;
  ownerVerified?: boolean;
  farmerRating: number;       // server-maintained aggregate
  farmerReviewsCount: number; // server-maintained aggregate
  quantityAvailable: number;
  quantityUnit: string;
  quantityUnitEn: string;
  harvestDate: string;
  harvestDateEn: string;
  description: string;
  descriptionEn: string;
  images: string[];
  videoUrl?: string;
  phone?: string;
  countryCode: string;
  currency: string;
  lat?: number;
  lng?: number;
  likes?: number;
  likedBy?: string[];
  views?: number; // sharded-counter cache, aggregated every 15min
  // V21 Phase 16 — moderation pipeline fields.
  moderationStatus: ModerationStatus;
  moderatedAt?: Timestamp | null;
  moderatedBy?: string | null;
  moderationFlags?: string[];
  moderationRejectionReason?: string;
  // V21 Phase 8 — server-maintained comment subcollection counter.
  commentCount: number;
}

// ── Comment subcollection ──────────────────────────────────────────────────

export interface Comment {
  id: string;
  productId: string;
  uid: string;
  name: string;
  avatar?: string;
  text: string;
  hidden?: boolean;        // set by hideComment (moderator)
  hiddenBy?: string | null;
  hiddenAt?: Timestamp | null;
  createdAt: Timestamp;
}

// ── Reviews (product + vendor) ─────────────────────────────────────────────

export interface ProductReview {
  id: string;
  productId: string;
  reviewerId: string;
  reviewerName: string;
  reviewerAvatar?: string;
  rating: number; // 1–5
  comment: string;
  commentEn?: string;
  transactionId: string; // ProductContact.id that unlocked this review
  hiddenBy?: string;
  hiddenAt?: Timestamp | null;
  createdAt: Timestamp;
}

export interface VendorReview {
  id: string;
  vendorId: string;
  reviewerId: string;
  reviewerName: string;
  reviewerAvatar?: string;
  rating: number; // 1–5
  comment: string;
  commentEn?: string;
  hiddenBy?: string;
  hiddenAt?: Timestamp | null;
  createdAt: Timestamp;
}

// ── Verified transactions (review eligibility) ─────────────────────────────

export type ContactStatus = 'initiated' | 'consumed' | 'revoked';

export interface ProductContact {
  id: string;
  productId: string;
  productOwnerId: string;
  buyerId: string;
  status: ContactStatus;
  initiatedAt: Timestamp;
  consumedAt?: Timestamp | null;
  revokedAt?: Timestamp | null;
  revokedBy?: string | null;
}

// ── Vendor verification ────────────────────────────────────────────────────

export type VerificationStatus = 'pending' | 'approved' | 'rejected';

export interface VendorVerification {
  id: string;
  userId: string;
  userName: string;
  idImageUrl: string;     // Cloudinary — strict asset policy enforced
  idBackUrl?: string;
  selfieUrl?: string;
  status: VerificationStatus;
  rejectionReason?: string;
  submittedAt: Timestamp;
  reviewedAt?: Timestamp | null;
  reviewedBy?: string | null;
}

// ── Promotion requests ─────────────────────────────────────────────────────

export type PromotionRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type PaymentMethod = 'vodafone' | 'instapay' | 'bank';

export interface PromotionRequest {
  id: string;
  uid: string;
  productId: string;
  productTitle?: string;
  packageId: string;
  amount: number;
  paymentMethod: PaymentMethod;
  transactionId: string;
  senderInfo?: string;
  receiptUrl?: string; // Legacy Cloudinary field
  paymentProofUrl?: string; // Authenticated Cloudinary evidence
  status: PromotionRequestStatus;
  rejectionReason?: string;
  createdAt: Timestamp;
  reviewedAt?: Timestamp | null;
  reviewedBy?: string | null;
}

// ── Reports ────────────────────────────────────────────────────────────────

export type ReportReason =
  | 'spam'
  | 'fraud'
  | 'inappropriate'
  | 'wrong_info'
  | 'sold_elsewhere'
  | 'other';

export type ReportStatus = 'pending' | 'reviewed' | 'dismissed';

export interface Report {
  id: string;
  productId: string;
  productTitle: string;
  productOwnerId: string;
  reporterId: string;
  reporterName: string;
  reason: ReportReason;
  details?: string;
  status: ReportStatus;
  createdAt: Timestamp;
  reviewedAt?: Timestamp | null;
  reviewedBy?: string | null;
}

// ── Audit + AI usage logs ──────────────────────────────────────────────────

export interface AuditLogEntry {
  id: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
  createdAt: Timestamp;
}

/**
 * V21 Phase 17 — AI Gateway usage log. Every call to callAiGateway
 * writes one of these for per-user cost analytics + abuse detection.
 * Admin-only read (super_admin with `read_audit_logs`).
 */
export interface AiUsageLog {
  id: string;
  uid: string;
  category: string; // e.g. 'product_description', 'vendor_help'
  model: string;    // e.g. 'gemini-2.0-flash'
  promptTokens: number;
  outputTokens: number;
  cost: number; // USD
  ts: Timestamp;
  // The redacted prompt/output are kept for abuse debugging — they're
  // stripped of PII by callAiGateway before being logged here.
  redactedPrompt?: string;
  redactedOutput?: string;
}

/**
 * V21 Phase 5 — Cloudinary asset registry entry. Keyed by the asset's
 * publicId (with `/` → `_` substitution so it's a valid Firestore doc id).
 */
export interface AssetRegistryEntry {
  id: string;
  publicId: string;
  url: string;
  resourceType: 'image' | 'video';
  folder: string;
  ownerId: string;
  linkedResourceId: string; // product id, verification doc id, promotion id
  linkedResourceType: 'product' | 'verification' | 'promotion';
  status: AssetStatus;
  moderationStatus?: AssetModerationStatus; // not_scanned; no image-content classifier is integrated
  createdAt: Timestamp;
  orphanedAt?: Timestamp | null; // set when the linked doc was deleted
}

// ── Generic callable shapes ────────────────────────────────────────────────

/**
 * The standard onCall result envelope. Most callables return either a
 * bare object (e.g. `{ id: string }`) or a CallableResult-shaped object
 * with `ok` + `data` + optional `error`. This type documents the latter
 * pattern for new callables — old ones can keep returning bare objects
 * without breaking.
 */
export type CallableResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };

/**
 * Paginated result for list-style callables. The `nextCursor` is an
 * opaque string the client passes back as `cursor` on the next call.
 * `null` means no more pages. Today, most list reads happen client-side
 * via the Firestore SDK (with `startAfter`); this type is for the few
 * server-side paginated reads (e.g. admin_audit_logs).
 */
export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

// ── Firestore Timestamp placeholder ────────────────────────────────────────
//
//  We deliberately DON'T import `Timestamp` from `firebase-admin/firestore`
//  here — this shared module is imported by both the Cloud Functions
//  source AND (transitively, via the Zod schemas in src/lib/schemas) by
//  the client bundle. Importing firebase-admin in the client bundle is a
//  build-time error. Instead, we declare a minimal structural type that
//  matches both `firebase-admin`'s Timestamp and `firebase/firestore`'s
//  Timestamp (both expose `toMillis()` and `toDate()`).
export interface Timestamp {
  seconds: number;
  nanoseconds: number;
  toMillis(): number;
  toDate(): Date;
  isEqual(other: Timestamp): boolean;
}
