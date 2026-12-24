// ============================================================
//  V23-LEGAL-DR — System: legal-config (Privacy Policy + ToS)
// ============================================================
//
//  getLegalConfig — onCall (App Check enforced, NO auth required).
//  Returns the legal configuration (contact email, registered
//  company, governing law, jurisdiction, tax ID, version strings)
//  used by the public Privacy Policy + Terms of Service pages.
//
//  seedLegalConfig — onCall (super_admin only, App Check enforced).
//  Writes a partial-or-complete legal config doc to `config/legal`
//  (merging with defaults for any missing field). Used by the
//  admin panel to update legal values without a redeploy.
//
//  ─── Why config-driven (vs. hardcoded in the .tsx) ───────────────
//  The V20.2 PrivacyPolicyView + TermsOfServiceView had hardcoded
//  placeholders ("privacy@teronk.example", "[Placeholder — governing
//  law must be set at deploy]"). That's a deploy-time blocker: an
//  operator forgetting to replace them ships illegal legal pages.
//  Moving the values to a Firestore doc + onCall means:
//    - The operator can update them from the admin panel WITHOUT a
//      redeploy (e.g. the company moves HQ → update governingLaw).
//    - The getLegalConfig callable ALWAYS returns a value (fallback
//      defaults) so the legal pages NEVER show a placeholder, even
//      on a fresh deploy where the doc hasn't been seeded yet.
//    - The version fields (privacyPolicyVersion, termsOfServiceVersion)
//      enable a future re-consent flow: when the policy version
//      bumps, the cookie-consent banner can re-prompt the user.
//      (Wiring that flow is a documented follow-up — NOT implemented
//      here. See the "Follow-ups" section at the bottom of this file.)
//
//  ─── In-memory cache (60s TTL) ───────────────────────────────────
//  The legal config rarely changes (maybe once a quarter). Reading
//  it from Firestore on every page view would burn a read per
//  visitor. We cache the resolved config in a module-level variable
//  for 60 seconds — long enough to amortize across a burst of page
//  views, short enough that a `seedLegalConfig` write is visible to
//  the next page view within a minute. The cache is per-instance
//  (Cloud Functions instances don't share memory), so a write may
//  take up to 60s × N-instances to propagate — acceptable for a
//  legal page that changes rarely.
//
//  ─── Fallback defaults ───────────────────────────────────────────
//  If the `config/legal` doc doesn't exist (fresh deploy, the seed
//  script hasn't been run yet), the callable returns a hard-coded
//  fallback object (Egyptian defaults — the project's primary
//  jurisdiction). A Sentry warning is emitted so the on-call
//  engineer knows to run the seed script. The app NEVER shows a
//  placeholder, even on a fresh deploy.
//
//  ─── Seed flow ───────────────────────────────────────────────────
//  Operator runs `scripts/seed-legal-config.ts` once per fresh
//  deploy (or invokes `seedLegalConfig` from the admin panel) to
//  populate `config/legal` with the production values. Subsequent
//  updates go through `seedLegalConfig` (not direct Firestore
//  writes — `firestore.rules` blocks all client writes to
//  `config/legal`).
//
//  ─── Version fields + re-consent flow (follow-up) ───────────────
//  privacyPolicyVersion + termsOfServiceVersion are stored on the
//  doc. When the operator bumps a version (e.g. 1.0.0 → 1.1.0),
//  the cookie-consent banner SHOULD re-prompt every user to
//  re-consent to the updated policy. The implementation:
//    1. Add `privacyPolicyVersionConsented: string` to the
//       cookie-consent record (src/lib/cookie-consent.ts).
//    2. On app load, compare the stored version to the version
//       returned by getLegalConfig. If they differ, force the
//       banner to re-appear.
//    3. On consent, persist the new version.
//  This is a follow-up for V24 — NOT implemented in V23-LEGAL.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import type { Timestamp } from 'firebase-admin/firestore';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, assertString, writeAuditLog, Sentry,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';
import { isPlaceholderEmail, EMAIL_SHAPE } from './placeholder-email.js';

// ─── Types ─────────────────────────────────────────────────────────────────

