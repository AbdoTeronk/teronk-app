import type { Timestamp } from 'firebase/firestore';

// ─── UserData (user profile as seen by the frontend) ───────────────────────
// Moved from TeronkLogin.tsx — single source of truth for the user shape
// consumed by every component that receives currentUser.
export interface UserData {
  uid: string;
  name: string;
  phone?: string;
  email?: string;
  governorate?: string;
  provider: 'google' | 'email' | 'phone' | 'whatsapp' | 'facebook' | 'guest';
  avatar?: string;
  verified: boolean;
  // Legacy marketplace role (grower/merchant/buyer) — NOT an authz
  // primitive. The V20 admin RBAC role lives in `adminRole` below.
  role?: 'grower' | 'merchant' | 'admin' | 'buyer';
  // V20: admin RBAC role (super_admin ⊇ admin ⊇ moderator). Mirrored to
  // the Firebase Auth custom claim `role` by syncAdminClaim. `undefined`
  // means the user has no admin privileges. See ROLE_PERMISSIONS
  // for the permission matrix.
  adminRole?: 'super_admin' | 'admin' | 'moderator';
  // V20: whether the user has enrolled a second factor (Firebase Auth MFA).
  // Mirrored to the `mfaEnabled` custom claim by onUserMfaEnrolled. Admin
  // actions are blocked server-side unless this is true.
  mfaEnabled?: boolean;
  vendorVerified?: boolean;
}

// Firestore serverTimestamp() resolves to a real Timestamp once written and
// read back, but is `null` on the local optimistic write before the server
// round-trip completes (Firestore's documented pending-write behavior).
// Kept as Timestamp | null (not Date) so existing `.toDate()` call sites
// throughout the codebase keep type-checking without changes.
export type FirestoreTimestamp = Timestamp | null;

export type Category = 'fruits' | 'vegetables' | 'grains' | 'equipment' | 'irrigation' | 'fertilizers' | 'lands' | 'transport' | 'services' | 'others';

// ─── V20: Comments → subcollection ──────────────────────────────────────────
// Comments used to live as an embedded array on the product doc (capped at 250
// by createComment, 1MB Firestore doc limit). They now live as documents under
// `products/{productId}/comments/{commentId}` so a viral listing can accumulate
// an unbounded number of comments without ever touching the 1MiB document cap
// or forcing the client to re-download the entire array on every new comment.
// The legacy `Comment` shape is preserved for back-compat reads of old docs.
export interface Comment {
  id: string;
  uid: string;
  name: string;
  avatar?: string;
  text: string;
  date: string;
  // V20: server-side timestamp (subcollection docs carry a real Firestore
  // timestamp, unlike the legacy array entries which only stored an ar-EG date
  // string). Kept optional so the legacy array shape still satisfies the type.
  createdAt?: FirestoreTimestamp;
  // NEW: set when the comment's own author edits its `text` (see
  // editComment in data-service.ts). Absent on never-edited comments.
  editedAt?: FirestoreTimestamp;
  // V56: set exclusively by the `replyToComment` Cloud Function when the
  // product owner replies to this comment. One reply per comment (re-reply
  // overwrites). Absent on comments the owner hasn't replied to.
  ownerReply?: {
    uid: string;
    text: string;
    date: string;
    createdAt?: FirestoreTimestamp;
  };
}

export interface Review {
  id: string;
  userName: string;
  userInitials: string;
  rating: number;
  comment: string;
  commentEn: string;
  date: string;
  dateEn: string;
}

// ─── V20: Product reviews (verified-transaction) ────────────────────────────
// A buyer may only leave a product review after a verified transaction
// (see ProductContact below — created server-side when the buyer
// actually contacts the seller through the in-app chat or marks a listing
// as purchased). One review per (productId, reviewerId); immutable once
// written; rating aggregation is server-authoritative via the
// onProductReviewWritten Cloud Function trigger, which keeps
// product.rating / product.reviewsCount in sync.
export interface ProductReview {
  id?: string;
  productId: string;
  reviewerId: string;          // = buyer uid
  reviewerName: string;        // server-derived (getServerProfile)
  reviewerAvatar?: string;     // server-derived
  rating: number;              // 1–5
  comment: string;
  commentEn?: string;
  transactionId: string;       // the ProductContact.id that unlocked this review
  createdAt: FirestoreTimestamp;
  // Server-set when an admin removes an abusive review (soft-delete keeps the
  // audit trail + keeps the (productId, reviewerId) uniqueness lock intact so
  // the same buyer can't spam a replacement).
  hiddenBy?: string;
  hiddenAt?: FirestoreTimestamp;
}

