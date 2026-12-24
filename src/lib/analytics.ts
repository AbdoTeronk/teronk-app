import type { Analytics } from 'firebase/analytics';
import { getFirebaseApp } from './firebase';
import { hasAnalyticsConsent } from './cookie-consent';

import { createLogger } from './logger';
const log = createLogger('lib:analytics');

// ─── Firebase Analytics (GA4) ────────────────────────────────────────────────
// Lazily initialized: isSupported() rejects in unsupported environments
// (SSR, some in-app webviews, no IndexedDB/cookies) so we never throw there.
// Every call below is fire-and-forget and swallows errors — analytics must
// never break the app or block a user action.
//
// V20.2: gated on explicit analytics cookie consent (GDPR Art. 7). If the
// user hasn't accepted analytics cookies via the CookieConsent banner, the
// analytics instance is NEVER initialized — GA4 isn't loaded, no events
// are queued, no `_ga` cookie is set. This is a hard gate at the SDK
// level, not just at the logEvent call site, so a forgotten call site
// can't accidentally fire before the consent check.

let analyticsInstance: Analytics | null = null;
let analyticsInitPromise: Promise<Analytics | null> | null = null;
// Cached consent flag — refreshed via the storage event below so a
// same-tab consent change (CookieConsent dispatches a custom event)
// takes effect immediately without a reload.
let analyticsConsentGranted = hasAnalyticsConsent();

if (typeof window !== 'undefined') {
  // Listen for consent changes from the same tab (CookieConsent dispatches
  // a custom event on setCookieConsent). Cross-tab changes are picked up
  // by the native 'storage' event.
  const refresh = (): void => {
    const next = hasAnalyticsConsent();
    if (next === analyticsConsentGranted) return;
    analyticsConsentGranted = next;
    if (!next) {
      // Consent was WITHDRAWN — drop the cached instance so subsequent
      // calls early-return. GA4's own cookies persist until the user
      // clears them, but no new events will be sent.
      analyticsInstance = null;
      analyticsInitPromise = null;
    }
  };
  window.addEventListener('teronk:cookie-consent-change', refresh);
  window.addEventListener('storage', (e) => {
    if (e.key === 'teronk_cookie_consent') refresh();
  });
}

async function getAnalyticsInstance(): Promise<Analytics | null> {
  // V20.2: hard gate — never initialize GA4 without explicit consent.
  if (!analyticsConsentGranted) return null;
  if (analyticsInstance) return analyticsInstance;
  if (!analyticsInitPromise) {
    analyticsInitPromise = (async () => {
      try {
        const app = getFirebaseApp();
        if (!app) return null;
        // V46: dynamic import — keeps the GA4 SDK out of the main bundle
        // until a consenting user actually needs it, matching the
        // lazy-loading pattern used by lib/firebase/app.ts.
        const { getAnalytics, isSupported } = await import('firebase/analytics');
        const supported = await isSupported();
        if (!supported) return null;
        // Re-check consent after the async isSupported() call — the user
        // may have withdrawn consent while we were awaiting.
        if (!analyticsConsentGranted) return null;
        analyticsInstance = getAnalytics(app);
        return analyticsInstance;
      } catch (err) {
        log.warn('[Analytics] Initialization failed:', err instanceof Error ? err : undefined);
        return null;
      }
    })();
  }
  return analyticsInitPromise;
}

/** Generic event logger — use the typed helpers below where possible. */
export async function trackEvent(name: string, params?: Record<string, unknown>): Promise<void> {
  try {
    const analytics = await getAnalyticsInstance();
    if (!analytics) return;
    const { logEvent } = await import('firebase/analytics');
    // logEvent's official type only accepts a fixed union of GA4 event
    // names, but Firebase Analytics fully supports arbitrary custom event
    // names at runtime — cast through the function's own parameter type
    // instead of `any` so this still breaks if the SDK's signature changes.
    logEvent(analytics, name as Parameters<typeof logEvent>[1], params);
  } catch (err) {
    log.warn(`[Analytics] Failed to log "${name}":`, err instanceof Error ? err : undefined);
  }
}

export async function identifyAnalyticsUser(uid: string | null): Promise<void> {
  try {
    const analytics = await getAnalyticsInstance();
    if (!analytics) return;
    const { setUserId } = await import('firebase/analytics');
    setUserId(analytics, uid);
  } catch (err) {
    log.warn('[Analytics] Failed to set user id:', err instanceof Error ? err : undefined);
  }
}

// ─── Typed app-specific events ───────────────────────────────────────────────

export const analytics = {
  pageView: (tab: string) => trackEvent('screen_view', { screen_name: tab }),

  search: (query: string, resultsCount: number, category?: string) =>
    trackEvent('search', { search_term: query, results_count: resultsCount, category }),

  filterApplied: (filters: Record<string, unknown>) =>
    trackEvent('filter_applied', filters),

  viewProduct: (product: { id: string; title: string; category: string; price: number | null }) =>
    trackEvent('view_item', {
      item_id: product.id,
      item_name: product.title,
      item_category: product.category,
      value: product.price ?? undefined,
    }),

  toggleFavorite: (productId: string, isFavorite: boolean) =>
    trackEvent(isFavorite ? 'add_to_wishlist' : 'remove_from_wishlist', { item_id: productId }),

  contactSeller: (productId: string) => trackEvent('contact_seller', { item_id: productId }),

  publishListing: (product: { id: string; category: string; price: number | null }) =>
    trackEvent('publish_listing', {
      item_id: product.id,
      item_category: product.category,
      value: product.price ?? undefined,
    }),

  login: (method: string) => trackEvent('login', { method }),
  signUp: (method: string) => trackEvent('sign_up', { method }),

  promoteProduct: (productId: string) => trackEvent('promote_listing', { item_id: productId }),
};
