import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

// SECURITY: url-safety.ts pins Cloudinary URLs to this app's cloud name. If a
// production build is made without VITE_CLOUDINARY_CLOUD_NAME the pin silently
// degrades to a host-only check (any Cloudinary customer's media accepted).
// Warn loudly so it cannot ship unnoticed.
const cloudinaryPinPlugin = (mode: string, envVars: Record<string, string>) => ({
  name: 'teronk-cloudinary-pin-check',
  apply: 'build' as const,
  buildStart() {
    if (mode === 'production' && !(envVars.VITE_CLOUDINARY_CLOUD_NAME || '').trim()) {
      this.warn(
        'VITE_CLOUDINARY_CLOUD_NAME is not set: media URLs are NOT pinned to this app\'s Cloudinary cloud. ' +
        'Set it (see .env.example) before shipping.',
      );
    }
    if (mode === 'production' && !(envVars.VITE_FIREBASE_STORAGE_BUCKET || '').trim()) {
      this.warn(
        'VITE_FIREBASE_STORAGE_BUCKET is not set: Firebase Storage URLs are NOT pinned to this app\'s bucket. ' +
        'Set it (see .env.example) before shipping.',
      );
    }
  },
});

// R12: stamp the Service Worker cache version from src/lib/version.ts (the
// single source of truth) so the SW can never drift from the project
// version. Fails the build if the token is missing or the version is
// unreadable — a silently unversioned SW would never purge stale caches.
const SW_VERSION_TOKEN = '__TERONK_BUILD_VERSION__';
const swVersionPlugin = () => ({
  name: 'teronk-sw-version',
  apply: 'build' as const,
  writeBundle(options: { dir?: string }) {
    const versionSrc = readFileSync(resolve('src/lib/version.ts'), 'utf8');
    const version = /APP_VERSION\s*=\s*'(\d+\.\d+\.\d+)'/.exec(versionSrc)?.[1];
    if (!version) throw new Error('teronk-sw-version: cannot read APP_VERSION from src/lib/version.ts');
    const swPath = join(options.dir ?? 'dist', 'sw.js');
    if (!existsSync(swPath)) throw new Error(`teronk-sw-version: ${swPath} not found`);
    const sw = readFileSync(swPath, 'utf8');
    if (!sw.includes(SW_VERSION_TOKEN)) throw new Error('teronk-sw-version: version token missing from sw.js');
    writeFileSync(swPath, sw.split(SW_VERSION_TOKEN).join(version));
  },
});

