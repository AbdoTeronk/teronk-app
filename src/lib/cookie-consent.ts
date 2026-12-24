// V20.2 — GDPR Art. 7 / eUKE Privacy Directive cookie consent.
//
// Tracks the user's cookie-consent choice in localStorage. The schema is
// validated on every read (mirroring the schema-validation pattern from
// price-service.ts) so a hand-edited localStorage entry or a future
// schema drift can't accidentally let analytics fire without consent.
//
// The consent record is intentionally minimal: { necessary, analytics,
// marketing, ts }. `necessary` is ALWAYS true (the auth + Firestore
// cookies are required for the app to function at all — exempt from
// consent under GDPR Art. 7(2)). `analytics` gates Firebase Analytics.
// `marketing` is reserved for future ad pixels (currently no marketing
// cookies are set; the gate exists so a future integration can't fire
// without re-prompting).

const CONSENT_KEY = 'teronk_cookie_consent';

export interface CookieConsent {
  /** Always true — auth/Firestore cookies are strictly necessary. */
  necessary: true;
  /** Firebase Analytics (GA4). OFF by default; user opts in via banner. */
  analytics: boolean;
  /** Reserved for future ad/marketing pixels (none today). */
  marketing: boolean;
  /** When the user made (or last updated) their choice. Epoch ms. */
  ts: number;
}

/** All-false-except-necessary record used as the "essential only" choice. */
export const ESSENTIAL_ONLY_CONSENT: CookieConsent = {
  necessary: true,
  analytics: false,
  marketing: false,
  ts: 0, // set by setCookieConsent
};

/**
 * Reads + schema-validates the stored consent record. Returns null if:
 *   - no record exists (the user has not yet seen the banner)
 *   - the record is corrupt JSON
 *   - the record fails the schema check (a hand-edit or a future schema
 *     drift — fail CLOSED: treat as no-consent so the banner re-prompts
 *     and analytics stays off).
 */
export function getCookieConsent(): CookieConsent | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(CONSENT_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const c = parsed as Record<string, unknown>;
    if (
      c.necessary !== true ||
      typeof c.analytics !== 'boolean' ||
      typeof c.marketing !== 'boolean' ||
      typeof c.ts !== 'number' ||
      !Number.isFinite(c.ts)
    ) {
      return null;
    }
    return {
      necessary: true,
      analytics: c.analytics,
      marketing: c.marketing,
      ts: c.ts,
    };
  } catch {
    return null;
  }
}

/** True iff the user has explicitly accepted analytics cookies. */
export function hasAnalyticsConsent(): boolean {
  const c = getCookieConsent();
  return !!c && c.analytics === true;
}

/** Persists a consent record. Adds the timestamp automatically. */
export function setCookieConsent(
  analytics: boolean,
  marketing = false,
): CookieConsent {
  const record: CookieConsent = {
    necessary: true,
    analytics,
    marketing,
    ts: Date.now(),
  };
  try {
    window.localStorage.setItem(CONSENT_KEY, JSON.stringify(record));
  } catch {
    // localStorage may be unavailable (private mode, quota) — analytics
    // will simply not fire this session, which is the GDPR-safe default.
  }
  // Notify same-tab listeners (analytics.ts subscribes on import).
  window.dispatchEvent(new CustomEvent('teronk:cookie-consent-change', { detail: record }));
  return record;
}
