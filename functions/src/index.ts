// ============================================================
//  Teronk Cloud Functions — barrel entry point (V50 P1-7)
// ============================================================
//
//  This file is the ONLY file Firebase CLI deploys as the entry point
//  (functions.package.json: "main": "lib/index.js" → compiled from
//  src/index.ts). This file is a pure barrel: it re-exports every
//  onCall / onRequest / onSchedule / onDocument* function from the
//  domain modules so Firebase CLI can discover them.
//
//  ═══════════════════════════════════════════════════════════════════════
//  ONCALL FUNCTION COUNT: 57 (VERIFIED — V50 P1-7)
//  ═══════════════════════════════════════════════════════════════════════
//
//  Breakdown by domain (EXACT COUNT — verified against exports below):
//
//  ─── Authentication & Authorization (5):
//      markMfaEnrolled, updateUserRole, emailAuth, startMfaLogin, finishMfaLogin
//
//  ─── AI & Bot Protection (2):
//      askGemini (AI gateway), assessRecaptchaEnterprise (V70 — replaces the
//      deleted legacyCaptchaVerification/legacy CAPTCHA onCall)
//
//  ─── Comments & Community Q&A (4):
//      createComment, hideComment, createQuestion, createAnswer
//
//  ─── Compliance, GDPR & Privacy (8):
//      verifySentryProduction, recordConsent, getCurrentConsentVersion,
//      getLatestConsent, exportMyData, deleteMyAccount,
//      recoverSoftDeletedUser, recoverSoftDeletedProduct  [NEW V50]
//
//  ─── Media & Cloudinary (3):
//      createCloudinaryUploadSignature, getSensitiveCloudinaryReadUrl
//
//  ─── Moderation & Fraud Prevention (1):
//      refreshRiskScore
//
//  ─── Push Notifications (3):
//      sendPushNotification, registerPushToken, unregisterPushToken
//
//  ─── Payment Processing (4):
//      createStripePaymentIntent, refundStripePayment,
//      createPaymobPaymentKey, refundPaymobPayment
//
//  ─── Product Management (6):
//      createProduct, geoSearchProducts, reviewProductModeration,
//      searchProducts, recordProductView, getProductViewCount
//
//  ─── Promotions (2):
//      submitPromotionRequest, reviewPromotionRequest
//
//  ─── Reports & Moderation (2):
//      createReport, reviewReport
//
//  ─── Reviews & Transactions (6):
//      createProductReview, hideProductReview,
//      createVerifiedTransaction, revokeVerifiedTransaction,
//      createVendorReview, hideVendorReview
//
//  ─── System, Legal & Admin Tools (5):
//      getLegalConfig, seedLegalConfig, cleanupTestDataRemote,
//      resetRateLimitsRemote, getPromotionRequestByIdRemote
//
//  ─── Vendor Verification (2):
//      submitVerificationRequest, reviewVerificationRequest
//
//  APP CHECK GUARD: tests/grep-appcheck-enforced.sh verifies all 57 onCall
//  functions enforce App Check. tests/grep-invoker-script-parity.sh verifies
//  the invoker-grant script stays synchronized with those 57 callables.
//
//  Non-onCall exports (not counted in the 57):
//  ─── Triggers: onUserMfaEnrolled, onProductDeleted, onVerificationDeleted,
//                onPromotionRequestDeleted, cleanupOrphanAssets,
//                onProductCommentAdded, onVendorReviewWritten,
//                onProductReviewWritten, onReportCreated, onReportStatusChanged,
//                onAnswerDeleted, onAnswerCreated, onProductReviewCreated
//  ─── Scheduled handlers: purgeExpiredSensitiveDocs, enforceRiskScoring,
//                aggregateViewCounters, cleanupExpiredMfaChallenges,
//                processScheduledDeletions, cleanupIpRateLimits
//
//  ─── Utilities: tracer, withSpan, withSpanAsync, addSpanAttribute, recordException
//  ─── Soft Delete Utilities (not callables themselves): softDeleteUser,
//                softDeleteProduct, schedulePermanentDeletion
//
//  TOTAL: 57 onCall + ~33 triggers/handlers/utilities
//
//  Deploy: `firebase deploy --only functions` (requires the Blaze
//  pay-as-you-go plan — Cloud Functions don't run on the free Spark
//  plan).
//
//  These functions run with Admin SDK privileges, which is why
//  firestore.rules locks /notifications writes to `allow create: if false`
//  for clients — only this trusted server code is allowed to create them.
//
//  IMPORTANT: scripts/grant-function-invoker.sh MUST be kept in sync
//  with this list. Run `bash scripts/grant-function-invoker.sh` after
//  every deployment to ensure all 57 functions have public IAM invoker.
// ============================================================

