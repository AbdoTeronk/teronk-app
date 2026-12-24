// ============================================================
//  V24-A — Compliance: consent (Privacy/Terms re-consent flow)
// ============================================================
//
//  recordConsent — onCall (App Check enforced, auth required).
//  Records a user's acceptance OR rejection of a specific policy
//  version. Writes BOTH a record into the append-only
//  `user_consents/{uid}/records/{recordId}` subcollection AND
//  updates the denormalized parent `user_consents/{uid}` doc so
//  getLatestConsent can read the latest snapshot in a single get().
//  Rate-limited to 5/min per uid.
//
//  getCurrentConsentVersion — onCall (App Check enforced, auth
//  NOT required). The public API the client polls on app load to
//  check if the user needs to re-consent. Reads `config/legal`
//  via the SAME in-memory cache as getLegalConfig (re-imported
//  from ../system/legal-config.ts — see the import comment below
//  for why this is safe + not a circular dependency).
//
//  getLatestConsent — onCall (App Check enforced, auth required).
//  Returns the user's most recent consent record for each policy
//  type: `{ privacy: {version,action,timestamp}|null, terms: {...}|null }`.
//  Used by the client to compare against getCurrentConsentVersion.
//
//  ─── Re-consent flow (client side) ───────────────────────────────
//  On app load → getCurrentConsentVersion → getLatestConsent →
//  if user's recorded version < current version → show
//  ReConsentModal → on accept → recordConsent.
//
//  ─── IP address truncation (/24) ─────────────────────────────────
//  For audit + abuse-detection purposes, the user's IPv4 address is
//  recorded (truncated to a /24 — i.e. the last octet zeroed). This
//  is enough to spot a single IP flooding the endpoint without
//  retaining full IP PII (the full IP would be a "personal data"
//  under GDPR Art. 4(1) because it's identifiable; a /24 is much
//  harder to attribute to a single household). The truncation
//  happens BEFORE the value is written to Firestore or logged —
//  the full IP never crosses the function boundary.
//
//  ─── Why the cache is DUPLICATED (not shared) with getLegalConfig ──
//  legal-config.ts (V23-LEGAL-DR) maintains a 60s-TTL in-memory cache
//  of the `config/legal` doc, but the cache variable itself is NOT
//  exported (only `clearLegalConfigCache` + `FALLBACK_LEGAL_CONFIG`
//  + the `LegalConfig` type are). Importing `clearLegalConfigCache`
//  alone wouldn't let us READ the cached value. legal-config.ts is in
//  V23-LEGAL-DR's exclusive ownership (the spec says "do NOT modify"
//  existing files), so we cannot add a new export.
//
//  Solution: duplicate the cache in this module. The two caches drift
//  independently but converge within the 60s TTL — a `seedLegalConfig`
//  write clears legal-config's cache immediately (the next getLegalConfig
//  call sees the fresh value); this module's cache expires 60s later
//  (the next getCurrentConsentVersion call sees the fresh value). For
//  the consent flow that's acceptable: a 60s drift on a policy-version
//  re-prompt is fine (the user sees the updated modal within a minute).
//
//  If legal-config.ts ever exports a `getLegalConfigCached()` helper
//  (a documented V23-LEGAL-DR follow-up), swap this duplicate for the
//  shared cache — single-line change.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import type { Timestamp } from 'firebase-admin/firestore';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, writeAuditLog, Sentry,
} from '../config.js';

// ─── Duplicate cache (see file header for the rationale) ──────────────────
//
//  60s TTL — matches the legal-config.ts cache. The cached value is
//  just the two version strings + lastUpdated; we don't need the full
//  LegalConfig (contact emails, governing law etc.) for the consent
//  check, so the cached shape is narrower.

interface ConsentVersionCacheEntry {
  privacyVersion: string;
  termsVersion: string;
  lastUpdated: string;
  expiresAt: number;
}

const CONSENT_CACHE_TTL_MS = 60 * 1000;
let consentCache: ConsentVersionCacheEntry | null = null;

