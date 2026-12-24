// ============================================================
//  V22 Phase 15 — Auth: MFA enrollment triggers + marker callable
// ============================================================
//
//  syncAdminClaim — onDocumentWritten('users/{uid}'). Keeps the
//  canonical `role` custom claim in sync with users/{uid}.role.
//
//  onUserMfaEnrolled — onDocumentWritten('users/{uid}'). Mirrors the
//  `mfaEnrolledAt` Firestore marker onto the `mfaEnabled` custom claim
//  + revokes refresh tokens so a cleared MFA can't keep using a stale
//  token.
//
//  markMfaEnrolled — onCall. Verifies server-side that the caller
//  actually has an enrolled factor (auth.getUser.multiFactor) before
//  writing the Firestore marker. The client cannot write the marker
//  directly (firestore.rules blocks it via touchesProtectedUserFields).
// ============================================================

import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { db, auth, FieldValue, MUTATION_CALL_OPTIONS, readRateLimit, writeRateLimit, Sentry } from '../config.js';

/**
 * V20: Keeps the canonical `role` custom claim in sync with `users/{uid}.role`.
 *
 * The legacy `admin` boolean claim is still mirrored for back-compat with
 * any old client code, but the new RBAC model keys off `role` directly.
 * Firestore rules already block a client from ever writing an admin role on
 * their own document (see /users rule) — promotion can only happen via
 * Firebase Console or the super_admin-only `updateUserRole` callable below.
 * setCustomUserClaims is ONLY ever called from here and from the MFA
 * triggers — all trusted server code, never reachable by a client.
 */
export const syncAdminClaim = onDocumentWritten('users/{uid}', async (event) => {
  const uid = event.params.uid;
  const after = event.data?.after.exists ? event.data.after.data() : null;
  const role = after?.role;
  const validRoles = new Set(['super_admin', 'admin', 'moderator']);
  const roleNow = typeof role === 'string' && validRoles.has(role) ? role : null;

  try {
    const user = await auth.getUser(uid);
    const existingClaims = user.customClaims || {};
    const currentRole = typeof existingClaims.role === 'string' ? existingClaims.role : null;
    const currentAdmin = existingClaims.admin === true;

    if (currentRole === roleNow && currentAdmin === (roleNow !== null)) return;

    // Preserve the mfaEnabled claim — it's owned by the MFA triggers below,
    // never overwritten by a role change.
    const mfaEnabled = existingClaims.mfaEnabled === true;
    await auth.setCustomUserClaims(uid, {
      ...(roleNow ? { role: roleNow, admin: true } : {}),
      ...(mfaEnabled ? { mfaEnabled: true } : {}),
    });
    logger.info(`Synced role claim for ${uid} -> ${roleNow ?? 'none'}`);
  } catch (err) {
    logger.warn('Failed to sync admin claim', { uid, err });
  }
});

/**
 * V20: MFA enforcement triggers.
 *
 * Firebase Auth fires `beforeCreate`/`beforeSignIn` events with the user's
 * enrolled factors in `event.data.customClaims` / multiFactorInfo. We mirror
 * a boolean `mfaEnabled` custom claim that firestore.rules + requireAdminRole
 * gate on. This is the ONLY way a client can ever get `mfaEnabled: true` —
 * enrolling a real second factor through Firebase Auth's MFA flow, which the
 * client cannot forge (Firebase Auth verifies the SMS/TOTP challenge).
 *
 * Without MFA enforcement, a stolen admin password would be enough to
 * moderate, ban users, flip paid flags, or change payment config. With it,
 * an attacker needs BOTH the password AND the admin's second factor.
 */
