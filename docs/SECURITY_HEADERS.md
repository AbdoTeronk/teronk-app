# Security Headers Configuration — V57 (P1-3)

## Executive Summary

**Task**: Complete security headers for ALL routes in the Teronk V54 production hardening.

**Status**: ✅ **COMPLETED** — Comprehensive security headers now applied to:
- All static files via `firebase.json` hosting headers
- Cloud Function responses (SSR pages) via programmatic header setting
- Route-specific cache policies

---

## Architecture Overview

### How Security Headers Are Applied

```
┌─────────────────────────────────────────────────────────────────┐
│                    Firebase Hosting Layer                        │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  firebase.json headers configuration                      │   │
│  │  - Applies to STATIC files only (dist/*)                  │   │
│  │  - Pattern-based matching (**, /path/**, *.ext)          │   │
│  └──────────────────────────────────────────────────────────┘   │
├─────────────────────────────────────────────────────────────────┤
│                   Cloud Functions Layer                         │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Programmatic headers via res.set()                       │   │
│  │  - Required for SSR functions (productPage)               │   │
│  │  - firebase.json headers DON'T apply to CF responses      │   │
│  └──────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

### Critical Insight

**Firebase Hosting's `firebase.json` headers ONLY apply to static files** served from the hosting bucket. When a request is rewritten to a Cloud Function (e.g., `/products/{id}` → `productPage`), the function must set its own security headers programmatically.

---

## Headers by Route Type

### 1. Global Headers (`**`) — Applied to ALL Routes

These headers apply to every response from Firebase Hosting static files:

| Header | Value | Purpose |
|--------|-------|---------|
| `X-Frame-Options` | `DENY` | Prevents clickjacking - page cannot be embedded in iframes |
| `X-Content-Type-Options` | `nosniff` | Prevents MIME-type sniffing attacks |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Controls referrer information sent with requests |
| `Permissions-Policy` | Comprehensive list | Disables sensitive browser APIs |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` | HSTS - forces HTTPS for 2 years |
| `Cross-Origin-Opener-Policy` | `same-origin` | Cross-origin isolation for security APIs |
| `Cross-Origin-Embedder-Policy` | `credentialless` | Allows cross-origin resources without COEP issues |
| `Cross-Origin-Resource-Policy` | `same-site` | Restricts cross-origin resource loading |
| `X-DNS-Prefetch-Control` | `on` | Controls DNS prefetching |
| `X-Permitted-Cross-Domain-Policies` | `none` | Prevents Adobe Flash cross-domain policy |
| `Reporting-Endpoints` | Sentry endpoints | CSP violation reporting |
| `Content-Security-Policy` | Full CSP (see P1-2 doc) | Content loading restrictions |

### 2. Static Asset Headers

#### JavaScript/CSS/Fonts (`**/*.@(js|css|woff2|woff|ttf)`)

| Header | Value | Rationale |
|--------|-------|-----------|
| `Cache-Control` | `public, max-age=31536000, immutable` | Long cache for hashed assets (1 year) |
| `Cross-Origin-Resource-Policy` | `cross-origin` | Allow loading from any origin (fonts/CSS needed) |
| `X-Content-Type-Options` | `nosniff` | Prevent MIME sniffing |

#### Images (`**/*.@(png|jpg|jpeg|gif|svg|webp|avif|ico)`)

| Header | Value | Rationale |
|--------|-------|-----------|
| `Cache-Control` | `public, max-age=604800, stale-while-revalidate=86400` | 1 week + 1 day stale revalidation |
| `Cross-Origin-Resource-Policy` | `cross-origin` | Allow OG image scraping by social platforms |

#### Service Workers (`/sw.js`, `/firebase-messaging-sw.js`)

| Header | Value | Rationale |
|--------|-------|-----------|
| `Cache-Control` | `no-cache, no-store, must-revalidate` | Never cache service workers |
| `Service-Worker-Allowed` | `/` | Allow SW to control entire origin |
| `X-Content-Type-Options` | `nosniff` | Prevent MIME sniffing |

#### PWA Manifest (`/manifest.json`)

| Header | Value | Rationale |
|--------|-------|-----------|
| `Cache-Control` | `public, max-age=86400` | Cache for 24 hours |
| `Content-Type` | `application/manifest+json` | Correct MIME type |
| `X-Content-Type-Options` | `nosniff` | Prevent MIME sniffing |

### 3. Page-Specific Headers

#### Root (`/`)

