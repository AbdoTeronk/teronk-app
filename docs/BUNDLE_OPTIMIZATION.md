# Bundle Optimization Guide — Teronk V57

## Overview

This document outlines the bundle optimization strategy for the Teronk agricultural marketplace. The goal is to minimize initial JavaScript payload, reduce Time-to-Interactive (TTI), and ensure fast page loads for users on rural 3G/4G connections.

## Current Architecture

### Build Tooling
- **Vite 6.x** with Rollup for production builds
- **Code splitting** via dynamic imports and manual chunks
- **Tree shaking** via ES module static analysis
- **CSS code splitting** enabled (`cssCodeSplit: true`)

### Vendor Splitting Strategy

The `vite.config.ts` uses `rollupOptions.output.manualChunks` to split vendors:

| Chunk | Contents | Size (est.) | Priority |
|-------|----------|-------------|----------|
| `vendor-react` | react, react-dom | ~45 KB | Critical |
| `vendor-firebase-core` | firebase/app | ~80 KB | Critical |
| `vendor-firebase-auth` | firebase/auth | ~40 KB | High |
| `vendor-firebase-firestore` | firebase/firestore | ~120 KB | High |
| `vendor-firebase-messaging` | firebase/messaging | ~35 KB | Low |
| `vendor-firebase-appcheck` | firebase/app-check | ~20 KB | High |
| `vendor-firebase-functions` | firebase/functions | ~25 KB | Medium |
| `vendor-motion` | motion (Framer Motion) | ~45 KB | Medium |
| `vendor-leaflet` | leaflet (maps) | ~150 KB | Low* |
| `vendor-forms` | react-hook-form, zod, @hookform/resolvers | ~50 KB | Medium |
| `vendor-sentry` | @sentry/react | ~25 KB | Low |
| `vendor-icons` | lucide-react | ~60 KB | Medium |

*Leaflet is only loaded when the map view is accessed.

## Route-Level Code Splitting

### Current Implementation

The app uses React lazy loading with Suspense boundaries in `App.tsx`:

```typescript
// Example pattern used in App.tsx
const MarketplaceView = lazy(() => import('./components/MarketplaceView'));
const ProductDetailsView = lazy(() => import('./components/ProductDetailsView'));
const AddProductView = lazy(() => import('./components/AddProductView'));
```

### Route Chunk Budgets

| Route | Component | Budget | Actual (target) |
|-------|-----------|--------|-----------------|
| `/` (Home) | App shell + MarketplaceView | < 100 KB | ~85 KB |
| `/products/:id` | ProductDetailsView | < 80 KB | ~70 KB |
| `/add` | AddProductView | < 90 KB | ~75 KB |
| `/transport` | TransportView | < 70 KB | ~55 KB |
| `/lands` | LandsView | < 60 KB | ~50 KB |
| `/services` | ServicesView | < 65 KB | ~52 KB |
| `/profile` | ProfileView + ProfileEditor | < 85 KB | ~72 KB |
| Admin views | AdminPanel | < 120 KB | ~95 KB |

## Dynamic Import Strategy for Admin Pages

Admin pages are heavy (RBAC checks, data tables, moderation tools) and should only load for admin users:

```typescript
// Recommended pattern for admin routes
const AdminPanel = lazy(() => 
  import(/* webpackChunkName: "admin" */ './components/AdminPanel')
);

// In route rendering:
{isAdmin && (
  <Suspense fallback={<AdminSkeleton />}>
    <AdminPanel />
  </Suspense>
)}
```

### Benefits
1. **Reduced initial bundle** — Non-admin users never download admin code
2. **Separate cache invalidation** — Admin updates don't invalidate user chunks
3. **Permission-gated loading** — Only loads after auth check confirms admin role

## Tree Shaking Verification

### What Gets Tree-Shaken

1. **Unused exports** from libraries (e.g., individual Lodash functions vs entire lib)
2. **Dead code** in conditional branches (e.g., `if (false) { ... }`)
3. **Unused re-exports** from barrel files
4. **Polyfills** not needed for target browsers (ES2020+)

### Verification Commands

```bash
# Full build with visualizer
npm run build:no-guard

# Analyze bundle (install rollup-plugin-visualizer first)
npx vite-bundle-visualizer

# Check for large dependencies
du -sh dist/assets/*.js | sort -hr
```

### Common Anti-Patterns to Avoid

```typescript
// ❌ BAD: Imports entire library
import _ from 'lodash';
import * as Firebase from 'firebase';

// ✅ GOOD: Imports specific exports
import { debounce } from 'lodash-es'; // or custom implementation
import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
```

