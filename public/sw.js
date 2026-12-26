// ============================================================
//  Teronk — offline-first service worker (V24-B rewrite)
// ============================================================
//
//  Vanilla JS (no Workbox) to keep the bundle lean. Handles five
//  request classes with different strategies:
//
//    1. App shell (HTML/CSS/JS/fonts, same-origin)  -> precache +
//       stale-while-revalidate. Serves cached /index.html on full
//       offline so the PWA shell + React Router always renders.
//    2. Static assets (JS/CSS/woff2/ttf/svg)         -> CacheFirst,
//       max 60 entries, 30-day TTL. These are content-hashed by Vite
//       so they never change after deploy; cache-first avoids a
//       round-trip on repeat visits.
//    3. Cloudinary images                            -> StaleWhileRevalidate,
//       max 120 entries, 7-day TTL. Instant on repeat view, refreshed
//       in the background so the next view picks up edits.
//    4. Firebase + API requests                      -> NetworkFirst with
//       a 5s timeout, fallback to cached response. Keeps listings/
//       auth/prices live; falls back to whatever was last fetched
//       if the network is unreachable (so a flaky connection still
//       shows *something* in the marketplace grid).
//    5. Navigation requests (HTML pages)             -> NetworkFirst 3s
//       timeout, fallback to cached /index.html (offline shell).
//
//  Cross-origin: only same-origin + Cloudinary (res.cloudinary.com) +
//  Firebase (firestore.googleapis.com, identitytoolkit.googleapis.com,
//  cloudfunctions.net) are intercepted. Other origins (Sentry,
//  analytics, fonts.gstatic.com) are passed through unmodified.
//
//  Lifecycle:
//    - install: precache the shell, skipWaiting() so the new SW takes
//      over on the next navigation (paired with the page-side
//      useServiceWorkerUpdate hook + SKIP_WAITING message).
//    - activate: delete every cache NOT in the whitelist + trim
//      image + asset caches to their max-entries limit (LRU by
//      lastUsed metadata stored alongside each cached Response).
//
//  This SW is SEPARATE from firebase-messaging-sw.js — Firebase
//  Messaging requires its own SW at a specific scope. They coexist:
//  this SW caches the app shell + assets; firebase-messaging-sw.js
//  handles FCM background push.
// ============================================================

// R12: the cache version is NOT hand-edited any more. vite.config.ts
// (swVersionPlugin) replaces the token below at build time with
// `v${APP_VERSION}` from src/lib/version.ts — the single source of truth —
// so the Service Worker can never drift from the project version, and every
// version bump purges stale shell/asset caches. Served raw (vite dev) the
// token stays and the caches are simply named "dev".
const BUILD_VERSION = '__TERONK_BUILD_VERSION__';
const CACHE_VERSION = BUILD_VERSION.startsWith('__') ? 'dev' : `v${BUILD_VERSION}`;
const SHELL_CACHE = `teronk-shell-${CACHE_VERSION}`;
const ASSET_CACHE = `teronk-assets-${CACHE_VERSION}`;
const IMAGE_CACHE = `teronk-images-${CACHE_VERSION}`;
const API_CACHE = `teronk-api-${CACHE_VERSION}`;

const CACHE_WHITELIST = [SHELL_CACHE, ASSET_CACHE, IMAGE_CACHE, API_CACHE];

const MAX_SHELL_ENTRIES = 30;
const MAX_ASSET_ENTRIES = 60;
const MAX_IMAGE_ENTRIES = 120;
const MAX_API_ENTRIES = 40;

const ASSET_TTL_MS = 30 * 24 * 60 * 60 * 1000;   // 30 days
const IMAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;    // 7 days
// Cloud Functions cache TTL — kept short (5 min) to avoid serving stale
// business-logic responses while still providing offline resilience.
const API_TTL_MS = 5 * 60 * 1000;                    // 5 minutes

const NETWORK_TIMEOUT_MS = 5000;
const NAV_TIMEOUT_MS = 3000;

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
  '/robots.txt',
  // V35: preload critical offline fallback UI so a fully-offline cold
  // start renders the marketplace shell in <200ms instead of fetching
  // from cache after the network timeout fires.
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

const CLOUDINARY_HOST = 'res.cloudinary.com';
// SECURITY: Auth (identitytoolkit) and database (firestore) responses must NEVER
// be cached by the service worker.  Caching auth tokens or user data in the SW
// can leak sensitive information across sessions, serve stale/revoked tokens,
// and bypass server-side security controls.  Only Cloud Functions responses
// (e.g. pricing, non-sensitive lookups) may be cached — and only briefly.
const AUTH_API_HOSTS = [
  'firestore.googleapis.com',
  'identitytoolkit.googleapis.com',
  // V46: App Check tokens must NEVER be cached — caching a stale app-check
  // token could allow a revoked/refreshed token to be replayed.
  'firebaseappcheck.googleapis.com',
  'content-firebaseappcheck.googleapis.com',
];

