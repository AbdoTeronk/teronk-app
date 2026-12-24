// Teronk — hardened server-enforced email/password authentication.
// Password auth is never performed directly by the browser. CAPTCHA is
// consumed server-side, password policy is canonical here, and Firebase
// Auth MFA is completed through Identity Toolkit before a custom token is
// issued.

import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret, defineString } from 'firebase-functions/params';
import type { Timestamp } from 'firebase-admin/firestore';
import { auth, db, FieldValue, readRateLimit, writeRateLimit, Sentry } from '../config.js';
import { consumeCaptchaVerification } from './captcha.js';
import { checkIpRateLimit, checkCombinedRateLimit, extractIpHash } from '../rate-limit.js';

const firebaseWebApiKey = defineString('FB_WEB_API_KEY', { default: '' });
const authChallengeKey = defineSecret('AUTH_CHALLENGE_ENCRYPTION_KEY');
const normalizeEmail = (email: string) => email.trim().toLowerCase();
const hashSubject = (value: string) => createHash('sha256').update(value).digest('hex');
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const AUTH_KEY_BYTES = 32;

type Factor = { enrollmentId: string; displayName: string; phoneNumber?: string; type: 'phone' | 'totp' | 'unknown' };

function assertEmail(value: unknown): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', 'البريد الإلكتروني غير صالح');
  const email = normalizeEmail(value);
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpsError('invalid-argument', 'البريد الإلكتروني غير صالح');
  return email;
}

// Canonical server password policy. Keep this aligned with Firebase Console.
// New passwords require 12+ chars, upper/lower case, digit and symbol.
function assertSignupPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) {
    throw new HttpsError('invalid-argument', 'كلمة المرور يجب أن تكون بين 12 و128 حرفًا');
  }
  if (!/[A-Z]/.test(value) || !/[a-z]/.test(value) || !/[0-9]/.test(value) || !/[^A-Za-z0-9]/.test(value)) {
    throw new HttpsError('invalid-argument', 'كلمة المرور يجب أن تحتوي على حرف كبير وحرف صغير ورقم ورمز');
  }
  return value;
}

function assertLoginPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 6 || value.length > 128) {
    throw new HttpsError('invalid-argument', 'بيانات الدخول غير صالحة');
  }
  return value;
}

function getChallengeKey(): Buffer {
  const raw = authChallengeKey.value();
  const key = Buffer.from(raw, 'base64');
  if (key.length !== AUTH_KEY_BYTES) throw new HttpsError('failed-precondition', 'مصادقة الجلسة الآمنة غير مهيأة');
  return key;
}

function encryptSecret(value: string): { ciphertext: string; iv: string; tag: string } {
  const key = getChallengeKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { ciphertext: ciphertext.toString('base64url'), iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url') };
}

function decryptSecret(data: { ciphertext: string; iv: string; tag: string }): string {
  const key = getChallengeKey();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(data.iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(data.tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data.ciphertext, 'base64url')), decipher.final()]).toString('utf8');
}

function parseFactors(value: unknown): Factor[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const x = item as Record<string, unknown>;
    const enrollmentId = typeof x.mfaEnrollmentId === 'string' ? x.mfaEnrollmentId : '';
    if (!enrollmentId) return [];
    const rawType = typeof x.factorId === 'string' ? x.factorId : '';
    const type: Factor['type'] = rawType === 'phone' ? 'phone' : rawType === 'totp' ? 'totp' : 'unknown';
    return [{ enrollmentId, displayName: typeof x.displayName === 'string' ? x.displayName : 'Second factor', ...(typeof x.phoneNumber === 'string' ? { phoneNumber: x.phoneNumber } : {}), type }];
  });
}