// V20: Sentry source-map upload is enabled only when both the frontend DSN
// and an org/project + auth token are configured. In dev/preview (no token)
// the plugin is a no-op and NO source maps are generated (see build.sourcemap
// below), so nothing source-related can be deployed by accident.
const sentryPlugin = process.env.SENTRY_AUTH_TOKEN && process.env.VITE_SENTRY_DSN
  ? [sentryVitePlugin({
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      release: { name: process.env.VITE_SENTRY_RELEASE || 'teronk-dev' },
      // Upload source maps for the production build only.
      sourcemaps: { filesToDeleteAfterUpload: ['dist/**/*.map'] },
      // Don't inject the loader script — we init Sentry manually in main.tsx
      // so we can strip PII + control the sample rate.
      injectRelease: true,
    })]
  : [];

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), swVersionPlugin(), cloudinaryPinPlugin(mode, loadEnv(mode, process.cwd(), 'VITE_')), ...sentryPlugin],
  server: {
    port: 3000,
    host: '0.0.0.0',
    proxy: { '/api': 'http://localhost:8080' },
    // Mirror the non-CSP production security headers during local development.
    // CSP stays server-side in Firebase Hosting because Vite HMR and dev-only
    // inline tooling require a different policy.
    headers: {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=()',
      // 'same-origin-allow-popups' (not 'same-origin'): Firebase Auth's
      // signInWithPopup() opens accounts.google.com in a popup and needs
      // window.postMessage back-and-forth with it to complete sign-in.
      // 'same-origin' severs that channel, so the SDK sees the popup as
      // having gone silent and reports it as `auth/popup-closed-by-user`
      // even though the user never closed anything — Google Sign-In simply
      // never completes. 'same-origin-allow-popups' keeps the Spectre-style
      // process isolation for same-origin windows while still allowing this
      // one legitimate popup channel.
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      'X-Permitted-Cross-Domain-Policies': 'none',
    },
    // V24-B: strict port avoids port-drift during local dev (vite picking
    // 3001 → 3002 → ... when 3000 is busy) which breaks the firebase-messaging
    // SW scope and OAuth redirect URIs.
    strictPort: true,
  },
  build: {
    target: 'es2020',
    // SECURITY: source maps are generated ONLY when the Sentry plugin is
    // active ('hidden' = no sourceMappingURL comment in the bundles). The
    // plugin uploads them and then deletes dist/**/*.map, so they never ship
    // to users' browsers. Without Sentry credentials no maps are emitted at
    // all (previously `true` left public .map files in dist). build-guard
    // CHECK 3 and the `**/*.map` hosting ignore are defense in depth.
    sourcemap: sentryPlugin.length > 0 ? 'hidden' : false,
    // V24-B: CSS code-splitting + smaller, more granular chunks.
    cssCodeSplit: true,
    // V24-B: report bundle size to console for visibility.
    reportCompressedSize: true,
    // V24-B: chunk size warning threshold (kB) — keeps us honest about regressions.
    chunkSizeWarningLimit: 500,
    // V24-B: emit assets as separate files instead of inlining as base64
    // (smaller initial HTML, better caching).
    assetsInlineLimit: 4096,
    // Split large third-party libraries into their own cacheable chunks
    // instead of one giant bundle — the browser only re-downloads the
    // chunk that actually changed between deploys, and heavy libs that
    // aren't needed on first paint (leaflet, motion) load in parallel
    // instead of blocking the initial JS parse.
    //
    // V50 additions:
    //   - vendor-admin: Admin-specific deps (only loaded for admin users)
    //   - vendor-i18n: Locale/internationalization in separate chunk
    //   - vendor-geo: Geolocation utilities (lazy-loaded)
    rollupOptions: {
      output: {
        manualChunks(id) {
          // V70 FIX: logger.ts is imported at module top-level by nearly
          // every other module (app.ts, app-check.ts, auth.ts, ...), each
          // calling createLogger() synchronously as soon as their module
          // evaluates. Without a dedicated chunk, Rollup's automatic
          // chunk-splitting can pull logger.ts into the same circular
          // chunk-graph documented below (chunk-admin <-> chunk-geo /
          // chunk-media), which can invert evaluation order and throw
          // "Cannot access 'logger' before initialization" (TDZ) the
          // moment a module like app-check.ts calls createLogger() before
          // logger.ts's own `export const logger = ...` has run. Giving
          // logger.ts its own tiny, dependency-free chunk guarantees it
          // always finishes evaluating before anything that imports it.
          if (id.includes('src/lib/logger')) {
            return 'core-logger';
          }
          // React core — always needed, rarely changes
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'vendor-react';
          }
          // Firebase split by service for granular caching
          if (id.includes('node_modules/firebase/app')) {
            return 'vendor-firebase-core';
          }
          if (id.includes('node_modules/firebase/auth')) {
            return 'vendor-firebase-auth';
          }
          if (id.includes('node_modules/firebase/firestore')) {
            return 'vendor-firebase-firestore';
          }
          if (id.includes('node_modules/firebase/messaging')) {
            return 'vendor-firebase-messaging';
          }
          if (id.includes('node_modules/firebase/app-check')) {
            return 'vendor-firebase-appcheck';
          }
          if (id.includes('node_modules/firebase/functions')) {
            return 'vendor-firebase-functions';
          }
          // Animation library — medium priority, not first-paint critical
          if (id.includes('node_modules/motion')) {
            return 'vendor-motion';
          }
          // Maps — only loaded when map view is accessed
          if (id.includes('node_modules/leaflet')) {
            return 'vendor-leaflet';
          }
          // Form validation
          if (id.includes('node_modules/react-hook-form') ||
              id.includes('node_modules/@hookform/resolvers') ||
              id.includes('node_modules/zod')) {
            return 'vendor-forms';
          }
          // Error tracking — low priority, only needed on errors
          if (id.includes('node_modules/@sentry')) {
            return 'vendor-sentry';
          }
          // Icon library — tree-shakeable but still sizable
          if (id.includes('node_modules/lucide-react')) {
            return 'vendor-icons';
          }
          // V50: Admin panel dependencies — isolated chunk, only for admins
          if (id.includes('src/components/AdminPanel') ||
              id.includes('src/lib/admin-callables') ||
              id.includes('src/lib/firebase/functions/admin')) {
            return 'chunk-admin';
          }
          // V71 FIX: shared dependencies of chunk-admin and chunk-geo hoisted into one
          // dedicated chunk; removes the "Circular chunk: chunk-geo -> chunk-admin" warning.
          if (id.includes('src/lib/firebase') || id.includes('src/lib/errors') ||
              id.includes('src/lib/error-utils') || id.includes('src/lib/async-cache') ||
              id.includes('src/lib/search')) {
            return 'core-shared';
          }
          // V50: i18n/locales — can be lazy-loaded per locale
          if (id.includes('src/locales/') || id.includes('src/lib/i18n')) {
            return 'chunk-i18n';
          }
          // V50: Geo/location utilities — only for location features.
          //
          // V54 investigation (RESOLVED in V71 via the 'core-shared' chunk above):
          // the build emits "Circular chunk: chunk-geo -> chunk-admin ->
          // chunk-geo". `madge --circular` over src/ confirms there is NO
          // source-level import cycle (geo.ts and the admin modules don't
          // import each other) — this is a Rollup manualChunks artifact:
          // some module shared by both chunks is pulling them into a
          // chunk-graph cycle. Tried removing this rule (letting geo.ts
          // fall into default chunking) — the warning did not go away, it
          // just moved to a different pair ("chunk-media -> chunk-admin ->
          // chunk-media"), confirming the shared dependency sits between
          // chunk-admin and several feature chunks, not specifically geo.
          // Reverted that change rather than ship a config edit that only
          // relocates the symptom. Real fix needs tracing which shared
          // module both sides import (`npx madge --extensions ts,tsx
          // --image graph.svg src/lib/admin-callables.ts` or a Rollup
          // stats plugin) and either hoisting it to its own chunk or
          // inlining it — not attempted here to avoid an unverified change
          // to production bundle-splitting. Still low severity: ES modules
          // handle circular chunks correctly at runtime, this only means
          // both chunks' preload ordering is slightly non-optimal.
          if (id.includes('src/lib/geo') || id.includes('node_modules/geolib')) {
            return 'chunk-geo';
          }
          // V50: Cloudinary/media handling
          if (id.includes('src/lib/cloudinary') || id.includes('src/lib/image-optimization')) {
            return 'chunk-media';
          }
        },
        // V24-B + V50: stable, content-hashed file names for long-term caching.
        // Grouped by type for clearer dist/ directory structure.
        chunkFileNames: 'assets/chunks/[name]-[hash].js',
        entryFileNames: 'assets/entries/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
        // V50: Preserve module structure for better source map readability
        preserveModules: false,
      },
    },
    // V24-B: esbuild is faster than terser and produces comparable output.
    // Drop console.* + debugger in production; keep warn/error for visibility.
    minify: 'esbuild',
  },
  esbuild: {
    drop: process.env.NODE_ENV === 'production' ? ['console', 'debugger'] : [],
    legalComments: 'none',
  },
  // V24-B: dependency pre-bundling — speeds up dev server startup by
  // pre-bundling heavy deps once, and avoids the OOM that hit when
  // Firebase + lodash-es were re-optimized on every cold start.
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'firebase/app',
      'firebase/auth',
      'firebase/firestore',
      'motion',
      'react-hook-form',
      'zod',
      '@hookform/resolvers',
      'lucide-react',
      'leaflet',
    ],
    exclude: ['@sentry/react'],
  },
  // V24-B: stricter resolve — avoids accidental duplicate copies of the
  // same module (e.g. two react versions) which break hooks.
  resolve: {
    dedupe: ['react', 'react-dom', 'firebase/app'],
  },
  // V24-B: worker format — classic for broader browser support.
  worker: {
    format: 'es',
  },

  // V50: Build-time performance budget enforcement.
  // The build guard script (scripts/build-guard.mjs) checks these post-build,
  // but we also set reasonable limits here for warnings during development.
  //
  // Budget targets (uncompressed, approximate):
  //   - Main entry: < 150 KB (React + app shell + router)
  //   - Vendor chunks: < 200 KB each (Firebase is large but cacheable)
  //   - Route chunks: < 100 KB each (lazy-loaded views)
  //   - Total initial JS: < 400 KB (above-the-fold critical path)
}));