// V46: URL patterns that must NEVER be cached, even for cached API hosts.
// These are auth-critical endpoints where serving a stale response would
// leak credentials, bypass MFA, or allow account takeover.
const NEVER_CACHE_PATTERNS = [
  'signInWithPassword',
  'signUp',
  'sendOobCode',
  'getAccountInfo',
  'deleteAccount',
  'verifyMfa',
];
const CACHED_API_HOSTS = [
  'cloudfunctions.net',
];

// ─── Helpers ─────────────────────────────────────────────────────────────

function isStaticAsset(request) {
  if (['script', 'style', 'font'].includes(request.destination)) return true;
  return /\.(?:js|css|woff2?|ttf|svg)$/i.test(new URL(request.url).pathname);
}

function isCloudinaryImage(request) {
  try {
    const u = new URL(request.url);
    return u.hostname === CLOUDINARY_HOST && /\/image\/upload\//.test(u.pathname);
  } catch { return false; }
}

function isApiRequest(request) {
  try {
    const u = new URL(request.url);
    return CACHED_API_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch { return false; }
}

function isNavigationRequest(request) {
  return request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html');
}

function isCacheableOrigin(url) {
  // Only intercept same-origin + Cloudinary + Firebase. Other origins
  // (Sentry, analytics, fonts.gstatic.com) are passed through.
  if (url.origin === self.location.origin) return true;
  if (url.hostname === CLOUDINARY_HOST) return true;
  return CACHED_API_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
}

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    fetch(request, { signal: controller.signal })
      .then((response) => {
        clearTimeout(timer);
        resolve(response);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(null);
      });
  });
}

// Cache entries are stored with metadata via the Cache API's Response
// headers — we add an X-Teronk-Cached-At header so the activate step
// can expire old entries. Response headers are immutable, so we clone
// + reconstruct.
function stampResponse(response) {
  const headers = new Headers(response.headers);
  headers.set('X-Teronk-Cached-At', String(Date.now()));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function cachedAt(response) {
  const ts = response.headers.get('X-Teronk-Cached-At');
  const n = ts ? Number(ts) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

async function trimCache(cacheName, maxEntries, ttlMs) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  const now = Date.now();
  // Build [{key, at}] for entries that have a cachedAt stamp; aged-out
  // entries are deleted first, then overflow is trimmed by oldest.
  const entries = [];
  for (const req of keys) {
    const res = await cache.match(req).catch(() => null);
    if (!res) continue;
    const at = cachedAt(res);
    if (ttlMs && at && now - at > ttlMs) {
      await cache.delete(req).catch(() => {});
      continue;
    }
    entries.push({ req, at: at || now });
  }
  entries.sort((a, b) => a.at - b.at); // oldest first
  while (entries.length > maxEntries) {
    const oldest = entries.shift();
    if (!oldest) break;
    await cache.delete(oldest.req).catch(() => {});
  }
}

// ─── Install ─────────────────────────────────────────────────────────────

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // addAll rejects if any fetch fails; catch per-asset so a missing
      // /robots.txt (e.g. dev) doesn't break the install.
      await Promise.all(
        SHELL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => {}),
        ),
      );
      self.skipWaiting();
      // Auto-activate new version (enabled v70.3.1 so mobile gets updates immediately) — doing so
      // makes every new SW activate immediately on install, which
      // fires controllerchange on all open tabs and triggers an
      // automatic page reload (see useServiceWorkerUpdate in
      // src/lib/pwa.ts). That defeats the "New version available"
      // banner entirely and causes a reload loop. The SW now stays
      // in the `waiting` state until the page sends {type:
      // 'SKIP_WAITING'} (see the message handler below), which only
      // happens when the user explicitly accepts the update banner.
    })(),
  );
});

// ─── Activate ────────────────────────────────────────────────────────────

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Delete every cache NOT in the whitelist (old versioned caches).
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => !CACHE_WHITELIST.includes(k))
          .map((k) => caches.delete(k)),
      );
      // Trim shell + image + asset caches to their max-entries limit + expire
      // aged-out entries.
      await Promise.all([
        trimCache(SHELL_CACHE, MAX_SHELL_ENTRIES),
        trimCache(IMAGE_CACHE, MAX_IMAGE_ENTRIES, IMAGE_TTL_MS),
        trimCache(ASSET_CACHE, MAX_ASSET_ENTRIES, ASSET_TTL_MS),
        trimCache(API_CACHE, MAX_API_ENTRIES, API_TTL_MS),
      ]);
      await self.clients.claim();
    })(),
  );
});

// ─── Message handler (SKIP_WAITING flow) ─────────────────────────────────

