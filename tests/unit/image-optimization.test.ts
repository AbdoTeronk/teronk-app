// ============================================================
//  Unit Tests: Cloudinary Image Optimization Helpers
//  functions covered: src/lib/image-optimization.ts
// ============================================================
//
//  This module is documented as PURE STRING OPERATIONS — no
//  Cloudinary SDK, no network, no async — so it's fully covered
//  by deterministic unit tests with no mocking required.
//
//  Added to close a real coverage gap found during the V54 audit:
//  this file previously had 0% statement coverage despite being
//  pure logic (unlike src/lib/firebase.ts, it does not need the
//  Firebase emulator and should not have been left untested).
// ============================================================

import { describe, expect, test } from 'vitest';
import {
  isCloudinaryUrl,
  optimizeCloudinaryUrl,
  getResponsiveImageUrl,
  getSrcSet,
  getBlurhashPlaceholder,
} from '../../src/lib/image-optimization';

const CLOUDINARY_URL = 'https://res.cloudinary.com/foo/image/upload/v123/photo.jpg';
const CLOUDINARY_URL_WITH_TRANSFORM =
  'https://res.cloudinary.com/foo/image/upload/c_thumb,w_50/v123/photo.jpg';

describe('isCloudinaryUrl', () => {
  test('recognizes a well-formed Cloudinary upload URL', () => {
    expect(isCloudinaryUrl(CLOUDINARY_URL)).toBe(true);
  });

  test('rejects a non-Cloudinary host', () => {
    expect(isCloudinaryUrl('https://images.unsplash.com/photo.jpg')).toBe(false);
  });

  test('rejects a Cloudinary host without the /image/upload/ marker', () => {
    expect(isCloudinaryUrl('https://res.cloudinary.com/foo/video/upload/v123/clip.mp4')).toBe(false);
  });

  test('rejects a data: URI', () => {
    expect(isCloudinaryUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(false);
  });

  test('rejects an empty string', () => {
    expect(isCloudinaryUrl('')).toBe(false);
  });

  test('rejects a malformed URL without throwing', () => {
    expect(isCloudinaryUrl('not a url at all')).toBe(false);
  });

  test('rejects non-string input without throwing', () => {
    // @ts-expect-error deliberately passing a non-string to test the runtime guard
    expect(isCloudinaryUrl(null)).toBe(false);
    // @ts-expect-error deliberately passing a non-string to test the runtime guard
    expect(isCloudinaryUrl(undefined)).toBe(false);
  });
});

describe('optimizeCloudinaryUrl', () => {
  test('inserts transforms right after the upload marker, in fixed param order', () => {
    const result = optimizeCloudinaryUrl(CLOUDINARY_URL, {
      crop: 'fill',
      width: 400,
      height: 300,
      quality: 'auto',
      format: 'auto',
    });
    expect(result).toBe(
      'https://res.cloudinary.com/foo/image/upload/c_fill,w_400,h_300,q_auto,f_auto/v123/photo.jpg',
    );
  });

  test('returns the URL unchanged when it is not a Cloudinary URL', () => {
    const external = 'https://images.unsplash.com/photo.jpg';
    expect(optimizeCloudinaryUrl(external, { width: 400 })).toBe(external);
  });

  test('returns the URL unchanged when options produce an empty transform string', () => {
    expect(optimizeCloudinaryUrl(CLOUDINARY_URL, {})).toBe(CLOUDINARY_URL);
  });

  test('prepends new transforms ahead of existing ones (new transform wins)', () => {
    const result = optimizeCloudinaryUrl(CLOUDINARY_URL_WITH_TRANSFORM, { width: 800 });
    expect(result).toBe(
      'https://res.cloudinary.com/foo/image/upload/w_800,c_thumb,w_50/v123/photo.jpg',
    );
  });

  test('supports numeric quality and dpr values', () => {
    const result = optimizeCloudinaryUrl(CLOUDINARY_URL, { quality: 80, dpr: 2 });
    expect(result).toContain('q_80');
    expect(result).toContain('dpr_2');
  });

  test('supports the blur transform', () => {
    const result = optimizeCloudinaryUrl(CLOUDINARY_URL, { blur: 1000 });
    expect(result).toContain('e_blur:1000');
  });

  test('supports the gravity transform', () => {
    const result = optimizeCloudinaryUrl(CLOUDINARY_URL, { gravity: 'face' });
    expect(result).toContain('g_face');
  });
});

describe('getResponsiveImageUrl', () => {
  test('generates mobile/tablet/desktop variants with the shared base options', () => {
    const variants = getResponsiveImageUrl(CLOUDINARY_URL, { mobile: 400, tablet: 800, desktop: 1600 });
    expect(variants.mobile).toContain('w_400');
    expect(variants.tablet).toContain('w_800');
    expect(variants.desktop).toContain('w_1600');
    for (const url of Object.values(variants)) {
      expect(url).toContain('c_fill');
      expect(url).toContain('q_auto');
      expect(url).toContain('f_auto');
      expect(url).toContain('dpr_auto');
    }
  });

  test('all three variants equal the original URL when it is not Cloudinary', () => {
    const external = 'https://images.unsplash.com/photo.jpg';
    const variants = getResponsiveImageUrl(external, { mobile: 400, tablet: 800, desktop: 1600 });
    expect(variants.mobile).toBe(external);
    expect(variants.tablet).toBe(external);
    expect(variants.desktop).toBe(external);
  });
});

describe('getSrcSet', () => {
  test('builds a comma-separated srcset string with width descriptors', () => {
    const result = getSrcSet(CLOUDINARY_URL, [400, 800, 1200]);
    const parts = result.split(', ');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toMatch(/w_400.*400w$/);
    expect(parts[1]).toMatch(/w_800.*800w$/);
    expect(parts[2]).toMatch(/w_1200.*1200w$/);
  });

  test('uses c_limit (never upscale-crops)', () => {
    const result = getSrcSet(CLOUDINARY_URL, [400]);
    expect(result).toContain('c_limit');
  });

  test('returns an empty string for a non-Cloudinary URL', () => {
    expect(getSrcSet('https://images.unsplash.com/photo.jpg', [400, 800])).toBe('');
  });

  test('returns an empty string for an empty widths array', () => {
    expect(getSrcSet(CLOUDINARY_URL, [])).toBe('');
  });
});

describe('getBlurhashPlaceholder', () => {
  test('generates a tiny, heavily blurred, low-quality variant', () => {
    const result = getBlurhashPlaceholder(CLOUDINARY_URL);
    expect(result).toContain('w_20');
    expect(result).toContain('q_auto:low');
    expect(result).toContain('e_blur:1000');
    expect(result).toContain('c_limit');
  });

  test('returns the original URL unchanged for a non-Cloudinary URL', () => {
    const external = 'https://images.unsplash.com/photo.jpg';
    expect(getBlurhashPlaceholder(external)).toBe(external);
  });
});
