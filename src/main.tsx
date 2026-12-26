import React from 'react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { getFirebaseApp, initAppCheck } from './lib/firebase';
import { initRemoteConfig } from './lib/remote-config';
import { ErrorBoundary } from './components/ErrorBoundary';

import { createLogger } from './lib/logger';
import type * as SentryReact from '@sentry/react';
const log = createLogger('main');

type SentryModule = typeof SentryReact;

// ─── V20→V38: Sentry production monitoring (frontend, lazy) ────────────────
// Set VITE_SENTRY_DSN in .env to enable. If unset, Sentry is a no-op (dev/
// preview environments). The DSN is public by design (ingest-only, no auth)
// so it's safe in the client bundle — it's the same DSN that ships in the
// Cloud Functions config.
//
// V38 perf: Sentry (365 KB / 122 KB gzip) was previously imported
// statically at the top of main.tsx and initialized synchronously on
// bootstrap — putting it on the critical path even for the 99%+ of
// sessions that never hit an error. It's now dynamic-imported and
// initialized inside a `requestIdleCallback` (with a `setTimeout`
// fallback for browsers that don't support ric). The SDK chunk still
// downloads, but off the critical path — first paint happens first.
//
// The withErrorBoundary wrapper is replaced with a thin local ErrorBoundary
// that lazily imports Sentry only when an error actually fires, then
// forwards the error to Sentry.captureException.
const sentryDsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
let sentryReady: Promise<SentryModule | null> | null = null;
function loadSentry(): Promise<SentryModule | null> {
  if (sentryReady) return sentryReady;
  if (!sentryDsn) return Promise.resolve(null);
  sentryReady = import('@sentry/react').then((Sentry) => {
    Sentry.init({
      dsn: sentryDsn,
      environment: import.meta.env.VITE_SENTRY_ENV ?? 'production',
      release: (import.meta.env.VITE_SENTRY_RELEASE as string | undefined) ?? undefined,
      integrations: [
        Sentry.browserTracingIntegration(),
      ],
      tracesSampleRate: 0.1,
      sendDefaultPii: false,
      beforeSend(event) {
        if (event.request?.headers) {
          delete event.request.headers['authorization'];
          delete event.request.headers['x-firebase-appcheck'];
          delete event.request.headers['cookie'];
          delete event.request.headers['x-forwarded-for'];
        }
        if (event.user) {
          event.user.email = undefined;
          event.user.ip_address = undefined;
          event.user.username = undefined;
          event.user.name = undefined;
        }
        if (event.request?.url) {
          event.request.url = String(event.request.url).split('?')[0];
        }
        if (Array.isArray(event.breadcrumbs)) {
          const PII_RE = /(\+?\d[\d\s-]{8,}\d)|([\w.+-]+@[\w-]+\.[\w.-]+)/g;
          event.breadcrumbs = event.breadcrumbs.map((b) => {
            if (b && typeof b.message === 'string') {
              b.message = b.message.replace(PII_RE, '[REDACTED]');
            }
            if (b && typeof b.data?.url === 'string') {
              b.data.url = String(b.data.url).split('?')[0];
            }
            return b;
          });
        }
        return event;
      },
      ignoreErrors: [
        'Network request failed',
        'Failed to fetch',
        'Load failed',
        'Aborted',
        'FirebaseError: auth/popup-closed-by-user',
        'FirebaseError: auth/cancelled-popup-request',
        // V48: Dynamic import failures (dev server disconnect, HMR loss)
        // are transient and not actionable in Sentry — they resolve on
        // page reload or when the dev server reconnects.
        'Failed to fetch dynamically imported module',
      ],
    });
    return Sentry;
  }).catch((err) => {
    // Pass non-Error rejections too (strings/objects), otherwise the cause is lost.
    log.warn('[Sentry] init failed', err instanceof Error ? err : { reason: String(err) });
    return null;
  });
  return sentryReady;
}

// Kick off Sentry init in the background — non-blocking. Use ric when
// available (defer until browser is idle), otherwise a short setTimeout.
if (sentryDsn) {
  const ric = (typeof requestIdleCallback === 'function') ? requestIdleCallback : null;
  if (ric) {
    ric(() => { void loadSentry(); }, { timeout: 2000 });
  } else {
    setTimeout(() => { void loadSentry(); }, 0);
  }
}

