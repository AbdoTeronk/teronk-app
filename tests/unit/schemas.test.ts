// Real unit tests for src/lib/schemas/* — these were at 0% coverage.
// Each schema is the client-side pre-flight validation gate mirroring
// server-side callable checks (see JSDoc in each schema file). We test
// both the accept path (valid input) and the reject path (each
// constraint that should cause a validation failure), since a schema
// with an untested reject path is a schema that silently regresses.

import { describe, it, expect } from 'vitest';
import {
  DeleteMyAccountSchema,
  ExportMyDataSchema,
} from '../../src/lib/schemas/auth.schema';
import {
  CreateProductSchema,
  PHONE_REGEX,
  DOC_ID_REGEX,
  CLOUDINARY_URL_REGEX,
} from '../../src/lib/schemas/product.schema';
import { CreateCommentSchema } from '../../src/lib/schemas/comment.schema';
import { CreateReportSchema } from '../../src/lib/schemas/report.schema';
import {
  CreateProductReviewSchema,
  CreateVendorReviewSchema,
} from '../../src/lib/schemas/review.schema';
import { SubmitPromotionSchema } from '../../src/lib/schemas/promotion.schema';
import { SubmitVerificationSchema } from '../../src/lib/schemas/verification.schema';
import {
  ReviewProductModerationSchema,
  RefreshRiskScoreSchema,
} from '../../src/lib/schemas/admin.schema';

const VALID_IMG = 'https://res.cloudinary.com/teronk/image/upload/v1/foo.jpg';

describe('auth.schema', () => {
  it('accepts the literal DELETE confirmation', () => {
    expect(DeleteMyAccountSchema.safeParse({ confirm: 'DELETE' }).success).toBe(true);
  });
  it('rejects anything other than the literal DELETE', () => {
    expect(DeleteMyAccountSchema.safeParse({ confirm: 'delete' }).success).toBe(false);
    expect(DeleteMyAccountSchema.safeParse({ confirm: 'YES' }).success).toBe(false);
    expect(DeleteMyAccountSchema.safeParse({}).success).toBe(false);
  });
  it('exportMyData takes no fields and rejects extras (strict)', () => {
    expect(ExportMyDataSchema.safeParse({}).success).toBe(true);
    expect(ExportMyDataSchema.safeParse({ extra: 1 }).success).toBe(false);
  });
});

describe('product.schema primitives', () => {
  it('PHONE_REGEX accepts E.164-ish numbers', () => {
    expect(PHONE_REGEX.test('+201001234567')).toBe(true);
    expect(PHONE_REGEX.test('01001234567')).toBe(true);
  });
  it('PHONE_REGEX rejects letters and too-short input', () => {
    expect(PHONE_REGEX.test('abc123')).toBe(false);
    expect(PHONE_REGEX.test('123')).toBe(false);
  });
  it('DOC_ID_REGEX rejects path traversal and slashes', () => {
    expect(DOC_ID_REGEX.test('abc123_-XY')).toBe(true);
    expect(DOC_ID_REGEX.test('../../etc/passwd')).toBe(false);
    expect(DOC_ID_REGEX.test('a/b')).toBe(false);
    expect(DOC_ID_REGEX.test('a.b')).toBe(false);
  });
  it('CLOUDINARY_URL_REGEX only accepts the canonical https host+path', () => {
    expect(CLOUDINARY_URL_REGEX.test(VALID_IMG)).toBe(true);
    expect(CLOUDINARY_URL_REGEX.test('http://res.cloudinary.com/x/image/upload/y')).toBe(false);
    expect(CLOUDINARY_URL_REGEX.test('https://evil.com/image/upload/y')).toBe(false);
    expect(CLOUDINARY_URL_REGEX.test('https://res.cloudinary.com/x/raw/upload/y')).toBe(false);
  });
});

describe('CreateProductSchema', () => {
  const base = {
    title: 'Fresh Tomatoes',
    description: 'Organically grown tomatoes from the delta.',
    category: 'vegetables' as const,
    unit: 'kg',
    location: 'Cairo',
    farmerName: 'Ahmed',
    phone: '+201001234567',
    images: [VALID_IMG],
  };
  it('accepts a well-formed product', () => {
    const r = CreateProductSchema.safeParse(base);
    expect(r.success).toBe(true);
  });
  it('rejects an unknown category (closed enum — defense in depth)', () => {
    expect(CreateProductSchema.safeParse({ ...base, category: 'electronics' }).success).toBe(false);
  });
  it('rejects a title below the minimum length', () => {
    expect(CreateProductSchema.safeParse({ ...base, title: 'ab' }).success).toBe(false);
  });
  it('rejects a description below the minimum length', () => {
    expect(CreateProductSchema.safeParse({ ...base, description: 'short' }).success).toBe(false);
  });
  it('rejects a negative price', () => {
    expect(CreateProductSchema.safeParse({ ...base, price: -5 }).success).toBe(false);
  });
  it('rejects a non-Cloudinary image URL (defense against arbitrary image injection)', () => {
    expect(
      CreateProductSchema.safeParse({ ...base, images: ['https://evil.com/x.jpg'] }).success,
    ).toBe(false);
  });
  it('rejects more than 10 images', () => {
    const images = Array.from({ length: 11 }, () => VALID_IMG);
    expect(CreateProductSchema.safeParse({ ...base, images }).success).toBe(false);
  });
  it('rejects an invalid phone number', () => {
    expect(CreateProductSchema.safeParse({ ...base, phone: 'not-a-phone' }).success).toBe(false);
  });
  it('defaults images to an empty array when omitted', () => {
    const { images, ...withoutImages } = base;
    const r = CreateProductSchema.safeParse(withoutImages);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.images).toEqual([]);
  });
});