async function passwordAuth(email: string, password: string): Promise<{ uid?: string; mfaPendingCredential?: string; factors?: Factor[] }> {
  const apiKey = firebaseWebApiKey.value();
  if (!apiKey) throw new HttpsError('failed-precondition', 'مصادقة البريد الإلكتروني غير مهيأة على الخادم');
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  let body: Record<string, unknown> = {};
  try { body = await response.json() as Record<string, unknown>; } catch { /* generic */ }
  if (response.ok) {
    const uid = typeof body.localId === 'string' ? body.localId : '';
    if (!uid) throw new HttpsError('internal', 'تعذر إكمال تسجيل الدخول');
    return { uid };
  }
  const err = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : {};
  const message = typeof err.message === 'string' ? err.message : '';
  if (message === 'MFA_REQUIRED' && typeof err.mfaPendingCredential === 'string') {
    return { mfaPendingCredential: err.mfaPendingCredential, factors: parseFactors(err.mfaInfo) };
  }
  if (['INVALID_PASSWORD', 'EMAIL_NOT_FOUND', 'USER_DISABLED', 'INVALID_LOGIN_CREDENTIALS'].includes(message)) throw new HttpsError('unauthenticated', 'بيانات الدخول غير صحيحة');
  throw new HttpsError('internal', 'تعذر تسجيل الدخول، حاول مرة أخرى لاحقًا');
}

// V50 P1-4: Enhanced auth rate limiting using multi-layer approach.
// Layer 3 (IP-based) uses sliding window log algorithm for more accurate
// burst protection. Layer 4 (Firestore per-subject) remains for account-specific limits.
async function rateLimitAuth(ipKey: string, subjectHash: string, mode: 'login' | 'signup'): Promise<void> {
  // Layer 4: Per-IP and per-subject Firestore limits (existing behavior)
  await db.runTransaction(async (tx) => {
    const ipState = await readRateLimit(tx, `auth-ip:${ipKey}`, mode === 'login' ? 'emailLoginIp' : 'emailSignupIp');
    writeRateLimit(tx, ipState);
    const subjectState = await readRateLimit(tx, `auth-subject:${subjectHash}`, mode === 'login' ? 'emailLoginSubject' : 'emailSignupSubject');
    writeRateLimit(tx, subjectState);
  });
}

/**
 * V50 P1-4: IP-based sliding window rate limit for auth endpoints.
 * This provides additional protection beyond the fixed-window counters.
 * Uses FAIL-CLOSE behavior - any error blocks the request.
 */
async function rateLimitAuthByIp(ipHash: string, mode: 'login' | 'signup'): Promise<void> {
  if (mode === 'login') {
    // 20 requests per 15 minutes per IP for login attempts
    await checkIpRateLimit(ipHash, 'auth_login', 15 * 60 * 1000, 20);
  } else {
    // 8 requests per hour per IP for signup attempts
    await checkIpRateLimit(ipHash, 'auth_signup', 60 * 60 * 1000, 8);
  }
}

async function createChallenge(email: string, pendingCredential: string, factors: Factor[]): Promise<string> {
  const id = randomBytes(24).toString('base64url');
  const encrypted = encryptSecret(pendingCredential);
  await db.collection('auth_mfa_challenges').doc(id).set({
    emailHash: hashSubject(email),
    pending: encrypted,
    factors,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    usedAt: null,
  });
  return id;
}

async function readChallenge(id: string): Promise<{ ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }> {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(id)) throw new HttpsError('failed-precondition', 'جلسة المصادقة غير صالحة');
  const ref = db.collection('auth_mfa_challenges').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('failed-precondition', 'جلسة المصادقة منتهية أو غير صالحة');
  const data = snap.data() || {};
  const expiresAt = data.expiresAt;
  const expiryMs = typeof expiresAt?.toMillis === 'function' ? expiresAt.toMillis() : expiresAt instanceof Date ? expiresAt.getTime() : 0;
  if (!expiryMs || Date.now() > expiryMs || data.usedAt) throw new HttpsError('failed-precondition', 'انتهت جلسة المصادقة');
  return { ref, data };
}