// ─── V20: Product contacts (review eligibility) ─────────────────────────────
// V70: renamed from "VerifiedTransaction" — the old name implied this
// records a verified *purchase*, which it never has. It records that a
// buyer contacted a seller through the in-app chat about a specific
// product; that's the signal used to gate who may leave a review (the
// same trust model as Airbnb/Amazon: you can only review something you
// actually engaged with, which prevents competitors from review-bombing
// each other's listings) — but it is NOT proof of a completed transaction.
// The Firestore collection is still named `verified_transactions` (renaming
// it would mean a live data migration, which is a separate, riskier change
// from this naming fix) — the type name here is what's changed.
//
// Intended production model: created exclusively by the
// createVerifiedTransaction Cloud Function when a buyer sends their first
// message to a product's owner.
// FREE_TIER_MODE (Spark — no Blaze, that Function undeployed): created by a
// direct client write instead (see dataService.createVerifiedTransaction) —
// firestore.rules re-verifies the caller isn't the product owner and forces
// status:'initiated' server-side, but there's no way to verify on Spark that
// an actual purchase happened, only that a message was sent. Treat this as
// "buyer contacted seller" eligibility, not a verified purchase, anywhere
// this type is used or displayed.
//
// A buyer may only review products for which they have an eligible
// ProductContact that is not yet consumed by an existing review.
export type ContactStatus = 'initiated' | 'consumed' | 'revoked';

export interface ProductContact {
  id?: string;
  productId: string;
  productOwnerId: string;
  buyerId: string;
  status: ContactStatus;
  initiatedAt: FirestoreTimestamp;   // when the buyer first contacted the seller
  consumedAt?: FirestoreTimestamp;   // set when a ProductReview is written against this tx
  revokedAt?: FirestoreTimestamp;    // set if the seller reports the contact as spam
  revokedBy?: string;
}

// ─── Saved searches / price alerts ──────────────────────────────────────────
// "بلغني لما حد ينزل قمح بسعر أقل من X". Created/deleted exclusively via the
// createSavedSearch / deleteSavedSearch Cloud Functions — the client may only
// toggle `active` directly (see firestore.rules). Matching + notification is
// handled server-side by matchSavedSearchesOnProductApproved.
export interface SavedSearch {
  id: string;
  uid: string;
  query: string | null;
  queryLower: string | null;
  category: string | null;
  maxPrice: number | null;
  active: boolean;
  createdAt: FirestoreTimestamp;
}

// ─── V20: Sharded view counters ─────────────────────────────────────────────
// A single `views` field on a hot product document is a write-contention
// bottleneck — Firestore serializes writes to the same document, so a popular
// listing getting thousands of views/hour would queue and time out. Sharding
// spreads writes across N counter docs (products/{id}/view_shards/{shardId})
// that the recordProductView Cloud Function picks at random; the aggregate
// count is the sum of all shards, computed once per read by the client (or
// cached on the product doc by a scheduled aggregator).
//
// `views` on the product doc is now a periodically-aggregated cache, NOT the
// source of truth — firestore.rules denies client writes to it entirely and a
// scheduled Cloud Function refreshes it from the shard sum every 15 minutes.
export interface ViewShard {
  id?: string;       // shard index 0..N-1
  count: number;
  updatedAt: FirestoreTimestamp;
}