describe('CreateCommentSchema', () => {
  it('accepts a valid comment', () => {
    expect(CreateCommentSchema.safeParse({ productId: 'abc123', text: 'Nice product' }).success).toBe(true);
  });
  it('rejects an empty comment', () => {
    expect(CreateCommentSchema.safeParse({ productId: 'abc123', text: '' }).success).toBe(false);
  });
  it('rejects text over 500 chars', () => {
    expect(CreateCommentSchema.safeParse({ productId: 'abc123', text: 'x'.repeat(501) }).success).toBe(false);
  });
  it('rejects a productId with path traversal', () => {
    expect(CreateCommentSchema.safeParse({ productId: '../admin', text: 'x' }).success).toBe(false);
  });
});

describe('CreateReportSchema', () => {
  it('accepts a valid report reason', () => {
    expect(CreateReportSchema.safeParse({ productId: 'abc123', reason: 'spam' }).success).toBe(true);
  });
  it('rejects a reason outside the closed enum (prevents free-text injection)', () => {
    expect(CreateReportSchema.safeParse({ productId: 'abc123', reason: 'i hate this' }).success).toBe(false);
  });
  it('rejects details over 1000 chars', () => {
    expect(
      CreateReportSchema.safeParse({ productId: 'abc123', reason: 'spam', details: 'x'.repeat(1001) }).success,
    ).toBe(false);
  });
});

describe('review schemas', () => {
  it('CreateProductReviewSchema accepts rating 1-5 integers only', () => {
    const base = { productId: 'p1', verifiedTransactionId: 't1', rating: 5, text: 'Great seller, fast!' };
    expect(CreateProductReviewSchema.safeParse(base).success).toBe(true);
    expect(CreateProductReviewSchema.safeParse({ ...base, rating: 6 }).success).toBe(false);
    expect(CreateProductReviewSchema.safeParse({ ...base, rating: 0 }).success).toBe(false);
    expect(CreateProductReviewSchema.safeParse({ ...base, rating: 3.5 }).success).toBe(false);
  });
  it('CreateProductReviewSchema enforces a 10-char minimum review text (anti-spam)', () => {
    const base = { productId: 'p1', verifiedTransactionId: 't1', rating: 5, text: 'short' };
    expect(CreateProductReviewSchema.safeParse(base).success).toBe(false);
  });
  it('CreateVendorReviewSchema accepts a 1-char review (looser than product review)', () => {
    expect(CreateVendorReviewSchema.safeParse({ vendorId: 'v1', rating: 4, text: 'ok' }).success).toBe(true);
  });
});

describe('SubmitPromotionSchema', () => {
  const base = {
    productId: 'p1',
    packageId: 'basic' as const,
    paymentMethod: 'vodafone' as const,
    transactionId: 'TX1234',
    receiptUrl: VALID_IMG,
  };
  it('accepts a valid promotion submission', () => {
    expect(SubmitPromotionSchema.safeParse(base).success).toBe(true);
  });
  it('rejects an unpublished package id (closed catalog enum)', () => {
    expect(SubmitPromotionSchema.safeParse({ ...base, packageId: 'ultra_mega' }).success).toBe(false);
  });
  it('rejects a payment method outside the closed enum', () => {
    expect(SubmitPromotionSchema.safeParse({ ...base, paymentMethod: 'cash' }).success).toBe(false);
  });
  it('rejects a too-short transactionId', () => {
    expect(SubmitPromotionSchema.safeParse({ ...base, transactionId: 'ab' }).success).toBe(false);
  });
});

describe('SubmitVerificationSchema', () => {
  it('accepts required selfie+idFront with idBack optional', () => {
    expect(
      SubmitVerificationSchema.safeParse({ selfieUrl: VALID_IMG, idFrontUrl: VALID_IMG }).success,
    ).toBe(true);
  });
  it('rejects a missing required selfieUrl', () => {
    expect(SubmitVerificationSchema.safeParse({ idFrontUrl: VALID_IMG }).success).toBe(false);
  });
  it('rejects a non-Cloudinary idBackUrl', () => {
    expect(
      SubmitVerificationSchema.safeParse({
        selfieUrl: VALID_IMG,
        idFrontUrl: VALID_IMG,
        idBackUrl: 'https://evil.com/x.jpg',
      }).success,
    ).toBe(false);
  });
});

describe('admin schemas', () => {
  it('ReviewProductModerationSchema only accepts approve/reject', () => {
    expect(ReviewProductModerationSchema.safeParse({ productId: 'p1', decision: 'approve' }).success).toBe(true);
    expect(ReviewProductModerationSchema.safeParse({ productId: 'p1', decision: 'delete' }).success).toBe(false);
  });
  it('RefreshRiskScoreSchema allows an omitted targetUid (bulk path)', () => {
    expect(RefreshRiskScoreSchema.safeParse({}).success).toBe(true);
  });
  it('RefreshRiskScoreSchema rejects a malformed targetUid', () => {
    expect(RefreshRiskScoreSchema.safeParse({ targetUid: '../../x' }).success).toBe(false);
  });
});