export const emailAuth = onCall({ enforceAppCheck: true, region: 'europe-west1', secrets: [authChallengeKey] }, async (req) => {
  const data = (req.data ?? {}) as Record<string, unknown>;
  const mode = data.mode;
  if (mode !== 'login' && mode !== 'signup') throw new HttpsError('invalid-argument', 'عملية المصادقة غير صالحة');
  const email = assertEmail(data.email);
  const password = mode === 'signup' ? assertSignupPassword(data.password) : assertLoginPassword(data.password);
  const verificationId = typeof data.verificationId === 'string' ? data.verificationId.trim() : '';
  if (!verificationId || verificationId.length > 128) throw new HttpsError('failed-precondition', 'يلزم إكمال التحقق الأمني أولًا');
  await consumeCaptchaVerification({ verificationId, action: mode, subjectHash: hashSubject(email) });

  // V50 P1-4: Extract IP hash once for both Layer 3 and Layer 4 checks
  const ipHash = extractIpHash(req);
  
  // Layer 3: Sliding window IP-based rate limit (NEW - V50)
  await rateLimitAuthByIp(ipHash, mode);
  
  // Layer 4: Existing per-IP + per-subject fixed-window limits
  const trustedIp = req.rawRequest.ip || req.rawRequest.socket?.remoteAddress || 'unknown';
  const ipKey = createHash('sha256').update(trustedIp).digest('hex').slice(0, 32);
  await rateLimitAuth(ipKey, hashSubject(email), mode);

  let uid = '';
  if (mode === 'signup') {
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    const phone = typeof data.phone === 'string' ? data.phone.trim() : '';
    const governorate = typeof data.governorate === 'string' ? data.governorate.trim() : '';
    if (!name || name.length > 120) throw new HttpsError('invalid-argument', 'الاسم غير صالح');
    if (phone.length > 40 || governorate.length > 100) throw new HttpsError('invalid-argument', 'بيانات التسجيل غير صالحة');
    let createdUid: string | null = null;
    try {
      const created = await auth.createUser({ email, password, displayName: name });
      createdUid = created.uid; uid = created.uid;
      try {
        await db.collection('users').doc(uid).set({ uid, name, email, ...(phone ? { phone } : {}), ...(governorate ? { governorate } : {}), provider: 'email', verified: false, createdAt: FieldValue.serverTimestamp() }, { merge: true });
      } catch (profileErr) { await auth.deleteUser(createdUid).catch(() => undefined); throw profileErr; }
    } catch (err: unknown) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code.includes('email-already-exists')) throw new HttpsError('already-exists', 'هذا البريد الإلكتروني مسجل بالفعل');
      if (code.includes('password-does-not-meet-requirements')) throw new HttpsError('invalid-argument', 'كلمة المرور لا تطابق سياسة الأمان');
      if (err instanceof HttpsError) throw err;
      // V48 FIX: unexpected sign-up failures were previously swallowed
      // silently (no Sentry reporting), unlike every other auth module in
      // this codebase (captcha.ts, mfa.ts, roles.ts). Report before mapping
      // to a generic client-safe error.
      Sentry.captureException(err, { tags: { function: 'emailAuthSignup' } });
      throw new HttpsError('internal', 'تعذر إنشاء الحساب، حاول مرة أخرى');
    }
  } else {
    const result = await passwordAuth(email, password);
    if (!result.uid) {
      const challengeId = await createChallenge(email, result.mfaPendingCredential!, result.factors || []);
      return { mfaRequired: true, challengeId, factors: result.factors || [] };
    }
    uid = result.uid;
    const user = await auth.getUser(uid);
    if (user.disabled) throw new HttpsError('permission-denied', 'هذا الحساب معطل');
  }
  return { customToken: await auth.createCustomToken(uid), uid, mfaRequired: false };
});