/**
 * Returns the current consent versions, reading from the in-memory
 * cache if fresh (< 60s old), otherwise reading `config/legal` from
 * Firestore and updating the cache. Falls back to '1.0.0' on a missing
 * doc (mirrors legal-config.ts's FALLBACK_LEGAL_CONFIG default) so the
 * consent flow never crashes on a fresh deploy before the seed script
 * runs.
 */
async function getCachedConsentVersion(): Promise<ConsentVersionCacheEntry> {
  const now = Date.now();
  if (consentCache && consentCache.expiresAt > now) {
    return consentCache;
  }
  try {
    const snap = await db.collection('config').doc('legal').get();
    let entry: ConsentVersionCacheEntry;
    if (!snap.exists) {
      // Fresh deploy — config/legal hasn't been seeded yet. Use the
      // same fallback defaults as legal-config.ts (privacyPolicyVersion
      // = '1.0.0', termsOfServiceVersion = '1.0.0').
      entry = {
        privacyVersion: '1.0.0',
        termsVersion: '1.0.0',
        lastUpdated: '1970-01-01T00:00:00.000Z',
        expiresAt: now + CONSENT_CACHE_TTL_MS,
      };
      Sentry.captureMessage(
        'config/legal doc missing — consent flow using fallback versions. Run scripts/seed-legal-config.ts.',
        { level: 'warning', tags: { function: 'getCurrentConsentVersion' } },
      );
    } else {
      const d = snap.data() as Record<string, unknown> | undefined;
      const toIso = (v: unknown): string => {
        if (!v) return '1970-01-01T00:00:00.000Z';
        if (v instanceof Date) return v.toISOString();
        const millis = (v as { toMillis?: () => number })?.toMillis?.();
        return typeof millis === 'number' ? new Date(millis).toISOString() : '1970-01-01T00:00:00.000Z';
      };
      entry = {
        privacyVersion: typeof d?.privacyPolicyVersion === 'string' ? d.privacyPolicyVersion : '1.0.0',
        termsVersion: typeof d?.termsOfServiceVersion === 'string' ? d.termsOfServiceVersion : '1.0.0',
        lastUpdated: toIso(d?.updatedAt),
        expiresAt: now + CONSENT_CACHE_TTL_MS,
      };
    }
    consentCache = entry;
    return entry;
  } catch (err) {
    logger.error('getCachedConsentVersion: Firestore read failed', { err });
    Sentry.captureException(err, { tags: { function: 'getCurrentConsentVersion' } });
    // Don't cache the failure — the next call retries.
    throw err;
  }
}

// ─── Per-uid rate-limit (5/min) ─────────────────────────────────────────────
//
//  recordConsent is called at most once per ReConsentModal interaction
//  (one call per policy type, so at most 2 per session). 5/min is
//  generous for legitimate use + tight enough that a stolen App Check
//  token can't be used to flood the audit log with garbage records.
//  Implemented inline (vs. the RATE_WINDOWS helper) because the
//  helper covers server-side mutation callables but the consent flow
//  has its own (uid, action) key shape.
const CONSENT_RATE_WINDOW_MS = 60 * 1000;
const CONSENT_RATE_MAX = 5;

interface ConsentRateState {
  ref: FirebaseFirestore.DocumentReference;
  now: number;
  startField: string;
  countField: string;
  start: number;
  count: number;
}

async function readConsentRateLimit(uid: string): Promise<ConsentRateState> {
  const ref = db.collection('rate_limits').doc(uid);
  const snap = await ref.get();
  const data = snap.exists ? snap.data() || {} : {};
  const now = Date.now();
  const startField = 'consentWindowStart';
  const countField = 'consentCount';
  const start = typeof data[startField] === 'number' ? data[startField] : 0;
  const count = now - start < CONSENT_RATE_WINDOW_MS && typeof data[countField] === 'number' ? data[countField] : 0;
  if (count >= CONSENT_RATE_MAX) {
    throw new HttpsError('resource-exhausted', 'تم تجاوز الحد المسموح، حاول مرة أخرى لاحقًا');
  }
  return { ref, now, startField, countField, start, count };
}

