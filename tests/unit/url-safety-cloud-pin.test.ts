import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

// isSafeMediaUrl reads VITE_CLOUDINARY_CLOUD_NAME once at module load, so each
// case stubs the env and re-imports a fresh copy of the module.
async function load(cloudName: string | undefined) {
  vi.resetModules();
  vi.stubEnv('VITE_CLOUDINARY_CLOUD_NAME', cloudName ?? '');
  return import('../../src/lib/url-safety');
}

describe('isSafeMediaUrl — Cloudinary cloud-name pinning', () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => vi.unstubAllEnvs());

  test('accepts media from this app\'s own cloud', async () => {
    const { isSafeMediaUrl } = await load('teronk-prod');
    expect(isSafeMediaUrl('https://res.cloudinary.com/teronk-prod/image/upload/v1/a.jpg')).toBe(true);
  });

  test('rejects media hosted in someone else\'s Cloudinary cloud', async () => {
    const { isSafeMediaUrl } = await load('teronk-prod');
    expect(isSafeMediaUrl('https://res.cloudinary.com/attacker-cloud/image/upload/v1/a.jpg')).toBe(false);
  });

  test('rejects a cloud name that only shares a prefix', async () => {
    const { isSafeMediaUrl } = await load('teronk-prod');
    expect(isSafeMediaUrl('https://res.cloudinary.com/teronk-prod-evil/image/upload/a.jpg')).toBe(false);
  });

  test('without a configured cloud name it keeps the host-only check', async () => {
    const { isSafeMediaUrl } = await load(undefined);
    expect(isSafeMediaUrl('https://res.cloudinary.com/any-cloud/image/upload/a.jpg')).toBe(true);
  });

  test('still blocks non-https and non-allowlisted hosts', async () => {
    const { isSafeMediaUrl } = await load('teronk-prod');
    expect(isSafeMediaUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeMediaUrl('http://res.cloudinary.com/teronk-prod/a.jpg')).toBe(false);
    expect(isSafeMediaUrl('https://evil.example.com/teronk-prod/a.jpg')).toBe(false);
  });
});