self.addEventListener('message', (event) => {
  // The page's useServiceWorkerUpdate hook sends {type: 'SKIP_WAITING'}
  // when the user accepts the "New version available" banner. We call
  // skipWaiting() so the waiting SW becomes active immediately; the
  // hook listens for controllerchange + reloads the page.
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// ─── Fetch handler ───────────────────────────────────────────────────────

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try { url = new URL(request.url); } catch { return; }

  // Never intercept Firebase Auth helper routes (/__/auth/*).
  if (url.pathname.startsWith('/__/')) return;

  // Only intercept cacheable origins; pass through everything else.
  if (!isCacheableOrigin(url)) return;

  // 1. Navigation requests -> NetworkFirst 3s, fallback to cached
  //    /index.html (app-shell fallback for offline).
  if (isNavigationRequest(request)) {
    event.respondWith(handleNavigation(request));
    return;
  }

  // 2. Cloudinary images -> StaleWhileRevalidate, 7-day TTL.
  if (isCloudinaryImage(request) || request.destination === 'image') {
    event.respondWith(handleImage(request));
    return;
  }

  // 3. Firebase/API requests -> NetworkFirst 5s, fallback to cache.
  if (isApiRequest(request)) {
    event.respondWith(handleApi(request));
    return;
  }

  // 4. Static assets (JS/CSS/fonts) -> CacheFirst, 30-day TTL.
  if (isStaticAsset(request)) {
    event.respondWith(handleAsset(request));
    return;
  }

  // 5. Same-origin other (e.g. /manifest.json) -> stale-while-revalidate.
  if (url.origin === self.location.origin) {
    event.respondWith(handleShellAsset(request));
    return;
  }
});

async function handleNavigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  const networkResponse = await fetchWithTimeout(request, NAV_TIMEOUT_MS);
  if (networkResponse && networkResponse.ok) {
    cache.put(request, networkResponse.clone()).catch(() => {});
    return networkResponse;
  }
  // Try the exact cached request first (e.g. a deep link), then fall
  // back to the app shell so React Router can render the route.
  const cached = await cache.match(request).catch(() => null);
  if (cached) return cached;
  const shell = (await cache.match('/index.html', { ignoreSearch: true }).catch(() => null))
    || (await cache.match('/', { ignoreSearch: true }).catch(() => null));
  if (shell) return shell;
  if (networkResponse) return networkResponse;
  return fetch('/index.html').catch(() => Response.error());
}

async function handleShellAsset(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request).catch(() => null);
  const networkPromise = fetch(request)
    .then((response) => {
      if (response && response.ok) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);
  return cached || (await networkPromise) || Response.error();
}

async function handleAsset(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request).catch(() => null);
  if (cached) {
    const age = Date.now() - cachedAt(cached);
    if (age < ASSET_TTL_MS) return cached;
    // Refresh in the background, but serve the stale entry immediately.
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          cache.put(request, stampResponse(response.clone())).catch(() => {});
        }
      })
      .catch(() => {});
    return cached;
  }
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      await cache.put(request, stampResponse(response.clone())).catch(() => {});
      trimCache(ASSET_CACHE, MAX_ASSET_ENTRIES, ASSET_TTL_MS).catch(() => {});
    }
    return response || Response.error();
  } catch {
    return Response.error();
  }
}

async function handleImage(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request).catch(() => null);
  const networkPromise = fetch(request)
    .then((response) => {
      if (response && response.ok) {
        cache.put(request, stampResponse(response.clone())).catch(() => {});
        trimCache(IMAGE_CACHE, MAX_IMAGE_ENTRIES, IMAGE_TTL_MS).catch(() => {});
      }
      return response;
    })
    .catch(() => null);
  if (cached) {
    // Stale-while-revalidate: serve cached, refresh in background.
    return cached;
  }
  const network = await networkPromise;
  return network || Response.error();
}

function shouldNeverCache(url) {
  // V46: block caching for auth-critical URL patterns regardless of host.
  return NEVER_CACHE_PATTERNS.some((p) => url.pathname.includes(p));
}

async function handleApi(request) {
  // V46: never cache auth-critical endpoints (password sign-in, account
  // deletion, MFA verification, etc.) even if the host is a cached API host.
  let url;
  try { url = new URL(request.url); } catch { url = null; }
  if (url && shouldNeverCache(url)) {
    return (await fetchWithTimeout(request, NETWORK_TIMEOUT_MS)) || Response.error();
  }

  const cache = await caches.open(API_CACHE);
  const networkResponse = await fetchWithTimeout(request, NETWORK_TIMEOUT_MS);
  if (networkResponse && networkResponse.ok) {
    // Respect Cache-Control: no-store — never cache these responses.
    const cacheControl = networkResponse.headers.get('Cache-Control') || '';
    if (!cacheControl.includes('no-store')) {
      cache.put(request, stampResponse(networkResponse.clone())).catch(() => {});
      trimCache(API_CACHE, MAX_API_ENTRIES, API_TTL_MS).catch(() => {});
    }
    return networkResponse;
  }
  const cached = await cache.match(request).catch(() => null);
  if (cached) return cached;
  return networkResponse || Response.error();
}