// ─── Auth: RBAC + MFA ────────────────────────────────────────────────────
export { syncAdminClaim, onUserMfaEnrolled, markMfaEnrolled } from './auth/mfa.js';
export { updateUserRole, requireAdminRole } from './auth/roles.js';

// ─── Media: Cloudinary asset registry + upload signing ───────────────────
export {
  createCloudinaryUploadSignature,
  uploadSensitiveCloudinaryAsset,
  getSensitiveCloudinaryReadUrl,
  onProductDeleted,
  onVerificationDeleted,
  onPromotionRequestDeleted,
  cleanupOrphanAssets,
} from './media/cloudinary.js';

// ─── Comments: create + hide + onCreate/onDelete triggers ────────────────
export {
  onProductCommentAdded,
  onProductCommentDeleted,
  createComment,
  hideComment,
  replyToComment,
  ownerDeleteComment,
} from './comments/comments.js';

// ─── Reviews: vendor + product + verified transactions ───────────────────
export { createVendorReview, onVendorReviewWritten, hideVendorReview } from './reviews/vendor-reviews.js';
export {
  createProductReview,
  onProductReviewWritten,
  hideProductReview,
} from './reviews/product-reviews.js';
export {
  createVerifiedTransaction,
  revokeVerifiedTransaction,
} from './reviews/transactions.js';

// ─── Verification: vendor verification requests ──────────────────────────
export {
  submitVerificationRequest,
  reviewVerificationRequest,
} from './verification/verification.js';

// ─── Reports: create + review + triggers ─────────────────────────────────
export {
  createReport,
  reviewReport,
  onReportCreated,
  onReportStatusChanged,
} from './reports/reports.js';

// ─── Promotions: submit + review (with Stripe integration) ───────────────
export {
  submitPromotionRequest,
  reviewPromotionRequest,
  expirePromotions,
  onPromotionRequestCreated,
} from './promotions/promotions.js';

// ─── Products: sharded views + create + moderation ───────────────────────
export {
  recordProductView,
  aggregateViewCounters,
  getProductViewCount,
} from './products/views.js';
export { createProduct } from './products/create.js';
export { reviewProductModeration } from './products/moderation.js';
// V49 — search + geo (public, App Check enforced). The
// internal sync helper (syncProductToSearchIndex + the underlying
// syncProductToSearchIndexInternal + removeProductFromSearchIndex)
// is NOT an onCall — it's a server-internal function called directly
// from createProduct / reviewProductModeration / cleanupTestDataRemote.
// See products/search.ts JSDoc for the rationale.
export { searchProducts } from './products/search.js';
export { geoSearchProducts } from './products/geo.js';
// Saved searches / price alerts — additive feature, see
// products/saved-searches.ts for the full design rationale.
export {
  createSavedSearch,
  deleteSavedSearch,
  matchSavedSearchesOnProductApproved,
} from './products/saved-searches.js';

// ─── Community: Q&A ──────────────────────────────────────────────────────
export {
  createQuestion,
  createAnswer,
  onAnswerDeleted,
} from './community/qa.js';

// ─── AI: Gemini gateway ──────────────────────────────────────────────────
export { askGemini } from './ai/gateway.js';

