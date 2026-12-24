// ============================================================
//  V70 — src/lib/recaptcha-enterprise.ts
// ============================================================
//
//  Client-side wrapper + React hook for reCAPTCHA Enterprise action
//  assessments on the login/signup forms — replaces legacy CAPTCHA, so the
//  whole app stands on one provider (the same VITE_RECAPTCHA_SITE_KEY
//  already used for App Check — see src/lib/firebase/app-check.ts)
//  instead of two.
//
//  legacy CAPTCHA's code (CaptchaWidget.tsx, lib/captcha.ts, the legacyCaptchaVerification
//  onCall) was left in place unused for a while in case this needed to
//  be reverted; it had no caller anywhere in src/, so it has since been
//  deleted as dead code.
//
//  ─── Why the same key works for both App Check AND this ──────────
//  Firebase App Check's ReCaptchaEnterpriseProvider specifically
//  requires a reCAPTCHA Enterprise key of type "Score" (not
//  "Checkbox") — see Firebase's own App Check docs. A Score-type key
//  is exactly the general-purpose key type `grecaptcha.enterprise
//  .execute()` needs for a standalone action assessment. This is a
//  reasonable inference from the app-check.ts doc comment (already
//  documents the key as an Enterprise "Web"/Score key), not something
//  Claude could verify against a live Google Cloud Console — confirm
//  in Google Cloud Console → Security → reCAPTCHA Enterprise → your
//  key → "Integration type" says "Score" if anything here behaves
//  unexpectedly.
//
//  ─── FREE_TIER_MODE soft-pass (same shape as the old legacy CAPTCHA one) ─
//  The server-side assessRecaptchaEnterprise Cloud Function (see
//  functions/src/auth/recaptcha-enterprise.ts) is undeployed on Spark
//  (no Blaze) — exactly the same constraint legacy CAPTCHA had. verify()
//  still makes the browser run a real reCAPTCHA Enterprise challenge
//  (a genuine deterrent against scripts that can't execute the SDK)
//  but can't get server confirmation of the score. An unverified fallback is permitted only when
//  VITE_ALLOW_UNVERIFIED_RECAPTCHA=true is explicitly set. That setting
//  is a documented risk acceptance for Spark, NOT real bot protection.
//  The default is fail-closed in production; deploy the assessment Function
//  on a trusted backend for real server-side verification.
//
//  ─── useRecaptchaAction(action) hook ───────────────────────────────
//  Same shape as the old useCaptcha(action) so callers (TeronkLogin)
//  barely change: { verify, loading, error }. verify(subject) returns
//  a VerifyCaptchaResult (success/mode) — caller gates form submit on
//  result.success === true.
// ============================================================

import { useCallback, useRef, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { getFunctionsInstance } from './firebase/app';
import { createLogger } from './logger';

const log = createLogger('lib:recaptcha-enterprise');

export type CaptchaAction = 'login' | 'signup';

export interface VerifyCaptchaResult {
  success: boolean;
  score?: number;
  errorCodes?: string[];
  mode?: 'disabled' | 'unverified';
  verificationId?: string;
}

/** An unverified browser token is NOT server-side bot protection.
 * Allowing the Spark fallback is an explicit deployment risk acceptance.
 */
export function getUnverifiedCaptchaResult(allowUnverified: boolean): VerifyCaptchaResult {
  return allowUnverified
    ? { success: true, mode: 'unverified', verificationId: 'free-tier-unverified' }
    : { success: false, mode: 'unverified' };
}

interface GrecaptchaEnterpriseApi {
  ready: (cb: () => void) => void;
  execute: (siteKey: string, opts: { action: string }) => Promise<string>;
}

declare global {
  interface Window {
    grecaptcha?: { enterprise?: GrecaptchaEnterpriseApi };
  }
}

const SCRIPT_SRC_BASE = 'https://www.google.com/recaptcha/enterprise.js';
let loadPromise: Promise<GrecaptchaEnterpriseApi> | null = null;

/**
 * Dynamically loads the reCAPTCHA Enterprise JS SDK for the given site
 * key (only once per key per page — subsequent calls with the SAME key
 * return the cached Promise). Resolves with window.grecaptcha.enterprise.
 */
function loadRecaptchaEnterpriseScript(siteKey: string): Promise<GrecaptchaEnterpriseApi> {
  if (loadPromise) return loadPromise;

  loadPromise = new Promise<GrecaptchaEnterpriseApi>((resolve, reject) => {
    if (typeof window !== 'undefined' && window.grecaptcha?.enterprise) {
      resolve(window.grecaptcha.enterprise);
      return;
    }
    if (typeof document === 'undefined') {
      reject(new Error('loadRecaptchaEnterpriseScript: document not available (SSR)'));
      return;
    }

    const src = `${SCRIPT_SRC_BASE}?render=${encodeURIComponent(siteKey)}`;
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing) {
      const wait = () => {
        if (window.grecaptcha?.enterprise) resolve(window.grecaptcha.enterprise);
        else setTimeout(wait, 50);
      };
      wait();
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.defer = true;

    const timeout = setTimeout(() => {
      reject(new Error('loadRecaptchaEnterpriseScript: SDK load timed out (10s)'));
    }, 10_000);

    script.onload = () => {
      clearTimeout(timeout);
      const wait = () => {
        if (window.grecaptcha?.enterprise) resolve(window.grecaptcha.enterprise);
        else setTimeout(wait, 50);
      };
      wait();
    };
    script.onerror = () => {
      clearTimeout(timeout);
      reject(new Error('loadRecaptchaEnterpriseScript: script.onerror (network/CSP)'));
    };

    document.head.appendChild(script);
  });

  loadPromise.catch(() => { loadPromise = null; });
  return loadPromise;
}

/**
 * Runs a reCAPTCHA Enterprise action assessment and returns the token.
 * Wraps grecaptcha.enterprise.ready() (callback-based) in a Promise.
 */
async function executeRecaptchaAction(siteKey: string, action: CaptchaAction): Promise<string> {
  const enterprise = await loadRecaptchaEnterpriseScript(siteKey);
  return new Promise<string>((resolve, reject) => {
    enterprise.ready(() => {
      enterprise.execute(siteKey, { action }).then(resolve).catch(reject);
    });
  });
}

/**
 * V70: true when `err` is the Firebase callable error thrown by calling
 * an undeployed Cloud Function ('functions/not-found' — FREE_TIER_MODE
 * with no Blaze). Same shape as captcha.ts's isCaptchaFunctionUndeployed
 * — kept as its own local copy (not shared) so this module has no
 * dependency on the legacy CAPTCHA module it's replacing.
 */
export function isAssessFunctionUndeployed(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: unknown }).code === 'functions/not-found'
  );
}

