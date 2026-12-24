// ============================================================
//  V24-B — PWA client helpers (SW update, install prompt, online)
// ============================================================
//
//  Three React hooks + a vanilla isOnline() helper, all 'use client'-safe.
//  Pairs with public/sw.js (the vanilla service worker at the root scope)
//  + public/manifest.json (PWA install metadata).
//
//    useServiceWorkerUpdate() — listens for a new SW waiting to
//      activate; returns { isUpdateAvailable, applyUpdate }.
//      applyUpdate() sends SKIP_WAITING to the waiting SW + reloads
//      on the controllerchange event.
//
//    useInstallPrompt() — captures the beforeinstallprompt event so
//      the install button can be triggered from in-app UI (not just
//      the browser's address-bar icon). Returns { canInstall,
//      promptInstall, isInstalled }.
//
//    useOnlineStatus() — wraps navigator.onLine + the online/offline
//      events; returns true/false so the UI can show an offline bar.
//
//  These hooks assume main.tsx already registered /sw.js. The hooks
//  are idempotent — registering twice is a no-op (the browser
//  dedupes by scope).
//
//  Why no vite-plugin-pwa: the SW must remain vanilla JS (not
//  Workbox-injected) so we control every byte. Workbox would add
//  ~30KB to the cached shell; for a rural-agricultural-marketplace
//  audience on slow 3G, that's a real cost.
// ============================================================

import { useCallback, useEffect, useState } from 'react';

import { createLogger } from './logger';
const log = createLogger('lib:pwa');

const SW_URL = '/sw.js';

/**
 * Registers the vanilla service worker at /sw.js. Safe to call from
 * main.tsx + from useServiceWorkerUpdate — navigator.serviceWorker
 * dedupes by scope. No-op in browsers without SW support (Safari
 * < 11.1, very old Android browsers).
 */
export function registerServiceWorker(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  // register() returns a Promise; we deliberately don't await here so
  // the caller (main.tsx render path) isn't blocked. Errors are
  // non-fatal — the app still works without offline cache, just slower.
  navigator.serviceWorker.register(SW_URL).catch((err) => {
     
    log.warn('[PWA] Service worker registration failed:', err instanceof Error ? err : undefined);
  });
}

export interface ServiceWorkerUpdate {
  isUpdateAvailable: boolean;
  applyUpdate: () => Promise<void>;
}

/**
 * React hook that subscribes to SW lifecycle events. When a new SW
 * finishes installing + enters the `waiting` state, sets
 * `isUpdateAvailable` to true so the UI can show the
 * "New version available" banner. `applyUpdate()` sends
 * `{type: 'SKIP_WAITING'}` to the waiting SW + reloads once the new
 * SW takes over (on `controllerchange`).
 */