async function claimMfaAttempt(ref: FirebaseFirestore.DocumentReference, factorId: string): Promise<Record<string, unknown>> {
  let claimed: Record<string, unknown> = {};
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('failed-precondition', 'جلسة المصادقة منتهية أو غير صالحة');
    const data = snap.data() || {};
    const expiresAt = data.expiresAt;
    const expiryMs = typeof expiresAt?.toMillis === 'function' ? expiresAt.toMillis() : 0;
    if (!expiryMs || Date.now() > expiryMs || data.usedAt || data.inProgressAt) throw new HttpsError('failed-precondition', 'جلسة المصادقة مشغولة أو منتهية');
    if (data.selectedFactorId && data.selectedFactorId !== factorId) throw new HttpsError('failed-precondition', 'عامل المصادقة مختلف عن العامل المختار');
    const attempts = typeof data.attempts === 'number' ? data.attempts : 0;
    if (attempts >= 5) throw new HttpsError('resource-exhausted', 'تم تجاوز عدد محاولات المصادقة');
    claimed = data;
    tx.update(ref, { selectedFactorId: factorId, inProgressAt: FieldValue.serverTimestamp(), attempts: attempts + 1 });
  });
  return claimed;
}

async function releaseMfaAttempt(ref: FirebaseFirestore.DocumentReference): Promise<void> {
  await ref.update({ inProgressAt: null }).catch(() => undefined);
}

