import { describe, test, expect } from 'vitest';
import { isSparkSensitiveStorageUrl } from '../../src/components/SensitiveAssetPreview';

const BUCKET = 'teronk-test.firebasestorage.app';
const BASE = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o`;

describe('isSparkSensitiveStorageUrl', () => {
  test('accepts valid Firebase Storage URLs in the matching private folder', () => {
    expect(
      isSparkSensitiveStorageUrl(
        `${BASE}/teronk%2Fverifications%2Fu1%2Fabc-123.jpg?alt=media&token=1111-2222`,
        'verification',
      ),
    ).toBe(true);
    expect(
      isSparkSensitiveStorageUrl(
        `${BASE}/teronk%2Fpromotion-receipts%2Fu1%2Frec-456.png?alt=media&token=3333-4444`,
        'promotion',
      ),
    ).toBe(true);
  });

  test('rejects mismatched folder kinds (e.g., product image or receipt in verification)', () => {
    expect(
      isSparkSensitiveStorageUrl(
        `${BASE}/teronk%2Fproducts%2Fu1%2Fimg.jpg?alt=media&token=1111`,
        'verification',
      ),
    ).toBe(false);
    expect(
      isSparkSensitiveStorageUrl(
        `${BASE}/teronk%2Fpromotion-receipts%2Fu1%2Fr.jpg?alt=media&token=1111`,
        'verification',
      ),
    ).toBe(false);
    expect(
      isSparkSensitiveStorageUrl(
        `${BASE}/teronk%2Fverifications%2Fu1%2Fid.jpg?alt=media&token=1111`,
        'promotion',
      ),
    ).toBe(false);
  });

  test('rejects non-Firebase hosts, javascript:, http:, and path traversal', () => {
    expect(isSparkSensitiveStorageUrl('javascript:alert(1)', 'promotion')).toBe(false);
    expect(isSparkSensitiveStorageUrl('https://res.cloudinary.com/demo/image/upload/sample.jpg', 'verification')).toBe(false);
    expect(isSparkSensitiveStorageUrl(`http://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/teronk%2Fverifications%2Fu1%2Fa.jpg`, 'verification')).toBe(false);
    expect(isSparkSensitiveStorageUrl(`${BASE}/teronk%2Fverifications%2Fu1%2Fsub%2Fa.jpg`, 'verification')).toBe(false);
    expect(isSparkSensitiveStorageUrl(undefined, 'promotion')).toBe(false);
  });
});
