// ============================================================
//  V46 P0 #5 — MFA verification for sensitive operations (V54 hardened)
// ============================================================
//
//  requireRecentMfa — function that checks whether a caller has
//  a valid recent MFA enrollment before allowing sensitive operations
//  like email change, password change, account deletion, or
//  financial data changes.
//
//  V54 SECURITY HARDENING:
//  This function now provides defense-in-depth against MFA removal
//  race conditions:
//
//  1. CLAIM CHECK: request.auth.token.mfaEnabled === true (fast path)
//     - This claim may be STALE if MFA was recently removed
//     - Claim is set by Cloud Function on MFA enroll
//     - Claim SHOULD be cleared on MFA removal (see admin-mfa.ts)
//
//  2. RECENCY CHECK: auth_time within 5 minutes
//     - Uses the token's auth_time claim (NOT client-supplied)
//     - auth_time is set by Firebase Auth at sign-in/reauth
//     - Cannot be forged by client
//     - Forces re-authentication for stale sessions
//
//  3. REAL-TIME CHECK: auth.getUser(uid).multiFactor.enrolledFactors
//     - Calls Firebase Admin SDK to get LIVE MFA state
//     - Bypasses any stale claims
//     - This is the SOURCE OF TRUTH for MFA enrollment
//
//  MITIGATION FOR MFA REMOVAL RACE CONDITION:
//  If an admin removes MFA and then quickly uses an existing token:
//  - Step 1 may PASS (stale claim)
//  - Step 2 may PASS (if token is fresh)
//  - Step 3 will FAIL (real-time check shows no factors)
//
//  Usage: call at the top of sensitive callables. Throws HttpsError
//  if the check fails.
// ============================================================

import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { auth } from '../config.js';

// V46: MFA assertion is considered valid for 5 minutes after the
// most recent sign-in. This window balances security (short enough
// to limit replay) with usability (long enough for multi-step
// flows that span multiple callables).
const MFA_ASSERTION_MAX_AGE_MS = 5 * 60 * 1000;

/**
 * V46 P0 #5 — Require that the caller has a valid, recent MFA
 * verification before proceeding with a sensitive operation.
 *
 * @param uid         The authenticated user's UID (from req.auth.uid).
 * @param authToken   The decoded JWT token (from req.auth.token).
 * @param _mfaToken   Deprecated compatibility parameter. Never trusted.
 * @throws HttpsError('failed-precondition') if MFA is not enrolled
 *         or the assertion is too old.
 */
export async function requireRecentMfa(
  uid: string,
  authToken: Record<string, unknown>,
  _mfaToken?: string | null,
): Promise<void> {
  // Never trust a client-supplied timestamp/string as proof of MFA. The old
  // implementation accepted an arbitrary epoch value, which was not an MFA
  // assertion at all. For sensitive operations we require the server truth:
  // the live Auth account must currently have a real enrolled factor and the
  // ID token must carry the server-set mfaEnabled claim.
  if (authToken.mfaEnabled !== true) {
    throw new HttpsError('failed-precondition', 'يجب تفعيل المصادقة الثنائية قبل إجراء هذا الإجراء');
  }
  // V48 SECURITY FIX: the docstring/design promises a *recency* check
  // ("valid recent MFA verification") but the previous implementation only
  // ever checked enrollment, never actually comparing against
  // MFA_ASSERTION_MAX_AGE_MS — the constant was dead code and a stale
  // sign-in from days ago would pass this gate. Firebase ID tokens carry
  // `auth_time` (seconds since epoch, set at the actual sign-in/reauth
  // moment and not client-forgeable), so enforce the window against that.
  const authTimeSec = typeof authToken.auth_time === 'number' ? authToken.auth_time : 0;
  const assertionAgeMs = Date.now() - authTimeSec * 1000;
  if (!authTimeSec || assertionAgeMs > MFA_ASSERTION_MAX_AGE_MS || assertionAgeMs < 0) {
    logger.warn('requireRecentMfa: stale or missing auth_time, requiring re-auth', { uid, authTimeSec, assertionAgeMs });
    throw new HttpsError('failed-precondition', 'يرجى إعادة تسجيل الدخول لإتمام هذا الإجراء الحساس');
  }
  try {
    const user = await auth.getUser(uid);
    const enrolledCount = user.multiFactor?.enrolledFactors?.length ?? 0;
    if (enrolledCount === 0) {
      logger.error('requireRecentMfa: claim says mfaEnabled but no factors enrolled', { uid });
      throw new HttpsError('failed-precondition', 'لم يتم تسجيل عامل مصادقة ثانٍ بعد');
    }
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    logger.error('requireRecentMfa: Auth getUser failed', { uid, err });
    throw new HttpsError('internal', 'تعذّر التحقق من المصادقة الثنائية');
  }
}

