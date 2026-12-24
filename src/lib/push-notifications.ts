// ============================================================
//  V24-B — Client-side push notifications (FCM) helpers
// ============================================================
//
//  Wraps the browser Notification API + Firebase Messaging so the
//  React layer can request permission, register the FCM token with
//  the backend, and listen for foreground pushes (toast).
//
//  Lifecycle:
//    1. User clicks "Enable" in PushPermissionPrompt.
//    2. requestNotificationPermission() -> 'granted' | 'denied' | 'default'.
//    3. getFcmToken() -> getToken(messaging, {vapidKey: VITE_FIREBASE_VAPID_KEY}).
//    4. registerPushTokenRemote({token, platform}) -> backend writes
//       users/{uid}/devices/{deviceId}.
//    5. onMessage(messaging, payload) fires when a push arrives
//       while the tab is open -> dispatches a custom event that
//       toasts can listen to.
//    6. On logout: unregisterPushTokenRemote({token}) marks the
//       device disabled (kept for audit).
//
//  If VITE_FIREBASE_VAPID_KEY is unset (dev mode), the entire module
//  degrades to no-ops + console warnings — push is opt-in by env.
//
//  All functions are 'use client'-safe (no top-level await, no
//  server-only APIs). The hooks use useEffect for side effects.
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import {
  getToken as getMessagingToken,
  onMessage,
} from 'firebase/messaging';
import {
  registerPushTokenRemote,
  unregisterPushTokenRemote,
} from './firebase';
// V38 — shares the FCM Messaging singleton with firebase/messaging.ts
// instead of maintaining a second, independent copy of the same
// getMessaging()-caching logic (see the export site for why this is
// safe: Firebase's own getMessaging() is idempotent per app).
import { getMessagingInstance, getMessagingServiceWorkerRegistration } from './firebase/messaging';

import { createLogger } from './logger';
const log = createLogger('lib:push-notifications');

const VAPID_KEY = typeof import.meta !== 'undefined'
  ? (import.meta.env?.VITE_FIREBASE_VAPID_KEY ?? '')
  : '';

export type PushPermission = 'default' | 'granted' | 'denied' | 'unsupported';

/**
 * Returns the current Notification.permission state, or 'unsupported'
 * if the browser doesn't support the Notifications API (e.g. iOS
 * Safari < 16.4).
 */
export function getNotificationPermission(): PushPermission {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (!('requestPermission' in Notification)) return 'unsupported';
  return Notification.permission as PushPermission;
}

/**
 * Wraps Notification.requestPermission(). Returns the new permission
 * state. If denied, the caller (PushPermissionPrompt) shows a toast
 * explaining how to re-enable (browser settings -> site permissions).
 */
export async function requestNotificationPermission(): Promise<PushPermission> {
  if (typeof Notification === 'undefined') return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    return result as PushPermission;
  } catch {
    return 'denied';
  }
}

/**
 * Requests an FCM token via Firebase Messaging. Requires the user to
 * have already granted Notification permission (use
 * requestNotificationPermission first). Returns null if:
 *   - VITE_FIREBASE_VAPID_KEY is unset (dev mode).
 *   - The browser doesn't support FCM (Safari < 16.4, etc.).
 *   - Permission wasn't granted.
 *   - The token request fails (network, etc.).
 */
export async function getFcmToken(): Promise<string | null> {
  if (!VAPID_KEY) {
     
    log.warn('[Push] VITE_FIREBASE_VAPID_KEY not set — push disabled (dev mode is OK; production deployment requires setting the env var).');
    return null;
  }
  if (getNotificationPermission() !== 'granted') return null;
  const messaging = await getMessagingInstance();
  if (!messaging) return null;
  try {
    const serviceWorkerRegistration = await getMessagingServiceWorkerRegistration();
    if (!serviceWorkerRegistration) return null;
    const token = await getMessagingToken(messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration });
    return token || null;
  } catch (err) {
     
    log.warn('[Push] Failed to get FCM token:', err instanceof Error ? err : undefined);
    return null;
  }
}

export interface RegisterPushTokenParams {
  token: string;
  platform?: 'web' | 'android' | 'ios';
}

// registerPushTokenRemote + unregisterPushTokenRemote are re-exported
// from ./firebase (the canonical location for every *Remote wrapper
// in this codebase). See the V24-B additions at the end of firebase.ts.
// We re-export here so callers can import from either location.
export { registerPushTokenRemote, unregisterPushTokenRemote };

// ─── Foreground push event (custom event bus) ─────────────────────────────
//
//  We use a window CustomEvent so ANY toast / banner component can
//  listen for foreground pushes without coupling to Firebase
//  Messaging directly. The useForegroundPush hook dispatches the
//  event; the App.tsx toast layer subscribes.

export const FOREGROUND_PUSH_EVENT = 'teronk:foreground-push';

export interface ForegroundPushPayload {
  title?: string;
  body?: string;
  data?: Record<string, string>;
}

/**
 * React hook that subscribes to FCM onMessage (foreground pushes)
 * + dispatches a `teronk:foreground-push` CustomEvent so any
 * listener (toast, banner) can react. Returns an unsubscribe fn.
 *
 * Safe to call multiple times — onMessage is idempotent per Messaging
 * instance.
 */
