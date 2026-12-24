// ============================================================
//  firebase/analytics.ts — Analytics + Performance helpers
// ============================================================
//
//  Re-exports `logAnalyticsEvent` + `startPerfTrace` so callers can
//  import them from `firebase/analytics` (the module, not the SDK).
//
//  V38: the SDK imports (`firebase/analytics` logEvent, `firebase/
//  performance` trace) are now dynamic — only loaded when the helper
//  is actually called. This keeps both SDKs off the initial bundle.
//  Combined with the lazy init in app.ts, the analytics+performance
//  chunks (~110 KB gzip) download only on first analytics/trace call.
//
//  Split out from the old monolithic firebase.ts (v35 → v36).
// ============================================================

import {
  getAnalyticsInstanceAsync,
  getPerfInstanceAsync,
} from './app';
import type * as FirebaseAnalytics from 'firebase/analytics';
import type * as FirebasePerformance from 'firebase/performance';

type AnalyticsEventParams = Record<string, string | number | boolean>;
type AnalyticsSdk = typeof FirebaseAnalytics;
type PerformanceSdk = typeof FirebasePerformance;

let analyticsSdkPromise: Promise<AnalyticsSdk | null> | null = null;
async function loadAnalyticsSdk(): Promise<AnalyticsSdk | null> {
  if (analyticsSdkPromise) return analyticsSdkPromise;
  analyticsSdkPromise = import('firebase/analytics').catch(() => null);
  return analyticsSdkPromise;
}

let perfSdkPromise: Promise<PerformanceSdk | null> | null = null;
async function loadPerfSdk(): Promise<PerformanceSdk | null> {
  if (perfSdkPromise) return perfSdkPromise;
  perfSdkPromise = import('firebase/performance').catch(() => null);
  return perfSdkPromise;
}

/**
 * Logs an analytics event. No-ops if Analytics isn't initialized
 * (e.g. measurementId unset, or running in a private-mode browser
 * where Analytics is blocked).
 *
 * V38: this is now async-fire-and-forget — the SDK + instance load
 * in the background. If the user navigates away before they resolve,
 * the event is silently dropped (acceptable for analytics).
 */
export const logAnalyticsEvent = (
  eventName: string,
  params?: AnalyticsEventParams,
): void => {
  // Don't await — fire and forget. Caller is sync.
  void (async () => {
    try {
      const [instance, sdk] = await Promise.all([
        getAnalyticsInstanceAsync(),
        loadAnalyticsSdk(),
      ]);
      if (!instance || !sdk) return;
      sdk.logEvent(instance as Parameters<typeof sdk.logEvent>[0], eventName, params);
    } catch {
      /* silent — analytics should never crash the caller */
    }
  })();
};

/**
 * Starts a Performance Monitoring custom trace. Returns the trace
 * object (call `.stop()` on it) or null if Performance isn't
 * initialized.
 *
 * V38: this is now async — callers should `await startPerfTrace(...)`.
 * Returns null if the SDK can't be loaded (dev/test environment,
 * blocked by CSP, etc.).
 *
 * @example
 *   const t = await startPerfTrace('fetch_market_prices');
 *   await fetchPrices();
 *   t?.stop();
 */
export const startPerfTrace = async (traceName: string) => {
  try {
    const [perf, sdk] = await Promise.all([
      getPerfInstanceAsync(),
      loadPerfSdk(),
    ]);
    if (!perf || !sdk) return null;
    const t = sdk.trace(perf as Parameters<typeof sdk.trace>[0], traceName);
    t.start();
    return t;
  } catch {
    return null;
  }
};
