// ============================================================
//  firebase/app.ts — Firebase app singleton + initialization
// ============================================================
//
//  This is the SINGLE source of truth for the FirebaseApp instance.
//  All other modules (auth.ts, firestore.ts, functions.ts, analytics.ts,
//  messaging.ts, app-check.ts) import `getFirebaseApp` from here — none
//  of them call `initializeApp` themselves.
//
//  Split out from the old monolithic firebase.ts (v35 → v36).
// ============================================================

import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { getAuth, setPersistence, browserLocalPersistence, type Auth } from 'firebase/auth';
import { getFunctions, type Functions } from 'firebase/functions';
import { createLogger } from '../logger';

const log = createLogger('firebase:app');

// V38: Analytics + Performance SDKs are now lazy-loaded (dynamic import
// only when the corresponding getter is first called). This keeps them
// off the initial-bundle critical path (~110 KB gzip saved) and lets us
// gate Performance on environment (disabled in dev/test to avoid
// polluting metrics). The types below are minimal local interfaces so
// we don't have to import the SDK types eagerly either.
type Analytics = unknown;
type FirebasePerformance = unknown;

// ─── Firebase config (read from Vite env) ──────────────────────────────────
const firebaseConfig = {
  apiKey:            import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain:        import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId:         import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket:     import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId:             import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId:     import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
  databaseURL:       import.meta.env.VITE_FIREBASE_DATABASE_URL,
};

// ─── Singleton slots ───────────────────────────────────────────────────────
let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let functionsInstance: Functions | null = null;
let authInstance: Auth | null = null;
let analyticsInstance: Analytics | null = null;
let perfInstance: FirebasePerformance | null = null;

/**
 * Returns the singleton FirebaseApp, initializing it on first call.
 * On init, also sets up Firestore persistent offline cache + Analytics +
 * Performance Monitoring. App Check is initialized separately in
 * `app-check.ts` (it requires the recaptcha site key).
 *
 * Returns null if `VITE_FIREBASE_API_KEY` is unset — callers MUST handle
 * the null case (e.g. dataService falls back to mock data in DEV).
 */
export const getFirebaseApp = (): FirebaseApp | null => {
  if (appInstance) return appInstance;

  if (!firebaseConfig.apiKey) {
    log.warn('API Key missing — some features disabled.');
    return null;
  }

  appInstance = initializeApp(firebaseConfig);

  // ── Firestore: persistent offline cache (multi-tab safe) ──────────────
  try {
    initializeFirestore(appInstance, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
    log.info('Offline persistence enabled (multi-tab).');
  } catch {
    // initializeFirestore throws if called twice — getFirestore fallback handles it
  }

  // V38: Analytics + Performance are NO LONGER initialized eagerly here.
  // They're lazy-loaded by `getAnalyticsInstance()` / `getPerfInstance()`
  // below — the SDK chunks only download when something actually calls
  // `logAnalyticsEvent` or `startPerfTrace`. This saves ~110 KB gzip off
  // the initial critical path and lets us gate Performance on environment
  // (disabled in dev/test to avoid polluting metrics).

  return appInstance;
};

// ─── Lazy Analytics / Performance initialization ────────────────────────
//
//  V38: these were previously called inside `getFirebaseApp()` (eager
//  init on bootstrap). Now they're invoked on first use by the getters
//  below. The `analytics` / `performance` SDK chunks are dynamic-imported
//  only when needed, keeping them off the initial bundle.
let analyticsInitPromise: Promise<Analytics | null> | null = null;
let perfInitPromise: Promise<FirebasePerformance | null> | null = null;

async function initAnalytics(): Promise<Analytics | null> {
  if (!appInstance) return null;
  if (!firebaseConfig.measurementId) {
    log.info('VITE_FIREBASE_MEASUREMENT_ID not set — Analytics disabled.');
    return null;
  }
  try {
    const { getAnalytics } = await import('firebase/analytics');
    analyticsInstance = getAnalytics(appInstance);
    log.info('Analytics initialized (lazy).');
    return analyticsInstance;
  } catch (err) {
    log.warn('Analytics init failed', err instanceof Error ? err : undefined);
    return null;
  }
}

async function initPerformance(): Promise<FirebasePerformance | null> {
  if (!appInstance) return null;
  // V38: don't pollute metrics from dev / test environments. The
  // Production-only gate keeps the dev dashboard clean.
  const isDev = import.meta.env?.DEV === true;
  const isTest =
    typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || process.env?.JEST_WORKER_ID !== undefined);
  if (isDev || isTest) {
    log.info('Performance monitoring disabled in dev/test.');
    return null;
  }
  try {
    const { getPerformance } = await import('firebase/performance');
    perfInstance = getPerformance(appInstance);
    log.info('Performance monitoring enabled (lazy, prod-only).');
    return perfInstance;
  } catch (err) {
    log.warn('Performance init failed', err instanceof Error ? err : undefined);
    return null;
  }
}

// ─── Sub-service getters (all lazily init via getFirebaseApp) ──────────────

export const getDb = (): Firestore | null => {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!dbInstance) {
    try {
      dbInstance = getFirestore(app);
    } catch {
      dbInstance = getFirestore(app);
    }
  }
  return dbInstance;
};

export const getAuthInstance = (): Auth | null => {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!authInstance) {
    authInstance = getAuth(app);
    // Explicit persistence instead of relying on the SDK's auto-detect.
    // Auto-detect silently falls back to in-memory persistence when
    // IndexedDB is blocked/partitioned (common in mobile in-app browsers
    // or strict privacy modes) — that breaks signInWithRedirect() because
    // the pending-redirect state doesn't survive the round-trip to Google
    // and back, causing a repeated "sign in again" loop.
    setPersistence(authInstance, browserLocalPersistence).catch(err =>
      log.warn('setPersistence failed — falling back to SDK default', err instanceof Error ? err : undefined)
    );
  }
  return authInstance;
};

export const getFunctionsInstance = (): Functions | null => {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!functionsInstance) functionsInstance = getFunctions(app, 'europe-west1');
  return functionsInstance;
};

export const getAnalyticsInstance = (): Analytics | null => {
  // V38: trigger lazy init on first read. Callers that only need the
  // current value (without triggering init) can read the local slot
  // directly via getAnalyticsInstanceIfExists() below.
  if (!analyticsInstance && !analyticsInitPromise) {
    analyticsInitPromise = initAnalytics();
  }
  return analyticsInstance;
};

export const getAnalyticsInstanceAsync = async (): Promise<Analytics | null> => {
  if (!analyticsInitPromise) analyticsInitPromise = initAnalytics();
  return analyticsInitPromise;
};

export const getPerfInstance = (): FirebasePerformance | null => {
  if (!perfInstance && !perfInitPromise) {
    perfInitPromise = initPerformance();
  }
  return perfInstance;
};

export const getPerfInstanceAsync = async (): Promise<FirebasePerformance | null> => {
  if (!perfInitPromise) perfInitPromise = initPerformance();
  return perfInitPromise;
};

// ─── Config export (for messaging SW, etc.) ────────────────────────────────
export const getFirebaseConfig = () => ({ ...firebaseConfig });