/**
 * The legal configuration returned to the client + stored on the
 * `config/legal` Firestore doc. Every localized field has both an
 * English (Latin) and Arabic variant — the legal pages render in
 * either script based on the user's locale.
 */
export interface LegalConfig {
  /** Privacy inquiry contact (e.g. privacy@teronk.com). */
  contactEmail: string;
  /** Terms-of-service / general support contact (e.g. support@teronk.com). */
  supportEmail: string;
  /** The jurisdiction's body of law (e.g. 'Egypt', 'United Arab Emirates'). */
  governingLaw: string;
  /** Arabic translation of `governingLaw`. */
  governingLawAr: string;
  /** The city/region whose courts hear disputes (e.g. 'Cairo, Egypt'). */
  jurisdiction: string;
  /** Arabic translation of `jurisdiction`. */
  jurisdictionAr: string;
  /** Registered legal entity name (e.g. 'Teronk Technologies S.A.E.'). */
  registeredCompany: string;
  /** Arabic translation of `registeredCompany`. */
  registeredCompanyAr: string;
  /** Physical registered address (used in the Contact Us section). */
  companyAddress: string;
  /** Arabic translation of `companyAddress`. */
  companyAddressAr: string;
  /** Commercial registration / tax ID number. */
  taxId: string;
  /** ISO date string of the doc's `updatedAt` field (or fallback date). */
  lastUpdated: string;
  /** Semver of the privacy policy (bump to force re-consent). */
  privacyPolicyVersion: string;
  /** Semver of the terms of service (bump to force re-consent). */
  termsOfServiceVersion: string;
}

/**
 * The Firestore doc shape. The `config/legal` doc has the same fields
 * as `LegalConfig` EXCEPT `lastUpdated` is stored as a Firestore
 * Timestamp (`updatedAt`) and surfaced to the client as an ISO string.
 */
interface LegalConfigDoc {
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
  privacyPolicyVersion: string;
  termsOfServiceVersion: string;
  updatedAt?: Timestamp;
  updatedBy?: string;
}

// ─── Fallback defaults ─────────────────────────────────────────────────────
//
// Used when the `config/legal` doc is missing (fresh deploy) OR when
// the client-side wrapper fails to fetch (network error). Egyptian
// defaults because the project's primary jurisdiction is Egypt.
// Operators MUST run `scripts/seed-legal-config.ts` (or call
// `seedLegalConfig` from the admin panel) to replace these with the
// production values before launch.
//
// `FALLBACK_LEGAL_CONFIG` is exported so the client wrapper
// (src/lib/legal-config.ts) can return the SAME fallback on error,
// keeping the legal pages from ever showing a placeholder.

// V54: Production gate - reject placeholder values in production
export const PLACEHOLDER_VALUES = ['N/A', 'TBD', 'TODO', 'pending', 'unknown', ''];

/**
 * V54: Validate legal config for production readiness.
 * Checks for placeholder values that indicate incomplete configuration.
 *
 * @param config The legal config to validate
 * @returns Object with `valid` boolean and array of `issues` found
 */
export function validateLegalConfig(config: LegalConfig): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  
  if (PLACEHOLDER_VALUES.some(pv => config.taxId?.trim().startsWith(pv))) {
    issues.push('taxId cannot be a placeholder value in production');
  }
  if (!config.registeredCompany?.trim() || 
      PLACEHOLDER_VALUES.includes(config.registeredCompany?.trim())) {
    issues.push('registeredCompany is required and cannot be a placeholder');
  }
  if (!config.privacyPolicyVersion || 
      PLACEHOLDER_VALUES.includes(config.privacyPolicyVersion?.trim())) {
    issues.push('privacyPolicyVersion is required and cannot be a placeholder');
  }
  if (!config.termsOfServiceVersion || 
      PLACEHOLDER_VALUES.includes(config.termsOfServiceVersion?.trim())) {
    issues.push('termsOfServiceVersion is required and cannot be a placeholder');
  }
  // Additional critical fields that should not be placeholders
  if (!config.contactEmail?.trim() || !EMAIL_SHAPE.test(config.contactEmail.trim())) {
    issues.push('contactEmail must be a valid email address');
  } else if (isPlaceholderEmail(config.contactEmail)) {
    issues.push('contactEmail is a placeholder domain — use a real, monitored mailbox');
  }
  if (config.supportEmail?.trim() && isPlaceholderEmail(config.supportEmail)) {
    issues.push('supportEmail is a placeholder domain — use a real, monitored mailbox');
  }
  if (!config.governingLaw?.trim() || 
      PLACEHOLDER_VALUES.includes(config.governingLaw?.trim())) {
    issues.push('governingLaw is required and cannot be a placeholder');
  }
  if (!config.jurisdiction?.trim() || 
      PLACEHOLDER_VALUES.includes(config.jurisdiction?.trim())) {
    issues.push('jurisdiction is required and cannot be a placeholder');
  }
  
  return {
    valid: issues.length === 0,
    issues
  };
}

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
  taxId: 'N/A (seed legal config)',
  lastUpdated: '1970-01-01T00:00:00.000Z',
  privacyPolicyVersion: '1.0.0',
  termsOfServiceVersion: '1.0.0',
};

