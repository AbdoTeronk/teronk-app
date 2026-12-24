import { describe, test, expect } from 'vitest';
import { createMediaUrlValidator } from '../../src/lib/url-safety';

// The validator is built from an explicit policy, so these tests do not depend on
// (and cannot be broken by) a developer's real .env / .env.local.
const CLOUD = 'ollkxhc7';
const BUCKET = 'teronkabdo-org.firebasestorage.app';
const pinned = createMediaUrlValidator({ cloudName: CLOUD, storageBucket: BUCKET });

describe('createMediaUrlValidator — valid URLs of THIS app are accepted', () => {
  test.each([
    `https://res.cloudinary.com/${CLOUD}/image/upload/v1700000000/products/abc.jpg`,
    `https://res.cloudinary.com/${CLOUD}/image/upload/f_auto,q_auto,w_800/v1/products/abc.webp`,
    `https://res.cloudinary.com/${CLOUD}/video/upload/v1/products/clip.mp4`,
    `https://res.cloudinary.com/${CLOUD}/image/authenticated/s--sig--/v1/doc.jpg`,
    `https://RES.CLOUDINARY.COM/${CLOUD}/image/upload/a.jpg`,
    `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/x.jpg?alt=media`,
    'https://lh3.googleusercontent.com/a/avatar=s96-c',
  ])('accepts %s', (u) => expect(pinned(u)).toBe(true));
});

describe('createMediaUrlValidator — fake / dangerous URLs are rejected', () => {
  test.each([
    ['other customer\'s cloud', 'https://res.cloudinary.com/attacker/image/upload/a.jpg'],
    ['prefix look-alike cloud', `https://res.cloudinary.com/${CLOUD}-evil/image/upload/a.jpg`],
    ['cloud only as a later path segment', `https://res.cloudinary.com/attacker/${CLOUD}/a.jpg`],
    ['cloud case differs', `https://res.cloudinary.com/${CLOUD.toUpperCase()}/a.jpg`],
    ['dot-segment traversal into another cloud', `https://res.cloudinary.com/${CLOUD}/../attacker/a.jpg`],
    ['encoded traversal into another cloud', `https://res.cloudinary.com/${CLOUD}/%2e%2e/attacker/a.jpg`],
    ['host suffix trick', `https://res.cloudinary.com.evil.io/${CLOUD}/a.jpg`],
    ['host prefix trick', `https://evilres.cloudinary.com/${CLOUD}/a.jpg`],
    ['userinfo trick', `https://res.cloudinary.com@evil.io/${CLOUD}/a.jpg`],
    ['userinfo with real host', `https://user:pw@res.cloudinary.com/${CLOUD}/a.jpg`],
    ['non-default port', `https://res.cloudinary.com:8443/${CLOUD}/a.jpg`],
    ['plain http', `http://res.cloudinary.com/${CLOUD}/a.jpg`],
    ['protocol-relative', `//res.cloudinary.com/${CLOUD}/a.jpg`],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['vbscript:', 'vbscript:msgbox(1)'],
    ['backslash host confusion', `https://evil.io\\@res.cloudinary.com/${CLOUD}/a.jpg`],
    ['newline injection', `https://res.cloudinary.com/${CLOUD}/a.jpg\nhttps://evil.io`],
    ['other Storage bucket', 'https://firebasestorage.googleapis.com/v0/b/someone-else/o/x.jpg'],
    ['bucket prefix look-alike', `https://firebasestorage.googleapis.com/v0/b/${BUCKET}-evil/o/x.jpg`],
    ['unknown host', `https://evil.example.com/${CLOUD}/a.jpg`],
    ['empty', ''],
    ['too long', `https://res.cloudinary.com/${CLOUD}/${'a'.repeat(2100)}`],
  ])('rejects %s', (_label, u) => expect(pinned(u)).toBe(false));

  test.each([null, undefined, 42, {}, [], true])('rejects non-string %j', (v) => {
    expect(pinned(v)).toBe(false);
  });
});

describe('createMediaUrlValidator — policy edge cases', () => {
  test('without a cloud name it falls back to the host-only check', () => {
    const open = createMediaUrlValidator({});
    expect(open('https://res.cloudinary.com/any-cloud/image/upload/a.jpg')).toBe(true);
    expect(open('https://res.cloudinary.com.evil.io/any/a.jpg')).toBe(false);
  });

  test('a malformed cloud name in config is ignored, never turned into a wildcard', () => {
    const v = createMediaUrlValidator({ cloudName: '../*' });
    expect(v('https://res.cloudinary.com/anything/a.jpg')).toBe(true); // host-only, not a pin on "../*"
    expect(v('https://evil.io/anything/a.jpg')).toBe(false);
  });

  test('whitespace around the configured cloud name is trimmed', () => {
    const v = createMediaUrlValidator({ cloudName: `  ${CLOUD}\n` });
    expect(v(`https://res.cloudinary.com/${CLOUD}/a.jpg`)).toBe(true);
    expect(v('https://res.cloudinary.com/attacker/a.jpg')).toBe(false);
  });
});
