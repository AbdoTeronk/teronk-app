// ============================================================
//  V70 — Auth: reCAPTCHA Enterprise bot protection on login/signup
// ============================================================
//
//  Replaces functions/src/auth/captcha.ts (legacy CAPTCHA) so the whole app
//  stands on one provider — the same reCAPTCHA Enterprise site key
//  already used for App Check (VITE_RECAPTCHA_SITE_KEY /
//  src/lib/firebase/app-check.ts). captcha.ts is left in place,
//  unused, in case this needs to be reverted.
//
//  assessRecaptchaEnterprise — onCall (App Check enforced, auth NOT
//  required — assessment happens BEFORE login/signup). Verifies a
//  reCAPTCHA Enterprise action token via the projects.assessments.create
//  REST endpoint. Writes to the SAME captcha_verifications/{id}
//  collection legacy CAPTCHA's legacy CAPTCHA verification used — so consumeCaptchaVerification
//  (auth/captcha.ts, called from email-auth.ts) works completely
//  unchanged regardless of which provider produced the verification.
//
//  ─── reCAPTCHA Enterprise flow ─────────────────────────────────────
//  1. Client loads https://www.google.com/recaptcha/enterprise.js via
//     src/lib/recaptcha-enterprise.ts and calls grecaptcha.enterprise
//     .execute(siteKey, {action}) → gets a token.
//  2. Client calls assessRecaptchaRemote({token, action, subject}) →
//     this onCall → POSTs to
//     https://recaptchaenterprise.googleapis.com/v1/projects/{PROJECT_ID}
//     /assessments?key={API_KEY}
//  3. Parses the response's tokenProperties.valid + riskAnalysis.score.
//  4. Writes the result to captcha_verifications (same shape/collection
//     as legacy CAPTCHA) + returns { success, score?, verificationId? }.
//  5. Client gates the login/signup form submit on success === true.
//
//  ─── Env vars ───────────────────────────────────────────────────
//  RECAPTCHA_ENTERPRISE_API_KEY — a Google Cloud API key (Google Cloud
//    Console → APIs & Services → Credentials → Create API key),
//    restricted to the "reCAPTCHA Enterprise API". Set with:
//    `firebase functions:secrets:set RECAPTCHA_ENTERPRISE_API_KEY`.
//    This is DIFFERENT from the site key (VITE_RECAPTCHA_SITE_KEY) —
//    the site key is public/client-side, this API key is the
//    server-side credential that authorizes the assessment call.
//  GCLOUD_PROJECT — the Google Cloud project id. Cloud Functions sets
//    this automatically at runtime; not something an operator sets.
//
//  ─── UNVERIFIED — read before relying on this in production ───────
//  Claude wrote this against Google's publicly documented REST API
//  shape but has no live Google Cloud project to test it against (no
//  network access to Google Cloud APIs in this sandbox, and no Blaze
//  plan to deploy to even if there were). Before trusting this:
//    1. Confirm VITE_RECAPTCHA_SITE_KEY is an Enterprise key of
//       integration type "Score" (Google Cloud Console → Security →
//       reCAPTCHA Enterprise → your key).
//    2. Create RECAPTCHA_ENTERPRISE_API_KEY as described above.
//    3. Deploy to a project on Blaze and test an actual login/signup
//       before assuming this provides real protection.
//  Until then, the client-side soft-pass (src/lib/recaptcha-enterprise.ts)
//  means login/signup work exactly as they do today — this function
//  being wrong or undeployed doesn't break anything, it just means bot
//  protection stays at "none" exactly as it already effectively is
//  (see the FREE_TIER_MODE note in src/lib/firebase/auth.ts —
//  signInWithEmail/signUpWithEmailAndDetails already bypass the
//  server-side captcha re-check entirely on Spark, captcha or not).
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { createHash } from 'node:crypto';
import { logger } from 'firebase-functions/v2';
import { defineSecret, defineString } from 'firebase-functions/params';
import {
  db, FieldValue, Sentry,
} from '../config.js';

export const recaptchaEnterpriseApiKey = defineSecret('RECAPTCHA_ENTERPRISE_API_KEY');
// V70 fix: functions can't read the frontend's VITE_-prefixed env var
// (that's a Vite build-time-only convention, not a Cloud Functions
// runtime env var) — needs its own functions-side param, exactly like
// VITE_RECAPTCHA_SITE_KEY did for legacy CAPTCHA. Set via functions/.env.local (or
// `firebase functions:config` for deployed envs) to the SAME value as
// the frontend's VITE_RECAPTCHA_SITE_KEY.
export const recaptchaSiteKeyParam = defineString('RECAPTCHA_SITE_KEY', { default: '' });