// ============================================================
//  R12 — re-authentication gate for sensitive USER actions
// ============================================================
//  requireRecentMfa() above is the right gate for ADMIN actions: a
//  privileged account must always hold a real second factor. It is the
//  WRONG gate for an ordinary user action such as deleting their own
//  account: most users never enroll a second factor (enrolling needs
//  Identity Platform), so requiring `mfaEnabled` made self-service
//  deletion impossible for them — a GDPR Art. 17 / Google Play problem.
//
//  requireRecentReauth() keeps the protection proportional:
//    • EVERY caller must have signed in / re-authenticated in the last
//      5 minutes (server-verified `auth_time`, never client-supplied).
//    • A caller with a privileged role must ALSO hold a real, live
//      second factor (delegates to requireRecentMfa — unchanged rules).
//    • A caller who HAS a second factor enrolled (live Auth state, not a
//      claim) must prove THIS session passed it: the ID token carries
//      `firebase.sign_in_second_factor` only for MFA sign-ins. A user who
//      enrolled MFA is therefore never downgraded to password-only.
//    • A caller with NO factor needs nothing beyond the fresh login.
// ============================================================

const PRIVILEGED_ROLES = new Set(['super_admin', 'admin', 'moderator']);

/** True when the ID token carries any admin-level role claim. */
export function isPrivilegedToken(authToken: Record<string, unknown>): boolean {
  return authToken.admin === true
    || (typeof authToken.role === 'string' && PRIVILEGED_ROLES.has(authToken.role));
}

/** True when the ID token was minted by a sign-in that completed a second factor. */
export function tokenHasSecondFactor(authToken: Record<string, unknown>): boolean {
  const fb = authToken.firebase;
  if (typeof fb !== 'object' || fb === null) return false;
  const sf = (fb as Record<string, unknown>).sign_in_second_factor;
  return typeof sf === 'string' && sf.length > 0;
}

/** Throws unless `auth_time` is within the re-authentication window. */
export function assertFreshAuthTime(uid: string, authToken: Record<string, unknown>, nowMs: number = Date.now()): void {
  const authTimeSec = typeof authToken.auth_time === 'number' ? authToken.auth_time : 0;
  const ageMs = nowMs - authTimeSec * 1000;
  if (!authTimeSec || ageMs > MFA_ASSERTION_MAX_AGE_MS || ageMs < 0) {
    logger.warn('requireRecentReauth: stale or missing auth_time, requiring re-auth', { uid, authTimeSec, ageMs });
    throw new HttpsError('failed-precondition', 'يرجى إعادة تسجيل الدخول لإتمام هذا الإجراء الحساس');
  }
}

export async function requireRecentReauth(
  uid: string,
  authToken: Record<string, unknown>,
): Promise<{ mfaEnrolled: boolean }> {
  // Privileged accounts: unchanged, strict MFA requirement.
  if (isPrivilegedToken(authToken)) {
    await requireRecentMfa(uid, authToken, null);
    return { mfaEnrolled: true };
  }

  assertFreshAuthTime(uid, authToken);

  let enrolled = 0;
  try {
    const user = await auth.getUser(uid);
    enrolled = user.multiFactor?.enrolledFactors?.length ?? 0;
  } catch (err) {
    // Fail closed: if we cannot tell whether a second factor exists we
    // must not assume "none" and waive it.
    logger.error('requireRecentReauth: Auth getUser failed', { uid, err });
    throw new HttpsError('internal', 'تعذّر التحقق من حالة المصادقة، حاول مرة أخرى');
  }

  if (enrolled > 0 && !tokenHasSecondFactor(authToken)) {
    throw new HttpsError('failed-precondition', 'سجّل الدخول مجددًا باستخدام المصادقة الثنائية لإتمام هذا الإجراء الحساس');
  }
  return { mfaEnrolled: enrolled > 0 };
}