export const onUserMfaEnrolled = onDocumentWritten('users/{uid}', async (event) => {
  const uid = event.params.uid;
  const after = event.data?.after.exists ? event.data.after.data() : null;
  // The client writes `mfaEnrolledAt` (server timestamp) after successfully
  // enrolling a second factor via Firebase Auth. The actual factor list lives
  // in Auth, not Firestore — this flag is just the cache the rules can read
  // without an extra Auth getUser() on every gated call.
  const mfaEnrolledAt = after?.mfaEnrolledAt ?? null;

  try {
    const user = await auth.getUser(uid);
    const existingClaims = user.customClaims || {};
    const claimMfa = existingClaims.mfaEnabled === true;
    const shouldHaveMfa = mfaEnrolledAt !== null && mfaEnrolledAt !== undefined;
    if (claimMfa === shouldHaveMfa) return;

    await auth.setCustomUserClaims(uid, {
      ...existingClaims,
      mfaEnabled: shouldHaveMfa || undefined,
    });
    // V20.1: Revoke refresh tokens whenever the MFA claim changes, so a
    // user whose MFA was just cleared (e.g. by an admin removing their
    // second factor for security reasons) can't keep using a stale
    // mfaEnabled=true token for up to 1 hour.
    await auth.revokeRefreshTokens(uid).catch((err: unknown) =>
      logger.warn('revokeRefreshTokens failed after MFA claim change', { uid, err }),
    );
    logger.info(`Synced MFA claim for ${uid} -> ${shouldHaveMfa}`);
  } catch (err) {
    logger.warn('Failed to sync MFA claim', { uid, err });
  }
});

/**
 * V20: MFA enrollment marker. Called by the client AFTER the user has
 * successfully enrolled a second factor via Firebase Auth's MFA flow
 * (firebase/auth `multiFactor.enroll()`). The client CANNOT write
 * `mfaEnrolledAt` directly — firestore.rules' touchesProtectedUserFields()
 * blocks it — because a client-claimable flag would let any user fake
 * admin MFA status. Instead, this callable verifies server-side that the
 * caller actually has an enrolled factor (auth.getUser().multiFactor.
 * enrolledFactors.length > 0) and only then writes the timestamp.
 *
 * The onUserMfaEnrolled trigger (below) fires on that write and sets the
 * `mfaEnabled` custom claim, which requireAdminRole + firestore.rules
 * gate on. So the trust chain is:
 *
 *   Firebase Auth MFA challenge (SMS/TOTP verified by Google)
 *     → user.multiFactor.enrolledFactors populated (server truth)
 *       → markMfaEnrolled callable verifies + writes mfaEnrolledAt
 *         → onUserMfaEnrolled trigger sets mfaEnabled claim
 *           → requireAdminRole / hasAdminPermission enforce it
 *
 * A user can NEVER short-circuit this chain: they can't set the claim
 * (only setCustomUserClaims from trusted server code can), and they can't
 * write mfaEnrolledAt (rules block it). The only way to get mfaEnabled is
 * to actually enroll a real second factor.
 */
export const markMfaEnrolled = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  try {
    // V20.1: rate-limit the Auth getUser + Firestore write to bound
    // cost-abuse. markMfaEnrolled is meaningful once per enrollment, so
    // 5/min is generous.
    await db.runTransaction(async (tx) => {
      const rateState = await readRateLimit(tx, uid, 'mfaCheck');
      writeRateLimit(tx, rateState);
    });
    const user = await auth.getUser(uid);
    const enrolledCount = user.multiFactor?.enrolledFactors?.length ?? 0;
    if (enrolledCount === 0) {
      throw new HttpsError('failed-precondition', 'لم يتم تسجيل عامل مصادقة ثانٍ بعد');
    }
    // Write the marker. onUserMfaEnrolled will fire and set the claim.
    await db.collection('users').doc(uid).set(
      { mfaEnrolledAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    return { enrolled: true, factors: enrolledCount };
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    logger.error('markMfaEnrolled failed', { uid, err });
    Sentry.captureException(err, { tags: { function: 'markMfaEnrolled' } });
    throw new HttpsError('internal', 'تعذّر تأكيد المصادقة الثنائية');
  }
});