// ─── Per-IP rate-limit (30/min) — identical policy to legacy CAPTCHA verification ────────
const ASSESS_RATE_WINDOW_MS = 60 * 1000;
const ASSESS_RATE_MAX = 30;

interface AssessRateState {
  ref: FirebaseFirestore.DocumentReference;
  now: number;
  startField: string;
  countField: string;
  start: number;
  count: number;
}

async function readAssessRateLimit(tx: FirebaseFirestore.Transaction, ipKey: string): Promise<AssessRateState> {
  const ref = db.collection('rate_limits').doc(`recaptcha:${ipKey}`);
  const snap = await tx.get(ref);
  const data = snap.exists ? snap.data() || {} : {};
  const now = Date.now();
  const startField = 'recaptchaWindowStart';
  const countField = 'recaptchaCount';
  const start = typeof data[startField] === 'number' ? data[startField] : 0;
  const count = now - start < ASSESS_RATE_WINDOW_MS && typeof data[countField] === 'number' ? data[countField] : 0;
  if (count >= ASSESS_RATE_MAX) {
    throw new HttpsError('resource-exhausted', 'تم تجاوز الحد المسموح، حاول مرة أخرى لاحقًا');
  }
  return { ref, now, startField, countField, start, count };
}

function writeAssessRateLimit(tx: FirebaseFirestore.Transaction, state: AssessRateState): void {
  tx.set(state.ref, {
    [state.startField]: state.now,
    [state.countField]: state.count + 1,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

// ─── IP truncation — identical to captcha.ts / compliance/consent.ts ──────
function truncateIp(rawIp: string | undefined): string {
  if (!rawIp || typeof rawIp !== 'string') return 'unknown';
  const first = rawIp.split(',')[0]?.trim();
  if (!first) return 'unknown';
  const v4Match = first.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4Match) {
    return `${v4Match[1]}.${v4Match[2]}.${v4Match[3]}.0`;
  }
  const v6Parts = first.split(':');
  if (v6Parts.length >= 3) {
    return `${v6Parts[0]}:${v6Parts[1]}:${v6Parts[2]}:0:0:0:0:0`;
  }
  return 'unknown';
}

// A score below this is treated as a failed assessment. 0.5 is Google's
// own documented default threshold for "likely legitimate" — see
// https://cloud.google.com/recaptcha-enterprise/docs/interpret-assessment.
const MIN_ACCEPTABLE_SCORE = 0.5;

// ─── assessRecaptchaEnterprise ─────────────────────────────────────────────

export const assessRecaptchaEnterprise = onCall(
  {
    enforceAppCheck: true,
    region: 'europe-west1',
    secrets: [recaptchaEnterpriseApiKey],
  },
  async (req): Promise<{
    success: boolean;
    score?: number;
    errorCodes?: string[];
    mode?: 'disabled';
    verificationId?: string;
  }> => {
    // ── 1. Validate input ────────────────────────────────────────────
    const data = (req.data ?? {}) as Record<string, unknown>;
    const token = typeof data.token === 'string' ? data.token.trim() : '';
    if (!token || token.length > 4096) {
      throw new HttpsError('invalid-argument', 'token غير صالح');
    }
    const action = data.action;
    if (action !== 'login' && action !== 'signup') {
      throw new HttpsError('invalid-argument', "action يجب أن يكون 'login' أو 'signup'");
    }
    const subject = typeof data.subject === 'string' ? data.subject.trim().toLowerCase() : '';
    if (!subject || subject.length > 320) {
      throw new HttpsError('invalid-argument', 'معرّف المصادقة غير صالح');
    }
    const subjectHash = createHash('sha256').update(subject).digest('hex');

    // ── 2. IP truncation ─────────────────────────────────────────────
    const trustedIp = req.rawRequest.ip || req.rawRequest.socket?.remoteAddress;
    const ipAddress = truncateIp(trustedIp);

    // ── 3. Rate-limit ────────────────────────────────────────────────
    await db.runTransaction(async (tx) => {
      const state = await readAssessRateLimit(tx, ipAddress);
      writeAssessRateLimit(tx, state);
    });

    // ── 4. Dev fallback (site key or API key unset) ──────────────────
    const siteKey = recaptchaSiteKeyParam.value();
    const apiKey = recaptchaEnterpriseApiKey.value();
    const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || '';
    if (!siteKey || !apiKey || !projectId) {
      // Same fail-closed-in-production posture as legacy CAPTCHA verification (V38
      // hardening) — silent captcha disablement in production is the
      // highest-impact residual security risk.
      const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true';
      if (!isEmulator) {
        logger.error('assessRecaptchaEnterprise: site key, API key, or project id unset in PRODUCTION — refusing to issue disabled-mode success. Set RECAPTCHA_ENTERPRISE_API_KEY via `firebase functions:secrets:set RECAPTCHA_ENTERPRISE_API_KEY` and redeploy.');
        throw new HttpsError(
          'failed-precondition',
          'Bot protection is not configured on the server. Sign-in is disabled until an operator configures reCAPTCHA Enterprise.',
        );
      }
      logger.warn('assessRecaptchaEnterprise: config unset — returning disabled-mode success (dev fallback).');
      return { success: true, score: 1.0, mode: 'disabled' };
    }

    // ── 5. POST to projects.assessments.create ────────────────────────
    let assessRes: Response;
    try {
      assessRes = await fetch(
        `https://recaptchaenterprise.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/assessments?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: { token, siteKey, expectedAction: action },
          }),
        },
      );
    } catch (err) {
      logger.error('assessRecaptchaEnterprise: assessment fetch failed', { err });
      Sentry.captureException(err, { tags: { function: 'assessRecaptchaEnterprise' } });
      // Fail-closed: don't fail-open just because Google's API is
      // unreachable — that would let an attacker DoS it to disable bot
      // protection entirely.
      throw new HttpsError('internal', 'تعذّر التحقق من الحماية، حاول مرة أخرى لاحقًا');
    }

    if (!assessRes.ok) {
      logger.error('assessRecaptchaEnterprise: non-OK status', {
        status: assessRes.status, statusText: assessRes.statusText,
      });
      Sentry.captureMessage(
        `reCAPTCHA Enterprise assessment non-OK: ${assessRes.status} ${assessRes.statusText}`,
        { level: 'error', tags: { function: 'assessRecaptchaEnterprise' } },
      );
      throw new HttpsError('internal', 'تعذّر التحقق من الحماية، حاول مرة أخرى لاحقًا');
    }

    let assessJson: unknown;
    try {
      assessJson = await assessRes.json();
    } catch (err) {
      logger.error('assessRecaptchaEnterprise: response JSON parse failed', { err });
      Sentry.captureException(err, { tags: { function: 'assessRecaptchaEnterprise' } });
      throw new HttpsError('internal', 'تعذّر التحقق من الحماية، حاول مرة أخرى لاحقًا');
    }

    // Shape per https://cloud.google.com/recaptcha-enterprise/docs/reference/rest/v1/projects.assessments
    const d = (assessJson || {}) as Record<string, unknown>;
    const tokenProperties = (d.tokenProperties || {}) as Record<string, unknown>;
    const riskAnalysis = (d.riskAnalysis || {}) as Record<string, unknown>;
    const tokenValid = tokenProperties.valid === true;
    const actionMatches = tokenProperties.action === action;
    const score = typeof riskAnalysis.score === 'number' ? riskAnalysis.score : undefined;
    const reasons = Array.isArray(riskAnalysis.reasons)
      ? (riskAnalysis.reasons as unknown[]).filter((x): x is string => typeof x === 'string')
      : undefined;
    const invalidReason = typeof tokenProperties.invalidReason === 'string' ? tokenProperties.invalidReason : undefined;

    const success = tokenValid && actionMatches && (score === undefined || score >= MIN_ACCEPTABLE_SCORE);
    const errorCodes = success ? undefined : (reasons ?? (invalidReason ? [invalidReason] : ['assessment-failed']));

    // ── 7. Write to captcha_verifications — SAME collection/shape
    //      legacy CAPTCHA's legacy CAPTCHA verification writes, so consumeCaptchaVerification
    //      (auth/captcha.ts) needs zero changes to accept either provider.
    let verificationId: string | undefined;
    try {
      const docRef = await db.collection('captcha_verifications').add({
        action,
        success,
        provider: 'recaptcha-enterprise',
        ...(score !== undefined ? { score } : {}),
        ...(errorCodes !== undefined ? { errorCodes } : {}),
        ip: ipAddress,
        subjectHash,
        timestamp: FieldValue.serverTimestamp(),
        consumedAt: null,
      });
      verificationId = docRef.id;
    } catch (err) {
      logger.error('assessRecaptchaEnterprise: captcha_verifications write failed', { err });
      Sentry.captureException(err, { tags: { function: 'assessRecaptchaEnterprise', phase: 'audit-write' } });
      throw new HttpsError('unavailable', 'تعذر حفظ التحقق الأمني، حاول مرة أخرى');
    }

    logger.info('assessRecaptchaEnterprise completed', {
      action, success, ...(score !== undefined ? { score } : {}), ip: ipAddress,
    });

    return {
      success,
      ...(score !== undefined ? { score } : {}),
      ...(errorCodes !== undefined ? { errorCodes } : {}),
      ...(verificationId !== undefined ? { verificationId } : {}),
    };
  },
);

// Consumption reuses consumeCaptchaVerification from ./captcha.js —
// see that file's export + email-auth.ts's import. No change needed
// there: this function writes to the same captcha_verifications
// collection with the same document shape.
