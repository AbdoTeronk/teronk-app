// Storage rules contract (file name kept for CI references). Requires the Storage
// emulator (`npm run test:rules` / `npm run test:storage-rules`).
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { initializeTestEnvironment, assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';
import { setDoc, doc } from 'firebase/firestore';
import { readFileSync } from 'node:fs';

let env: RulesTestEnvironment;
const jpeg = (n = 10) => new Uint8Array(n);
const meta = (contentType: string) => ({ contentType });

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'teronk-storage-rules-test',
    storage: { rules: readFileSync('storage.rules', 'utf8'), host: '127.0.0.1', port: 9199 },
    firestore: { rules: 'rules_version="2"; service cloud.firestore { match /{d=**} { allow read, write: if true; } }', host: '127.0.0.1', port: 8080 },
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users/admin1'), { role: 'admin' });
    await setDoc(doc(ctx.firestore(), 'users/u1'), { role: 'user' });
  });
});
afterAll(async () => { await env?.cleanup(); });

const user = (uid: string, verified = true, claims: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, { email_verified: verified, ...claims }).storage();
const adminMfa = () => user('admin1', true, { role: 'admin', mfaEnabled: true, firebase: { sign_in_second_factor: 'totp' } });
const adminNoMfa = () => user('admin1', true, { role: 'admin' });

describe('writes', () => {
  test('owner uploads a product image', async () => {
    await assertSucceeds(uploadBytes(ref(user('u1'), 'teronk/products/u1/a.jpg'), jpeg(), meta('image/jpeg')));
  });
  test('owner uploads a product video', async () => {
    await assertSucceeds(uploadBytes(ref(user('u1'), 'teronk/products/u1/v.mp4'), jpeg(), meta('video/mp4')));
  });
  test('anonymous is denied', async () => {
    await assertFails(uploadBytes(ref(env.unauthenticatedContext().storage(), 'teronk/products/u1/b.jpg'), jpeg(), meta('image/jpeg')));
  });
  test('unverified e-mail is denied', async () => {
    await assertFails(uploadBytes(ref(user('u1', false), 'teronk/products/u1/c.jpg'), jpeg(), meta('image/jpeg')));
  });
  test('uploading into ANOTHER user\'s folder is denied', async () => {
    await assertFails(uploadBytes(ref(user('u2'), 'teronk/products/u1/d.jpg'), jpeg(), meta('image/jpeg')));
  });
  test('SVG and HTML are denied', async () => {
    await assertFails(uploadBytes(ref(user('u1'), 'teronk/products/u1/e.svg'), jpeg(), meta('image/svg+xml')));
    await assertFails(uploadBytes(ref(user('u1'), 'teronk/products/u1/e.html'), jpeg(), meta('text/html')));
  });
  test('oversize image (>5MB) is denied', async () => {
    await assertFails(uploadBytes(ref(user('u1'), 'teronk/products/u1/big.jpg'), jpeg(5 * 1024 * 1024 + 1), meta('image/jpeg')));
  });
  test('GIF is denied for sensitive documents', async () => {
    await assertFails(uploadBytes(ref(user('u1'), 'teronk/verifications/u1/id.gif'), jpeg(), meta('image/gif')));
  });
  test('overwrite of an existing object is denied (create-only)', async () => {
    await assertSucceeds(uploadBytes(ref(user('u1'), 'teronk/avatars/u1/x.png'), jpeg(), meta('image/png')));
    await assertFails(uploadBytes(ref(user('u1'), 'teronk/avatars/u1/x.png'), jpeg(), meta('image/png')));
  });
  test('unknown paths are denied', async () => {
    await assertFails(uploadBytes(ref(user('u1'), 'other/u1/a.jpg'), jpeg(), meta('image/jpeg')));
    await assertFails(uploadBytes(ref(user('u1'), 'teronk/products/u1/sub/dir/a.jpg'), jpeg(), meta('image/jpeg')));
  });
});

describe('reads', () => {
  test('product images are public', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await uploadBytes(ref(c.storage(), 'teronk/products/u1/pub.jpg'), jpeg(), meta('image/jpeg')); });
    await assertSucceeds(getBytes(ref(env.unauthenticatedContext().storage(), 'teronk/products/u1/pub.jpg')));
  });
  test('private receipts: owner and admin+MFA only', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await uploadBytes(ref(c.storage(), 'teronk/promotion-receipts/u1/r.jpg'), jpeg(), meta('image/jpeg')); });
    await assertSucceeds(getBytes(ref(user('u1'), 'teronk/promotion-receipts/u1/r.jpg')));
    await assertSucceeds(getBytes(ref(adminMfa(), 'teronk/promotion-receipts/u1/r.jpg')));
    await assertFails(getBytes(ref(adminNoMfa(), 'teronk/promotion-receipts/u1/r.jpg')));
    await assertFails(getBytes(ref(user('u2'), 'teronk/promotion-receipts/u1/r.jpg')));
    await assertFails(getBytes(ref(env.unauthenticatedContext().storage(), 'teronk/promotion-receipts/u1/r.jpg')));
  });
  test('verification documents: stranger denied', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await uploadBytes(ref(c.storage(), 'teronk/verifications/u1/id.jpg'), jpeg(), meta('image/jpeg')); });
    await assertFails(getBytes(ref(user('u2'), 'teronk/verifications/u1/id.jpg')));
  });
});

describe('delete', () => {
  test('owner can delete, stranger cannot', async () => {
    await env.withSecurityRulesDisabled(async (c) => { await uploadBytes(ref(c.storage(), 'teronk/products/u1/del.jpg'), jpeg(), meta('image/jpeg')); });
    await assertFails(deleteObject(ref(user('u2'), 'teronk/products/u1/del.jpg')));
    await assertSucceeds(deleteObject(ref(user('u1'), 'teronk/products/u1/del.jpg')));
  });
});