async function assessRecaptchaRemote(params: { token: string; action: CaptchaAction; subject: string }): Promise<VerifyCaptchaResult> {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, VerifyCaptchaResult>(functions, 'assessRecaptchaEnterprise');
  const res = await call(params);
  return res.data;
}

export interface CaptchaHookState {
  verify: (subject: string) => Promise<VerifyCaptchaResult>;
  loading: boolean;
  error: string | null;
}

/**
 * Manages the reCAPTCHA Enterprise lifecycle for one form action.
 * Missing server verification fails closed in production unless the
 * deployment explicitly opts into the documented Spark risk exception.
 */
export function useRecaptchaAction(action: CaptchaAction): CaptchaHookState {
  const siteKey = typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_RECAPTCHA_SITE_KEY as string | undefined
    : undefined;
  const disabled = !siteKey;
  const allowUnverified = import.meta.env.VITE_ALLOW_UNVERIFIED_RECAPTCHA === 'true';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const siteKeyRef = useRef(siteKey);
  siteKeyRef.current = siteKey;

  const verify = useCallback(async (subject: string): Promise<VerifyCaptchaResult> => {
    if (disabled) {
      if (import.meta.env.DEV) {
        log.warn('[recaptcha-enterprise] Site key is unset — verification is disabled in development only.');
        return { success: true, mode: 'disabled', verificationId: 'dev-bypass' };
      }
      const fallback = getUnverifiedCaptchaResult(allowUnverified);
      setError(allowUnverified
        ? 'Server-side CAPTCHA verification is unavailable; Spark fallback is enabled.'
        : 'Server-side CAPTCHA verification is not configured.');
      log.error('[recaptcha-enterprise] Production site key is missing; refusing an implicit bypass.');
      return fallback;
    }

    setLoading(true);
    setError(null);

    try {
      let token: string;
      try {
        token = await executeRecaptchaAction(siteKeyRef.current as string, action);
      } catch (execErr) {
        log.warn('[recaptcha-enterprise] Could not execute browser assessment.',
          execErr instanceof Error ? { message: execErr.message } : undefined);
        const fallback = getUnverifiedCaptchaResult(allowUnverified);
        if (!fallback.success) setError('تعذّر التحقق الأمني. حاول مرة أخرى لاحقًا.');
        return fallback;
      }

      try {
        const result = await assessRecaptchaRemote({ token, action, subject });
        if (!result.success) {
          const msg = result.errorCodes && result.errorCodes.length > 0
            ? result.errorCodes.join(', ')
            : 'Verification failed';
          setError(msg);
        }
        return result;
      } catch (verifyErr) {
        if (isAssessFunctionUndeployed(verifyErr)) {
          log.warn('[recaptcha-enterprise] Server assessment function is not deployed.');
          const fallback = getUnverifiedCaptchaResult(allowUnverified);
          if (!fallback.success) setError('التحقق الأمني من الخادم غير متاح حاليًا.');
          return fallback;
        }
        throw verifyErr;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed';
      setError(msg);
      return { success: false };
    } finally {
      setLoading(false);
    }
  }, [action, disabled, allowUnverified]);

  return { verify, loading, error };
}