// تهيئة Firebase فوراً عند بدء التطبيق
getFirebaseApp();

// App Check MUST init here, before any callable/Firestore/Storage request
// fires — initializeAppCheck() attaches its token globally to the app
// instance, but only for requests made after it runs. The old lazy-init
// (triggered only from security.ts's verifyAppCheck, which nothing ever
// called) meant App Check never activated in production and every onCall
// function (enforceAppCheck: true) would reject with a App Check error.
initAppCheck();

// Offline/asset-cache service worker (separate from FCM's messaging SW,
// which registers itself lazily only when push is enabled).
// PROD-ONLY: this SW's NetworkFirst navigation strategy (3s timeout,
// versioned precache) is built for a deployed build, not Vite's dev
// server — registering it in dev intercepts page navigations and HMR
// requests, producing spurious "FetchEvent resulted in a network
// error" failures on routes like /products/:id right after an
// otherwise-successful action (e.g. publishing a product), making
// working features look broken. Bug found while diagnosing exactly
// that symptom.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      log.warn('[SW] Registration failed:', err instanceof Error ? err : undefined);
    });
  });
} else if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  // Clean up a SW registered by a previous build before this guard
  // existed — otherwise it keeps intercepting dev navigations even
  // after this fix ships, since browsers persist SW registrations
  // across reloads regardless of what the current bundle does.
  navigator.serviceWorker.getRegistrations().then((regs) => {
    // r.unregister() returns Promise<boolean> — forEach's callback expects
    // void, so an unhandled rejection here wouldn't even be caught by the
    // outer .catch() below (forEach doesn't propagate its callback's
    // promise). This is dev-only SW cleanup, so a rejection is harmless
    // either way, but void marks it as an intentionally-ignored promise.
    regs.forEach((r) => void r.unregister());
  }).catch(() => {});
}

// Remote Config: جلب الإعدادات في الخلفية (non-blocking)
initRemoteConfig().catch(() => {});

// V38: instead of `Sentry.withErrorBoundary(App, ...)` (which requires
// the static Sentry import), use a local ErrorBoundary that lazily
// loads Sentry only when a render error actually fires. This keeps the
// 122 KB Sentry chunk off the initial critical path.
class SentryLazyBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Forward to Sentry if it loaded; otherwise just log.
    void loadSentry().then((Sentry) => {
      if (Sentry) Sentry.captureException(error, { extra: { componentStack: info.componentStack } });
      else log.error('React render error (Sentry not yet loaded)', error);
    });
  }
  render() {
    if (this.state.error) {
      return (
        <ErrorBoundaryFallbackUI
          error={this.state.error}
          onReset={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}
const SentryedApp = SentryLazyBoundary;

function ErrorBoundaryFallbackUI({ error, onReset }: { error: Error; onReset: () => void }) {
  const dir = localStorage.getItem('teronk_locale') === 'en' ? 'ltr' : 'rtl';
  return (
    <div className="min-h-screen bg-gradient-to-b from-surface to-surface-container flex flex-col items-center justify-center gap-6 p-4" dir={dir}>
      <div className="text-center">
        <h1 className="text-2xl font-bold text-on-surface mb-2">حدث خطأ غير متوقع</h1>
        <p className="text-sm text-on-surface-variant max-w-md mb-6">
          {error?.message || 'حدث خطأ أثناء تحميل التطبيق. يرجى إعادة المحاولة.'}
        </p>
      </div>
      <button
        onClick={onReset}
        className="flex items-center gap-2 px-6 py-3 bg-primary text-on-primary rounded-xl font-bold hover:bg-primary/90 transition-all"
      >
        إعادة تحميل التطبيق
      </button>
    </div>
  );
}


// Auto-recover once when a lazy-loaded chunk hash changes after a new deploy.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'teronk_chunk_reload_once';
  if (!sessionStorage.getItem(key)) {
    sessionStorage.setItem(key, '1');
    event.preventDefault();
    window.location.reload();
  }
});
window.addEventListener('load', () => {
  setTimeout(() => sessionStorage.removeItem('teronk_chunk_reload_once'), 10000);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <SentryedApp>
        <App />
      </SentryedApp>
    </ErrorBoundary>
  </StrictMode>
);
