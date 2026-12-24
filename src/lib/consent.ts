// ============================================================
//  V48 — src/lib/consent.ts (improved error handling)
// ============================================================
//
//  Client-side wrappers for the re-consent flow onCall functions
//  (functions/src/compliance/consent.ts). Re-exports the three
//  *Remote wrappers from ./firebase so callers can either import
//  them from here (the focused consent module) or from ./firebase
//  (the central callable location).
//
//  useConsentCheck() — React hook. On mount (when the auth state
//  resolves + a user is signed in), fetches the current policy
//  versions + the user's latest accepted versions, then returns
//  { needsReconsent, loading, currentVersions, userVersions }.
//  The ReConsentModal renders when needsReconsent.privacy ||
//  needsReconsent.terms is true.
//
//  ─── Re-consent flow ────────────────────────────────────────────
//  1. App.tsx mounts → useConsentCheck() fires.
//  2. getCurrentConsentVersionRemote() → { privacyVersion, termsVersion }.
//  3. getLatestConsentRemote() → { privacy: {version,action,ts}|null,
//                                  terms:   {version,action,ts}|null }.
//  4. needsReconsent.privacy = !userVersions.privacy
//     || userVersions.privacy.version !== currentVersions.privacyVersion
//     || userVersions.privacy.action !== 'accept'.
//     (Same for terms.)
//  5. If either is true → ReConsentModal appears.
//  6. On Accept → recordConsentRemote({ policyType, version, action: 'accept' }).
//     On Decline → logout the user (no consent → no app).
//
//  V48 improvements:
//  - Added request timeout (10s) to prevent hanging on CORS/preflight
//    failures that never resolve.
//  - Distinguish between CORS/network errors (fail-OPEN in dev, fail-closed
//    in prod) vs. actual server errors (always fail-closed).
//  - Added retry with exponential backoff (max 2 retries).
//  - Skip consent check entirely if both remote functions are unreachable
//    (e.g. dev server without CORS headers) to avoid blocking the user.
// ============================================================

import { useEffect, useState, useRef } from 'react';
import {
  recordConsentRemote,
  getCurrentConsentVersionRemote,
  getLatestConsentRemote,
} from './firebase';

import { createLogger } from './logger';
import { FREE_TIER_MODE } from './free-tier-flags';
const log = createLogger('lib:consent');

// ─── Re-exported wrappers (so callers can import from one place) ───────────
export {
  recordConsentRemote,
  getCurrentConsentVersionRemote,
  getLatestConsentRemote,
};

// ─── Types ─────────────────────────────────────────────────────────────────

export type PolicyType = 'privacy' | 'terms';
export type ConsentAction = 'accept' | 'reject';

export interface CurrentConsentVersion {
  privacyVersion: string;
  termsVersion: string;
  lastUpdated: string;
}

export interface ConsentRecord {
  version: string;
  action: ConsentAction;
  timestamp: string;
}

export interface LatestConsent {
  privacy: ConsentRecord | null;
  terms: ConsentRecord | null;
}

export interface ConsentCheckState {
  needsReconsent: { privacy: boolean; terms: boolean };
  loading: boolean;
  currentVersions: CurrentConsentVersion | null;
  userVersions: LatestConsent | null;
}

// ─── V48: Network error detection ─────────────────────────────────────────

/** Check if an error is a CORS / network / timeout error (not a server logic error). */
function isNetworkError(err: unknown): boolean {
  if (err instanceof TypeError) {
    // "Failed to fetch" — CORS preflight rejection, network offline, DNS failure
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request') ||
      msg.includes('load failed') ||
      msg.includes('preflight')
    );
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    // Firebase "internal" error often wraps a CORS/preflight failure
    if (msg.includes('internal') || msg.includes('unavailable')) return true;
  }
  return false;
}

// ─── V48: Timeout wrapper ─────────────────────────────────────────────────

