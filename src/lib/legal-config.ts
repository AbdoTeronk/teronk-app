// ============================================================
//  V23-LEGAL-DR — Legal config client wrapper + hook
// ============================================================
//
//  getLegalConfigRemote — wraps the `getLegalConfig` onCall. Used
//  by the `useLegalConfig` hook + by the admin-panel legal-config
//  tab to fetch the current legal configuration (contact email,
//  registered company, governing law, jurisdiction, etc.).
//
//  seedLegalConfigRemote — wraps the `seedLegalConfig` onCall
//  (super_admin-only). Used by the admin panel to update the
//  legal config without a redeploy.
//
//  useLegalConfig — React hook that calls `getLegalConfigRemote`
//  once on mount, caches the result in component state, and
//  returns `{ config, loading, error }`. On fetch failure, falls
//  back to the SAME fallback defaults the backend uses (so the
//  legal pages NEVER crash + NEVER show a placeholder).
//
//  `'use client'`-safe — no server-only imports, no Firestore
//  direct reads (the legal config is gated by `firestore.rules`
//  to be admin-SDK-only; clients access it via the onCall only).
// ============================================================

import { useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { getFunctionsInstance } from './firebase';

// ─── Types ─────────────────────────────────────────────────────────────────

/**
 * The legal configuration returned by `getLegalConfig`. Mirrors the
 * `LegalConfig` interface in `functions/src/system/legal-config.ts`.
 * Duplicated here (rather than imported from the functions module)
 * because the functions module ships firebase-admin — bundling it
 * into the client would balloon the JS payload. The duplication is
 * bounded (13 fields) + a TS compile error here would be caught by
 * the parse-check CI step on any change.
 */
export interface LegalConfig {
  contactEmail: string;
  supportEmail: string;
  governingLaw: string;
  governingLawAr: string;
  jurisdiction: string;
  jurisdictionAr: string;
  registeredCompany: string;
  registeredCompanyAr: string;
  companyAddress: string;
  companyAddressAr: string;
  taxId: string;
  lastUpdated: string;
  privacyPolicyVersion: string;
  termsOfServiceVersion: string;
}

/**
 * Fallback config used when the fetch fails (network error, function
 * undeployed, etc.). Mirrors `FALLBACK_LEGAL_CONFIG` in
 * `functions/src/system/legal-config.ts` — kept in sync manually.
 * The legal pages render with these values rather than crashing or
 * showing a placeholder.
 */
export const FALLBACK_LEGAL_CONFIG: LegalConfig = {
  contactEmail: 'support@teronk.com',
  supportEmail: 'support@teronk.com',
  governingLaw: 'Egypt',
  governingLawAr: 'مصر',
  jurisdiction: 'Cairo, Egypt',
  jurisdictionAr: 'القاهرة، مصر',
  registeredCompany: 'Teronk Marketplace',
  registeredCompanyAr: 'سوق تيرونك',
  companyAddress: 'Cairo, Egypt',
  companyAddressAr: 'القاهرة، مصر',
  taxId: 'N/A',
  lastUpdated: '1970-01-01T00:00:00.000Z',
  privacyPolicyVersion: '1.0.0',
  termsOfServiceVersion: '1.0.0',
};

// ─── Wrappers ──────────────────────────────────────────────────────────────

/**
 * Calls the `getLegalConfig` onCall. Returns the legal config or
 * throws on transport error (the `useLegalConfig` hook catches
 * this and falls back to `FALLBACK_LEGAL_CONFIG`).
 *
 * App Check enforcement is on the function side (MUTATION_CALL_OPTIONS).
 * The client SDK automatically attaches the App Check token if the
 * app is initialized with App Check (see src/lib/firebase.ts).
 */
export const getLegalConfigRemote = async (): Promise<LegalConfig> => {
  const functions = getFunctionsInstance();
  if (!functions) {
    throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  }
  const call = httpsCallable<Record<string, never>, LegalConfig>(functions, 'getLegalConfig');
  const res = await call({});
  return res.data;
};

/**
 * Input for `seedLegalConfigRemote` — a partial LegalConfig. Every
 * field is optional; the backend merges the supplied fields with
 * the existing doc (or the fallback defaults if the doc doesn't
 * exist yet).
 */
export interface SeedLegalConfigInput {
  contactEmail?: string;
  supportEmail?: string;
  governingLaw?: string;
  governingLawAr?: string;
  jurisdiction?: string;
  jurisdictionAr?: string;
  registeredCompany?: string;
  registeredCompanyAr?: string;
  companyAddress?: string;
  companyAddressAr?: string;
  taxId?: string;
  privacyPolicyVersion?: string;
  termsOfServiceVersion?: string;
}

/**
 * Calls the `seedLegalConfig` onCall (super_admin-only). Used by
 * the admin panel to update the legal config. Returns the merged
 * config the backend wrote (so the admin panel can display the new
 * state immediately).
 *
 * Throws on permission-denied (caller isn't super_admin with MFA),
 * invalid-argument (a field failed validation), or transport error.
 * The admin panel is responsible for surfacing the error to the
 * operator.
 */
export const seedLegalConfigRemote = async (
  params: SeedLegalConfigInput,
): Promise<{ config: LegalConfig }> => {
  const functions = getFunctionsInstance();
  if (!functions) {
    throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  }
  const call = httpsCallable<SeedLegalConfigInput, { config: LegalConfig }>(
    functions,
    'seedLegalConfig',
  );
  const res = await call(params);
  return res.data;
};

// ─── useLegalConfig hook ───────────────────────────────────────────────────

export interface UseLegalConfig {
  /** The legal config (always defined — falls back on error). */
  config: LegalConfig;
  /** True on first fetch, false after success or error. */
  loading: boolean;
  /** Set if the fetch failed (the config is the fallback). */
  error: Error | null;
}

/**
 * React hook that fetches the legal config on mount + caches it
 * in component state. The legal pages (`PrivacyPolicyView`,
 * `TermsOfServiceView`) consume this so they render with real
 * values instead of hardcoded placeholders.
 *
 * Behavior:
 *   - On mount: `loading=true`, `config=FALLBACK_LEGAL_CONFIG`,
 *     `error=null`.
 *   - On success: `loading=false`, `config=fetched`, `error=null`.
 *   - On error: `loading=false`, `config=FALLBACK_LEGAL_CONFIG`,
 *     `error=the error`. The legal page renders with the fallback
 *     values rather than crashing.
 *
 * The hook intentionally does NOT re-fetch on locale change — the
 * legal config has Arabic + English variants baked in, so a single
 * fetch covers both. A locale change just changes which variant
 * the component reads.
 */
export function useLegalConfig(): UseLegalConfig {
  const [config, setConfig] = useState<LegalConfig>(FALLBACK_LEGAL_CONFIG);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let cancelled = false;
    getLegalConfigRemote()
      .then((cfg) => {
        if (cancelled) return;
        setConfig(cfg);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // Don't crash the legal page — render with the fallback.
        // The error is surfaced for diagnostics but the UI stays up.
        setError(err instanceof Error ? err : new Error(String(err)));
        setConfig(FALLBACK_LEGAL_CONFIG);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { config, loading, error };
}
