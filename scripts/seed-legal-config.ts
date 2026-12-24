/**
 * Seed the `config/legal` Firestore doc with default values (V23-LEGAL-DR).
 *
 * Standalone Node script (NOT a Cloud Function) that an operator runs
 * ONCE per fresh deploy, before going live, to populate the legal
 * configuration used by the public Privacy Policy + Terms of Service
 * pages. Subsequent updates go through the `seedLegalConfig` onCall
 * from the admin panel — this script is the bootstrap path.
 *
 * WHY THIS EXISTS:
 * The `getLegalConfig` onCall returns FALLBACK defaults if the
 * `config/legal` doc is missing (so the legal pages NEVER show a
 * deploy-blocker string on a fresh deploy). But the fallback values
 * are generic ("Teronk Marketplace", "Egypt", "support@teronk.com").
 * This script writes the OPERATOR-SPECIFIC production values (real
 * registered company name, real tax ID, real contact emails, real
 * governing law) so the legal pages are legally correct.
 *
 * WHEN TO RUN:
 *   - Once per fresh deploy, AFTER `firebase deploy` completes + BEFORE
 *     the launch announcement. The `getLegalConfig` onCall must be
 *     deployed first (this script writes to the same Firestore doc
 *     the onCall reads).
 *   - Whenever the operator needs to update the legal config offline
 *     (e.g. the company moves HQ → update governingLaw + jurisdiction).
 *     The admin-panel UI is the canonical update path; this script is
 *     the bootstrap + offline fallback.
 *
 * IDEMPOTENT:
 *   - If the `config/legal` doc doesn't exist: this script creates it.
 *   - If the doc exists: this script prompts for confirmation before
 *     overwriting. Use `--force` to skip the prompt (for CI / scripted
 *     deploys).
 *
 * AUTHENTICATION:
 *   Uses the Firebase Admin SDK. Initialize via the
 *   `GOOGLE_APPLICATION_CREDENTIALS` environment variable pointing at
 *   a service-account JSON file with the Firestore Writer role:
 *     export GOOGLE_APPLICATION_CREDENTIALS=/path/to/teronk-sa.json
 *   The service account should be project-scoped (NOT a per-user
 *   credential) so the script can be run from any operator's laptop
 *   without per-person IAM setup.
 *
 * RUN:
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa.json \
 *     npx tsx scripts/seed-legal-config.ts [--force]
 *
 *   Or with bun (faster cold-start):
 *     GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa.json \
 *       bun run scripts/seed-legal-config.ts --force
 *
 * EXIT CODES:
 *   0 — doc written successfully (or `--dry-run` validated).
 *   1 — invalid input / Firestore write failed.
 *   2 — environment not configured (no GOOGLE_APPLICATION_CREDENTIALS).
 */
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { isPlaceholderEmail, EMAIL_SHAPE } from '../functions/src/system/placeholder-email.js';

// ─── Default legal config ─────────────────────────────────────────────────
//
// These are the SAME defaults the `getLegalConfig` onCall falls back to
// (functions/src/system/legal-config.ts → FALLBACK_LEGAL_CONFIG). Kept in
// sync manually — if you change one, change both. The values are
// Egyptian defaults because the project's primary jurisdiction is Egypt.
//
// Operators should EDIT these values to match their production entity
// before running the script (or pass overrides via the env vars below).
//
// Environment variable overrides (optional):
//   LEGAL_CONTACT_EMAIL       — REQUIRED: a real, monitored privacy mailbox (no default)
//   LEGAL_SUPPORT_EMAIL       — support@teronk.com (default)
//   LEGAL_GOVERNING_LAW       — Egypt (default)
//   LEGAL_JURISDICTION        — Cairo, Egypt (default)
//   LEGAL_REGISTERED_COMPANY  — Teronk Marketplace (default)
//   LEGAL_COMPANY_ADDRESS     — Cairo, Egypt (default)
//   LEGAL_TAX_ID              — REQUIRED: commercial registration number
//   LEGAL_PP_VERSION          — 1.0.0 (default)
//   LEGAL_TOS_VERSION         — 1.0.0 (default)

const DEFAULT_LEGAL_CONFIG = {
  // R12: no silent default for the privacy contact — this is the mailbox
  // users are told to write to for export/erasure requests, so the operator
  // must name one they actually monitor (enforced in main() below).
  contactEmail: process.env.LEGAL_CONTACT_EMAIL ?? '',
  supportEmail: process.env.LEGAL_SUPPORT_EMAIL ?? 'support@teronk.com',
  governingLaw: process.env.LEGAL_GOVERNING_LAW ?? 'Egypt',
  governingLawAr: 'مصر',
  jurisdiction: process.env.LEGAL_JURISDICTION ?? 'Cairo, Egypt',
  jurisdictionAr: 'القاهرة، مصر',
  registeredCompany: process.env.LEGAL_REGISTERED_COMPANY ?? 'Teronk Marketplace',
  registeredCompanyAr: 'سوق تيرونك',
  companyAddress: process.env.LEGAL_COMPANY_ADDRESS ?? 'Cairo, Egypt',
  companyAddressAr: 'القاهرة، مصر',
  taxId: process.env.LEGAL_TAX_ID ?? '',
  privacyPolicyVersion: process.env.LEGAL_PP_VERSION ?? '1.0.0',
  termsOfServiceVersion: process.env.LEGAL_TOS_VERSION ?? '1.0.0',
};