export interface Product {
  id: string;
  ownerId: string;
  title: string;
  titleEn: string;
  category: Category;
  listingType?: string;
  price: number | null;
  unit: string;
  unitEn: string;
  location: string;
  locationEn: string;
  rating: number;
  reviewsCount: number;
  farmerName: string;
  farmerAvatar?: string;
  ownerVerified?: boolean;
  farmerRating: number;
  farmerReviewsCount: number;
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
  isFavorite?: boolean;
  isFeatured?: boolean;
  isPromoted?: boolean;
  promotedPackage?: string | null;
  // V56: server-set expiry for the current promotion (see
  // functions/src/promotions/promotions.ts — PROMOTION_PACKAGE_DURATION_DAYS
  // + the expirePromotions scheduled function that clears isFeatured/
  // isPromoted once this passes). Never client-writable.
  promotedUntil?: FirestoreTimestamp;
  isSold?: boolean;
  countryCode: string;
  currency: string;
  lat?: number;
  lng?: number;
  likes?: number;
  likedBy?: string[];
  /**
   * V22 Phase 14 — server-maintained comment subcollection counter.
   *
   * The canonical source of truth for a product's comment count is the
   * `products/{productId}/comments/{commentId}` subcollection. Reading
   * the subcollection size on every render is expensive (50 comments =
   * 50 docs downloaded), so the onProductCommentAdded trigger maintains
   * this counter on the parent product doc. Read it instead of counting
   * the subcollection.
   *
   * firestore.rules blocks ANY client write to this field — only the
   * Admin SDK inside the trigger can set it. Missing on legacy docs
   * (created before V21 Phase 8); treat missing as 0.
   */
  commentCount?: number;
  /**
   * @deprecated V22 Phase 14 — comments live in the
   * `products/{productId}/comments/{commentId}` subcollection. This
   * legacy embedded array is kept ONLY for back-compat reads of
   * listings created before the V20 migration. It is always read-only
   * from the client. Use `commentCount` (above) for the count, and
   * `dataService.subscribeToComments(productId)` for the live feed.
   *
   * firestore.rules still permits the owner/admin moderation removal
   * shape (ownerCommentsChangeIsSafe) so old comments can be pruned.
   */
  comments?: Comment[];
  /**
   * V22 Phase 14 — moderation pipeline status. Set by the moderateProduct
   * helper inside createProduct (initial state) and by
   * reviewProductModeration (admin decision). Default for pre-V21 docs
   * is treated as 'approved' by firestore.rules
   * (resource.data.get('moderationStatus', 'approved')) — so this field
   * is optional on reads but always set on new products.
   *
   *   - 'approved': visible to everyone in the marketplace.
   *   - 'pending': hidden from everyone except the owner + admins (with
   *     MFA). Waiting for manual moderation review.
   *   - 'rejected': hidden from everyone except the owner. The owner is
   *     notified with the rejection reason and can edit + resubmit.
   */
  moderationStatus?: 'pending' | 'approved' | 'rejected';
  // V20: aggregated view count, refreshed from the sharded counters
  // (products/{id}/view_shards/*) by a scheduled Cloud Function. Read-only
  // from the client — firestore.rules denies any client write to `views`.
  // For real-time precision on a product detail page, sum the shards directly
  // (dataService.getProductViewCount).
  views?: number;
  // Set server-side via serverTimestamp() on creation (data-service.ts
  // strips any client-supplied value before writing). Used to order the
  // marketplace feed and to flag recently-published listings as "new".
  createdAt?: FirestoreTimestamp;
}

// ─── V22 Phase 14 — User profile (fraud risk fields) ────────────────────────
//
//  This UserProfile interface is the canonical TypeScript shape for the
//  users/{uid} document's fraud-risk fields. The full AppUserProfile
//  (in src/lib/firebase.ts) covers the display-only fields; this
//  interface is the minimal contract for code that reads the risk
//  fields (e.g. the admin panel's risk-score column).
//
//  firestore.rules adds riskScore/riskLevel/riskScoredAt to
//  touchesProtectedUserFields(), so a client can NEVER write these —
//  only the Admin SDK inside calculateUserRiskScore / refreshRiskScore /
//  enforceRiskScoring can. They're optional on the type because legacy
//  users (created before V21 Phase 15) don't have them.
export type RiskLevel = 'low' | 'medium' | 'high';

export interface UserProfile {
  uid: string;
  riskScore?: number;
  riskLevel?: RiskLevel;
  riskScoredAt?: FirestoreTimestamp;
  // V20.2 — GDPR Art. 17 self-delete marker. deleteMyAccount sets
  // deletedAt + nulls the PII fields. Read path treats a non-null
  // deletedAt as "user is gone".
  deletedAt?: FirestoreTimestamp;
}