export function useForegroundPush(): void {
  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    getMessagingInstance().then((messaging) => {
      if (!messaging || cancelled) return;
      unsubscribe = onMessage(messaging, (payload) => {
        const detail: ForegroundPushPayload = {
          title: payload.notification?.title,
          body: payload.notification?.body,
          data: payload.data as Record<string, string> | undefined,
        };
        window.dispatchEvent(new CustomEvent<ForegroundPushPayload>(FOREGROUND_PUSH_EVENT, { detail }));
      });
    }).catch((err: unknown) => {
      // getMessagingInstance() can still throw from inside the underlying
      // Firebase SDK call (getMessaging()) even after its own support
      // check passes. Foreground push is a nice-to-have, not critical —
      // swallow it here instead of leaving an unhandled promise
      // rejection in the console (same root cause as App.tsx's
      // onForegroundPush setup, fixed alongside this).
      log.warn('useForegroundPush setup failed', err instanceof Error ? err : undefined);
    });
    return () => {
      cancelled = true;
      if (unsubscribe) unsubscribe();
    };
  }, []);
}

// ─── Full lifecycle hook ──────────────────────────────────────────────────

export interface UsePushNotifications {
  permission: PushPermission;
  token: string | null;
  enabled: boolean;
  requestPermission: () => Promise<boolean>;
  disable: () => Promise<void>;
}

const DISMISS_KEY = 'teronk_push_prompt_dismissed_at';
const DISMISS_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Returns true if the push-permission prompt should be shown:
 *   - The user hasn't dismissed it in the last 30 days.
 *   - Permission is still 'default' (not yet granted or denied).
 */
export function shouldShowPushPrompt(): boolean {
  if (getNotificationPermission() !== 'default') return false;
  try {
    const raw = localStorage.getItem(DISMISS_KEY);
    const ts = raw ? Number(raw) : 0;
    if (ts && Number.isFinite(ts) && Date.now() - ts < DISMISS_TTL_MS) return false;
  } catch { /* localStorage blocked */ }
  return true;
}

export function dismissPushPrompt(): void {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch { /* non-fatal */ }
}

/**
 * Full push-notification lifecycle hook. On mount, checks permission
 * + token; if permission is granted, fetches the token + registers
 * it with the backend. Returns the current state + actions.
 *
 * `requestPermission()` is the primary action — it requests browser
 * permission, gets the FCM token, registers with the backend, and
 * returns true on success. `disable()` unregisters the token (used
 * on logout or when the user toggles push off in settings).
 *
 * If VITE_FIREBASE_VAPID_KEY is unset, `permission` returns
 * 'unsupported' and the hook is a no-op (the UI should hide the
 * push toggle entirely).
 */
export function usePushNotifications(): UsePushNotifications {
  const [permission, setPermission] = useState<PushPermission>(() =>
    VAPID_KEY ? getNotificationPermission() : 'unsupported',
  );
  const [token, setToken] = useState<string | null>(null);

  const registerToken = useCallback(async (): Promise<boolean> => {
    const t = await getFcmToken();
    if (!t) return false;
    try {
      await registerPushTokenRemote({ token: t });
      setToken(t);
      return true;
    } catch (err) {
      // V48: "Missing or insufficient permissions" is a common error when
      // the Cloud Function's IAM configuration doesn't allow the
      // authenticated user to call it. This is a server-side config issue,
      // not a client bug. Log at warn level instead of error.
      const isPermErr = err instanceof Error && err.message?.includes('Missing or insufficient permissions');
      if (isPermErr) {
        log.warn('[Push] Token registration failed with permission error — this is likely a server-side IAM configuration issue. Will retry on next app load.', err instanceof Error ? err : undefined);
        // Still set the token locally so we can try again later
        setToken(t);
        return false;
      }
      log.warn('[Push] Failed to register token with backend:', err instanceof Error ? err : undefined);
      return false;
    }
  }, []);

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (!VAPID_KEY) return false;
    const result = await requestNotificationPermission();
    setPermission(result);
    if (result !== 'granted') return false;
    return registerToken();
  }, [registerToken]);

  const disable = useCallback(async (): Promise<void> => {
    if (!token) return;
    try {
      await unregisterPushTokenRemote({ token });
    } catch { /* non-fatal — token may already be unregistered */ }
    setToken(null);
  }, [token]);

  // On mount: if permission is already granted (returning user), fetch
  // + register the token. The registration is idempotent on the
  // backend, so this is safe on every page load.
  useEffect(() => {
    if (!VAPID_KEY) return;
    if (getNotificationPermission() !== 'granted') return;
    // Fire-and-forget: if the component unmounts before the registration
    // completes, the next page load will re-register (idempotent). The
    // hook's setState calls (inside registerToken) are guarded by React
    // itself — a setState after unmount is a no-op warning, not an error.
    void registerToken().catch(() => { /* non-fatal — retry on next load */ });
  }, [registerToken]);

  return {
    permission,
    token,
    enabled: !!token,
    requestPermission,
    disable,
  };
}