| Header | Value | Rationale |
|--------|-------|-----------|
| `Cache-Control` | `no-cache, no-store, must-revalidate` | Always fresh content for SPA entry |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` | Ensure HSTS on first visit |

#### Product Pages (`/products/**`)

| Header | Value | Rationale |
|--------|-------|-----------|
| `Cache-Control` | `public, max-age=60, s-maxage=300` | Short client cache, 5min CDN cache |

#### Legal Pages (`/privacy`, `/terms`)

| Header | Value | Rationale |
|--------|-------|-----------|
| `Cache-Control` | `public, max-age=600, s-maxage=3600` | 10min client, 1hr CDN cache |

#### Stripe Webhook (`/stripe-webhook`)

| Header | Value | Rationale |
|--------|-------|-----------|
| `Cache-Control` | `no-store, no-cache, must-revalidate` | Never cache webhook endpoints |

#### Sitemap (`/sitemap.xml`)

| Header | Value | Rationale |
|--------|-------|-----------|
| `X-Content-Type-Options` | `nosniff` | Prevent MIME sniffing |
| `X-Frame-Options` | `DENY` | Prevent embedding |

#### Robots (`/robots.txt`)

| Header | Value | Rationale |
|--------|-------|-----------|
| `X-Content-Type-Options` | `nosniff` | Prevent MIME sniffing |

### 4. Cloud Function Headers (SSR Pages)

The `productPage` function in `functions/src/seo/ssr.ts` now sets security headers programmatically for all HTML responses:

**Routes covered:**
- `/products/{id}` — Product detail pages (SSR)
- `/privacy` — Privacy Policy page
- `/terms` — Terms of Service page
- Error pages (404, 500)

**Headers set by Cloud Function:**

| Header | Value | Notes |
|--------|-------|-------|
| `X-Frame-Options` | `DENY` | Same as firebase.json global |
| `X-Content-Type-Options` | `nosniff` | Same as firebase.json global |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Same as firebase.json global |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` | Same as firebase.json global |
| `Cross-Origin-Opener-Policy` | `same-origin` | Same as firebase.json global |
| `Cross-Origin-Embedder-Policy` | `credentialless` | Same as firebase.json global |
| `Cross-Origin-Resource-Policy` | `same-site` | Same as firebase.json global |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(self), payment=(), usb=()` | Simplified for SSR |
| `X-DNS-Prefetch-Control` | `on` | Same as firebase.json global |
| `X-Permitted-Cross-Domain-Policies` | `none` | Same as firebase.json global |
| `Content-Security-Policy` | Full CSP | Identical to firebase.json global config |

---

## Detailed Header Explanations

### Content-Security-Policy (CSP)

See [`docs/CSP_HARDENING_V50.md`](./CSP_HARDENING_V50.md) for complete CSP documentation.

**Key points:**
- `'unsafe-inline'` removed from `script-src` ✅
- `style-src` uses explicit hashes and Google Fonts; no legacy CAPTCHA source is required in V70
- Violation reports sent to Sentry
- Frame sources allow only the Google/Firebase authentication surfaces and PayMob when enabled

### Strict-Transport-Security (HSTS)

```
max-age=63072000; includeSubDomains; preload
```

- **max-age**: 63,072,000 seconds = 2 years (exceeds recommended 1 year)
- **includeSubDomains**: Protects all subdomains
- **preload**: Eligible for browser preload lists

### X-Frame-Options

```
DENY
```

- **Value**: `DENY` (not `SAMEORIGIN`)
- **Rationale**: No legitimate use case for framing Teronk pages
- **Exception handling**: Google/Firebase authentication or PayMob iframes are controlled via `frame-src` CSP directive, not X-Frame-Options

### Permissions-Policy

```
camera=(), microphone=(), geolocation=(self), payment=(), usb=(), 
webauthn=(), magnetometer=(), gyroscope=(), accelerometer=(), 
interest-cohort=(), browsing-topics=(), local-fonts=()
```

**Disabled features:**
- Camera, Microphone — Not used by web app
- USB, WebAuthn — Not implemented
- Magnetometer, Gyroscope, Accelerometer — Not used
- Interest-Cohort, Browsing-Topics — Privacy protection (FLoC/TOPICS opt-out)
- Local-Fonts — Prevent font fingerprinting

**Allowed features:**
- Geolocation = `(self)` — Used for location-based product search

### Cross-Origin Policies

| Policy | Value | Purpose |
|--------|-------|---------|
| `Cross-Origin-Opener-Policy` | `same-origin` | Isolates browsing context, enables `SecureContext` APIs |
| `Cross-Origin-Embedder-Policy` | `credentialless` | Allows cross-origin resources without requiring CORP: cross-origin |
| `Cross-Origin-Resource-Policy` | `same-site` | Restricts cross-site resource embedding |

**Why `credentialless` not `require-corp`:**
- `require-corp` would break third-party scripts that don't set `Cross-Origin-Resource-Policy`
- `credentialless` provides most security benefits while maintaining compatibility
- Compatible with Google Fonts, Cloudinary, Sentry, and Firebase/Google authentication

---

## Exceptions & Special Cases

### 1. Google/Firebase Authentication

**Issue**: Authentication may require cross-origin Google/Firebase surfaces.

**Solution**: Those origins are explicitly allowlisted in `script-src` and
`frame-src` only where required. V70 does not use an legacy CAPTCHA iframe.

### 2. PayMob Payment Gateway

**Issue**: PayMob uses iframe for payment form.

**Solution**: Included in CSP `frame-src`.

```
frame-src ... https://*.paymob.com ...
```

### 3. Google Sign-In

**Issue**: Google Auth uses popup/redirect flow.

**Solution**: Included in CSP `frame-src` and `script-src`.

```
frame-src https://www.google.com https://*.firebaseapp.com ...
script-src ... https://www.gstatic.com https://www.google.com https://apis.google.com ...
```

### 4. Cloudinary Images

**Issue**: Images served from external CDN need cross-origin access.

**Solution**: Image assets use `CORP: cross-origin` while HTML uses `CORP: same-site`.

---

## Testing & Verification

### Manual Testing with Browser DevTools

1. **Open DevTools** → Network tab
2. **Refresh page** (hard refresh: Ctrl+Shift+R)
3. **Click main document request** → View Response Headers
4. **Verify these headers are present**:

```bash
# Expected headers on / (root):
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

### Using curl

```bash
# Test root page headers
curl -I https://teronk.com/

# Test product page (Cloud Function - should have same headers)
curl -I https://teronk.com/products/sample-id

# Test static asset headers
curl -I https://teronk.com/assets/index-abc123.js

# Verify no-cache on service worker
curl -I https://teronk.com/sw.js
```

### Online Security Scanners

- [Security Headers Scanner](https://securityheaders.com/)
- [Mozilla Observatory](https://observatory.mozilla.org/)
- [CSP Evaluator](https://csp-evaluator.withgoogle.com/)

### Automated Tests

Add to your E2E test suite:

```typescript
// Example Playwright test
test('security headers are present', async ({ request }) => {
  const response = await request.get('/');
  const headers = response.headers();
  
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['strict-transport-security']).toContain('max-age=');
  expect(headers['content-security-policy']).toBeDefined();
});
```

---

## Files Modified

| File | Change Type | Description |
|------|-------------|-------------|
| `firebase.json` | Modified | Added route-specific headers, enhanced global headers |
| `functions/src/seo/ssr.ts` | Modified | Added `setSecurityHeaders()` function, called in all response paths |
| `docs/SECURITY_HEADERS_V50.md` | **NEW** | This documentation file |

---

## Header Application Flow Diagram

```
Request comes in
       │
       ▼
┌──────────────────┐     Static File?     ┌──────────────────────┐
│  Firebase Hosting ├────────────────────►│ Apply firebase.json  │
│    Router         │                     │      headers         │
└──────────────────┘                     └──────────────────────┘
       │
       │  Rewritten to Cloud Function?
       │
       ▼                              ┌──────────────────────┐
  ┌────────────────┐                 │  Cloud Function      │
  │  productPage   │────────────────►│  sets headers        │
  │  sitemapXml    │                 │  programmatically    │
  │  etc.          │                 └──────────────────────┘
  └────────────────┘
       │
       ▼
  Response with full security headers
```

---

## Comparison: Before vs After

| Header | Before (V53) | After (V54) |
|--------|--------------|-------------|
| **Static Assets** | Basic cache + CORP | Added X-Content-Type-Options |
| **Service Workers** | Cache headers only | Added X-Content-Type-Options |
| **Manifest** | Cache + Content-Type | Added X-Content-Type-Options |
| **Root (/)** | Cache-Control only | Added HSTS |
| **Sitemap** | None | Added X-CTO + X-Frame-Options |
| **Robots.txt** | None | Added X-Content-Type-Options |
| **Products/** | None (inherited) | Explicit Cache-Control |
| **Privacy/Terms** | None (inherited) | Explicit Cache-Control |
| **Stripe Webhook** | None (inherited) | Explicit no-store |
| **Global ** | Missing CORP | Added `same-site` CORP |
| **SSR Pages (CF)** | ❌ NO security headers | ✅ Full security headers |

---

## Remaining Considerations

### Low Priority

1. **Nonce-based CSP**: Not practical with static Firebase Hosting (cannot inject per-request nonces). Current `'strict-dynamic'` approach is the best alternative.

2. **Subresource Integrity (SRI)**: Could be added for third-party scripts but complex with frequently-changing versions (Google APIs).

3. **Expect-CT / Expect-Staple**: Deprecated in favor of built-in certificate transparency.

### Not Applicable

- **Feature-Policy**: Replaced by Permissions-Policy (already using newer header)
- **Public-Key-Pins (HPKP**: Deprecated and removed from browsers

---

## References

- [MDN: CSP](https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP)
- [MDN: HSTS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Strict-Transport-Security)
- [OWASP: Secure Headers](https://owasp.org/www-project-secure-headers/)
- [Firebase: Hosting Headers](https://firebase.google.com/docs/hosting/full-config#headers)
- [Google: web.dev Security Headers](https://web.dev/articles/security-headers)

---

*Generated: V57 — P1-3 Security Headers*
*Related: [CSP_HARDENING_V50.md](./CSP_HARDENING_V50.md) (P1-2)*