// ─── V20 → V50: Admin RBAC + MFA ─────────────────────────────────────────────
// Replaces the single boolean `isAdmin()` check with a three-tier role model:
//   - 'super_admin': full access, including promoting other users to admin
//     and editing config/payment settings. Stored on users/{uid}.role AND
//     mirrored to the custom claim `role` by syncAdminClaim.
//   - 'admin': full moderation access (verifications, reports, promotions,
//     comments, products) but CANNOT promote other users or change payment
//     config.
//   - 'moderator': can review reports + hide comments/reviews only. Cannot
//     touch verifications, promotions, or payment config.
// All admin roles REQUIRE a second factor (MFA) enforced server-side: every
// admin-gated callable checks `req.auth.token.mfaEnabled === true` (set by
// the onUserMfaEnrolled Cloud Function trigger when the admin enrolls a
// second factor) and rejects the call otherwise with `permission-denied`.
//
// ════════════════════════════════════════════════════════════════════════════
// ⚠️ V50 P1-1 UPDATED: CANONICAL RBAC SOURCE LOCATION ════════════════════════
// ════════════════════════════════════════════════════════════════════════════
//
// The SINGLE SOURCE OF TRUTH for RBAC definitions is now:
//
//   🔥 functions/src/auth/rbac-definitions.ts 🔥
//
// This frontend file (src/types.ts) CANNOT import from functions/src/auth/
// because Cloud Functions code is in a separate build (Node.js) from the
// Vite frontend bundle. Therefore:
//
//   1. src/lib/rbac.ts maintains a MIRROR of the canonical source for
//      frontend use (kept in sync manually + CI tests)
//   2. This file (src/types.ts) re-exports from src/lib/rbac.ts
//   3. The parity test (tests/unit/rbac-parity-v50.test.ts) ensures all
//      sources stay in sync
//
// WHEN ADDING/CHANGING PERMISSIONS:
//   1. EDIT: functions/src/auth/rbac-definitions.ts (CANONICAL)
//   2. MIRROR: src/lib/rbac.ts (frontend copy)
//   3. RUN: ./scripts/check-rbac-drift.sh && npx vitest run tests/unit/rbac-parity-v50.test.ts
//   4. FIX any failures until all sources agree
//
// NEVER define ROLE_PERMISSIONS independently here — always import from
// src/lib/rbac.ts (which mirrors the canonical source).
// ════════════════════════════════════════════════════════════════════════════

// Import from frontend RBAC mirror (mirrors canonical source at functions/src/auth/rbac-definitions.ts)
export type {
  AdminRole,
  AdminPermission,
} from './lib/rbac.js';
export {
  ADMIN_ROLES,
  isAdminRole,
  ROLE_PERMISSIONS,
  hasPermission,
} from './lib/rbac.js';

// ─── Ad Reports (بلاغات الإعلانات) ────────────────────────────────────────

export type ReportReason = 'spam' | 'fraud' | 'inappropriate' | 'wrong_info' | 'sold_elsewhere' | 'other';

export type ReportStatus = 'pending' | 'reviewed' | 'dismissed';

export interface ProductReport {
  id?: string;
  productId: string;
  productTitle: string;
  productOwnerId: string;
  reporterId: string;
  reporterName: string;
  reason: ReportReason;
  details?: string;
  status: ReportStatus;
  createdAt: FirestoreTimestamp;      // Firestore serverTimestamp
  reviewedAt?: FirestoreTimestamp;
  reviewedBy?: string;
}

// ─── In-app Notifications (backed by Cloud Functions writes) ─────────────

export type NotificationType = 'comment' | 'like' | 'report_update' | 'vendor_verification' | 'promotion' | 'offer' | 'system';

export interface AppNotification {
  id?: string;
  uid: string;             // recipient
  type: NotificationType;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  targetTab?: string;
  targetProductId?: string;
  read: boolean;
  createdAt: FirestoreTimestamp;
}

// V59 — free-tier price-offer feature. A buyer proposes a price on a
// listing; the seller accepts/rejects. Direct client writes (see
// FREE_TIER_MODE.md) — no Cloud Function involved, guarded entirely by
// firestore.rules.
export type PriceOfferStatus = 'pending' | 'accepted' | 'rejected' | 'withdrawn';

export interface PriceOffer {
  id: string;
  productId: string;
  productTitle: string;
  productTitleEn: string;
  buyerId: string;
  buyerName: string;
  sellerId: string;
  originalPrice: number | null;
  offerAmount: number;
  currency: string;
  message?: string;
  status: PriceOfferStatus;
  createdAt: FirestoreTimestamp;
  respondedAt?: FirestoreTimestamp;
}

