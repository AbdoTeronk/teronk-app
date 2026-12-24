// ============================================================
//  V22 Phase 15 — Auth: RBAC + role management
// ============================================================
//
//  requireAdminRole — V20.1 RBAC + MFA enforcement for admin-gated
//  callables. Used by every admin onCall to (a) verify the caller has
//  an admin role, (b) AUTHORITATIVELY verify MFA via auth.getUser
//  (not the cached claim — the cached claim can go stale if a user
//  un-enrolls their second factor), and (c) verify the caller's role
//  has the specific permission requested.
//
//  updateUserRole — super_admin-only onCall that promotes/demotes a
//  user. The ONLY callable that can change users/{uid}.role —
//  firestore.rules blocks clients from writing the role field.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import {
  db, auth, FieldValue, MUTATION_CALL_OPTIONS, ROLE_PERMISSIONS, type AdminRole,
  assertDocId, writeAuditLog, Sentry,
} from '../config.js';

/**
 * V20.1: RBAC + MFA enforcement for admin-gated callables.
 * Replaces the old `if (req.auth.token?.admin !== true && userSnap.data()?.role !== 'admin')`
 * pattern scattered across functions. Returns the resolved role so callers can
 * log it in audit records.
 *
 * - Reads the canonical role from the custom claim first (fast, no DB read),
 *   falling back to users/{uid}.role for the token-refresh-lag window.
 * - Rejects with permission-denied if the caller has no admin role.
 * - Rejects with permission-denied if the caller is an admin but has NOT
 *   enrolled a second factor. V20.1 hardens this check against the bypass
 *   where a user enrolls MFA, gets the `mfaEnabled` claim, then UN-enrolls
 *   the factor: the claim used to stay `true` forever because no trigger
 *   cleared it. V20.1 makes this check AUTHORITATIVE by reading
 *   `auth.getUser(uid).multiFactor.enrolledFactors` directly — the live
 *   Firebase Auth server truth, not the cached claim. If the user has
 *   un-enrolled, the claim is also cleared so the next call fast-fails
 *   without the Auth read.
 * - Rejects if the role lacks the requested permission (e.g. a moderator
 *   calling reviewPromotionRequest).
 */
export async function requireAdminRole(
  req: { auth?: { uid: string; token?: { [k: string]: unknown } } | null },
  permission: string,
): Promise<{ uid: string; role: AdminRole }> {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;

  let role: AdminRole | '' = '';
  const claimRole = req.auth.token?.role;
  if (claimRole === 'super_admin' || claimRole === 'admin' || claimRole === 'moderator') {
    role = claimRole;
  } else {
    const userSnap = await db.collection('users').doc(uid).get();
    const dbRole = userSnap.exists ? (userSnap.data() as { role?: unknown }).role : undefined;
    if (dbRole === 'super_admin' || dbRole === 'admin' || dbRole === 'moderator') role = dbRole;
  }

  if (!role) throw new HttpsError('permission-denied', 'صلاحية إدارية مطلوبة');

  // V20.1: MFA enforcement — AUTHORITATIVE check against Firebase Auth.
  // The `mfaEnabled` custom claim is a cache, not the source of truth. A
  // user who enrolls then un-enrolls a second factor would otherwise retain
  // `mfaEnabled: true` in their claim indefinitely (the V20 triggers only
  // set it, never cleared it on un-enroll). Reading `enrolledFactors` from
  // `auth.getUser` is the live server truth — Google's MFA challenge must
  // have actually been completed for this list to be non-empty, and a
  // client cannot forge or stale-cache it.
  let mfaActive = false;
  try {
    const user = await auth.getUser(uid);
    mfaActive = (user.multiFactor?.enrolledFactors?.length ?? 0) > 0;
    // If the claim is stale (claim says true but Auth says false), clear it
    // so the next call fast-fails without needing the Auth read.
    if (!mfaActive && req.auth.token?.mfaEnabled === true) {
      const existingClaims = user.customClaims || {};
      const { mfaEnabled: _drop, ...rest } = existingClaims;
      await auth.setCustomUserClaims(uid, rest).catch((err: unknown) =>
        logger.warn('Failed to clear stale mfaEnabled claim', { uid, err }),
      );
    }
  } catch (err) {
    // If Auth is unreachable, fail CLOSED — never let an admin action
    // proceed without a verified MFA check.
    logger.error('requireAdminRole: auth.getUser failed', { uid, err });
    // V20.1: don't leak uid to Sentry (GDPR PII). Logger keeps it locally.
    Sentry.captureException(err, { tags: { function: 'requireAdminRole' } });
    throw new HttpsError('unavailable', 'تعذّر التحقق من المصادقة الثنائية');
  }
  if (!mfaActive) {
    Sentry.captureMessage('Admin action attempted without active MFA factor', {
      level: 'warning',
      tags: { role, permission },
    });
    throw new HttpsError('permission-denied', 'يجب تفعيل المصادقة الثنائية (MFA) لإجراء العمليات الإدارية');
  }

  if (!(ROLE_PERMISSIONS[role] as readonly string[]).includes(permission)) {
    throw new HttpsError('permission-denied', 'لا تملك الصلاحية لهذا الإجراء');
  }
  return { uid, role };
}