// ─── CLI flags ────────────────────────────────────────────────────────────

const FORCE = process.argv.includes('--force');
const DRY_RUN = process.argv.includes('--dry-run');
const JSON_OUT = process.argv.includes('--json');

// ─── Main ─────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS && getApps().length === 0) {
    console.error('ERROR: GOOGLE_APPLICATION_CREDENTIALS is not set.');
    console.error('       Export it: export GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa.json');
    process.exit(2);
  }

  // R12: refuse to publish placeholder legal identity (a dry run is allowed
  // so the operator can preview). Mirrors validateLegalConfig() in
  // functions/src/system/legal-config.ts, which alerts at runtime.
  if (!DRY_RUN) {
    const problems: string[] = [];
    const email = DEFAULT_LEGAL_CONFIG.contactEmail.trim();
    if (!EMAIL_SHAPE.test(email)) problems.push('LEGAL_CONTACT_EMAIL must be a valid, monitored mailbox');
    else if (isPlaceholderEmail(email)) problems.push('LEGAL_CONTACT_EMAIL is a placeholder domain');
    const tax = DEFAULT_LEGAL_CONFIG.taxId.trim();
    if (!tax || /^(n\/a|tbd|todo|pending|unknown)/i.test(tax)) problems.push('LEGAL_TAX_ID (commercial registration number) is required');
    if (!process.env.LEGAL_REGISTERED_COMPANY?.trim()) problems.push('LEGAL_REGISTERED_COMPANY (the registered legal entity) is required');
    if (problems.length > 0) {
      console.error('ERROR: refusing to publish incomplete legal config:');
      for (const p of problems) console.error(`  - ${p}`);
      console.error('Review governing law / jurisdiction / address with counsel, then re-run.');
      process.exit(2);
    }
  }

  if (getApps().length === 0) initializeApp();
  const db = getFirestore();
  const legalRef = db.collection('config').doc('legal');

  // ── 1. Check if the doc already exists (idempotency) ──────────────
  const existing = await legalRef.get();
  if (existing.exists && !FORCE && !DRY_RUN) {
    console.error('The `config/legal` doc already exists.');
    console.error('Pass --force to overwrite, or use the admin panel\'s seedLegalConfig onCall.');
    console.error('Current doc:');
    console.error(JSON.stringify(existing.data(), null, 2));
    process.exit(1);
  }

  // ── 2. Compose the new doc ────────────────────────────────────────
  const newDoc = {
    ...DEFAULT_LEGAL_CONFIG,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: 'scripts/seed-legal-config.ts',
  };

  if (DRY_RUN) {
    console.log(JSON.stringify({
      mode: 'dry-run',
      action: existing.exists ? 'would-overwrite' : 'would-create',
      docId: 'config/legal',
      data: { ...DEFAULT_LEGAL_CONFIG, updatedAt: '<serverTimestamp>' },
    }, null, 2));
    return;
  }

  if (existing.exists) {
    console.log(`Overwriting existing config/legal doc (FORCE=${FORCE})...`);
  } else {
    console.log('Creating new config/legal doc...');
  }

  // ── 3. Write ──────────────────────────────────────────────────────
  await legalRef.set(newDoc, { merge: false });

  // ── 4. Verify (read back + print) ─────────────────────────────────
  const written = await legalRef.get();
  if (!written.exists) {
    console.error('ERROR: write succeeded but read-back failed — investigate Firestore.');
    process.exit(1);
  }

  const writtenData = written.data();
  // Drop the FieldValue sentinel for display (it's not yet resolved).
  const display = { ...writtenData };
  if ('updatedAt' in display) {
    const ua = display.updatedAt;
    display.updatedAt = ua && typeof ua === 'object' && 'toMillis' in (ua as object)
      ? (ua as { toMillis: () => number }).toMillis()
      : '<pending serverTimestamp>';
  }

  if (JSON_OUT) {
    console.log(JSON.stringify({ ok: true, docId: 'config/legal', data: display }, null, 2));
  } else {
    console.log('[OK] config/legal doc written successfully.');
    console.log('   Doc contents:');
    console.log(JSON.stringify(display, null, 2));
    console.log('');
    console.log('   Next steps:');
    console.log('   1. Visit /privacy + /terms in the app to verify the rendered values.');
    console.log('   2. Subsequent updates can go through the admin panel (seedLegalConfig onCall).');
    console.log('   3. The getLegalConfig onCall caches the doc for 60s — changes may take');
    console.log('      up to 1 minute to appear in the legal pages.');
  }
}

main().catch((err) => {
  console.error('ERROR: seed-legal-config failed.', err);
  process.exit(1);
});