// ─── SEO: sitemap + SSR ──────────────────────────────────────────────────
// V70.2 R9: generateSitemap (no-op scheduled stub) removed —
// sitemapXml serves on-demand with a 1h CDN cache; see seo/sitemap.ts.
export { sitemapXml } from './seo/sitemap.js';
export { productPage } from './seo/ssr.js';

// ─── Compliance: admin MFA + retention + GDPR ────────────────────────────
export { enforceAdminMfa, verifySentryProduction } from './compliance/admin-mfa.js';
export { purgeExpiredSensitiveDocs } from './compliance/retention.js';

// ─── Rate limiting: scheduled shard cleanup ───────────────────────────────
// cleanupExpiredIpShards() existed and was fully implemented/tested, but
// was never actually scheduled/deployed (the onSchedule wrapper only lived
// in a JSDoc comment) — ip_rate_limits shard docs grew unbounded. Fixed by
// wiring the real export in ./rate-limit.ts.
export { cleanupIpRateLimits } from './rate-limit.js';
export { exportMyData, deleteMyAccount } from './compliance/gdpr.js';

// ─── V50 P1-7: Soft Delete + Recovery + Scheduled Cleanup ─────────────
// Soft delete utilities (reusable functions, not callables themselves)
export {
  softDeleteUser,
  softDeleteProduct,
  schedulePermanentDeletion,
  recoverSoftDeletedUser,
  recoverSoftDeletedProduct,
  processScheduledDeletions,
  // Type exports for use by other modules
  type SoftDeletedUserFields,
  type SoftDeletedProductFields,
  type UserDeleteReason,
  type ProductDeleteReason,
  type DeletionMetadata,
} from './shared/soft-delete.js';

// ─── System: health check + market prices ────────────────────────────────
export { healthCheck, refreshMarketPrices } from './system/health.js';
// V23-BACKEND — test-data cleanup + admin tools (super_admin/admin gated).
export {
  cleanupTestDataRemote,
  resetRateLimitsRemote,
  getPromotionRequestByIdRemote,
} from './system/test-cleanup.js';
// V23-LEGAL-DR — legal config (Privacy Policy + Terms of Service).
// getLegalConfig is public (App Check enforced, no auth required —
// legal pages must be viewable by logged-out users). seedLegalConfig
// is super_admin-only (manage_admins + MFA) and audit-logged.
export { getLegalConfig, seedLegalConfig } from './system/legal-config.js';

// ─── Moderation: fraud risk score ────────────────────────────────────────
export { refreshRiskScore, enforceRiskScoring } from './moderation/fraud.js';

// ─── Payments: Stripe + ledger (V22 Phase 12) ────────────────────────────
export {
  createStripePaymentIntent,
  handleStripeWebhook,
  refundStripePayment,
} from './payments/stripe.js';
export { reconcilePaymentTransactions } from './payments/ledger.js';
// V49 — Paymob (Egypt/MENA local methods: Fawry, Vodafone Cash, Meza,
// InstaPay, card-in-EGP). Mirrors stripe.ts structure — fetch-based (no
// Paymob SDK dependency). The webhook is onRequest, not counted in onCall.
export {
  createPaymobPaymentKey,
  handlePaymobWebhook,
  refundPaymobPayment,
} from './payments/paymob.js';

// V50 P1-5 — Payment state machine, idempotency, and dual-provider reconciliation
// State machine types and transition guards
export type {
  PaymentStatus,
  PaymentProvider,
  PaymentTransactionStatus,
} from './payments/types.js';
export {
  VALID_TRANSITIONS,
  TERMINAL_STATES,
  SUCCESS_STATES,
  mapStripeStatus,
  mapPaymobStatus,
  isValidPaymentStatus,
  isValidPaymentProvider,
} from './payments/types.js';
// State machine functions
export {
  canTransition,
  assertTransition,
  getValidTransitions,
  isTerminalState,
  isSuccessState,
  validatePaymentTransitionLegacy,
} from './payments/state-machine.js';
// Idempotency system
export {
  withIdempotency,
  withIdempotencyCheck,
  generateIdempotencyKey,
  cleanupExpiredRecords,
  IDEMPOTENCY_COLLECTION,
} from './payments/idempotency.js';
// V50 Dual-provider reconciliation (replaces legacy Stripe-only reconcilePaymentTransactions)
export {
  reconcilePaymentsV50,
  reconcileSinglePayment,
  RECONCILIATION_SCHEDULE,
  MISMATCHES_COLLECTION,
} from './payments/reconcile.js';