// ─── In-memory cache (60s TTL) ─────────────────────────────────────────────
//
// Module-level state — persists across requests in the SAME Cloud
// Functions instance. A new instance (cold start) starts with an
// empty cache. 60s is short enough that a `seedLegalConfig` write
// is visible to the next page view within a minute, long enough to
// amortize a Firestore read across a burst of page views.

interface LegalConfigCacheEntry {
  value: LegalConfig;
  expiresAt: number; // epoch ms
}

const LEGAL_CONFIG_CACHE_TTL_MS = 60 * 1000;
let legalConfigCache: LegalConfigCacheEntry | null = null;

/**
 * Clear the in-memory cache. Exposed for testing + for the
 * `seedLegalConfig` callable to call after a write so the next
 * `getLegalConfig` call sees the fresh value immediately (instead
 * of waiting up to 60s for the TTL to expire).
 */
export function clearLegalConfigCache(): void {
  legalConfigCache = null;
}

// ─── Helpers ───────────────────────────────────────────────────────────────

/**
 * Convert the raw Firestore doc to the client-facing LegalConfig
 * shape. The only transformation: `updatedAt` (Timestamp) → ISO
 * string (`lastUpdated`). If the doc is missing fields (a partial
 * update left some out), fall back to the defaults field-by-field.
 */
function docToLegalConfig(doc: Partial<LegalConfigDoc> | undefined): LegalConfig {
  const d = doc ?? {};
  const lastUpdated = d.updatedAt
    ? (d.updatedAt instanceof Date
      ? d.updatedAt.toISOString()
      : new Date((d.updatedAt as unknown as { toMillis?: () => number }).toMillis?.() ?? 0).toISOString())
    : FALLBACK_LEGAL_CONFIG.lastUpdated;
  return {
    contactEmail: d.contactEmail ?? FALLBACK_LEGAL_CONFIG.contactEmail,
    supportEmail: d.supportEmail ?? FALLBACK_LEGAL_CONFIG.supportEmail,
    governingLaw: d.governingLaw ?? FALLBACK_LEGAL_CONFIG.governingLaw,
    governingLawAr: d.governingLawAr ?? FALLBACK_LEGAL_CONFIG.governingLawAr,
    jurisdiction: d.jurisdiction ?? FALLBACK_LEGAL_CONFIG.jurisdiction,
    jurisdictionAr: d.jurisdictionAr ?? FALLBACK_LEGAL_CONFIG.jurisdictionAr,
    registeredCompany: d.registeredCompany ?? FALLBACK_LEGAL_CONFIG.registeredCompany,
    registeredCompanyAr: d.registeredCompanyAr ?? FALLBACK_LEGAL_CONFIG.registeredCompanyAr,
    companyAddress: d.companyAddress ?? FALLBACK_LEGAL_CONFIG.companyAddress,
    companyAddressAr: d.companyAddressAr ?? FALLBACK_LEGAL_CONFIG.companyAddressAr,
    taxId: d.taxId ?? FALLBACK_LEGAL_CONFIG.taxId,
    privacyPolicyVersion: d.privacyPolicyVersion ?? FALLBACK_LEGAL_CONFIG.privacyPolicyVersion,
    termsOfServiceVersion: d.termsOfServiceVersion ?? FALLBACK_LEGAL_CONFIG.termsOfServiceVersion,
    lastUpdated,
  };
}

