// ============================================================
//  firebase/app-check.ts — App Check (reCAPTCHA Enterprise) singleton
// ============================================================
//
//  Split out from the old monolithic firebase.ts (v35 → v36).
//  App Check is initialized AFTER the FirebaseApp (it needs the app
//  instance) — that's why this lives in its own module rather than
//  inside app.ts.
//
//  V68 fix: switched from ReCaptchaV3Provider to ReCaptchaEnterpriseProvider.
//  Firebase's own docs recommend Enterprise for new integrations (richer
//  fraud/risk signals than v3, and a free tier of 10,000 assessments/month —
//  still compatible with this project's free-tier posture). The two
//  providers are NOT interchangeable: a v3 site key only verifies against
//  v3's endpoint, and an Enterprise site key only verifies against
//  Enterprise's. VITE_RECAPTCHA_SITE_KEY must now hold an Enterprise **Web**
//  key (created in Google Cloud Console → Security → reCAPTCHA Enterprise),
//  registered in Firebase Console → App Check → Apps → register this app
//  with the reCAPTCHA Enterprise provider. Unlike v3, Enterprise needs no
//  separate secret registered in Firebase Console — it authenticates via
//  the Google Cloud project itself (IAM), so the site key alone is enough.
// ============================================================

import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  getToken as getAppCheckToken,
  onTokenChanged,
  type AppCheck,
} from 'firebase/app-check';
import { getFirebaseApp } from './app';
import { createLogger } from '../logger';
import { describeAppCheckFailure, isUuidV4 } from './app-check-debug';

const log = createLogger('firebase:app-check');

let appCheckInstance: AppCheck | null = null;
let appCheckInitialized = false;

/**
 * DEV only. Watches the FIRST token outcome (the SDK is already fetching it
 * because auto-refresh is on, so this adds no extra request) and, if it fails,
 * prints ONE actionable explanation instead of leaving the developer with a
 * wall of identical `exchangeDebugToken 403` lines and the SDK's terse
 * "Fetch server returned an HTTP error status".
 */
function watchFirstTokenOutcome(appCheck: AppCheck): void {
  let unsubscribe: (() => void) | undefined;
  const stop = () => { unsubscribe?.(); };
  unsubscribe = onTokenChanged(appCheck, {
    next: stop,
    error: (err) => {
      log.warn(describeAppCheckFailure(err).hint);
      stop();
    },
  });
}

/**
 * Initializes App Check with the reCAPTCHA Enterprise site key from env.
 * In dev, sets `FIREBASE_APPCHECK_DEBUG_TOKEN = true` so the SDK prints a
 * debug token the developer can register in the Firebase console
 * (reCAPTCHA — v3 or Enterprise — can't reliably issue tokens on
 * localhost otherwise).
 *
 * Safe to call multiple times — the second call is a no-op.
 */
export function initAppCheck(): AppCheck | null {
  if (appCheckInitialized) return appCheckInstance;

  const app = getFirebaseApp();
  if (!app) return null;

  const recaptchaKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY;
  if (!recaptchaKey) {
    log.info('VITE_RECAPTCHA_SITE_KEY not set — App Check disabled.');
    return null;
  }

  if (import.meta.env.DEV) {
    // FIREBASE_APPCHECK_DEBUG_TOKEN isn't part of any public Firebase type —
    // it's an ad-hoc global the SDK reads at init time in dev builds.
    //
    // IMPORTANT: setting this to `true` makes the SDK mint a NEW random
    // debug token per browser/origin every time storage is cleared, and
    // print it to console for manual registration in Firebase Console.
    // On a phone (different origin than localhost, and storage that gets
    // cleared often) that means App Check silently starts rejecting
    // requests again after working once.
    //
    // Fix: use ONE fixed token string (set VITE_APPCHECK_DEBUG_TOKEN in
    // .env.local and register that same string in Firebase Console →
    // App Check → Apps → Manage debug tokens). Same token works from any
    // device/browser in dev, forever — nothing to re-register.
    const fixedDebugToken = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN;
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      fixedDebugToken || true;
    if (!fixedDebugToken) {
      log.warn(
        'VITE_APPCHECK_DEBUG_TOKEN not set — falling back to a random debug token per device/origin. ' +
          'Set VITE_APPCHECK_DEBUG_TOKEN in .env.local to a fixed UUID and register it once in Firebase Console to fix this permanently.'
      );
    } else if (!isUuidV4(fixedDebugToken)) {
      // A registered debug token bypasses App Check for whoever knows it, so
      // it must be unguessable. Never type one by hand.
      log.warn(
        'VITE_APPCHECK_DEBUG_TOKEN is not a random v4 UUID — a guessable debug token lets anyone bypass App Check. ' +
          'Generate one with:  node -p "crypto.randomUUID()"  then register it in Firebase Console → App Check → Manage debug tokens.'
      );
    }
  }

  try {
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(recaptchaKey),
      isTokenAutoRefreshEnabled: true,
    });
    appCheckInitialized = true;
    log.info('Initialized with reCAPTCHA Enterprise.');
    if (import.meta.env.DEV) watchFirstTokenOutcome(appCheckInstance);
    return appCheckInstance;
  } catch (err) {
    log.warn('Init failed', err instanceof Error ? err : undefined);
    return null;
  }
}

/**
 * Returns the current App Check token, or null if App Check isn't
 * initialized / the token request failed. Used by callers that need
 * to attach the token to non-Firebase requests (e.g. Cloudinary
 * signature calls in dev environments where App Check enforcement
 * hasn't been turned on yet).
 */
export const getAppCheckTokenSafe = async (): Promise<string | null> => {
  // Lazy-init on first call so consumers don't need to call initAppCheck
  // themselves at startup — this matches the old behavior where App Check
  // was set up inside getFirebaseApp().
  if (!appCheckInstance) initAppCheck();
  if (!appCheckInstance || !appCheckInitialized) return null;
  try {
    const { token } = await getAppCheckToken(appCheckInstance, false);
    return token;
  } catch {
    return null;
  }
};

export const getAppCheckInstance = (): AppCheck | null => {
  if (!appCheckInitialized) initAppCheck();
  return appCheckInstance;
};