export interface TransportProvider {
  id: string;
  companyName: string;
  companyNameEn: string;
  type: 'dabbaba' | 'shafr' | 'barrad' | 'hawiya';
  capacity: string;
  capacityEn: string;
  coverage: string;
  coverageEn: string;
  rating: number;
  reviewsCount: number;
  pricing: string;
  pricingEn: string;
  phone: string;
  countryCode: string;
  isTopRated?: boolean;
  isEco?: boolean;
  /** Only set for entries synthesized from a user-posted "transport"
      product (see TransportView's productProviders mapping) — the
      product's photo and a back-reference so the card can render the
      real image and navigate to its details page, same as every other
      category. Curated sample providers leave both unset. */
  image?: string;
  product?: Product;
}

export interface ServiceProvider {
  id: string;
  name: string;
  nameEn: string;
  sector: 'packaging' | 'cold_storage' | 'factory' | 'export' | 'equipment_rental' | 'wanted_request' | 'agronomist' | 'harvest_labor' | 'agri_inputs';
  description: string;
  descriptionEn: string;
  location: string;
  locationEn: string;
  rating: number;
  imageUrl: string;
  phone: string;
  countryCode: string;
  isPremium?: boolean;
  tags: string[];
  tagsEn: string[];
  specs?: { label: string; labelEn: string; value: string; valueEn: string }[];
}

export interface PromotionPackage {
  id: string;
  name: string;
  nameEn: string;
  duration: string;
  durationEn: string;
  price: string;
  features: string[];
  featuresEn: string[];
  isPopular?: boolean;
}
// ─── Vendor Verification ─────────────────────────────────────────────────────

export type VerificationStatus = 'pending' | 'approved' | 'rejected';

export interface VendorVerification {
  id?: string;
  userId: string;
  userName: string;
  idImageUrl: string;          // National ID front — authenticated Cloudinary
  idBackUrl?: string;          // Legacy/back-side document if present
  selfieUrl?: string;          // Optional selfie with ID
  status: VerificationStatus;
  rejectionReason?: string;    // Filled by admin on rejection
  submittedAt: FirestoreTimestamp;            // Firestore serverTimestamp
  reviewedAt?: FirestoreTimestamp;
}

// ─── Vendor (Seller) Reviews ─────────────────────────────────────────────────

export interface VendorReview {
  id?: string;
  vendorId: string;            // UID of the seller being reviewed
  reviewerId: string;          // UID of the buyer leaving the review
  reviewerName: string;
  reviewerAvatar?: string;
  rating: number;              // 1–5
  comment: string;
  commentEn?: string;
  createdAt: FirestoreTimestamp;
  // V46 P0 #1 complement — moderator soft-hide support (mirrors ProductReview)
  hidden?: boolean;
  hiddenBy?: string;
  hiddenAt?: FirestoreTimestamp;
}

// ─── Community Q&A ("سؤال زملاء") ────────────────────────────────────────────
// Lets any user ask a question and have other members of the community
// (farmers, vendors, buyers) answer it — separate from per-product comments.

export interface CommunityAnswer {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar?: string;
  isVendor?: boolean;
  text: string;
  createdAt: FirestoreTimestamp;              // Firestore serverTimestamp
  upvotes?: number;
}

// ─── Promotion Requests (طلبات ترويج الإعلانات) ──────────────────────────────
// P0 fix: replaces the old client-side "instant" fake payment simulation.
// A user submits proof of a manual transfer; only an admin approval (via
// the reviewPromotionRequest Cloud Function) ever flips the linked
// product's isFeatured/isPromoted flags. See firestore.rules
// /promotion_requests and functions/src/index.ts.

export type PromotionRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface PromotionRequest {
  id?: string;
  uid: string;                 // requester
  productId: string;
  productTitle?: string;
  packageId: string;
  amount: number;
  paymentMethod: 'vodafone' | 'instapay' | 'bank';
  transactionId: string;
  senderInfo?: string;
  paymentProofUrl?: string;
  status: PromotionRequestStatus;
  rejectionReason?: string;
  createdAt: FirestoreTimestamp;
  reviewedAt?: FirestoreTimestamp;
  reviewedBy?: string;
}

export interface CommunityQuestion {
  id?: string;
  authorId: string;
  authorName: string;
  authorAvatar?: string;
  title: string;
  body?: string;
  category?: Category | 'general';
  answersCount: number;
  createdAt: FirestoreTimestamp;              // Firestore serverTimestamp
}
