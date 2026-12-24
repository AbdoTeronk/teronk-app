// ============================================================
//  Feature flags
// ============================================================
// A few features are built and working but deliberately switched off
// for the initial launch — not because they're broken, but because they
// carry a cost or a review burden that isn't worth paying yet at low
// user volume. Flip these to `true` once the reason below no longer
// applies; no other code changes needed.
//
// V21 Phase 37: feature flags now also support server-side overrides
// via Firebase Remote Config (see `./remote-config.ts`) and per-user
// percentage rollouts via `isFeatureEnabledForUser(key, uid)`. Use the
// `useFeatureFlag(key)` React hook in components so a Remote Config
// refresh re-renders them automatically.
// ============================================================

import { useEffect, useState } from 'react';
import { rcBoolArbitrary, initRemoteConfig } from './remote-config';

// Keys accepted by `isFeatureEnabledForUser` / `useFeatureFlag`. Keep
// this list in sync with the FEATURE_FLAGS object below — both must
// agree for the runtime guard in isFeatureEnabledForUser to be useful.
export type FeatureFlagKey =
  | 'ENABLE_PHONE_LOGIN'
  | 'ENABLE_VENDOR_VERIFICATION'
  // V21 Phase 37 — new global-flags. All default to `true` because the
  // V21 features are implemented and active; an operator can flip them
  // off via Remote Config without a deploy.
  | 'enableSearch'
  | 'enableGeoSearch'
  | 'enableFraudDetection'
  | 'enableAiGateway'
  | 'enableModerationPipeline'
  | 'enablePaymentsV2'
  | 'enableI18n'
  | 'enableA11yEnhancements';

export const FEATURE_FLAGS: Record<FeatureFlagKey, boolean | number> = {
  // Requires the Blaze (pay-as-you-go) plan + the "Phone" provider enabled
  // in Firebase Console — each sign-in costs a real SMS. Most users will
  // sign in with Google/Email anyway. Turn on once phone-first users are
  // a real share of signups and the SMS cost is worth it.
  ENABLE_PHONE_LOGIN: false,

  // Vendor verification asks sellers to upload a photo of a government ID.
  // Handling identity documents responsibly (storage, retention, who can
  // view them, how long they're kept) needs a real policy in place before
  // this collects anyone's ID — not just working code. Turn on once that
  // policy exists.
  ENABLE_VENDOR_VERIFICATION: false,

  // V21 Phase 37 — all default to `true` (the V21 features are
  // implemented and active). Operators can flip any of them off via
  // Remote Config without a redeploy.
  enableSearch: true,
  enableGeoSearch: true,
  enableFraudDetection: true,
  enableAiGateway: true,
  enableModerationPipeline: true,
  enablePaymentsV2: true,
  enableI18n: true,
  enableA11yEnhancements: true,
};

// ── Remote Config overrides ────────────────────────────────────────────────
//
// Map a FeatureFlagKey to the Remote Config boolean key that overrides
// its local default. Only V21-flagged keys are wired (the legacy
// ENABLE_PHONE_LOGIN / ENABLE_VENDOR_VERIFICATION stay local-only —
// they involve real-world compliance considerations that shouldn't be
// flipped remotely by accident).
const REMOTE_CONFIG_KEYS: Partial<Record<FeatureFlagKey, string>> = {
  enableSearch: 'ff_enable_search',
  enableGeoSearch: 'ff_enable_geo_search',
  enableFraudDetection: 'ff_enable_fraud_detection',
  enableAiGateway: 'ff_enable_ai_gateway',
  enableModerationPipeline: 'ff_enable_moderation_pipeline',
  enablePaymentsV2: 'ff_enable_payments_v2',
  enableI18n: 'ff_enable_i18n',
  enableA11yEnhancements: 'ff_enable_a11y_enhancements',
};

/**
 * Returns the local default for `key`. Numeric values are treated as
 * a percentage-rollout config (0-100) by `isFeatureEnabledForUser`.
 */
export function isFeatureEnabled(key: FeatureFlagKey): boolean {
  const v = FEATURE_FLAGS[key];
  return typeof v === 'boolean' ? v : v > 0;
}

/**
 * Returns the live flag value, preferring Remote Config when available.
 * Returns the local default before Remote Config has fetched, or if
 * Firebase is not yet initialized (e.g. during SSR / unit tests).
 *
 * `rcBoolArbitrary` returns `null` for keys not present in the published
 * Remote Config (so an unset key doesn't masquerade as `false`). Only a
 * genuinely published boolean value overrides the local default.
 */
export function getLiveFeatureFlag(key: FeatureFlagKey): boolean {
  const rcKey = REMOTE_CONFIG_KEYS[key];
  if (rcKey) {
    try {
      const remote = rcBoolArbitrary(rcKey);
      if (remote !== null) return remote;
    } catch {
      /* fall through to local default */
    }
  }
  return isFeatureEnabled(key);
}

// ── Per-user percentage rollout ────────────────────────────────────────────

/**
 * djb2 string hash — stable, dependency-free, fast. Returns a 32-bit
 * unsigned integer. Used to map (uid + key) → a bucket in [0, 99] for
 * percentage-based rollouts. Two users with the same uid always land
 * in the same bucket, so their experience is consistent across reloads.
 */
function hashUidKey(uid: string, key: string): number {
  const s = `${uid}:${key}`;
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  }
  return h;
}

/**
 * Per-user rollout gate. If the flag value is a number (0-100), the
 * user is included iff `hashUidKey(uid, key) % 100 < value`. If the
 * flag is a plain boolean, it's returned directly. Use this for any
 * flag whose rollout you want to graduate beyond "all / nothing".
 */
export function isFeatureEnabledForUser(key: FeatureFlagKey, uid: string): boolean {
  const v = FEATURE_FLAGS[key];
  if (typeof v === 'number') {
    if (v <= 0) return false;
    if (v >= 100) return true;
    if (!uid) return false; // no uid → can't hash → safe default: off
    return hashUidKey(uid, key) % 100 < v;
  }
  return getLiveFeatureFlag(key);
}

// ── React hook ─────────────────────────────────────────────────────────────

/**
 * React hook that returns the current live value of `key`. Re-renders
 * the calling component when Remote Config activates a new value
 * (listens to a window event dispatched by `initRemoteConfig` if a
 * future change adds one; today it consults rcBool synchronously on
 * each render). Prefer this over `isFeatureEnabled` in component code.
 */
export function useFeatureFlag(key: FeatureFlagKey): boolean {
  const [enabled, setEnabled] = useState<boolean>(() => getLiveFeatureFlag(key));

  useEffect(() => {
    // Trigger an initial Remote Config fetch so the flag's live value
    // converges to the server-side value as soon as the network allows.
    // The fetch is non-blocking; the hook re-checks on completion.
    let cancelled = false;
    initRemoteConfig()
      .then(() => {
        if (!cancelled) setEnabled(getLiveFeatureFlag(key));
      })
      .catch(() => { /* local default still applies */ });
    return () => { cancelled = true; };
  }, [key]);

  return enabled;
}
