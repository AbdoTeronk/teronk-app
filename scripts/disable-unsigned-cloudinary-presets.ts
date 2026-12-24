/**
 * Disable all legacy unsigned Cloudinary upload presets (V20.1 P0).
 *
 * V20 moved ALL uploads to signed policies bound to a server-enforced
 * asset policy (allowed_formats, max_file_size, EXIF strip, unique_filename,
 * overwrite:false, manual moderation for ID/payment docs). Any remaining
 * UNSIGNED preset is a bypass — an attacker who knows the preset name
 * (it's in the client bundle / network tab) can upload directly to
 * Cloudinary without the signature, sidestepping every policy field.
 *
 * This script:
 *   1. Lists every upload preset in the Cloudinary account via the Admin API.
 *   2. For each UNSIGNED preset, sets `unsigned: false` (which effectively
 *      disables it — the client can no longer use it for unsigned uploads).
 *   3. Logs every change to stdout and to a JSON audit file
 *      (scripts/.cloudinary-preset-audit.json) for the change record.
 *
 * Run with:
 *   CLOUDINARY_CLOUD_NAME=xxx CLOUDINARY_API_KEY=xxx CLOUDINARY_API_SECRET=xxx \
 *     npx tsx scripts/disable-unsigned-cloudinary-presets.ts [--dry-run]
 *
 * Re-runnable: on the second run it reports "already signed" for every
 * preset and exits 0. Safe to run in production — signed presets are
 * untouched, and the only side effect is flipping unsigned→signed.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME;
const API_KEY = process.env.CLOUDINARY_API_KEY;
const API_SECRET = process.env.CLOUDINARY_API_SECRET;
const DRY_RUN = process.argv.includes('--dry-run');

if (!CLOUD_NAME || !API_KEY || !API_SECRET) {
  console.error('ERROR: Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET env vars.');
  process.exit(2);
}

// Client-side unsigned uploads are removed. This script can now be run on
// Spark as a deliberate security cut-off: media uploads remain unavailable
// until the signed callable is deployable, but public presets are not left
// exposed merely to preserve convenience.

const BASE = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}`;

function sign(params: Record<string, string>): string {
  const sorted = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  return createHash('sha1').update(`${sorted}${API_SECRET}`).digest('hex');
}

async function listPresets(): Promise<Array<{ name: string; unsigned: boolean; [k: string]: unknown }>> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = sign({ timestamp });
  const url = `${BASE}/upload_presets?timestamp=${timestamp}&api_key=${API_KEY}&signature=${signature}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`listPresets ${resp.status}: ${await resp.text()}`);
  const data = await resp.json() as { presets?: Array<{ name: string; unsigned: boolean }> };
  return data.presets ?? [];
}

async function setPresetSigned(name: string): Promise<void> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  // The Admin API uses a POST to /upload_presets/{name} with a signed body.
  // Setting unsigned=false makes the preset usable only with a signature.
  const params: Record<string, string> = { timestamp, unsigned: 'false' };
  params.signature = sign(params);
  const url = `${BASE}/upload_presets/${encodeURIComponent(name)}?timestamp=${timestamp}&api_key=${API_KEY}&signature=${params.signature}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `unsigned=false`,
  });
  if (!resp.ok) throw new Error(`setPresetSigned ${name} ${resp.status}: ${await resp.text()}`);
}

async function main() {
  console.log(`Listing Cloudinary upload presets for cloud "${CLOUD_NAME}"…`);
  const presets = await listPresets();
  console.log(`Found ${presets.length} preset(s).`);

  const unsigned = presets.filter((p) => p.unsigned === true);
  const signed = presets.filter((p) => p.unsigned !== true);

  console.log(`  Signed (safe): ${signed.length}`);
  signed.forEach((p) => console.log(`    - ${p.name}`));
  console.log(`  UNSIGNED (P0 — must disable): ${unsigned.length}`);
  unsigned.forEach((p) => console.log(`    - ${p.name}`));

  if (unsigned.length === 0) {
    console.log('\n✅ No unsigned presets remain. Account is compliant with V20.1 strict asset policy.');
    writeFileSync('scripts/.cloudinary-preset-audit.json', JSON.stringify({ at: new Date().toISOString(), presets }, null, 2));
    return;
  }

  if (DRY_RUN) {
    console.log('\n[DRY RUN] Would disable the following unsigned presets:');
    unsigned.forEach((p) => console.log(`  → ${p.name}`));
    return;
  }

  const changes: Array<{ name: string; before: boolean; after: boolean; ok: boolean; error?: string }> = [];
  for (const p of unsigned) {
    try {
      await setPresetSigned(p.name);
      changes.push({ name: p.name, before: true, after: false, ok: true });
      console.log(`  ✅ Disabled unsigned preset: ${p.name}`);
    } catch (err) {
      changes.push({ name: p.name, before: true, after: true, ok: false, error: String(err) });
      console.error(`  ❌ Failed to disable ${p.name}: ${err}`);
    }
  }

  writeFileSync('scripts/.cloudinary-preset-audit.json', JSON.stringify({
    at: new Date().toISOString(),
    cloudName: CLOUD_NAME,
    changes,
  }, null, 2));

  const failed = changes.filter((c) => !c.ok);
  if (failed.length > 0) {
    console.error(`\n❌ ${failed.length} preset(s) could not be disabled. Manual intervention required.`);
    process.exit(1);
  }
  console.log(`\n✅ Disabled all ${unsigned.length} unsigned preset(s). Audit log → scripts/.cloudinary-preset-audit.json`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