export function useServiceWorkerUpdate(): ServiceWorkerUpdate {
  const [isUpdateAvailable, setIsUpdateAvailable] = useState(false);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    let cancelled = false;
    const registration = navigator.serviceWorker;

    const checkWaiting = (reg: ServiceWorkerRegistration | null) => {
      if (!reg) return;
      // A SW is "waiting" when it has installed + activated but is
      // blocked from controlling the page by the currently-active SW.
      if (reg.waiting) setIsUpdateAvailable(true);
    };

    // On mount: register (idempotent) + check if a SW is already
    // waiting (covers a page refresh after a new SW installed).
    registration.register(SW_URL).then((reg) => {
      if (cancelled) return;
      checkWaiting(reg);
      // V48 PERF: Store the installing worker reference so we can
      // remove the statechange listener on cleanup.
      let installingWorker: ServiceWorker | null = null;
      reg.addEventListener('updatefound', () => {
        installingWorker = reg.installing ?? null;
        if (!installingWorker) return;
        const onStateChange = () => {
          if (installingWorker && installingWorker.state === 'installed' && reg.waiting) {
            setIsUpdateAvailable(true);
          }
        };
        installingWorker.addEventListener('statechange', onStateChange);
        // Cleanup the statechange listener when the registration
        // gets a new installing worker (another update found)
        const onUpdateFound = () => {
          if (installingWorker) {
            installingWorker.removeEventListener('statechange', onStateChange);
          }
          installingWorker = reg.installing ?? null;
          if (installingWorker) {
            installingWorker.addEventListener('statechange', onStateChange);
          }
        };
        reg.addEventListener('updatefound', onUpdateFound);
      });
    }).catch(() => { /* non-fatal — see registerServiceWorker */ });

    // If the user navigated back to the tab AND a new SW is waiting,
    // the controllerchange event fires when the new SW activates.
    // We reload here so the user gets the new shell immediately.
    const onControllerChange = () => {
      // Guard: only reload if there's actually a new controller.
      if (registration.controller) {
        window.location.reload();
      }
    };
    registration.addEventListener('controllerchange', onControllerChange);

    return () => {
      cancelled = true;
      registration.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  const applyUpdate = useCallback(async () => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !reg.waiting) return;
    // The SW's message handler in public/sw.js calls self.skipWaiting()
    // on receipt of this message; the controllerchange listener above
    // then reloads the page.
    reg.waiting.postMessage({ type: 'SKIP_WAITING' });
  }, []);

  return { isUpdateAvailable, applyUpdate };
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface InstallPrompt {
  canInstall: boolean;
  isInstalled: boolean;
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  /** Dismiss the banner without showing the native install prompt (7-day cooldown). */
  dismissInstall: () => void;
}

const INSTALL_DISMISS_KEY = 'teronk_install_dismissed_at';
const INSTALL_DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * React hook that listens for the (Chromium-only) beforeinstallprompt
 * event. Returns { canInstall, isInstalled, promptInstall }.
 * `canInstall` is true ONLY when (a) the event has fired AND (b) the
 * user hasn't dismissed the prompt in the last 7 days (so we don't
 * nag them every session). `promptInstall()` calls the deferred
 * prompt + tracks the outcome; an 'accepted' outcome marks the app
 * as installed.
 *
 * On iOS Safari there's no beforeinstallprompt event (iOS requires
 * manual "Add to Home Screen" via the share sheet); `canInstall`
 * stays false and the banner won't show.
 */
export function useInstallPrompt(): InstallPrompt {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(display-mode: standalone)').matches === true
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(INSTALL_DISMISS_KEY);
      const ts = raw ? Number(raw) : 0;
      if (ts && Number.isFinite(ts)) setDismissedAt(ts);
    } catch { /* localStorage blocked */ }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  // Re-check dismissal after the TTL expires (so the banner comes back
  // after 7 days if the user dismissed it once).
  useEffect(() => {
    if (!dismissedAt) return;
    const remaining = INSTALL_DISMISS_TTL_MS - (Date.now() - dismissedAt);
    if (remaining <= 0) {
      setDismissedAt(null);
      return;
    }
    const timer = window.setTimeout(() => setDismissedAt(null), remaining);
    return () => window.clearTimeout(timer);
  }, [dismissedAt]);

  const dismiss = useCallback(() => {
    const now = Date.now();
    setDismissedAt(now);
    try { localStorage.setItem(INSTALL_DISMISS_KEY, String(now)); } catch { /* non-fatal */ }
  }, []);

  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferred) return 'unavailable';
    await deferred.prompt();
    const choice = await deferred.userChoice;
    setDeferred(null);
    if (choice.outcome === 'accepted') {
      setIsInstalled(true);
    } else {
      dismiss();
    }
    return choice.outcome;
  }, [deferred, dismiss]);

  const canInstall = !!deferred && !isInstalled && !dismissedAt;

  return { canInstall, isInstalled, promptInstall, dismissInstall: dismiss };
}

/**
 * Vanilla helper — returns true if navigator.onLine is true. Use this
 * outside React (e.g. in analytics guards). Inside React, prefer
 * useOnlineStatus() which subscribes to online/offline events.
 */
export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

/**
 * React hook that wraps navigator.onLine + the `online`/`offline`
 * window events. Re-renders the calling component on connectivity
 * changes so an offline banner can appear instantly.
 */
export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() => isOnline());
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}
