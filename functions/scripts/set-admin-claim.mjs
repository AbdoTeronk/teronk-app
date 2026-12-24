// ============================================================
//  set-admin-claim.mjs — bootstrap / revoke an admin role WITHOUT
//  Cloud Functions (Spark-tier deployments)
// ============================================================
//  Why this exists: firestore.rules authorize every admin action from
//  the ID-token claims `role` + `mfaEnabled`. Those claims are minted by
//  the syncAdminClaim / onUserMfaEnrolled Cloud Functions, which are NOT
//  deployed on the Spark plan — so without this script nobody can ever
//  become an admin there, and the admin panel (moderation, reports,
//  promotion requests) cannot be used.
//
//  SECURITY MODEL — read before using:
//    • The script REFUSES unless the target account has a real second
//      factor enrolled in Firebase Auth (user.multiFactor.enrolledFactors).
//      `mfaEnabled` is written ONLY when that is true — it is derived from
//      the live Auth record, never from a flag. There is deliberately NO
//      bypass option: firestore.rules trust `mfaEnabled`, so minting it
//      for an account without a real factor would be a forged MFA
//      assertion. (The old --i-accept-admin-without-mfa switch was removed
//      and is now rejected outright.)
//    • Enrolling a second factor needs Identity Platform (billing). If you
//      cannot enroll MFA yet, no admin can be minted — upgrade first.
//    • Needs a service account with Auth + Firestore admin access. Run it
//      from a trusted machine only; never ship the key.
//
//  Usage (from /functions):
//    GOOGLE_APPLICATION_CREDENTIALS=/path/sa.json \
//      node scripts/set-admin-claim.mjs --email you@example.com --role super_admin --dry-run
//    ... same without --dry-run to apply
//    ... --uid <uid> --role admin|moderator|super_admin
//    ... --email you@example.com --revoke        # remove admin powers
//
//  After applying, the user must sign out and sign in again (refresh
//  tokens are revoked so the new claims take effect immediately).
// ============================================================

import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

const VALID_ROLES = new Set(['super_admin', 'admin', 'moderator']);
const DRY_RUN = flag('--dry-run');
const REVOKE = flag('--revoke');
const role = opt('--role');
const email = opt('--email');
const uidArg = opt('--uid');

function die(msg) { console.error(`✖ ${msg}`); process.exit(1); }

// Removed bypass: fail loudly so an old runbook cannot silently "succeed".
if (flag('--i-accept-admin-without-mfa')) {
  die('--i-accept-admin-without-mfa was removed: admin claims are only minted for accounts with a REAL enrolled second factor.');
}

if (!email && !uidArg) die('pass --email <address> or --uid <uid>');
if (email && uidArg) die('pass only one of --email / --uid');
if (!REVOKE && !VALID_ROLES.has(role ?? '')) die(`--role must be one of: ${[...VALID_ROLES].join(', ')}`);

const app = initializeApp();
const auth = getAuth(app);
const db = getFirestore(app);

let user;
try {
  user = email ? await auth.getUserByEmail(email) : await auth.getUser(uidArg);
} catch (err) {
  die(`user lookup failed: ${err?.code ?? err}`);
}
const uid = user.uid;
const factors = user.multiFactor?.enrolledFactors?.length ?? 0;
const existing = user.customClaims ?? {};

console.log(`Target: ${user.email ?? '(no email)'}  uid=${uid}  emailVerified=${user.emailVerified}  enrolledMfaFactors=${factors}`);
console.log(`Existing claims: ${JSON.stringify(existing)}`);

let nextClaims;
if (REVOKE) {
  const { role: _r, admin: _a, mfaEnabled: _m, ...rest } = existing;
  nextClaims = rest;
} else {
  if (!user.emailVerified) die('refusing: the account email is not verified.');
  if (user.disabled) die('refusing: the account is disabled.');
  if (factors < 1) {
    die('refusing: this account has NO second factor enrolled, so it cannot be a verified-MFA admin.\n'
      + '  Enroll MFA first (needs Identity Platform / Blaze), then re-run. There is no bypass.');
  }
  // `mfaEnabled` mirrors the live Auth state checked just above — never a literal.
  nextClaims = { ...existing, role, admin: true, mfaEnabled: factors > 0 };
}
console.log(`New claims:      ${JSON.stringify(nextClaims)}`);

if (DRY_RUN) { console.log('\n(dry run — nothing written)'); process.exit(0); }

await auth.setCustomUserClaims(uid, nextClaims);
// Keep users/{uid}.role in step (syncAdminClaim derives claims from it on Blaze,
// and some UI reads it). Admin SDK bypasses the rules that forbid client writes.
await db.collection('users').doc(uid).set(
  REVOKE
    ? { role: FieldValue.delete(), adminRole: FieldValue.delete() }
    : { role },
  { merge: true },
);
await auth.revokeRefreshTokens(uid);
await db.collection('admin_audit_logs').add({
  action: REVOKE ? 'ADMIN_BOOTSTRAP_REVOKE' : 'ADMIN_BOOTSTRAP_GRANT',
  actorId: 'script:set-admin-claim',
  targetType: 'user',
  targetId: uid,
  extra: { role: REVOKE ? null : role, enrolledMfaFactors: factors },
  createdAt: FieldValue.serverTimestamp(),
});
console.log(`\n✔ ${REVOKE ? 'revoked' : `granted ${role}`} for ${uid}. The user must sign out and back in.`);
process.exit(0);