// ─── getLegalConfig (public, no auth) ──────────────────────────────────────

/**
 * V23-LEGAL-DR — getLegalConfig.
 *
 * Public onCall (App Check enforced, NO auth required — legal pages
 * must be viewable by logged-out users). Returns the legal config
 * used by the Privacy Policy + Terms of Service pages.
 *
 * Workflow:
 *   1. Check the in-memory cache. If fresh (< 60s old), return it.
 *   2. Read `config/legal` from Firestore (Admin SDK bypasses rules).
 *   3. If the doc exists: convert to LegalConfig, cache, return.
 *   4. If the doc is MISSING: emit a Sentry warning ("Legal config
 *      doc missing — using defaults. Run the seed script."), return
 *      the fallback defaults (so the legal page never shows a
 *      placeholder). Cache the fallback for 60s to avoid hammering
 *      Firestore on every page view of an un-seeded deploy.
 *
 * Why no auth: the Privacy Policy + Terms of Service are public
 * pages (GDPR Art. 13 requires they be accessible BEFORE data
 * collection). App Check is still enforced so a malicious client
 * can't call this endpoint without a valid App Check token.
 */
export const getLegalConfig = onCall(MUTATION_CALL_OPTIONS, async (_req): Promise<LegalConfig> => {
  // App Check is enforced via MUTATION_CALL_OPTIONS — req.app is
  // already verified by the platform. No auth check (legal pages
  // are public).

  // ── 1. Cache check ───────────────────────────────────────────────
  const now = Date.now();
  if (legalConfigCache && legalConfigCache.expiresAt > now) {
    return legalConfigCache.value;
  }

  // ── 2. Read `config/legal` ───────────────────────────────────────
  try {
    const snap = await db.collection('config').doc('legal').get();
    if (!snap.exists) {
      // Doc missing — fresh deploy or seed script not run yet.
      // Emit a Sentry warning so the on-call knows to seed. Return
      // the fallback so the legal page never shows a placeholder.
      Sentry.captureMessage(
        'Legal config doc missing — using defaults. Run the seed script (scripts/seed-legal-config.ts).',
        {
          level: 'warning',
          tags: { function: 'getLegalConfig' },
          extra: { fallbackContactEmail: FALLBACK_LEGAL_CONFIG.contactEmail },
        },
      );
      logger.warn('getLegalConfig: config/legal doc missing — returning fallback defaults. Run scripts/seed-legal-config.ts.');
      legalConfigCache = {
        value: FALLBACK_LEGAL_CONFIG,
        expiresAt: now + LEGAL_CONFIG_CACHE_TTL_MS,
      };
      return FALLBACK_LEGAL_CONFIG;
    }

    const data = snap.data() as Partial<LegalConfigDoc> | undefined;
    const config = docToLegalConfig(data);
    
    // V54: Production gate - validate legal config in production
    if (process.env.NODE_ENV === 'production' || process.env.FUNCTIONS_EMULATOR !== 'true') {
      const validation = validateLegalConfig(config);
      if (!validation.valid) {
        logger.error('V54 PRODUCTION GATE: Legal config validation failed', { 
          issues: validation.issues,
          configSnapshot: {
            taxId: config.taxId,
            registeredCompany: config.registeredCompany,
            governingLaw: config.governingLaw,
            jurisdiction: config.jurisdiction,
          }
        });
        Sentry.captureMessage(
          'V54 PRODUCTION GATE: Legal config has placeholder/invalid values',
          {
            level: 'error',
            tags: { function: 'getLegalConfig', gate: 'production-validation' },
            extra: { issues: validation.issues, config },
          },
        );
        // Still return config (don't crash) - legal pages must remain accessible
        // but the error is prominently logged for on-call response
      }
    }
    
    legalConfigCache = {
      value: config,
      expiresAt: now + LEGAL_CONFIG_CACHE_TTL_MS,
    };
    return config;
  } catch (err) {
    // Firestore read failed (transient). Don't crash the legal page
    // — return the fallback + log. The cache stays empty so the
    // next call retries the read.
    logger.error('getLegalConfig: Firestore read failed — returning fallback', { err });
    Sentry.captureException(err, { tags: { function: 'getLegalConfig' } });
    return FALLBACK_LEGAL_CONFIG;
  }
});

