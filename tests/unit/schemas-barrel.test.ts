// Closes a real coverage gap: src/lib/schemas/index.ts is a pure
// barrel re-export (no logic of its own) but sat at 0% because every
// other test imports each schema file directly instead of through the
// barrel. Importing through the barrel here exercises those re-export
// statements and confirms the public import surface documented in the
// file's own header comment actually works end-to-end.

import { describe, it, expect } from 'vitest';
import {
  CreateProductSchema,
  PRODUCT_CATEGORY_ENUM,
  PHONE_REGEX,
  DOC_ID_REGEX,
  CLOUDINARY_URL_REGEX,
  CreateCommentSchema,
  CreateReportSchema,
  REPORT_REASON_ENUM,
  SubmitVerificationSchema,
  SubmitPromotionSchema,
  PROMOTION_PACKAGE_ENUM,
  PAYMENT_METHOD_ENUM,
  CreateProductReviewSchema,
  CreateVendorReviewSchema,
  DeleteMyAccountSchema,
  ExportMyDataSchema,
  ReviewProductModerationSchema,
  RefreshRiskScoreSchema,
  MODERATION_DECISION_ENUM,
} from '../../src/lib/schemas';

describe('schemas barrel (src/lib/schemas/index.ts)', () => {
  it('re-exports every schema as a usable Zod schema', () => {
    const schemas = [
      CreateProductSchema,
      CreateCommentSchema,
      CreateReportSchema,
      SubmitVerificationSchema,
      SubmitPromotionSchema,
      CreateProductReviewSchema,
      CreateVendorReviewSchema,
      DeleteMyAccountSchema,
      ExportMyDataSchema,
      ReviewProductModerationSchema,
      RefreshRiskScoreSchema,
    ];
    for (const schema of schemas) {
      expect(schema).toBeDefined();
      expect(typeof schema.safeParse).toBe('function');
    }
  });

  it('re-exports the enum/regex constants with their expected shape', () => {
    expect(Array.isArray(PRODUCT_CATEGORY_ENUM.options)).toBe(true);
    expect(Array.isArray(REPORT_REASON_ENUM.options)).toBe(true);
    expect(Array.isArray(PROMOTION_PACKAGE_ENUM.options)).toBe(true);
    expect(Array.isArray(PAYMENT_METHOD_ENUM.options)).toBe(true);
    expect(Array.isArray(MODERATION_DECISION_ENUM.options)).toBe(true);
    expect(PHONE_REGEX).toBeInstanceOf(RegExp);
    expect(DOC_ID_REGEX).toBeInstanceOf(RegExp);
    expect(CLOUDINARY_URL_REGEX).toBeInstanceOf(RegExp);
  });
});