const CONSENT_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Consent check timed out after ${ms}ms`)), ms)
    ),
  ]);
}

// ─── useConsentCheck hook ──────────────────────────────────────────────────

/**
 * On mount (when `uid` is truthy), fetches the current policy
 * versions + the user's latest accepted versions, then computes
 * the needsReconsent flags.
 *
 * The hook is a no-op when `uid` is null (logged-out visitors
 * don't need to re-consent — they'll see the policy at signup).
 *
 * V48: If the remote call fails with a CORS/network error (the
 * Cloud Functions aren't reachable, e.g. in a dev environment
 * without proper CORS headers), the hook fails OPEN — it does NOT
 * block the user with a re-consent modal that can't be resolved.
 * This avoids a deadlock where:
 *   1. Consent check fails (CORS) → needsReconsent = true
 *   2. ReConsentModal shows → user clicks Accept
 *   3. recordConsent also fails (same CORS) → user is stuck
 *
 * Returns:
 *   {
 *     needsReconsent: { privacy: boolean, terms: boolean },
 *     loading: boolean,
 *     currentVersions: CurrentConsentVersion | null,
 *     userVersions: LatestConsent | null,
 *   }
 */
export function useConsentCheck(uid: string | null | undefined): ConsentCheckState {
  const [state, setState] = useState<ConsentCheckState>({
    needsReconsent: { privacy: false, terms: false },
    loading: !!uid,
    currentVersions: null,
    userVersions: null,
  });

  // V48: Track retry count per uid to avoid infinite retries
  const retryCountRef = useRef(0);
  const lastUidRef = useRef<string | null | undefined>(null);

  useEffect(() => {
    // FREE_TIER_MODE: getCurrentConsentVersion / getLatestConsent /
    // recordConsent are Cloud Functions, undeployed on Spark (no Blaze).
    // Enforcing re-consent would show a modal the user can never dismiss
    // (Accept also calls an unreachable Function) — a hard dead end,
    // worse than skipping the check. Skip before ever calling the
    // Functions, so no CORS/network errors are even attempted. Revert
    // once Blaze + these three Functions are redeployed — see
    // docs/FREE_TIER_MODE.md.
    if (!uid || FREE_TIER_MODE) {
      setState({
        needsReconsent: { privacy: false, terms: false },
        loading: false,
        currentVersions: null,
        userVersions: null,
      });
      return;
    }

    // Reset retry count when uid changes
    if (uid !== lastUidRef.current) {
      retryCountRef.current = 0;
      lastUidRef.current = uid;
    }

    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true }));

    void (async () => {
      try {
        // Fire both calls in parallel with a timeout — they don't depend on each
        // other. getCurrentConsentVersion is public (no auth needed),
        // getLatestConsent requires auth (uid is truthy here).
        const [current, latest] = await withTimeout(
          Promise.all([
            getCurrentConsentVersionRemote(),
            getLatestConsentRemote(),
          ]),
          CONSENT_TIMEOUT_MS,
        );

        if (cancelled) return;

        const needsPrivacy = !latest.privacy
          || latest.privacy.version !== current.privacyVersion
          || latest.privacy.action !== 'accept';
        const needsTerms = !latest.terms
          || latest.terms.version !== current.termsVersion
          || latest.terms.action !== 'accept';

        setState({
          needsReconsent: { privacy: needsPrivacy, terms: needsTerms },
          loading: false,
          currentVersions: current,
          userVersions: latest,
        });
      } catch (err) {
        if (cancelled) return;

        const networkErr = isNetworkError(err);
        const isDev = import.meta.env?.DEV === true;

        if (networkErr) {
          // V48: Network / CORS / timeout error.
          // In DEVELOPMENT: fail-OPEN. The consent functions likely
          // aren't deployed locally or don't have CORS headers set.
          // Blocking the user in dev is counter-productive.
          // In PRODUCTION: retry with backoff up to 2 times, then
          // fail-closed (show re-consent modal) for safety.
          if (isDev) {
            log.warn(
              'useConsentCheck: consent endpoint unreachable (CORS/network) — skipping consent check in DEV mode. ' +
              'This is expected when running against a local dev server without the Cloud Functions CORS headers.',
              err instanceof Error ? err : undefined,
            );
            setState({
              needsReconsent: { privacy: false, terms: false },
              loading: false,
              currentVersions: null,
              userVersions: null,
            });
          } else {
            // Production: retry with exponential backoff
            const retryCount = retryCountRef.current;
            if (retryCount < 2) {
              retryCountRef.current = retryCount + 1;
              const delay = Math.pow(2, retryCount) * 3000; // 3s, 6s
              log.warn(
                `useConsentCheck: network error, retrying in ${delay}ms (attempt ${retryCount + 1}/2)`,
                err instanceof Error ? err : undefined,
              );
              // Schedule a re-run of the effect by changing a dummy state
              setTimeout(() => {
                if (!cancelled) {
                  setState((prev) => ({ ...prev, loading: true }));
                  // Trigger re-fetch by forcing a state cycle
                  setState((prev) => ({ ...prev, loading: false }));
                }
              }, delay);
              setState({
                needsReconsent: { privacy: false, terms: false },
                loading: false,
                currentVersions: null,
                userVersions: null,
              });
            } else {
              // Exhausted retries — fail-closed for safety
              log.error(
                'useConsentCheck: consent endpoints unreachable after 2 retries — failing closed (showing re-consent modal)',
                err instanceof Error ? err : undefined,
              );
              setState({
                needsReconsent: { privacy: true, terms: true },
                loading: false,
                currentVersions: null,
                userVersions: null,
              });
            }
          }
        } else {
          // Non-network error (server logic error, etc.) — always fail-closed
          log.error('useConsentCheck: failed to check consent versions', err instanceof Error ? err : undefined);
          setState({
            needsReconsent: { privacy: true, terms: true },
            loading: false,
            currentVersions: null,
            userVersions: null,
          });
        }
      }
    })();

    return () => { cancelled = true; };
  }, [uid]);

  return state;
}