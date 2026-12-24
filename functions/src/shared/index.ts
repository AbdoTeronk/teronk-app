// ============================================================
//  V21 Phase 32 — Barrel export for functions/src/shared/
// ============================================================
//
//  Single import surface so a future refactor of index.ts can do:
//
//    import {
//      ROLE_PERMISSIONS,
//      RATE_WINDOWS,
//      assertString,
//      assertDocId,
//      assertUrl,
//      assertEnum,
//      assertNumber,
//      assertBoolean,
//      assertArray,
//      isCloudinaryOwnedUrl,
//      ValidationError,
//      UnauthorizedError,
//      ForbiddenError,
//      NotFoundError,
//      ConflictError,
//      RateLimitError,
//      InternalError,
//      toHttpsError,
//      type AdminRole,
//      type Locale,
//      type ProductCategory,
//      type ModerationStatus,
//      type RiskLevel,
//      type AssetStatus,
//      type UserProfile,
//      type Product,
//      type Comment,
//      type ProductReview,
//      type VendorReview,
//      type ProductContact,
//      type VendorVerification,
//      type PromotionRequest,
//      type Report,
//      type AuditLogEntry,
//      type AiUsageLog,
//      type AssetRegistryEntry,
//      type CallableResult,
//      type PaginatedResult,
//    } from './shared';
//
//  IMPORTANT: this module is the REFERENCE for the refactor described
//  in MIGRATION_GUIDE.md. functions/src/index.ts is NOT modified to
//  import from here (V21-BACKEND owns index.ts).
// ============================================================

// Types (re-exported as types only — they're erased at compile time).
export type {
  AdminRole,
  Locale,
  ProductCategory,
  ModerationStatus,
  RiskLevel,
  AssetStatus,
  AssetModerationStatus,
  UserProfile,
  Product,
  Comment,
  ProductReview,
  VendorReview,
  ProductContact,
  VendorVerification,
  PromotionRequest,
  Report,
  AuditLogEntry,
  AiUsageLog,
  AssetRegistryEntry,
  CallableResult,
  PaginatedResult,
  Timestamp,
} from './types.js';

// Validation helpers.
export {
  assertString,
  assertDocId,
  assertUrl,
  assertEnum,
  assertNumber,
  assertBoolean,
  assertArray,
  isCloudinaryOwnedUrl,
} from './validation.js';

// Security helpers + canonical RBAC + rate-limit constants.
export {
  ROLE_PERMISSIONS,
  RATE_WINDOWS,
  type RateWindow,
  type RateLimitState,
  type ReadRateLimitFn,
  type WriteRateLimitFn,
  type RequireAdminRoleFn,
  type IsCloudinaryOwnedUrlFn,
  type WriteAuditLogFn,
  type AuditLogInput,
  type AuditLogEntry as SecurityAuditLogEntry,
} from './security.js';

// Typed error classes + HttpsError mapper.
export {
  ExpectedError,
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  RateLimitError,
  InternalError,
  toHttpsError,
} from './errors.js';

// V50 P1-7: Soft delete utilities and types.
export {
  softDeleteUser,
  softDeleteProduct,
  schedulePermanentDeletion,
  type SoftDeletedUserFields,
  type SoftDeletedProductFields,
  type UserDeleteReason,
  type ProductDeleteReason,
  type DeletionMetadata,
} from './soft-delete.js';