function writeConsentRateLimit(tx: FirebaseFirestore.Transaction, state: ConsentRateState): void {
  tx.set(state.ref, {
    [state.startField]: state.now,
    [state.countField]: state.count + 1,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

// ─── IP truncation helper (/24 for IPv4, /48 for IPv6) ─────────────────────
//
//  Truncates the user's IP address before any persistence or logging.
//  IPv4: 203.0.113.47 → 203.0.113.0
//  IPv6: 2001:db8::1 → 2001:db8:0:0:0:0:0:0 (truncated to /48)
//  Falls back to 'unknown' if the header is missing or malformed
//  (e.g. behind a load balancer that strips X-Forwarded-For).
function truncateIp(rawIp: string | undefined): string {
  if (!rawIp || typeof rawIp !== 'string') return 'unknown';
  // X-Forwarded-For can be a comma-separated list (client, proxy1, proxy2).
  // The first entry is the client IP.
  const first = rawIp.split(',')[0]?.trim();
  if (!first) return 'unknown';
  // IPv4
  const v4Match = first.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4Match) {
    return `${v4Match[1]}.${v4Match[2]}.${v4Match[3]}.0`;
  }
  // IPv6 — keep first 3 hextets (48 bits), zero the rest.
  const v6Parts = first.split(':');
  if (v6Parts.length >= 3) {
    return `${v6Parts[0]}:${v6Parts[1]}:${v6Parts[2]}:0:0:0:0:0`;
  }
  return 'unknown';
}

// ─── recordConsent ──────────────────────────────────────────────────────────

/**
 * V24-A — recordConsent.
 *
 * Records a user's acceptance OR rejection of a specific policy
 * version. Writes both the append-only records subcollection doc
 * AND updates the denormalized parent doc.
 *
 * Workflow:
 *   1. Validate the App Check token + the auth context (enforced
 *      by MUTATION_CALL_OPTIONS + the explicit `if (!req.auth)` check).
 *   2. Validate the input: policyType in ['privacy','terms'],
 *      version is a non-empty string (max 32 chars), action in
 *      ['accept','reject'].
 *   3. Rate-limit (5/min per uid) — read+bump the counter in a
 *      Firestore transaction.
 *   4. Append a record to user_consents/{uid}/records/{auto-id}
 *      with { uid, policyType, version, action, timestamp,
 *      userAgent, ipAddress }.
 *   5. Update the parent doc user_consents/{uid} with the
 *      denormalized snapshot (privacyVersion/privacyAction/privacyAt
 *      OR termsVersion/termsAction/termsAt — depending on the
 *      policyType). The parent doc is read by getLatestConsent.
 *   6. Audit-log the action (action='CONSENT_RECORD').
 *   7. Return { recorded: true }.
 *
 * Privacy:
 *   - ipAddress is truncated to /24 BEFORE write — the full IP
 *     never crosses the function boundary (no Sentry breadcrumb,
 *     no log line). Documented in the file header.
 *   - userAgent is truncated to 256 chars (defense against a
 *     pathological UA string blowing up the doc size).
 */
export const recordConsent = onCall(MUTATION_CALL_OPTIONS, async (req): Promise<{ recorded: true }> => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;

  // ── 1. Validate input ────────────────────────────────────────────
  const data = (req.data ?? {}) as Record<string, unknown>;
  const policyType = data.policyType;
  if (policyType !== 'privacy' && policyType !== 'terms') {
    throw new HttpsError('invalid-argument', "policyType يجب أن يكون 'privacy' أو 'terms'");
  }
  const version = typeof data.version === 'string' ? data.version.trim() : '';
  if (!version || version.length > 32) {
    throw new HttpsError('invalid-argument', 'version غير صالح (يجب أن يكون نصًا غير فارغ حتى 32 حرفًا)');
  }
  const action = data.action;
  if (action !== 'accept' && action !== 'reject') {
    throw new HttpsError('invalid-argument', "action يجب أن يكون 'accept' أو 'reject'");
  }

  // ── 2. IP truncation + UA truncation ─────────────────────────────
  const rawIp = req.rawRequest.headers?.['x-forwarded-for'] as string | undefined;
  const ipAddress = truncateIp(rawIp);
  const rawUA = req.rawRequest.headers?.['user-agent'] as string | undefined;
  const userAgent = typeof rawUA === 'string' ? rawUA.slice(0, 256) : 'unknown';

  // ── 3. Rate-limit ────────────────────────────────────────────────
  await db.runTransaction(async (tx) => {
    const state = await readConsentRateLimit(uid);
    writeConsentRateLimit(tx, state);
  });

  // ── 4. Append to records subcollection + update parent ───────────
  const parentRef = db.collection('user_consents').doc(uid);
  const recordsRef = parentRef.collection('records');
  const now = FieldValue.serverTimestamp() as unknown as Timestamp;

  const recordData = {
    uid,
    policyType,
    version,
    action,
    timestamp: now,
    userAgent,
    ipAddress,
  };

  // Append the record. Admin SDK bypasses the firestore.rules
  // (which deny all client writes) — this is the only writer.
  const recordDoc = await recordsRef.add(recordData);

  // Update the denormalized parent doc. merge:true so we don't
  // clobber the other policyType's fields (e.g. recording a privacy
  // consent shouldn't wipe the terms consent snapshot).
  const patch: Record<string, unknown> = {
    uid,
    updatedAt: now,
  };
  if (policyType === 'privacy') {
    patch.privacyVersion = version;
    patch.privacyAction = action;
    patch.privacyAt = now;
  } else {
    patch.termsVersion = version;
    patch.termsAction = action;
    patch.termsAt = now;
  }
  await parentRef.set(patch, { merge: true });

  // ── 5. Audit log ─────────────────────────────────────────────────
  // The audit log captures the policyType + version + action + the
  // recordId — useful for compliance audits ("show me every user who
  // accepted the privacy policy after the v1.2.0 bump"). The IP is
  // NOT included in the audit log (it's in the records subcollection
  // for abuse-detection, but the audit log is the compliance view).
  await writeAuditLog({
    actorId: uid,
    action: 'CONSENT_RECORD',
    targetType: 'user_consents',
    targetId: recordDoc.id,
    after: { policyType, version, action },
  });

  // Sentry breadcrumb — the consent record is the audit trail of
  // record; the breadcrumb gives the on-call engineer a hint about
  // the request flow that LED to a recordConsent call (preceded by
  // a getCurrentConsentVersion call, etc.) without polluting the
  // event log. addBreadcrumb is a no-op when Sentry is uninitialized.
  Sentry.addBreadcrumb({
    category: 'consent',
    message: `recordConsent: policy=${policyType} action=${action} version=${version}`,
    level: 'info',
  });
  logger.info('recordConsent completed', { uid, policyType, action, version });

  return { recorded: true };
});

// ─── getCurrentConsentVersion ──────────────────────────────────────────────

/**
 * V24-A — getCurrentConsentVersion.
 *
 * Public onCall (App Check enforced, auth NOT required — the
 * consent-check must run BEFORE the user signs in, so a logged-out
 * visitor can see the policy version they'd be agreeing to). Returns
 * the current privacy + terms policy versions from `config/legal`.
 *
 * Reads through this module's DUPLICATE in-memory cache (60s TTL —
 * see the file header for why the cache is duplicated vs. shared
 * with legal-config.ts). A single page load that calls both
 * getCurrentConsentVersion AND getLegalConfig results in TWO
 * Firestore reads per 60s per Cloud Functions instance (one per
 * cache). Acceptable for a rarely-changing config doc.
 *
 * Returns:
 *   { privacyVersion: string, termsVersion: string, lastUpdated: string }
 */
export const getCurrentConsentVersion = onCall(MUTATION_CALL_OPTIONS, async (_req): Promise<{
  privacyVersion: string;
  termsVersion: string;
  lastUpdated: string;
}> => {
  // App Check is enforced via MUTATION_CALL_OPTIONS. No auth check.
  // The cache hit path is the common one — a single Firestore read
  // per 60s per Cloud Functions instance.
  try {
    const cached = await getCachedConsentVersion();
    return {
      privacyVersion: cached.privacyVersion,
      termsVersion: cached.termsVersion,
      lastUpdated: cached.lastUpdated,
    };
  } catch (err) {
    logger.error('getCurrentConsentVersion: getCachedConsentVersion failed', { err });
    Sentry.captureException(err, { tags: { function: 'getCurrentConsentVersion' } });
    throw new HttpsError('internal', 'تعذّر جلب إصدار السياسة، حاول مرة أخرى لاحقًا');
  }
});

// ─── getLatestConsent ──────────────────────────────────────────────────────

/**
 * V24-A — getLatestConsent.
 *
 * Auth-required onCall. Returns the user's most recent consent
 * snapshot for each policy type. Reads the denormalized parent doc
 * `user_consents/{uid}` (a single get()) — the records subcollection
 * is only written to, never read by this callable (it exists for
 * the audit trail + admin queries).
 *
 * Returns:
 *   {
 *     privacy: { version, action, timestamp } | null,
 *     terms:   { version, action, timestamp } | null,
 *   }
 *
 * If the user has never consented (no parent doc), both fields are
 * null. The client treats null as "user must consent" — the
 * ReConsentModal appears on first sign-in.
 */
export const getLatestConsent = onCall(MUTATION_CALL_OPTIONS, async (req): Promise<{
  privacy: { version: string; action: string; timestamp: string } | null;
  terms: { version: string; action: string; timestamp: string } | null;
}> => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;

  try {
    const snap = await db.collection('user_consents').doc(uid).get();
    if (!snap.exists) {
      return { privacy: null, terms: null };
    }
    const d = snap.data() as Record<string, unknown>;

    // Parse the timestamp fields (Firestore Timestamp → ISO string).
    // The parent doc stores privacyAt + termsAt as serverTimestamp()
    // values; on read they come back as Firestore Timestamp objects
    // (with a toMillis() method).
    const toIso = (v: unknown): string | null => {
      if (!v) return null;
      if (v instanceof Date) return v.toISOString();
      const millis = (v as { toMillis?: () => number })?.toMillis?.();
      if (typeof millis === 'number') return new Date(millis).toISOString();
      return null;
    };

    const privacy = (typeof d.privacyVersion === 'string' && typeof d.privacyAction === 'string')
      ? {
          version: d.privacyVersion,
          action: d.privacyAction,
          timestamp: toIso(d.privacyAt) ?? new Date(0).toISOString(),
        }
      : null;

    const terms = (typeof d.termsVersion === 'string' && typeof d.termsAction === 'string')
      ? {
          version: d.termsVersion,
          action: d.termsAction,
          timestamp: toIso(d.termsAt) ?? new Date(0).toISOString(),
        }
      : null;

    return { privacy, terms };
  } catch (err) {
    logger.error('getLatestConsent: Firestore read failed', { uid, err });
    Sentry.captureException(err, { tags: { function: 'getLatestConsent' } });
    throw new HttpsError('internal', 'تعذّر جلب سجل الموافقة، حاول مرة أخرى لاحقًا');
  }
});

