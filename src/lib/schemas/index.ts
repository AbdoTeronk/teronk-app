// ============================================================
//  V21 Phase 33 — Barrel export for src/lib/schemas/
// ============================================================
//
//  Single import surface so a React form can do:
//
//    import {
//      CreateProductSchema,
//      type CreateProductInput,
//      CreateCommentSchema,
//      CreateReportSchema,
//      ...
//    } from '@/lib/schemas';
//
//  The schemas are pure-TypeScript Zod objects — no Firebase, no React,
//  no DOM dependencies. They can be imported by:
//    - React form components (via react-hook-form + zodResolver).
//    - Vitest unit tests.
//    - Cloud Functions (once V21-BACKEND adopts them as a defense-in-
//      depth layer beneath the inline checks).
//
//  Each schema file exports both the Zod schema (XSchema) and the
//  inferred TypeScript type (type X = z.infer<typeof XSchema>).
// ============================================================

export {
  CreateProductSchema,
  type CreateProductInput,
  PRODUCT_CATEGORY_ENUM,
  PHONE_REGEX,
  DOC_ID_REGEX,
  CLOUDINARY_URL_REGEX,
} from './product.schema';

export {
  CreateCommentSchema,
  type CreateCommentInput,
} from './comment.schema';

export {
  CreateReportSchema,
  type CreateReportInput,
  REPORT_REASON_ENUM,
} from './report.schema';

export {
  SubmitVerificationSchema,
  type SubmitVerificationInput,
} from './verification.schema';

export {
  SubmitPromotionSchema,
  type SubmitPromotionInput,
  PROMOTION_PACKAGE_ENUM,
  PAYMENT_METHOD_ENUM,
} from './promotion.schema';

export {
  CreateProductReviewSchema,
  type CreateProductReviewInput,
  CreateVendorReviewSchema,
  type CreateVendorReviewInput,
} from './review.schema';

export {
  DeleteMyAccountSchema,
  type DeleteMyAccountInput,
  ExportMyDataSchema,
  type ExportMyDataInput,
} from './auth.schema';

export {
  ReviewProductModerationSchema,
  type ReviewProductModerationInput,
  RefreshRiskScoreSchema,
  type RefreshRiskScoreInput,
  MODERATION_DECISION_ENUM,
} from './admin.schema';