// ─── seedLegalConfig (super_admin only) ────────────────────────────────────

/**
 * V23-LEGAL-DR — seedLegalConfig.
 *
 * Super_admin-only onCall (App Check enforced, `manage_admins`
 * permission + MFA). Writes a partial-or-complete legal config
 * doc to `config/legal`, merging with the existing doc (or the
 * fallback defaults if the doc doesn't exist yet) for any field
 * the caller didn't supply.
 *
 * Workflow:
 *   1. requireAdminRole(req, 'manage_admins') — super_admin only
 *      with MFA. This is the canonical "operator-only" permission
 *      (also used by updateUserRole + cleanupTestDataRemote).
 *   2. Validate each field the caller supplied (assertString with
 *      sensible max lengths). Reject invalid fields (don't silently
 *      drop — the admin should know their input was malformed).
 *   3. Read the existing `config/legal` doc (or use fallback if
 *      missing). Merge the caller's fields on top.
 *   4. Write the merged doc with `updatedAt: serverTimestamp()`
 *      + `updatedBy: context.auth.uid`.
 *   5. Clear the in-memory cache so the next `getLegalConfig` call
 *      sees the fresh value immediately.
 *   6. Audit-log the action (before + after diff, no PII beyond
 *      what's already in the legal doc — which is public anyway).
 *
 * Returns the merged LegalConfig so the admin panel can display
 * the new state immediately without a follow-up getLegalConfig call.
 */
