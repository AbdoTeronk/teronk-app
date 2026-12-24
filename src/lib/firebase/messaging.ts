// ============================================================
//  firebase/messaging.ts — Firebase Cloud Messaging (push)
// ============================================================
//
//  Wraps FCM `getToken` (request push token) + `onMessage`
//  (foreground push handler). Also handles the messaging SW
//  registration — config is delivered via postMessage (NEVER
//  via query string, which would leak apiKey in server logs).
//
//  Split out from the old monolithic firebase.ts (v35 → v36).
// ============================================================

import {
  getMessaging,
  isSupported as isMessagingSupported,
  getToken as getFcmToken,
  deleteToken as deleteFcmTokenRaw,
  onMessage,
  type Messaging,
} from 'firebase/messaging';
import { getFirebaseApp, getFirebaseConfig } from './app';
import { createLogger } from '../logger';

const log = createLogger('firebase:messaging');

let messagingInstance: Messaging | null = null;
let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

// ─── Service worker registration (config via postMessage, not query) ──────
function registerMessagingSw(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }
  if (swRegistrationPromise) return swRegistrationPromise;

  const pendingRegistration = (async () => {
    const cfg = getFirebaseConfig();
    const required = [cfg.apiKey, cfg.authDomain, cfg.projectId, cfg.messagingSenderId, cfg.appId];
    if (required.some((value) => typeof value !== 'string' || value.trim() === '')) {
      log.warn('Firebase Messaging SW not registered: Firebase config is incomplete.');
      return null;
    }

    try {
      const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', { scope: '/firebase-messaging/' });
      // Keep FCM on a dedicated narrower scope. The app-shell worker owns `/`;
      // two registrations cannot both control the same scope. Push events are
      // delivered to the supplied registration even though it does not control `/`.
      let worker = registration.active || registration.waiting || registration.installing;
      if (worker && worker.state !== 'activated') {
        await new Promise<void>((resolve, reject) => {
          const timeout = window.setTimeout(() => reject(new Error('Messaging worker activation timed out')), 10000);
          const onStateChange = () => {
            if (worker?.state === 'activated') {
              window.clearTimeout(timeout);
              worker.removeEventListener('statechange', onStateChange);
              resolve();
            } else if (worker?.state === 'redundant') {
              window.clearTimeout(timeout);
              worker.removeEventListener('statechange', onStateChange);
              reject(new Error('Messaging worker became redundant before activation'));
            }
          };
          worker?.addEventListener('statechange', onStateChange);
          onStateChange();
        });
      }
      worker = registration.active;
      if (!worker) throw new Error('Firebase Messaging service worker has no active worker');

      const acknowledged = await new Promise<boolean>((resolve) => {
        const channel = new MessageChannel();
        const timeout = window.setTimeout(() => { channel.port1.close(); resolve(false); }, 7000);
        channel.port1.onmessage = (event: MessageEvent<{ ok?: boolean }>) => {
          window.clearTimeout(timeout);
          channel.port1.close();
          resolve(event.data?.ok === true);
        };
        worker.postMessage({
          type: 'TERONK_FIREBASE_CONFIG',
          config: {
            apiKey: cfg.apiKey,
            authDomain: cfg.authDomain,
            projectId: cfg.projectId,
            storageBucket: cfg.storageBucket,
            messagingSenderId: cfg.messagingSenderId,
            appId: cfg.appId,
          },
        }, [channel.port2]);
      });
      if (!acknowledged) throw new Error('Firebase Messaging service worker initialization was not acknowledged');
      return registration;
    } catch (err) {
      log.warn('Service worker registration/initialization failed', err instanceof Error ? err : undefined);
      return null;
    }
  })();
  swRegistrationPromise = pendingRegistration.then((registration) => {
    if (!registration) swRegistrationPromise = null;
    return registration;
  }).catch((err: unknown) => {
    swRegistrationPromise = null;
    log.warn('Firebase Messaging worker setup failed', err instanceof Error ? err : undefined);
    return null;
  });

  return swRegistrationPromise;
}

/** Returns the initialized FCM worker registration (separate from the app-shell SW). */
export async function getMessagingServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  return registerMessagingSw();
}

/**
 * V38 — exported so push-notifications.ts can share this singleton
 * instead of maintaining its own separate copy (both previously had
 * near-identical private getMessagingInstance() functions + their own
 * `messagingInstance` module-scope cache). Firebase's own getMessaging()
 * is idempotent per app, so the duplication was never a functional bug
 * — this just removes the redundant isSupported() re-check + duplicate
 * caching logic on every call once already resolved.
 */
export async function getMessagingInstance(): Promise<Messaging | null> {
  if (messagingInstance) return messagingInstance;
  const app = getFirebaseApp();
  if (!app) return null;
  try {
    const supported = await isMessagingSupported();
    if (!supported) return null;
  } catch {
    return null;
  }
  messagingInstance = getMessaging(app);
  return messagingInstance;
}

/**
 * Requests Notification permission, then obtains an FCM token for the
 * current device. Returns null if permission is denied, the messaging
 * SDK isn't supported (Safari < 16.4, etc.), or the VAPID key isn't
 * configured.
 */
async function getTokenWithGrantedPermission(): Promise<string | null> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return null;
  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;
  if (!vapidKey) {
    log.warn('VITE_FIREBASE_VAPID_KEY not set — push disabled.');
    return null;
  }
  try {
    const messaging = await getMessagingInstance();
    if (!messaging) return null;
    const registration = await registerMessagingSw();
    if (!registration) return null;
    const token = await getFcmToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
    return token || null;
  } catch (err) {
    log.warn('Failed to get FCM token', err instanceof Error ? err : undefined);
    return null;
  }
}

/** Obtains the existing device token only; never opens a permission prompt. */
export const getExistingPushToken = getTokenWithGrantedPermission;

/**
 * V70 AUDIT ADDITION — deletes this device's FCM registration token
 * (used by the free-tier account-deletion flow). Best-effort: resolves
 * false instead of throwing when messaging is unsupported/absent so a
 * deletion never fails because push is unavailable.
 */
export const deleteFcmToken = async (): Promise<boolean> => {
  try {
    const messaging = await getMessagingInstance();
    if (!messaging) return false;
    return await deleteFcmTokenRaw(messaging);
  } catch (err) {
    log.warn('deleteFcmToken failed (non-fatal)', err instanceof Error ? err : undefined);
    return false;
  }
};

/** Requests notification permission only when called from an explicit opt-in action. */
export const requestPushToken = async (): Promise<string | null> => {
  if (typeof Notification === 'undefined') return null;
  try {
    if (Notification.permission === 'default') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return null;
    } else if (Notification.permission !== 'granted') {
      return null;
    }
    return await getTokenWithGrantedPermission();
  } catch (err) {
    log.warn('Failed to request push token', err instanceof Error ? err : undefined);
    return null;
  }
};

/**
 * Subscribes a callback to FCM foreground messages (the SW handles
 * background push separately). Returns an unsubscribe function.
 */
export const onForegroundPush = async (
  cb: (payload: { title?: string; body?: string; data?: Record<string, string> }) => void,
): Promise<() => void> => {
  const messaging = await getMessagingInstance();
  if (!messaging) return () => {};
  const unsubscribe = onMessage(messaging, (payload) => {
    cb({
      title: payload.notification?.title,
      body: payload.notification?.body,
      data: payload.data as Record<string, string> | undefined,
    });
  });
  return unsubscribe;
};
