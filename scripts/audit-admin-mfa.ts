/**
 * Audit every admin user's MFA compliance (V54 PRODUCTION-HARDENED).
 *
 * The `enforceAdminMfa` scheduled Cloud Function automates this in
 * production, but this script is the manual operator tool for:
 *   - Pre-launch verification ("are all my admins MFA-enrolled before I
 *     flip the App Check Enforcement switch?")
 *   - Incident response ("the scheduled sweep paged me about admin X —
 *     show me the full picture")
 *   - Periodic compliance audits (pipe the JSON output to a dashboard)
 *
 * V54 CRITICAL CHANGE: This script now FAILS (exit 1) if:
 *   1. firebase-admin cannot be loaded (CI gate failure)
 *   2. Any admin is non-compliant (security gate failure)
 *   3. Any unexpected error occurs (fail-safe)
 *
 * NO MORE: || echo warning patterns that hide failures.
 * CI MUST fail if this audit cannot run successfully.
 *
 * Run with (from repo root — the only supported way as of V54.1):
 *   npx tsx scripts/audit-admin-mfa.ts [--json]
 *   npm run audit:admin-mfa
 */

import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const JSON_OUT = process.argv.includes('--json');

// V54.1 FIX: bare `import('firebase-admin/app')` resolves relative to THIS
// file's location (scripts/), walking up scripts/ -> repo-root/node_modules
// ONLY. It never sees functions/node_modules, no matter what the process
// cwd is (the previous `cd functions && ...` in package.json did nothing
// useful for resolution and was misleading).
//
// firebase-admin is a dependency of functions/, and only a devDependency at
// the repo root (kept there solely so this audit script can run without a
// functions install). To be robust regardless of which location actually
// has it installed, we resolve it explicitly via createRequire against both
// candidate directories instead of relying on ambient bare-specifier
// resolution.
const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(scriptsDir, '..');
const CANDIDATE_BASES = [
  path.join(repoRoot, 'functions', 'noop.cjs'), // -> functions/node_modules
  path.join(repoRoot, 'noop.cjs'),               // -> <root>/node_modules
];

async function getFirebaseAdmin() {
  for (const base of CANDIDATE_BASES) {
    try {
      const require = createRequire(base);
      const entry = require.resolve('firebase-admin/app');
      return await import(pathToFileURL(entry).href);
    } catch {
      continue;
    }
  }
  return null;
}

async function main() {
  // V54: Try to load firebase-admin with fallback handling
  const firebaseAdmin = await getFirebaseAdmin();
  
  if (!firebaseAdmin) {
    // V54: FAIL CI if firebase-admin cannot be loaded.
    // This audit is a SECURITY GATE - it must pass in production environments.
    // If firebase-admin is missing, we cannot verify admin MFA compliance,
    // which means we CANNOT confirm production security requirements are met.
    
    console.error('\n❌ FATAL: Admin MFA audit FAILED — Firebase Admin SDK not found.\n');
    console.error('This is a SECURITY GATE failure. CI will NOT pass.\n');
    console.error('\nTo fix this issue:');
    console.error('  1. Run from the project root: cd <project-root>');
    console.error('  2. Ensure firebase-admin is installed: npm install firebase-admin --save-dev');
    console.error('  3. Run the audit: npm run audit:admin-mfa');
    console.error('\nIn production, the enforceAdminMfa Cloud Function handles this automatically,');
    console.error('but pre-deployment verification REQUIRES this script to succeed.\n');
    
    if (JSON_OUT) {
      console.log(JSON.stringify({ 
        error: 'FIREBASE_ADMIN_NOT_FOUND',
        fatal: true,
        message: 'firebase-admin is not installed. CI security gate FAILED.',
        admins: [], 
        compliant: false,
        nonCompliantCount: -1 
      }, null, 2));
    }
    
    // V54: Exit 1 to FAIL CI - no more hiding failures with exit 0
    process.exit(1);
    return;
  }

  const { initializeApp, cert, getApps } = firebaseAdmin as {
    initializeApp: (options?: unknown) => unknown;
    cert: (path: string) => unknown;
    getApps: () => unknown[];
  };
  void cert; // reserved for explicit credential path if GOOGLE_APPLICATION_CREDENTIALS is unset
  const { getFirestore } = await import('firebase-admin/firestore' as string);
  const { getAuth } = await import('firebase-admin/auth' as string);

  if (getApps().length === 0) initializeApp();
  const db = getFirestore();
  const auth = getAuth();

  const snapshot = await db.collection('users')
    .where('role', 'in', ['super_admin', 'admin', 'moderator'])
    .get();

  if (snapshot.empty) {
    console.log(JSON_OUT ? JSON.stringify({ admins: [], compliant: true }) : 'No admin users found.');
    return;
  }

  const rows: Array<{
    uid: string;
    role: string;
    email: string | null;
    firestoreMfa: boolean;
    authFactors: number;
    compliant: boolean;
    lastRemindedAt: string | null;
  }> = [];

  for (const doc of snapshot.docs) {
    const data = doc.data() as {
      role?: string;
      email?: string;
      mfaEnrolledAt?: unknown;
      lastMfaRemindedAt?: unknown;
    };
    const uid = doc.id;
    let authFactors = 0;
    let email: string | null = null;
    try {
      const user = await auth.getUser(uid);
      authFactors = user.multiFactor?.enrolledFactors?.length ?? 0;
      email = user.email ?? null;
    } catch {
      // Auth user missing — non-compliant by definition.
    }
    const firestoreMfa = data.mfaEnrolledAt != null;
    const compliant = firestoreMfa && authFactors > 0;
    const lastReminded = data.lastMfaRemindedAt as { toMillis?: () => number } | undefined;
    rows.push({
      uid,
      role: data.role ?? 'unknown',
      email,
      firestoreMfa,
      authFactors,
      compliant,
      lastRemindedAt: lastReminded?.toMillis ? new Date(lastReminded.toMillis()).toISOString() : null,
    });
  }

  const nonCompliant = rows.filter((r) => !r.compliant);

  if (JSON_OUT) {
    console.log(JSON.stringify({ admins: rows, compliant: nonCompliant.length === 0, nonCompliantCount: nonCompliant.length }, null, 2));
  } else {
    console.log(`\nAdmin MFA compliance audit — ${rows.length} admin(s), ${nonCompliant.length} non-compliant\n`);
    console.log('UID'.padEnd(32) + 'ROLE'.padEnd(14) + 'FS-MFA'.padEnd(8) + 'AUTH'.padEnd(6) + 'STATUS');
    console.log('-'.repeat(78));
    for (const r of rows) {
      console.log(
        r.uid.padEnd(32) +
        r.role.padEnd(14) +
        (r.firestoreMfa ? 'yes' : 'NO').padEnd(8) +
        String(r.authFactors).padEnd(6) +
        (r.compliant ? '✅ compliant' : '❌ NON-COMPLIANT'),
      );
    }
    if (nonCompliant.length > 0) {
      console.log(`\n❌ ${nonCompliant.length} admin(s) lack MFA. The enforceAdminMfa sweep will auto-demote them after the grace window.`);
    } else {
      console.log('\n✅ All admins have MFA enrolled.');
    }
  }

  // V54: Hard fail if any admin is non-compliant
  if (nonCompliant.length > 0) {
    console.error(`\n❌ SECURITY GATE FAILURE: ${nonCompliant.length} admin(s) without MFA enrollment.\n`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal:', err);
  // V54: Always fail on unexpected errors
  process.exit(1);
});
