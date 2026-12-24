// Firebase Cloud Messaging service worker for TERONK.
// Firebase config is delivered by the same-origin page through a one-time
// MessageChannel handshake. No config is embedded in the worker URL or source.

importScripts('https://www.gstatic.com/firebasejs/12.16.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/12.16.0/firebase-messaging-compat.js');

let firebaseApp = null;
let messaging = null;
let initializedConfigKey = null;

function normalizeConfig(input) {
  if (!input || typeof input !== 'object') return null;
  const keys = ['apiKey', 'authDomain', 'projectId', 'messagingSenderId', 'appId'];
  const config = {};
  for (const key of keys) {
    const value = input[key];
    if (typeof value !== 'string' || value.trim() === '') return null;
    config[key] = value.trim();
  }
  if (typeof input.storageBucket === 'string' && input.storageBucket.trim()) {
    config.storageBucket = input.storageBucket.trim();
  }
  return config;
}

function initializeMessaging(input) {
  const config = normalizeConfig(input);
  if (!config) throw new Error('Invalid Firebase messaging configuration');
  const configKey = [config.apiKey, config.projectId, config.messagingSenderId, config.appId].join('|');
  if (messaging && initializedConfigKey === configKey) return messaging;
  if (firebase.apps.length > 0) {
    firebaseApp = firebase.app();
    const existing = firebaseApp.options;
    if (existing.projectId !== config.projectId || existing.appId !== config.appId) {
      throw new Error('Firebase app configuration mismatch');
    }
  } else {
    firebaseApp = firebase.initializeApp(config);
  }
  messaging = firebase.messaging(firebaseApp);
  initializedConfigKey = configKey;

  messaging.onBackgroundMessage((payload) => {
    const title = payload.notification?.title || 'TERONK';
    const body = payload.notification?.body || '';
    const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
    self.registration.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data,
      tag: typeof data.tag === 'string' ? data.tag : 'teronk-notification',
    });
  });
  return messaging;
}

self.addEventListener('message', (event) => {
  if (event.origin && event.origin !== self.location.origin) return;
  const sourceUrl = event.source && 'url' in event.source ? event.source.url : '';
  if (sourceUrl) {
    try {
      if (new URL(sourceUrl).origin !== self.location.origin) return;
    } catch { return; }
  }
  if (event.data?.type !== 'TERONK_FIREBASE_CONFIG') return;

  const task = Promise.resolve().then(() => {
    initializeMessaging(event.data.config);
    event.ports?.[0]?.postMessage({ ok: true });
  }).catch((error) => {
    // Return only a generic failure to the page; never expose config values.
    event.ports?.[0]?.postMessage({ ok: false, error: error instanceof Error ? error.message : 'initialization-failed' });
  });
  event.waitUntil?.(task);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = typeof event.notification.data?.url === 'string'
    ? event.notification.data.url
    : '/';
  let safeUrl = self.location.origin + '/';
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin === self.location.origin && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
      safeUrl = parsed.href;
    }
  } catch { /* use the app root */ }

  event.waitUntil((async () => {
    const windowClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windowClients) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        if ('navigate' in client && client.url !== safeUrl) {
          await client.navigate(safeUrl).catch(() => undefined);
        }
        return client.focus();
      }
    }
    return clients.openWindow(safeUrl);
  })());
});
