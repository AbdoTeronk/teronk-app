// ============================================================
//  Auth: shared captcha-verification consumption helper
// ============================================================
//
//  This file used to also hold the legacy CAPTCHA-specific `legacyCaptchaVerification`
//  onCall (siteverify POST, RECAPTCHA_ENTERPRISE_SECRET/SITE_KEY secrets,
//  per-IP rate limiting). V70 replaced legacy CAPTCHA with reCAPTCHA
//  Enterprise (see auth/recaptcha-enterprise.ts, exported as
//  assessRecaptchaEnterprise) — that legacy CAPTCHA-only code had no
//  remaining caller anywhere in src/ and has been deleted.
//
//  What's left here, `consumeCaptchaVerification`, is NOT
//  legacy CAPTCHA-specific — both the old legacy CAPTCHA flow and the current
//  reCAPTCHA Enterprise flow write their result to the SAME
//  captcha_verifications/{id} collection (same shape), and this
//  function is the one place that reads + one-time-consumes that
//  record. It's called from email-auth.ts before completing a
//  login/signup, regardless of which provider produced the
//  verification. Keep this file (and the captcha_verifications
//  collection + its firestore.rules block + tests/rules/captcha.test.ts)
//  even if the rest of legacy CAPTCHA is ever removed further.
// ============================================================

import { HttpsError } from 'firebase-functions/v2/https';
import {
  db, FieldValue,
} from '../config.js';

/**
 * Reads a captcha_verifications/{verificationId} doc, checks it was a
 * successful, action-bound, subject-bound, unexpired, not-yet-consumed
 * verification (whichever provider — legacy CAPTCHA historically, reCAPTCHA
 * Enterprise now — wrote it), and marks it consumed. Throws
 * HttpsError('failed-precondition', ...) for any check that fails, so
 * a single verification record can never be replayed.
 */
export async function consumeCaptchaVerification(params: {
  verificationId: string;
  action: 'login' | 'signup';
  subjectHash: string;
}): Promise<void> {
  const { verificationId, action, subjectHash } = params;
  if (verificationId === 'dev-bypass') {
    if (process.env.FUNCTIONS_EMULATOR === 'true') return;
    throw new HttpsError('failed-precondition', 'التحقق الأمني غير صالح أو منتهي');
  }
  if (!/^[A-Za-z0-9_-]{10,128}$/.test(verificationId)) {
    throw new HttpsError('failed-precondition', 'التحقق الأمني غير صالح أو منتهي');
  }
  const ref = db.collection('captcha_verifications').doc(verificationId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('failed-precondition', 'التحقق الأمني غير صالح أو منتهي');
    const data = snap.data() || {};
    if (data.success !== true || data.action !== action || data.subjectHash !== subjectHash || data.consumedAt) {
      throw new HttpsError('failed-precondition', 'التحقق الأمني غير صالح أو منتهي');
    }
    const createdAt = data.timestamp;
    const createdMs = typeof createdAt?.toMillis === 'function' ? createdAt.toMillis() : 0;
    if (!createdMs || Date.now() - createdMs > 5 * 60 * 1000) {
      throw new HttpsError('failed-precondition', 'انتهت صلاحية التحقق الأمني');
    }
    tx.update(ref, { consumedAt: FieldValue.serverTimestamp() });
  });
}
