#!/usr/bin/env node
/**
 * TERONK sensitive Cloudinary asset inventory/migration.
 * Default: read-only inventory. Mutation requires --apply AND an exact
 * --confirm-cloud=<cloud-name>. Never put credentials in command arguments.
 *
 * Required environment:
 *   CLOUDINARY_CLOUD_NAME
 *   CLOUDINARY_API_KEY
 *   CLOUDINARY_API_SECRET
 *
 * The script migrates only public_id prefixes explicitly listed below and
 * changes delivery type to `authenticated` with CDN invalidation.
 * It writes a local mapping report; it does NOT rewrite Firestore documents.
 * Deploy/test the private-read UI first; update Firestore references after this conversion.
 */
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { validateMigratedAsset } from './lib/cloudinary-migration-validation.mjs';

const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
const key = process.env.CLOUDINARY_API_KEY?.trim();
const secret = process.env.CLOUDINARY_API_SECRET?.trim();
const apply = process.argv.includes('--apply');
const confirmation = process.argv.find((arg) => arg.startsWith('--confirm-cloud='))?.slice('--confirm-cloud='.length);
const output = process.argv.find((arg) => arg.startsWith('--output='))?.slice('--output='.length)
  || `cloudinary-sensitive-migration-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
const prefixes = ['teronk/verifications/', 'teronk/promotion-receipts/'];
const resourceTypes = ['image', 'raw'];
const deliveryTypes = ['upload', 'private', 'authenticated'];

if (!cloud || !key || !secret) {
  console.error('Missing CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, or CLOUDINARY_API_SECRET.');
  process.exit(2);
}
if (apply && confirmation !== cloud) {
  console.error('Refusing mutation: pass --apply and --confirm-cloud=<exact CLOUDINARY_CLOUD_NAME>.');
  process.exit(2);
}

const auth = `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`;
const apiRoot = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}`;

function sign(params) {
  const canonical = Object.keys(params).sort().map((name) => `${name}=${params[name]}`).join('&');
  return createHash('sha1').update(`${canonical}${secret}`).digest('hex');
}

async function requestJson(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { Authorization: auth, ...(init.headers || {}) },
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Cloudinary API HTTP ${response.status}`);
  return body;
}

async function listPrefix(resourceType, deliveryType, prefix) {
  const found = [];
  let cursor;
  do {
    const url = new URL(`${apiRoot}/resources/${resourceType}/${deliveryType}`);
    url.searchParams.set('prefix', prefix);
    url.searchParams.set('max_results', '500');
    if (cursor) url.searchParams.set('next_cursor', cursor);
    const page = await requestJson(url);
    for (const item of page.resources || []) found.push({ ...item, resource_type: resourceType, type: item.type || deliveryType });
    cursor = page.next_cursor;
  } while (cursor);
  return found;
}

async function convertToAuthenticated(asset) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const params = {
    from_public_id: asset.public_id,
    to_public_id: asset.public_id,
    type: asset.type || 'upload',
    to_type: 'authenticated',
    invalidate: 'true',
    timestamp,
  };
  const signature = sign(params);
  const body = new URLSearchParams({ ...params, api_key: key, signature });
  const endpoint = `${apiRoot}/${asset.resource_type}/rename`;
  return requestJson(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
}

const assets = [];
for (const resourceType of resourceTypes) {
  for (const deliveryType of deliveryTypes) {
    for (const prefix of prefixes) {
      const pageAssets = await listPrefix(resourceType, deliveryType, prefix);
      assets.push(...pageAssets.map((asset) => ({ ...asset, sensitive_prefix: prefix })));
    }
  }
}

const results = [];
for (const asset of assets) {
  const entry = {
    asset_id: asset.asset_id,
    public_id: asset.public_id,
    resource_type: asset.resource_type,
    current_delivery_type: asset.type,
    bytes: asset.bytes,
    format: asset.format,
    old_secure_url: asset.secure_url,
    sensitive_prefix: asset.sensitive_prefix,
    status: asset.type === 'authenticated' ? 'already_authenticated' : 'inventory_only',
  };
  if (apply && asset.type !== 'authenticated') {
    try {
      const migrated = await convertToAuthenticated(asset);
      validateMigratedAsset(asset, migrated, cloud);
      entry.status = 'migrated';
      entry.new_secure_url = migrated.secure_url;
      entry.new_delivery_type = migrated.type;
      entry.version = migrated.version || null;
    } catch (error) {
      entry.status = 'failed';
      entry.error = error instanceof Error ? error.message : 'Unknown migration error';
    }
  }
  results.push(entry);
  console.log(`${entry.status}: ${asset.resource_type}/${asset.public_id}`);
}

const report = {
  generated_at: new Date().toISOString(),
  cloud_name: cloud,
  mode: apply ? 'apply' : 'dry-run',
  scanned: results.length,
  migrated: results.filter((x) => x.status === 'migrated').length,
  already_authenticated: results.filter((x) => x.status === 'already_authenticated').length,
  failed: results.filter((x) => x.status === 'failed').length,
  assets: results,
};
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
console.log(`\nReport written: ${output}`);
console.log(`Scanned ${report.scanned}; migrated ${report.migrated}; already authenticated ${report.already_authenticated}; failed ${report.failed}.`);
if (!apply) console.log('READ-ONLY: no Cloudinary asset was changed.');
if (apply && report.failed) process.exitCode = 1;
