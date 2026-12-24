import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateMigratedAsset,
  isSensitiveCloudinaryReference,
  isAssetLinkedToAnotherDocument,
} from '../../scripts/lib/cloudinary-migration-validation.mjs';

const imageAsset = { resource_type: 'image', public_id: 'teronk/verifications/user-1/id-card', format: 'jpg' };
const validImage = {
  type: 'authenticated', resource_type: 'image', public_id: imageAsset.public_id,
  secure_url: 'https://res.cloudinary.com/teronk/image/authenticated/v123/teronk/verifications/user-1/id-card.jpg',
};

test('accepts a confirmed authenticated image URL for the expected asset', () => {
  assert.doesNotThrow(() => validateMigratedAsset(imageAsset, validImage, 'teronk'));
});

test('rejects a rename response that does not confirm authenticated delivery', () => {
  assert.throws(() => validateMigratedAsset(imageAsset, { ...validImage, type: 'upload' }, 'teronk'));
});

test('rejects a URL from another Cloudinary cloud or delivery type', () => {
  assert.throws(() => validateMigratedAsset(imageAsset, {
    ...validImage, secure_url: validImage.secure_url.replace('/teronk/', '/other-cloud/'),
  }, 'teronk'));
  assert.throws(() => validateMigratedAsset(imageAsset, {
    ...validImage, secure_url: validImage.secure_url.replace('/authenticated/', '/upload/'),
  }, 'teronk'));
});

test('rejects a URL whose public ID differs from the asset being migrated', () => {
  assert.throws(() => validateMigratedAsset(imageAsset, {
    ...validImage, secure_url: validImage.secure_url.replace('id-card.jpg', 'other.jpg'),
  }, 'teronk'));
});

test('detects unmapped sensitive Cloudinary references after optional version segment', () => {
  assert.equal(isSensitiveCloudinaryReference('https://res.cloudinary.com/teronk/image/upload/v12/teronk/verifications/u1/id.jpg', 'verification'), true);
  assert.equal(isSensitiveCloudinaryReference('https://res.cloudinary.com/teronk/image/private/teronk/promotion-receipts/u1/receipt.jpg', 'promotion'), true);
  assert.equal(isSensitiveCloudinaryReference('https://res.cloudinary.com/teronk/image/upload/teronk/products/u1/p.jpg', 'verification'), false);
  assert.equal(isSensitiveCloudinaryReference('https://evil.example/teronk/verifications/u1/id.jpg', 'verification'), false);
});

test('does not allow one asset to be attached to different Firestore documents', () => {
  assert.equal(isAssetLinkedToAnotherDocument(null, 'doc-a'), false);
  assert.equal(isAssetLinkedToAnotherDocument({ linkedResourceId: 'doc-a' }, 'doc-a'), false);
  assert.equal(isAssetLinkedToAnotherDocument({ linkedResourceId: 'doc-a' }, 'doc-b'), true);
});