/**
 * V20: super_admin-only role management. The ONLY callable that can promote
 * or demote a user. Cannot target your own account (prevents a super_admin
 * from accidentally locking themselves out by demoting to moderator).
 * Cannot demote the LAST super_admin (would brick admin access entirely) —
 * the transaction counts active super_admins and refuses if it would hit 0.
 */
export const updateUserRole = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  const { uid: actorId } = await requireAdminRole(req, 'manage_admins');
  const targetUid = assertDocId(req.data?.targetUid, 'targetUid', 128, true)!;
  const newRole = req.data?.role;
  if (newRole !== 'super_admin' && newRole !== 'admin' && newRole !== 'moderator' && newRole !== null) {
    throw new HttpsError('invalid-argument', 'دور غير صالح');
  }
  if (targetUid === actorId) {
    throw new HttpsError('invalid-argument', 'لا يمكنك تغيير دورك الخاص');
  }

  const targetRef = db.collection('users').doc(targetUid);
  let before: Record<string, unknown> | null = null;
  let after: Record<string, unknown> | null = null;

  await db.runTransaction(async (tx) => {
    const [targetSnap, superAdminsSnap] = await Promise.all([
      tx.get(targetRef),
      tx.get(db.collection('users').where('role', '==', 'super_admin')),
    ]);
    if (!targetSnap.exists) throw new HttpsError('not-found', 'المستخدم غير موجود');
    const currentRole = targetSnap.data()?.role ?? null;
    before = { role: currentRole };

    // Guard against demoting the last super_admin.
    if (currentRole === 'super_admin' && newRole !== 'super_admin' && superAdminsSnap.size <= 1) {
      throw new HttpsError('failed-precondition', 'لا يمكن تخفيض آخر super_admin — عيّن آخرًا أولًا');
    }

    if (newRole === null) {
      tx.update(targetRef, { role: FieldValue.delete() });
      after = { role: null };
    } else {
      tx.update(targetRef, { role: newRole });
      after = { role: newRole };
    }
  });

  // V20.1: Revoke the target's refresh tokens so their existing ID token
  // (which still carries the old role claim for up to 1 hour) is invalidated
  // and they must re-authenticate, minting a fresh token with the new role.
  // Without this, a demoted super_admin retains super_admin privileges in
  // their existing token until it expires — enough time to perform
  // destructive actions. SyncAdminClaim will have updated the claim by the
  // time the new token is minted.
  await auth.revokeRefreshTokens(targetUid).catch((err: unknown) =>
    logger.warn('revokeRefreshTokens failed after role change', { targetUid, err }),
  );

  // syncAdminClaim will fire on the write above and propagate the role to the
  // custom claim, so we don't call setCustomUserClaims here.
  await writeAuditLog({
    actorId,
    action: 'ADMIN_UPDATED_ROLE',
    targetType: 'user',
    targetId: targetUid,
    before,
    after,
  });
  return { targetUid, role: newRole };
});
