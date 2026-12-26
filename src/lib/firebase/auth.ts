// ============================================================
//  firebase/auth.ts — Firebase Authentication wrappers
// ============================================================
//
//  All email / Google / phone sign-in flows + password reset +
//  email verification + the phone Recaptcha verifier singleton.
//
//  Split out from the old monolithic firebase.ts (v35 → v36).
// ============================================================

import {
  signInWithCustomToken,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  sendPasswordResetEmail,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  linkWithCredential,
  PhoneAuthProvider,
  type ConfirmationResult,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { getAuthInstance, getDb } from './app';
import { startMfaLoginRemote, finishMfaLoginRemote, type MfaFactor } from './functions/email-auth';
import { type AppUserProfile, saveUserProfile } from './firestore';
import { logAnalyticsEvent } from './analytics';

// V48 FIX: named, exported shape for the "MFA step-up required" branch of
// signInWithEmail()'s return union, plus a proper type guard. Callers should
// use isMfaChallenge() instead of ad-hoc `'mfaRequired' in profile` checks —
// that structural check does not reliably narrow the fallthrough branch back
// to AppUserProfile in every TS control-flow path.
export interface MfaChallengeResult {
  mfaRequired: true;
  challengeId: string;
  factors: MfaFactor[];
}

export function isMfaChallenge(
  result: AppUserProfile | MfaChallengeResult
): result is MfaChallengeResult {
  return (result as { mfaRequired?: boolean }).mfaRequired === true;
}

export type { ConfirmationResult } from 'firebase/auth';

interface RegisterPayload {
  email: string;
  password: string;
  name: string;
  phone?: string;
  countryCode?: string;
  governorate?: string;
  provider?: string;
}

export const signUpWithEmailAndDetails = async (
  params: RegisterPayload & { verificationId: string },
): Promise<AppUserProfile> => {
  const auth = getAuthInstance();
  if (!auth) throw new Error('Auth is not initialized');
  const { email, password, name, phone, governorate } = params;
  // FREE_TIER_MODE: TEMPORARY (Spark-tier MVP — no Blaze, emailAuth Cloud
  // Function undeployed): create the account directly via the Firebase Auth
  // client SDK instead of routing through the server-side emailAuth
  // function. This works on Spark with zero billing — Firebase
  // Authentication itself (unlike Cloud Functions) is free on every
  // plan for standard providers (email/password, Google, etc.).
  //
  // Trade-off, stated plainly: the server-side emailAuth function used
  // to re-verify the captcha token (`verificationId`) before creating
  // the account. That re-verification is gone — the client already
  // checked the captcha in TeronkLogin.tsx before calling this, but
  // nothing server-side confirms that check wasn't bypassed. Real,
  // if secondary, reduction in bot-signup protection until Blaze is
  // back and emailAuth is redeployed.
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  logAnalyticsEvent('sign_up', { method: 'email' });
  const profile: AppUserProfile = {
    uid: cred.user.uid, name, email, phone, governorate,
    provider: 'email', verified: false, createdAt: new Date(),
  };
  await saveUserProfile(profile);
  return profile;
};

export const signInWithEmail = async (
  email: string, pass: string, _verificationId: string,
): Promise<AppUserProfile | MfaChallengeResult> => {
  const auth = getAuthInstance();
  const db = getDb();
  if (!auth || !db) throw new Error('Firebase is not initialized');
  // FREE_TIER_MODE: TEMPORARY (Spark-tier MVP — no Blaze, emailAuth Cloud
  // Function undeployed): sign in directly via the Firebase Auth client SDK
  // instead of the server-side emailAuth function. Works on Spark at
  // zero cost. `_verificationId` kept as a parameter (unused) so
  // call sites don't need to change; TeronkLogin.tsx's captcha check
  // still runs before this is called, just without server-side
  // re-verification (see signUpWithEmailAndDetails for the same note).
  //
  // Trade-off: the emailAuth function also handled the MFA login
  // challenge (checking whether the account has a second factor
  // enrolled and returning `mfaRequired` instead of signing in).
  // Regular buyer/seller accounts were never MFA-enrolled (only
  // super_admin accounts are, per firestore.rules adminMfaVerified())
  // so this should be a no-op for ordinary users; MFA-enrolled admin
  // accounts cannot log in via this path until emailAuth is redeployed.
  const cred = await signInWithEmailAndPassword(auth, email, pass);
  logAnalyticsEvent('login', { method: 'email' });
  const snap = await getDoc(doc(db, 'users', cred.user.uid));
  if (snap.exists()) return { ...snap.data(), uid: cred.user.uid } as AppUserProfile;
  return {
    uid: cred.user.uid, name: auth.currentUser?.displayName || 'User',
    email, provider: 'email', createdAt: new Date(),
  } as AppUserProfile;
};

// Popups are unreliable on mobile browsers and are blocked outright inside
// in-app webviews (Instagram/Facebook/TikTok). Use the redirect flow on
// mobile; keep the (faster) popup flow on desktop.
const isMobileDevice = (): boolean =>
  typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

async function upsertGoogleProfile(user: { uid: string; displayName: string | null; email: string | null; photoURL: string | null }): Promise<AppUserProfile> {
  const db = getDb();
  if (!db) throw new Error('Firebase is not initialized');
  const snap = await getDoc(doc(db, 'users', user.uid));
  if (!snap.exists()) {
    const newProfile: AppUserProfile = {
      uid: user.uid,
      name: user.displayName || 'User',
      email: user.email || '',
      avatar: user.photoURL || '',
      provider: 'google',
      createdAt: new Date(),
    };
    await saveUserProfile(newProfile);
    logAnalyticsEvent('sign_up', { method: 'google' });
    return newProfile;
  }
  return { ...snap.data(), uid: user.uid } as AppUserProfile;
}

export const signInWithGoogleAccount = async (): Promise<AppUserProfile | null> => {
  const auth = getAuthInstance();
  if (!auth) throw new Error('Firebase is not initialized');
  const provider = new GoogleAuthProvider();
  try {
    const cred = await signInWithPopup(auth, provider);
    logAnalyticsEvent('login', { method: 'google' });
    return upsertGoogleProfile(cred.user);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (
      isMobileDevice() &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment')
    ) {
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw err;
  }
};

// Call once on app startup (e.g. in a top-level useEffect) to pick up the
// result of the mobile signInWithRedirect() flow above. Returns null if the
// user isn't returning from a redirect sign-in.
export const getGoogleRedirectResult = async (): Promise<AppUserProfile | null> => {
  const auth = getAuthInstance();
  if (!auth) return null;
  const cred = await getRedirectResult(auth);
  if (!cred) return null;
  logAnalyticsEvent('login', { method: 'google' });
  return upsertGoogleProfile(cred.user);
};

export const resetUserPassword = async (email: string): Promise<void> => {
  const auth = getAuthInstance();
  if (!auth) throw new Error('Auth is not initialized');
  await sendPasswordResetEmail(auth, email);
};

export const sendVerificationEmail = async (): Promise<void> => {
  const auth = getAuthInstance();
  if (!auth?.currentUser) throw new Error('No authenticated user');
  await sendEmailVerification(auth.currentUser);
};

// ─── Phone Authentication (Blaze plan required since Sept 2024) ─────────────

let recaptchaVerifierInstance: RecaptchaVerifier | null = null;

export const getPhoneRecaptchaVerifier = (containerId: string): RecaptchaVerifier => {
  const auth = getAuthInstance();
  if (!auth) throw new Error('Auth is not initialized');
  if (!recaptchaVerifierInstance) {
    recaptchaVerifierInstance = new RecaptchaVerifier(auth, containerId, { size: 'invisible' });
  }
  return recaptchaVerifierInstance;
};

export const resetPhoneRecaptchaVerifier = (): void => {
  recaptchaVerifierInstance?.clear();
  recaptchaVerifierInstance = null;
};

export const sendPhoneVerificationCode = async (
  e164Phone: string,
  recaptchaContainerId: string,
): Promise<ConfirmationResult> => {
  const auth = getAuthInstance();
  if (!auth) throw new Error('Auth is not initialized');
  const verifier = getPhoneRecaptchaVerifier(recaptchaContainerId);
  return signInWithPhoneNumber(auth, e164Phone, verifier);
};

export const linkPhoneToCurrentUser = async (
  confirmation: ConfirmationResult,
  code: string,
): Promise<void> => {
  const auth = getAuthInstance();
  if (!auth?.currentUser) throw new Error('No authenticated user to link phone to');
  const credential = PhoneAuthProvider.credential(confirmation.verificationId, code);
  await linkWithCredential(auth.currentUser, credential);
  await saveUserProfile({
    uid: auth.currentUser.uid,
    phone: auth.currentUser.phoneNumber || undefined,
  });
};

export const confirmPhoneVerificationCode = async (
  confirmation: ConfirmationResult,
  code: string,
): Promise<AppUserProfile> => {
  const db = getDb();
  if (!db) throw new Error('Firestore is not initialized');
  const cred = await confirmation.confirm(code);
  const { user } = cred;
  logAnalyticsEvent('login', { method: 'phone' });
  const snap = await getDoc(doc(db, 'users', user.uid));
  if (snap.exists()) return { ...snap.data(), uid: user.uid } as AppUserProfile;
  const newProfile: AppUserProfile = {
    uid: user.uid,
    name: user.displayName || 'Teronk User',
    phone: user.phoneNumber || '',
    provider: 'phone',
    verified: true,
    createdAt: new Date(),
  };
  await saveUserProfile(newProfile);
  logAnalyticsEvent('sign_up', { method: 'phone' });
  return newProfile;
};

export const startEmailMfaLogin = startMfaLoginRemote;
export const finishEmailMfaLogin = finishMfaLoginRemote;

export const completeEmailMfaLogin = async (challengeId: string, factorId: string, code: string): Promise<AppUserProfile> => {
  const auth = getAuthInstance();
  const db = getDb();
  if (!auth || !db) throw new Error('Firebase is not initialized');
  const result = await finishMfaLoginRemote(challengeId, factorId, code);
  await signInWithCustomToken(auth, result.customToken);
  const snap = await getDoc(doc(db, 'users', result.uid));
  if (snap.exists()) return { ...snap.data(), uid: result.uid } as AppUserProfile;
  return { uid: result.uid, name: auth.currentUser?.displayName || 'User', email: auth.currentUser?.email || '', provider: 'email', createdAt: new Date() } as AppUserProfile;
};