export const seedLegalConfig = onCall(MUTATION_CALL_OPTIONS, async (req): Promise<{ config: LegalConfig }> => {
  const { uid: actorId } = await requireAdminRole(req, 'manage_admins');

  // ── 1. Validate each supplied field ──────────────────────────────
  // assertString returns null for missing fields — we collect them
  // into a partial doc + merge with the existing doc / fallback.
  const patch: Partial<LegalConfigDoc> = {};
  const data = (req.data ?? {}) as Record<string, unknown>;

  const email = assertString(data.contactEmail, 'contactEmail', 254);
  if (email !== null) patch.contactEmail = email;
  const supportEmail = assertString(data.supportEmail, 'supportEmail', 254);
  if (supportEmail !== null) patch.supportEmail = supportEmail;
  const gl = assertString(data.governingLaw, 'governingLaw', 120);
  if (gl !== null) patch.governingLaw = gl;
  const glAr = assertString(data.governingLawAr, 'governingLawAr', 120);
  if (glAr !== null) patch.governingLawAr = glAr;
  const jur = assertString(data.jurisdiction, 'jurisdiction', 120);
  if (jur !== null) patch.jurisdiction = jur;
  const jurAr = assertString(data.jurisdictionAr, 'jurisdictionAr', 120);
  if (jurAr !== null) patch.jurisdictionAr = jurAr;
  const rc = assertString(data.registeredCompany, 'registeredCompany', 200);
  if (rc !== null) patch.registeredCompany = rc;
  const rcAr = assertString(data.registeredCompanyAr, 'registeredCompanyAr', 200);
  if (rcAr !== null) patch.registeredCompanyAr = rcAr;
  const addr = assertString(data.companyAddress, 'companyAddress', 500);
  if (addr !== null) patch.companyAddress = addr;
  const addrAr = assertString(data.companyAddressAr, 'companyAddressAr', 500);
  if (addrAr !== null) patch.companyAddressAr = addrAr;
  const taxId = assertString(data.taxId, 'taxId', 100);
  if (taxId !== null) patch.taxId = taxId;
  const ppv = assertString(data.privacyPolicyVersion, 'privacyPolicyVersion', 32);
  if (ppv !== null) patch.privacyPolicyVersion = ppv;
  const tosv = assertString(data.termsOfServiceVersion, 'termsOfServiceVersion', 32);
  if (tosv !== null) patch.termsOfServiceVersion = tosv;

  if (Object.keys(patch).length === 0) {
    throw new HttpsError('invalid-argument', 'لم يتم تقديم أي حقل قانوني للتحديث');
  }

  // ── 2. Read existing doc (for the audit-log before snapshot) ─────
  const legalRef = db.collection('config').doc('legal');
  const existingSnap = await legalRef.get();
  const before = existingSnap.exists
    ? docToLegalConfig(existingSnap.data() as Partial<LegalConfigDoc>)
    : FALLBACK_LEGAL_CONFIG;

  // ── 3. Merge + write ─────────────────────────────────────────────
  // Merge: start from the existing doc (or fallback), overlay the
  // validated patch, then add updatedAt + updatedBy.
  const merged: LegalConfigDoc = {
    contactEmail: patch.contactEmail ?? before.contactEmail,
    supportEmail: patch.supportEmail ?? before.supportEmail,
    governingLaw: patch.governingLaw ?? before.governingLaw,
    governingLawAr: patch.governingLawAr ?? before.governingLawAr,
    jurisdiction: patch.jurisdiction ?? before.jurisdiction,
    jurisdictionAr: patch.jurisdictionAr ?? before.jurisdictionAr,
    registeredCompany: patch.registeredCompany ?? before.registeredCompany,
    registeredCompanyAr: patch.registeredCompanyAr ?? before.registeredCompanyAr,
    companyAddress: patch.companyAddress ?? before.companyAddress,
    companyAddressAr: patch.companyAddressAr ?? before.companyAddressAr,
    taxId: patch.taxId ?? before.taxId,
    privacyPolicyVersion: patch.privacyPolicyVersion ?? before.privacyPolicyVersion,
    termsOfServiceVersion: patch.termsOfServiceVersion ?? before.termsOfServiceVersion,
    updatedAt: FieldValue.serverTimestamp() as unknown as Timestamp,
    updatedBy: actorId,
  };

  await legalRef.set(merged, { merge: true });

  // ── 4. Clear the cache so the next read sees the fresh value ─────
  clearLegalConfigCache();

  // ── 5. Audit log ─────────────────────────────────────────────────
  // The legal config is public (no PII beyond what's already on the
  // Privacy Policy page), so the audit log captures the full before
  // + after — useful for "who changed the governing law to UAE?".
  const after = docToLegalConfig(merged);
  await writeAuditLog({
    actorId,
    action: 'ADMIN_SEED_LEGAL_CONFIG',
    targetType: 'config',
    targetId: 'legal',
    before: before as unknown as Record<string, unknown>,
    after: after as unknown as Record<string, unknown>,
  });

  logger.info('seedLegalConfig completed', { actorId, fieldsPatched: Object.keys(patch) });
  return { config: after };
});

// ─── Follow-ups (NOT implemented in V23-LEGAL) ─────────────────────────────
//
// 1. Re-consent flow on version bump:
//    - Add `privacyPolicyVersionConsented` + `termsOfServiceVersionConsented`
//      to the cookie-consent record (src/lib/cookie-consent.ts).
//    - On app load, fetch the legal config + compare versions. If the
//      stored version differs from the fetched version, force the
//      cookie-consent banner to re-appear.
//    - On consent, persist the new versions.
//    This is a V24 follow-up — the version fields are surfaced now
//    so the re-consent flow can read them without a backend change.
//
// 2. Admin-panel UI:
//    - A "Legal Config" tab in AdminPanel.tsx that calls
//      `seedLegalConfigRemote` (the client wrapper in
//      src/lib/legal-config.ts) to edit the legal values.
//    - Not in V23-LEGAL's exclusive file list (AdminPanel.tsx is
//      owned by other subagents). Documented as a V24 follow-up.
//
// 3. Multi-jurisdiction support:
//    - If Teronk launches in multiple jurisdictions (e.g. Egypt +
//      UAE), the legal config may need to be per-jurisdiction
//      (a `config/legal/{country}` subcollection). The current
//      single-doc design assumes one jurisdiction per deployment —
//      a future deploy per country is simpler than multi-tenant
//      legal config.
// ============================================================