## Image Optimization Strategy

### Cloudinary URL Transforms

All product images go through Cloudinary CDN with automatic optimization:

```typescript
import { optimizeCloudinaryUrl, getSrcSet } from '@/lib/image-optimization';

// Automatic format conversion (WebP/AVIF) + quality optimization
const optimizedUrl = optimizeCloudinaryUrl(originalUrl, {
  width: 400,
  quality: 'auto',
  format: 'auto', // WebP or AVIF based on browser
  crop: 'fill',
  dpr: 'auto',
});

// Responsive srcset for different screen sizes
const srcSet = getSrcSet(originalUrl, [300, 400, 600, 800]);
```

### Blur Placeholder Pattern

Low-quality image placeholders (LQIP) prevent layout shift while images load:

```tsx
<OptimizedImage
  src={product.imageUrl}
  alt={product.title}
  width={400}
  height={300}
  blurDataURL={getBlurhashPlaceholder(product.imageUrl)}
/>
```

### Image Size Budgets

| Context | Max Width | Max File Size (optimized) |
|---------|-----------|---------------------------|
| Product card thumbnail | 300px | < 15 KB |
| Product detail hero | 800px | < 80 KB |
| User avatar | 100px | < 5 KB |
| Banner/hero | 1200px | < 150 KB |

## CSS Optimization

### Current Setup
- **Tailwind CSS 4.x** with Vite plugin (`@tailwindcss/vite`)
- **CSS code splitting** enabled — each chunk gets its own CSS file
- **Purge of unused styles** in production via Tailwind's JIT compiler

### CSS Budget

| File | Budget | Notes |
|------|--------|-------|
| `index.css` (global) | < 15 KB | Tailwind base + custom properties |
| Per-route CSS | < 10 KB each | Component-scoped utilities |
| Total CSS (initial) | < 40 KB | Above-the-fold critical path |

## Performance Monitoring

### Build-Time Checks

The build guard script (`scripts/build-guard.mjs`) enforces:

```bash
# Run build with size checks
npm run build

# Fails if any chunk exceeds chunkSizeWarningLimit (700 KB)
# Reports compressed sizes for visibility
```

### Runtime Metrics

Track these Core Web Vitals in production:

| Metric | Target | Measurement |
|--------|--------|-------------|
| FCP | < 1.8s | Lighthouse CI |
| LCP | < 2.5s | Lighthouse CI + RUM |
| CLS | < 0.05 | Lighthouse CI + RUM |
| TBT | < 200ms | Lighthouse CI |
| TTI | < 3.0s | Lighthouse CI |

### Bundle Size Regression Detection

Add to CI pipeline:

```yaml
# .github/workflows/bundle-size.yml
- name: Check bundle size
  run: |
    npm run build:no-guard
    # Compare against baseline stored in repo
    npx bundlesize --config bundlesize.config.json
```

`bundlesize.config.json`:
```json
[
  {
    "path": "./dist/assets/entries/main-*.js",
    "maxSize": "100 kB"
  },
  {
    "path": "./dist/assets/chunks/vendor-react-*.js",
    "maxSize": "50 kB"
  }
]
```

## Future Optimizations Roadmap

### Short-Term (V53-V53)
- [ ] Implement Module Federation for micro-frontend potential
- [ ] Add `preload` hints for above-the-fold chunks
- [ ] Evaluate Qwik/React Server Components for SSR

### Medium-Term (V53+)
- [ ] Service Worker caching strategy for vendor chunks
- [ ] Edge CDN deployment for static assets
- [ ] Bundle analysis in PR comments (using size-limit or bundlesize)

### Long-Term
- [ ] Partial hydration / Islands architecture
- [ ] WebAssembly for compute-heavy features (image processing)
- [ ] HTTP/3 support when widely available

## Troubleshooting

### Chunk Too Large?

1. Run `npx vite-bundle-visualizer` to identify what's inside
2. Check for accidental full-library imports (`import X from 'big-lib'`)
3. Verify tree shaking is working (no side effects in dependencies)
4. Consider further splitting the chunk

### Slow Initial Load?

1. Check network waterfall — are there too many round trips?
2. Verify `preload` tags for critical chunks
3. Review if critical CSS can be inlined
4. Consider server-side rendering for above-the-fold content

### Cache Invalidation Issues?

1. Ensure all chunk filenames include content hashes (current config does this)
2. Verify CDN cache headers for hashed assets (long TTL)
3. Check that `index.html` has cache-busting query params or short TTL

---

**Last Updated**: V57  
**Owner**: Frontend Team  
**Review Cadence**: Each minor version bump