export const startMfaLogin = onCall({ enforceAppCheck: true, region: 'europe-west1', secrets: [authChallengeKey] }, async (req) => {
  const id = typeof req.data?.challengeId === 'string' ? req.data.challengeId : '';
  const factorId = typeof req.data?.factorId === 'string' ? req.data.factorId : '';
  // AUDIT FIX (P0-3) — MFA start/verify had no IP-based rate limit; only
  // finishMfaLogin's per-challenge 5-attempt counter (claimMfaAttempt)
  // and, for phone factors, a 45s resend cooldown. That leaves the
  // window before a challenge is claimed unprotected against distributed
  // brute-force. checkCombinedRateLimit uses the challenge id as the
  // "subject" (there's no authenticated uid yet at this stage of login).
  if (id) {
    await checkCombinedRateLimit(
      extractIpHash(req), id, 'mfaStart',
      60_000, 20,   // 20/min per IP (covers legitimate resend retries)
      60_000, 10,   // 10/min per challenge
    );
  }
  const { ref, data } = await readChallenge(id);
  const factors = Array.isArray(data.factors) ? data.factors as Factor[] : [];
  const factor = factors.find((f) => f.enrollmentId === factorId);
  if (!factor) throw new HttpsError('invalid-argument', 'عامل المصادقة غير صالح');
  if (factor.type !== 'phone') return { started: true, type: factor.type };
  if (data.selectedFactorId === factorId && data.session && data.sessionCreatedAt) {
    // V48 FIX: `data` is typed as Record<string, unknown> (Firestore raw
    // doc data), so sessionCreatedAt needs an explicit cast to the admin
    // SDK Timestamp type before calling .toMillis(). Guard with a runtime
    // typeof check in case of malformed/legacy documents.
    const sessionCreatedAt = data.sessionCreatedAt as Timestamp | undefined;
    const startedMs = typeof sessionCreatedAt?.toMillis === 'function' ? sessionCreatedAt.toMillis() : 0;
    if (startedMs && Date.now() - startedMs < 45_000) throw new HttpsError('resource-exhausted', 'انتظر قليلًا قبل إعادة إرسال الرمز');
  }
  const apiKey = firebaseWebApiKey.value();
  const pending = decryptSecret(data.pending as { ciphertext: string; iv: string; tag: string });
  const response = await fetch(`https://identitytoolkit.googleapis.com/v2/accounts/mfaSignIn:start?key=${encodeURIComponent(apiKey)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mfaPendingCredential: pending, mfaEnrollmentId: factorId, phoneSignInInfo: {} }) });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new HttpsError('failed-precondition', 'تعذر بدء التحقق بخطوتين');
  const info = body.phoneResponseInfo as Record<string, unknown> | undefined;
  if (!info || typeof info.sessionInfo !== 'string') throw new HttpsError('internal', 'تعذر بدء إرسال رمز التحقق');
  const session = encryptSecret(info.sessionInfo);
  await ref.update({ selectedFactorId: factorId, session, sessionCreatedAt: FieldValue.serverTimestamp() });
  return { started: true, type: 'phone' as const, phoneNumber: factor.phoneNumber };
});

export const finishMfaLogin = onCall({ enforceAppCheck: true, region: 'europe-west1', secrets: [authChallengeKey] }, async (req) => {
  const id = typeof req.data?.challengeId === 'string' ? req.data.challengeId : '';
  const factorId = typeof req.data?.factorId === 'string' ? req.data.factorId : '';
  const code = typeof req.data?.code === 'string' ? req.data.code.trim() : '';
  if (!/^\d{6,8}$/.test(code)) throw new HttpsError('invalid-argument', 'رمز التحقق غير صالح');
  // AUDIT FIX (P0-3) — same rationale as startMfaLogin above. This is
  // the actual code-guessing endpoint, so it's IP-limited independently
  // of the per-challenge 5-attempt counter in claimMfaAttempt (defense
  // in depth: an attacker cycling through many challengeIds from one IP
  // is now also caught by the IP layer).
  if (id) {
    await checkCombinedRateLimit(
      extractIpHash(req), id, 'mfaFinish',
      60_000, 20,   // 20/min per IP
      60_000, 8,    // 8/min per challenge (above the 5-attempt hard cap, so it never masks that error)
    );
  }
  const { ref } = await readChallenge(id);
  const data = await claimMfaAttempt(ref, factorId);
  const factors = Array.isArray(data.factors) ? data.factors as Factor[] : [];
  const factor = factors.find((f) => f.enrollmentId === factorId);
  if (!factor) { await releaseMfaAttempt(ref); throw new HttpsError('invalid-argument', 'عامل المصادقة غير صالح'); }
  const pending = decryptSecret(data.pending as { ciphertext: string; iv: string; tag: string });
  const apiKey = firebaseWebApiKey.value();
  if (!apiKey) throw new HttpsError('failed-precondition', 'مصادقة البريد الإلكتروني غير مهيأة على الخادم');
  const payload: Record<string, unknown> = { mfaPendingCredential: pending, mfaEnrollmentId: factorId };
  if (factor.type === 'phone') {
    if (!data.session) throw new HttpsError('failed-precondition', 'ابدأ إرسال رمز التحقق أولًا');
    payload.phoneVerificationInfo = { sessionInfo: decryptSecret(data.session as { ciphertext: string; iv: string; tag: string }), code };
  } else if (factor.type === 'totp') {
    payload.totpVerificationInfo = { verificationCode: code };
  } else throw new HttpsError('failed-precondition', 'عامل المصادقة غير مدعوم');
  const response = await fetch(`https://identitytoolkit.googleapis.com/v2/accounts/mfaSignIn:finalize?key=${encodeURIComponent(apiKey)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) { await releaseMfaAttempt(ref); throw new HttpsError('unauthenticated', 'رمز المصادقة غير صحيح أو منتهي'); }
  const uid = typeof body.localId === 'string' ? body.localId : '';
  if (!uid) { await releaseMfaAttempt(ref); throw new HttpsError('internal', 'تعذر إكمال المصادقة'); }
  const user = await auth.getUser(uid);
  if (user.disabled) { await releaseMfaAttempt(ref); throw new HttpsError('permission-denied', 'هذا الحساب معطل'); }
  await ref.delete().catch(() => undefined);
  return { customToken: await auth.createCustomToken(uid), uid };
});

export const cleanupExpiredMfaChallenges = onSchedule({ schedule: 'every 1 hours', region: 'europe-west1' }, async () => {
  const now = new Date();
  const snap = await db.collection('auth_mfa_challenges').where('expiresAt', '<', now).limit(500).get();
  if (snap.empty) return;
  const batch = db.batch();
  snap.docs.forEach((doc) => batch.delete(doc.ref));
  await batch.commit();
});
