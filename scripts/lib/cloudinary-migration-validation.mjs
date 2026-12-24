/** Pure validation helpers shared by the Cloudinary migration tooling. */
export function validateMigratedAsset(asset, migrated, cloudName) {
  if (!migrated || migrated.type !== 'authenticated' || migrated.resource_type !== asset.resource_type ||
      migrated.public_id !== asset.public_id || typeof migrated.secure_url !== 'string') {
    throw new Error('Cloudinary rename response did not confirm the expected authenticated asset');
  }
  let url;
  try { url = new URL(migrated.secure_url); } catch { throw new Error('Cloudinary returned an invalid secure URL'); }
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' || url.search || url.hash ||
      url.username || url.password || parts[0] !== cloudName || parts[1] !== asset.resource_type || parts[2] !== 'authenticated') {
    throw new Error('Cloudinary returned a URL outside the expected authenticated delivery path');
  }
  const pathId = parts.slice(3).filter((part) => !/^v\d+$/.test(part)).join('/');
  const expectedImagePath = `${asset.public_id}.${asset.format}`;
  const expectedRawPath = asset.public_id === pathId || `${asset.public_id}.${asset.format}` === pathId;
  if (asset.resource_type === 'image' ? pathId !== expectedImagePath : !expectedRawPath) {
    throw new Error('Cloudinary authenticated URL does not match the migrated public ID');
  }
}

export function isSensitiveCloudinaryReference(value, expectedKind) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' || url.search || url.hash || url.username || url.password) return false;
    const parts = url.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
    if (parts[1] !== 'image' && parts[1] !== 'raw') return false;
    if (!['upload', 'private', 'authenticated'].includes(parts[2])) return false;
    let content = parts.slice(3);
    if (/^v\d+$/.test(content[0] || '')) content = content.slice(1);
    const prefix = expectedKind === 'verification' ? 'teronk/verifications/' : 'teronk/promotion-receipts/';
    return content.join('/').startsWith(prefix);
  } catch {
    return false;
  }
}

export function isAssetLinkedToAnotherDocument(existingRecord, documentId) {
  return Boolean(existingRecord && existingRecord.linkedResourceId !== documentId);
}
