// ============================================================
//  V23 — Client-side payment wrappers (Stripe + Paymob)
// ============================================================
//
//  Two-gateway architecture:
//
//  - Stripe (default) — international cards. Used by users with a
//    Visa/Mastercard. The client confirms payment on-device via
//    Stripe.js (the publishable key ships to the browser bundle).
//    See createStripePaymentIntentRemote in src/lib/firebase.ts.
//
//  - Paymob (opt-in) — Egypt/MENA local methods (Fawry, Vodafone
//    Cash, Meza, InstaPay, card-in-EGP). The client opens Paymob's
//    hosted-checkout iframe in a new tab; Paymob redirects back to
//    the app after the user completes payment. The webhook
//    (handlePaymobWebhook) updates Firestore asynchronously.
//
//  Why two gateways: Stripe is unavailable to most Egyptian users
//  (no international card). Paymob is the local leader and accepts
//    cash-based + wallet methods that don't need a card at all.
//
//  `usePaymentProvider` resolves which gateway to offer a given user
//  via a 3-step fallback chain (see its JSDoc).
//
//  'use client' safe — no server-only imports.
// ============================================================

// V23 — The two callable wrappers live in src/lib/firebase.ts (the
// central callable location, where the private getFunctionsInstance
// helper is in scope). We re-export them here so callers can either
// import from '../lib/firebase' (the kitchen-sink file) or from
// '../lib/payments' (the focused payment module). The helpers below
// (openPaymobIframe + usePaymentProvider) are payment-specific so
// they live here, not in firebase.ts.
export {
  createPaymobPaymentKeyRemote,
  refundPaymobPaymentRemote,
} from './firebase';

export type PaymentProvider = 'stripe' | 'paymob';

/**
 * V23 — Open the Paymob hosted-checkout iframe URL in a new browser tab.
 *
 * We use window.open (new tab) instead of an embedded iframe because:
 *   - Paymob's iframe sets strict X-Frame-Options that can conflict
 *     with the app's CSP frame-ancestors 'none' (the app's CSP is in
 *     firebase.json, owned by another agent).
 *   - A new tab avoids iframe sandbox issues with 3DS redirects (Paymob
 *     may redirect to the issuing bank's 3DS page, which itself may
 *     set X-Frame-Options: DENY — embedding it would break).
 *   - The user can complete payment in the new tab, then return to
 *     the app; the handlePaymobWebhook updates Firestore asynchronously,
 *     so the app's UI updates when the user comes back (the parent
 *     component should poll the promotion_requests doc status or
 *     subscribe to it via onSnapshot).
 *
 * The opener (`noopener,noreferrer`) prevents the new tab from having
 * a reference back to the app's window (defense-in-depth against
 * reverse-tabnabbing — the Paymob tab can't navigate the app's tab
 * to a phishing URL).
 *
 * Returns the URL the caller can show as a fallback link if the
 * pop-up is blocked (mobile browsers, aggressive ad-blockers).
 */
export const openPaymobIframe = (iframeUrl: string): string => {
  if (typeof window === 'undefined' || typeof window.open !== 'function') {
    // SSR / non-browser context — return the URL so the caller can
    // render a manual link.
    return iframeUrl;
  }
  const win = window.open(iframeUrl, '_blank', 'noopener,noreferrer');
  if (!win) {
    // Pop-up blocked — caller should fall back to a manual link.
    return iframeUrl;
  }
  return iframeUrl;
};

// ─── usePaymentProvider hook ───────────────────────────────────────────────
//
//  Resolves which gateway ('stripe' | 'paymob') to offer a given user.
//  Fallback chain:
//    1. users/{uid}.paymentProvider — explicit user preference (set
//       via the ProfileView "payment method" toggle, or via a future
//       remote-config A/B test). If 'stripe' or 'paymob', use it.
//    2. Locale — Arabic ('ar') users default to 'paymob' (Egypt is
//       Teronk's primary market and most Arabic-speaking users don't
//       have international cards). Other locales default to 'stripe'.
//    3. Remote-config flag — fetched from Firestore config/
//       defaultPaymentProvider if set (lets an operator flip the
//       default for ALL users without a deploy). Defaults to 'stripe'.
//
//  This is a HOOK (not a plain function) because step 1 + 3 require
//  async reads. It returns a discriminated union so the caller can
//  show a loading state while the reads are in flight.

export type PaymentProviderResolution =
  | { state: 'loading' }
  | { state: 'ready'; provider: PaymentProvider; source: 'profile' | 'locale' | 'remote-config' };

export interface UsePaymentProviderInput {
  uid?: string | null;
  locale: string;
  /** Optional pre-fetched profile.paymentProvider (skips the Firestore read). */
  profilePaymentProvider?: PaymentProvider | null;
  /** Optional pre-fetched remote-config default (skips the Firestore read). */
  remoteConfigDefault?: PaymentProvider | null;
}

/**
 * V23 — Resolve the user's preferred payment provider. See the
 * fallback-chain JSDoc above. Pure function (not a React hook) so it
 * can be unit-tested in isolation + called from non-component code
 * (e.g. the analytics layer).
 *
 * Returns synchronously — the caller is expected to pre-fetch the
 * profile + remote-config values (the typical pattern is to read
 * them once in a useEffect and pass them in). The fallback chain is
 * applied in order; the first non-null value wins.
 */
export const resolvePaymentProvider = (input: UsePaymentProviderInput): PaymentProvider => {
  // Step 1: explicit user preference.
  if (input.profilePaymentProvider === 'stripe' || input.profilePaymentProvider === 'paymob') {
    return input.profilePaymentProvider;
  }
  // Step 2: locale-based default. Arabic → Paymob (Egypt primary market).
  if (input.locale === 'ar') {
    return 'paymob';
  }
  // Step 3: remote-config default (if pre-fetched).
  if (input.remoteConfigDefault === 'stripe' || input.remoteConfigDefault === 'paymob') {
    return input.remoteConfigDefault;
  }
  // Final fallback: Stripe (the default gateway, available everywhere).
  return 'stripe';
};

/**
 * V23 — React hook wrapper around resolvePaymentProvider. Returns
 * { state: 'loading' } until the profile + remote-config reads
 * complete, then { state: 'ready', provider, source }. The caller
 * should show a spinner / disable the payment buttons while loading.
 *
 * Re-uses the caller's existing Firestore reads — pass profilePaymentProvider
 * + remoteConfigDefault as props so this hook doesn't duplicate the
 * reads (the parent typically already has them in state from
 * onSnapshot subscriptions).
 */
export const usePaymentProvider = (input: UsePaymentProviderInput): PaymentProviderResolution => {
  // Synchronous resolution — the caller pre-fetches the inputs. If
  // both profilePaymentProvider + remoteConfigDefault are undefined
  // (still loading), we return 'loading' so the caller can show a
  // spinner. As soon as either is defined (or the locale fallback
  // kicks in), we resolve.
  const profileLoading = input.uid && input.profilePaymentProvider === undefined;
  const remoteLoading = input.remoteConfigDefault === undefined;
  if (profileLoading || remoteLoading) {
    return { state: 'loading' };
  }
  const provider = resolvePaymentProvider(input);
  const source: 'profile' | 'locale' | 'remote-config' =
    input.profilePaymentProvider ? 'profile'
    : input.locale === 'ar' ? 'locale'
    : input.remoteConfigDefault ? 'remote-config'
    : 'locale';
  return { state: 'ready', provider, source };
};
