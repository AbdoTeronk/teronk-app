import { describe, test, expect } from 'vitest';
import { prepareStorageUpload, STORAGE_FOLDERS, StorageUploadError, extractStorageObjectPath } from '../../src/lib/storage-upload';
import { createMediaUrlValidator } from '../../src/lib/url-safety';
import { CLOUDINARY_URL_REGEX } from '../../src/lib/schemas/product.schema';

const MB = 1024 * 1024;
const N = 'abcdef12-3456-7890';
const img = (type = 'image/jpeg', size = MB) => ({ type, size });

describe('prepareStorageUpload — paths are always inside the caller\'s own folder', () => {
  test.each([
    ['productImage', 'teronk/products/u1/', img()],
    ['avatarImage', 'teronk/avatars/u1/', img('image/png')],
    ['receiptImage', 'teronk/promotion-receipts/u1/', img('image/webp')],
    ['verificationImage', 'teronk/verifications/u1/', img()],
    ['productVideo', 'teronk/products/u1/', { type: 'video/mp4', size: 10 * MB }],
  ] as const)('%s', (ctx, prefix, file) => {
    const r = prepareStorageUpload(file, ctx, 'u1', N);
    expect(r.path.startsWith(prefix)).toBe(true);
    expect(r.path).toContain(N);
    expect(r.contentType).toBe(file.type);
  });

  test('extension comes from the validated MIME type, never from the file name', () => {
    expect(prepareStorageUpload(img('image/png'), 'productImage', 'u1', N).path.endsWith('.png')).toBe(true);
  });
  test('folders match the contexts used by the callers', () => {
    expect(STORAGE_FOLDERS.productImage).toBe(STORAGE_FOLDERS.productVideo);
  });
});

describe('prepareStorageUpload — rejects anything the rules would reject', () => {
  const bad: Array<[string, Parameters<typeof prepareStorageUpload>]> = [
    ['SVG image', [img('image/svg+xml'), 'productImage', 'u1', N]],
    ['HTML disguised as image', [img('text/html'), 'productImage', 'u1', N]],
    ['image over 5MB', [img('image/jpeg', 5 * MB + 1), 'productImage', 'u1', N]],
    ['video over 50MB', [{ type: 'video/mp4', size: 50 * MB + 1 }, 'productVideo', 'u1', N]],
    ['video in an image context', [{ type: 'video/mp4', size: MB }, 'productImage', 'u1', N]],
    ['image in the video context', [img(), 'productVideo', 'u1', N]],
    ['GIF as sensitive document', [img('image/gif'), 'receiptImage', 'u1', N]],
    ['GIF as verification document', [img('image/gif'), 'verificationImage', 'u1', N]],
    ['empty file', [img('image/jpeg', 0), 'productImage', 'u1', N]],
    ['missing uid', [img(), 'productImage', '', N]],
    ['path-traversal uid', [img(), 'productImage', '../other', N]],
    ['uid with slash', [img(), 'productImage', 'a/b', N]],
    ['bad nonce', [img(), 'productImage', 'u1', '../x']],
  ];
  test.each(bad)('%s', (_l, args) => {
    expect(() => prepareStorageUpload(...args)).toThrow(StorageUploadError);
  });
});

describe('uploaded Storage URLs are accepted by the app, fakes are not', () => {
  const BUCKET = 'teronkabdo-org.firebasestorage.app';
  const v = createMediaUrlValidator({ cloudName: 'ollkxhc7', storageBucket: BUCKET });
  const real = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/teronk%2Fproducts%2Fu1%2F${N}.jpg?alt=media&token=1b2c3d4e-0000-1111-2222-333344445555`;
  test('real download URL passes both the runtime validator and the schema regex', () => {
    expect(v(real)).toBe(true);
    expect(CLOUDINARY_URL_REGEX.test(real)).toBe(true);
  });
  test('another project\'s bucket is rejected', () => {
    expect(v(real.replace(BUCKET, 'attacker.firebasestorage.app'))).toBe(false);
  });
  test('schema regex rejects other hosts / javascript:', () => {
    expect(CLOUDINARY_URL_REGEX.test('https://evil.io/v0/b/x/o/teronk%2Fa?alt=media')).toBe(false);
    expect(CLOUDINARY_URL_REGEX.test('javascript:alert(1)')).toBe(false);
    expect(CLOUDINARY_URL_REGEX.test('https://firebasestorage.googleapis.com.evil.io/v0/b/x/o/teronk%2Fa?alt=media')).toBe(false);
  });
});


describe('extractStorageObjectPath — safe Storage cleanup path extraction', () => {
  const BUCKET = 'teronkabdo-org.firebasestorage.app';
  test('extracts decoded teronk/ object path from valid Firebase Storage URL', () => {
    expect(
      extractStorageObjectPath(`https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/teronk%2Fproducts%2Fu1%2Fabc.jpg?alt=media&token=123`),
    ).toBe('teronk/products/u1/abc.jpg');
  });

  test('returns null for non-Firebase hosts, non-teronk paths, and traversal', () => {
    expect(extractStorageObjectPath('https://res.cloudinary.com/demo/image/upload/a.jpg')).toBeNull();
    expect(extractStorageObjectPath(`https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/other%2Fu1%2Fa.jpg`)).toBeNull();
    expect(extractStorageObjectPath(`https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/teronk%2F..%2Fsecret.jpg`)).toBeNull();
    expect(extractStorageObjectPath(null)).toBeNull();
  });
});