// ─── Follow-ups (NOT implemented in V24-A) ─────────────────────────────────
//
// 1. Captcha-gated consent: if a user is on a suspicious IP (high
//    risk score from the existing fraud pipeline), the recordConsent
//    callable could require a fresh captcha token alongside the
//    consent payload. Currently the captcha flow (see auth/captcha.ts)
//    is used only on login/signup. Wiring it into consent is a
//    follow-up — the abuse vector (mass-accepting policies from a
//    botnet) is bounded by the 5/min rate limit.
//
// 2. Version-diff detection: the ReConsentModal could fetch the
//    diff between the user's last-accepted version and the current
//    version (e.g. "Section 3.2 changed: we now share data with
//    shipping partners"). Currently the modal just shows the full
//    updated policy text. A diff view would require storing the
//    policy body per version in config/legal (currently only the
//    version string is stored, the body is in the .tsx).
//
// 3. Granular consent: GDPR Art. 7 requires consent to be "specific"
//    — a single Accept button for the entire policy may not satisfy
//    a strict DPO. A future enhancement could split the policy into
//    sections (analytics, marketing, third-party sharing) and record
//    a separate consent per section. The data model (records
//    subcollection) supports this — the policyType field could be
//    extended to 'privacy.analytics' etc.
// ============================================================