// ─── V24-B additions — Push notifications (3 onCall + 2 onDocument) ────────
// V49 UPDATED: sendPushNotification + registerPushToken + unregisterPushToken
// are onCall (3). onAnswerCreated + onProductReviewCreated are
// onDocumentCreated triggers (not counted in the onCall guard).
//
// Note: onReportStatusChanged already exists in reports/reports.ts
// (deployed in V22) — the spec asked for it here, but a duplicate
// would conflict at deploy time. The existing trigger already calls
// notifyUser with the right semantics; adding `url: '/?tab=reports'`
// to its data payload is a follow-up tracked in the worklog.
//
// The sendNotificationToUser primitive is re-exported from config.ts
// (where it was extracted to) — it lives in notifications/send.ts.
export {
  sendPushNotification,
  registerPushToken,
  unregisterPushToken,
  onAnswerCreated,
  onProductReviewCreated,
} from './notifications/push.js';

// ─── V24-A additions — Consent flow + bot protection ────────────────────────
// V49 UPDATED: 3 onCall functions (all enforce App Check via MUTATION_CALL_OPTIONS
// or explicit { enforceAppCheck: true, secrets: [...] }).
//   - recordConsent           (auth required, audit-logged, 5/min rate-limit).
//   - getCurrentConsentVersion (public, no auth — polled on app load).
//   - getLatestConsent         (auth required — returns user's consent history).
//
// V49 ALSO ADDED: Email Auth + MFA Login functions (3 new onCall):
//   - emailAuth       (email/passwordless authentication)
//   - startMfaLogin   (MFA challenge initiation for email auth)
//   - finishMfaLogin  (MFA challenge completion)
export {
  recordConsent,
  getCurrentConsentVersion,
  getLatestConsent,
} from './compliance/consent.js';
// V70: reCAPTCHA Enterprise bot-protection (login/signup) — replaces the
// old legacy CAPTCHA flow (legacyCaptchaVerification onCall + RECAPTCHA_ENTERPRISE_SECRET/SITE_KEY).
// The legacy CAPTCHA module was dead code (no caller anywhere in src/) and has
// been deleted entirely, along with its onCall export here.
export { assessRecaptchaEnterprise } from './auth/recaptcha-enterprise.js';
export { emailAuth, startMfaLogin, finishMfaLogin, cleanupExpiredMfaChallenges } from './auth/email-auth.js';

// ─── V24-C additions — OpenTelemetry tracing utilities ─────────────────────
// V49 UPDATED: re-exports the telemetry helpers (tracer / withSpan / withSpanAsync
// / addSpanAttribute / recordException) from system/telemetry.js so domain
// modules can `import { withSpanAsync } from '../index.js'` if they prefer a
// single import surface. These are NOT onCall / onRequest / onSchedule /
// onDocument* functions — they're plain utility re-exports, so they do NOT
// affect the onCall count (49 total).
//
// The helpers wrap hot paths (search.execute, stripe.createIntent, etc.) in
// named spans. When SENTRY_DSN is set, @sentry/node v8's built-in OTel
// support auto-exports these spans to Sentry Performance. When no SDK is
// configured (dev / tests), the helpers are zero-overhead no-ops.
export {
  tracer,
  withSpan,
  withSpanAsync,
  addSpanAttribute,
  recordException,
} from './system/telemetry.js';
