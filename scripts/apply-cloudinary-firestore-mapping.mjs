#!/usr/bin/env node
/**
 * Apply the exact URL map emitted by migrate-sensitive-cloudinary-assets.mjs
 * to Firestore. Dry-run by default. Requires Firebase Admin ADC and an explicit
 * project confirmation before any database write.
 *
 * Usage:
 *   node scripts/apply-cloudinary-firestore-mapping.mjs --report=./report.json --project=PROJECT_ID
 *   node scripts/apply-cloudinary-firestore-mapping.mjs --report=./report.json --project=PROJECT_ID --apply --confirm-project=PROJECT_ID
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { isSensitiveCloudinaryReference, isAssetLinkedToAnotherDocument } from './lib/cloudinary-migration-validation.mjs';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { initializeApp, applicationDefault, getApps } = require('firebase-admin/app');
const { getFirestore, FieldValue, FieldPath } = require('firebase-admin/firestore');
const arg = (name) => process.argv.find((v) => v.startsWith(`--${name}=`))?.slice(name.length + 3);
const reportPath = arg('report');
const projectId = arg('project');
const apply = process.argv.includes('--apply');
const confirmation = arg('confirm-project');

if (!reportPath || !projectId) {
  console.error('Required: --report=<Cloudinary migration JSON> --project=<Firebase project id>');
  process.exit(2);
}
if (apply && confirmation !== projectId) {
  console.error('Refusing Firestore writes: --confirm-project must exactly match --project.');
  process.exit(2);
}

const report = JSON.parse(await readFile(resolve(reportPath), 'utf8'));
if (report.mode !== 'apply') {
  console.error('The Cloudinary report must come from a completed --apply migration run.');
  process.exit(2);
}
const mapping = new Map();
for (const asset of report.assets || []) {
  if (asset.status !== 'migrated' && asset.status !== 'already_authenticated') continue;
  const oldUrl = asset.old_secure_url;
  const newUrl = asset.new_secure_url || (asset.status === 'already_authenticated' ? oldUrl : null);
  if (typeof oldUrl !== 'string' || typeof newUrl !== 'string') continue;
  const parsed = new URL(newUrl);
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com' || parts[2] !== 'authenticated') {
    console.error('A mapped URL is not an authenticated Cloudinary delivery URL; refusing.');
    process.exit(2);
  }
  mapping.set(oldUrl, {
    newUrl,
    publicId: asset.public_id,
    resourceType: asset.resource_type,
    folder: String(asset.public_id).split('/').slice(0, -1).join('/'),
    assetId: createHash('sha256').update(`${asset.resource_type}:${asset.public_id}`).digest('hex'),
  });
}
if (!mapping.size) {
  console.error('No successfully migrated or already-authenticated assets found in the report.');
  process.exit(2);
}

if (!getApps().length) initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();
const changes = [];
const assetRecords = new Map();
const missing = [];
const usedOldUrls = new Set();

async function scan(collectionName, fields, linkedResourceType) {
  let cursor = null;
  do {
    let query = db.collection(collectionName).orderBy(FieldPath.documentId()).limit(400);
    if (cursor) query = query.startAfter(cursor);
    const snap = await query.get();
    for (const doc of snap.docs) {
      const data = doc.data();
      const patch = {};
      for (const field of fields) {
        const oldUrl = data[field];
        const item = mapping.get(oldUrl);
        if (!item) {
          if (isSensitiveCloudinaryReference(oldUrl, linkedResourceType)) {
            missing.push({ collection: collectionName, documentId: doc.id, field, reason: 'sensitive_asset_missing_from_migration_report' });
          }
          continue;
        }
        const ownerId = linkedResourceType === 'verification' ? (data.userId || doc.id) : data.uid;
        if (typeof ownerId !== 'string' || !ownerId) {
          missing.push({ collection: collectionName, documentId: doc.id, field, reason: 'missing_owner' });
          continue;
        }
        const expectedFolder = linkedResourceType === 'verification'
          ? `teronk/verifications/${ownerId}` : `teronk/promotion-receipts/${ownerId}`;
        if (item.folder !== expectedFolder) {
          missing.push({ collection: collectionName, documentId: doc.id, field, reason: 'owner_folder_mismatch' });
          continue;
        }
        const previous = assetRecords.get(item.assetId);
        if (isAssetLinkedToAnotherDocument(previous, doc.id)) {
          missing.push({ collection: collectionName, documentId: doc.id, field, reason: 'asset_referenced_by_multiple_documents' });
          continue;
        }
        const targetField = field === 'receiptUrl' ? 'paymentProofUrl' : field;
        if (patch[targetField] && patch[targetField] !== item.newUrl) {
          missing.push({ collection: collectionName, documentId: doc.id, field, reason: 'multiple_proof_urls_need_manual_review' });
          continue;
        }
        patch[targetField] = item.newUrl;
        if (field === 'receiptUrl') patch.receiptUrl = null;
        usedOldUrls.add(oldUrl);
        assetRecords.set(item.assetId, {
          ownerId,
          url: item.newUrl,
          publicId: item.publicId,
          resourceType: item.resourceType,
          deliveryType: 'authenticated',
          folder: item.folder,
          linkedResourceId: doc.id,
          linkedResourceType,
          status: 'active',
          moderationStatus: 'not_scanned',
          migratedAt: FieldValue.serverTimestamp(),
        });
      }
      if (Object.keys(patch).length) changes.push({ ref: doc.ref, collection: collectionName, documentId: doc.id, patch });
    }
    cursor = snap.docs.length ? snap.docs[snap.docs.length - 1] : null;
    if (snap.size < 400) break;
  } while (cursor);
}


await scan('vendor_verifications', ['idImageUrl', 'idBackUrl', 'selfieUrl'], 'verification');
await scan('promotion_requests', ['paymentProofUrl', 'receiptUrl'], 'promotion');

const summary = {
  projectId,
  mode: apply ? 'apply' : 'dry-run',
  migratedAssetsInMap: mapping.size,
  unreferencedMigratedAssets: [...mapping.keys()].filter((url) => !usedOldUrls.has(url)).length,
  firestoreDocumentsToUpdate: changes.length,
  assetRegistryRecordsToCreateOrUpdate: assetRecords.size,
  unresolvedReferences: missing.length,
  missingOwnerReferences: missing.filter((item) => item.reason === 'missing_owner').length,
  unmappedSensitiveReferences: missing.filter((item) => item.reason === 'sensitive_asset_missing_from_migration_report').length,
  duplicateAssetReferences: missing.filter((item) => item.reason === 'asset_referenced_by_multiple_documents').length,
  updatedFields: changes.reduce((n, item) => n + Object.keys(item.patch).length, 0),
  generatedAt: new Date().toISOString(),
};
console.log(JSON.stringify(summary, null, 2));
if (missing.length) console.log(`Missing owner references: ${missing.length} (see summary output file).`);

if (apply) {
  const operations = [
    ...changes.map((item) => ({ type: 'update', ref: item.ref, data: item.patch })),
    ...[...assetRecords.entries()].map(([id, data]) => ({ type: 'set', ref: db.collection('assets').doc(id), data })),
  ];
  for (let i = 0; i < operations.length; i += 400) {
    const batch = db.batch();
    for (const op of operations.slice(i, i + 400)) {
      if (op.type === 'update') batch.update(op.ref, op.data);
      else batch.set(op.ref, op.data, { merge: true });
    }
    await batch.commit();
  }
  console.log('Firestore URL references and asset registry updated.');
} else {
  console.log('DRY-RUN: Firestore was not modified.');
}

const output = arg('output') || `firestore-cloudinary-map-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
await writeFile(resolve(output), JSON.stringify({ ...summary, missingReferences: missing }, null, 2) + '\n', { mode: 0o600 });
console.log(`Summary written: ${output}`);
