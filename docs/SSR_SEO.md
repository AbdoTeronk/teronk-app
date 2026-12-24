# SSR / SEO-friendly product pages (V20)

This document specifies the server-side rendering solution for Teronk
product pages: the problem it solves, the `productPage` Cloud Function,
the Firebase Hosting rewrite, the caching strategy, the local-testing
caveat, and the sitemap architecture.

**Source of truth:**
- `functions/src/index.ts → productPage` (the SSR Cloud Function)
- `functions/src/index.ts → renderShell` (the HTML shell helper)
- `functions/src/index.ts → sitemapXml` (sitemap — V70.2 R9: the no-op `generateSitemap` scheduler was removed)
- `firebase.json → hosting.rewrites` (the `/products/{id}` rewrite)
- `src/components/ProductDetailsView.tsx` (client-side JSON-LD complement)

---

## The problem

Teronk is a Vite + React SPA. The production `index.html` ships a static
`<title>Teronk Agricultural Hub</title>` and an empty `<div id="root">` —
the actual page content is rendered client-side by JavaScript.

Crawlers and link-preview bots execute little-to-no JavaScript:

- **Googlebot** renders JS but on a deferred queue (can take hours to days
  for the rendered version to be indexed) and de-prioritizes JS-heavy
  pages.
- **Facebook / WhatsApp / Telegram / X (Twitter) link previews** do NOT
  execute JS at all. They read the raw HTML `<head>` — `<title>`,
  `<meta name="description">`, `<meta property="og:*">`,
  `<meta name="twitter:*">`, and `<script type="application/ld+json">`.
- **Bingbot, DuckDuckBot, AppleBot, Slackbot, Discord** — same: no JS, or
  deferred JS.

Before V20, sharing a Teronk product URL in WhatsApp showed a blank
preview (no title, no image, no description), and Google indexed the
generic "Teronk Agricultural Hub" title for every product page — terrible
for SEO and for social distribution.

---

## The solution — `productPage` Cloud Function

`productPage` is an `onRequest` Cloud Function deployed to `europe-west1`
(256MiB memory, 10s timeout). It:

1. Extracts the product id from `req.params.id` (or `req.query.id`),
   validates it against `^[A-Za-z0-9_-]+$` (rejects path traversal, query
   injection, etc.), caps at 128 chars.
2. Reads the product doc from Firestore via the Admin SDK (no security
   rules — the function runs with full privileges).
3. If the product doesn't exist, returns a 404 with a branded shell
   (`<title>إعلان غير موجود — تيرونك</title>`) and a 60s cache.
4. If the product exists, renders a full HTML document via `renderShell`
   with:
   - `<title>` — `${titleAr} — تيرونك`
   - `<meta name="description">` — first 300 chars of `description`
   - `<link rel="canonical">` — `https://teronk.com/products/${id}`
   - OG tags: `og:type=product`, `og:title`, `og:description`,
     `og:image` (first product image or `og-default.png`),
     `og:url`, `og:site_name=Teronk`
   - Twitter card: `summary_large_image` + title/description/image
   - JSON-LD `Product` schema: `name`, `description`, `image`, `offers`
     (`price`, `priceCurrency`, `availability`
     `https://schema.org/InStock` or `OutOfStock`, optional `seller`
     `Person` with `farmerName`), and `aggregateRating` when the product
     has `rating > 0 && reviewsCount > 0`.
   - `<html lang="ar" dir="rtl">`, viewport meta, theme-color, favicon,
     manifest link — the same head as the static `index.html`.
   - `<body><div id="root"></div><script type="module" src="/main.js"></script></body>`
     — the SPA mount point + the Vite bundle.
5. Sets `Cache-Control: public, max-age=60, s-maxage=300` (see caching
   strategy below).
6. Sets `Content-Type: text/html; charset=utf-8`.
7. On any error, logs to Sentry
   (`Sentry.captureException(err, { tags: { productId, function: 'productPage' } })`)
   and returns a 500 with a generic branded shell + a 10s cache (short so
   a retry picks up the recovery).

### Why this works for crawlers AND humans

- **Crawlers** read the pre-rendered `<head>` and see rich per-product
  metadata without executing any JS. The JSON-LD `Product` schema makes
  the listing eligible for Google's rich product results (price,
  availability, rating, seller).
- **Humans** get the same HTML — the Vite bundle hydrates on top of the
  server-rendered shell. The `<div id="root">` is empty in the SSR HTML,
  so React mounts cleanly with no flash of duplicated content. The
  server-rendered metadata is identical to what the client would inject
  (the client `ProductDetailsView.tsx` also injects a `Product` JSON-LD
  block with `id="product-jsonld"` — the SSR version is the canonical
  one for crawlers; the client version is a no-op once React mounts, but
  keeps the in-app navigation SEO-friendly if a crawler somehow executes
  JS).

### What the SSR function does NOT do

- It does NOT render the full React tree (no `renderToString`). That
  would require shipping the React bundle to the function, inflating
  cold-start time and cost. The empty `<div id="root">` + the Vite
  bundle is enough — crawlers don't need the rendered DOM, just the
  `<head>` metadata.
- It does NOT call Firestore security rules (Admin SDK bypasses them).
  The product doc is public-readable anyway (`firestore.rules → /products
  allow read: if true`), so this is not a privilege escalation.
- It does NOT handle query strings or fragments — the rewrite matches
  `/products/:id` only. Query-string variants (`?tab=market` etc.) are
  served by the SPA fallback (`{ "source": "**", "destination":
  "/index.html" }`).

---

## The Firebase Hosting rewrite

`firebase.json → hosting.rewrites` (relevant entries):

```json
"rewrites": [
  { "source": "/sitemap.xml",          "function": "sitemapXml" },
  { "source": "/sitemap-products-:page.xml", "function": "sitemapXml" },
  { "source": "/products/:id",        "function": "productPage" },
  { "source": "/robots.txt",           "destination": "/robots.txt" },
  { "source": "**",                    "destination": "/index.html" }
]
```

Order matters — Firebase Hosting matches top-to-bottom. The
`/products/:id` rewrite is above the `**` catch-all, so a request to
`/products/abc123` hits `productPage`, not the SPA fallback. The SPA's
in-app navigation (`App.tsx → history.pushState('/products/abc123')`)
works because the initial HTML load already went through `productPage`;
subsequent client-side navigations don't trigger a new HTTP request.

The `:page` parameter in the sitemap rewrite is a Hosting route parameter
(it matches `/sitemap-products-1.xml`, `/sitemap-products-2.xml`, etc.).
The `sitemapXml` function reads it from `req.path`.

---

## Caching strategy

`productPage` sets `Cache-Control: public, max-age=60, s-maxage=300`:

- `max-age=60` — browsers revalidate the HTML at most once per minute.
  A human refreshing the page sees the cached version for up to 60s,
  then a fresh fetch.
- `s-maxage=300` — the Firebase Hosting CDN (and any intermediate CDN)
  serves the cached version for up to 5 minutes. CDN cache hits don't
  invoke the Cloud Function at all, so they cost zero Firestore reads.

**Effective cost cap:** at most 1 Firestore read per product per minute
(browsers) or per 5 minutes (CDN), regardless of crawler load. A
crawler hitting 10,000 product URLs in a burst costs ~10,000 reads once,
then zero for the next 5 minutes per URL. At Firestore's listed
$0.036 per 100k reads, a full crawl of a 50,000-product catalog costs
~$0.018 — negligible.

**Why 60s/300s and not longer:** product edits (price, availability,
images) should propagate to SEO within minutes, not hours. 60s browser
cache + 5min CDN cache is the sweet spot — fast enough that a seller
editing their price sees the new price in search results within ~5
minutes, slow enough that crawler load is effectively free.

**The 404 path** uses `max-age=60` only (no `s-maxage`) — a deleted
product's 404 should propagate faster than its old cached HTML would.
The 500 path uses `max-age=10` so a transient error doesn't cache a
broken page for long.

---

## How to test locally

**The `productPage` function does NOT run in `vite dev`.** Vite's dev
server serves the static `index.html` for all routes; the Firebase
Hosting rewrite only exists in the deployed environment. To test the SSR
path locally, use one of:

### Option A — `firebase serve --only hosting,functions`

```bash
npm run build                    # build the frontend (vite build → dist/)
cd functions && npm run build    # build the functions (if you have a build step)
cd ..
firebase serve --only hosting,functions
```

This starts the Firebase Hosting emulator + Functions emulator locally.
`http://localhost:5000/products/<any-product-id>` will hit `productPage`.
You'll need a real Firestore (or the Firestore emulator with seeded
product data) for the function to read from.

### Option B — Deploy to a Firebase Hosting preview channel

```bash
firebase hosting:channel:deploy preview-v20-ssr --expires 7d
```

This creates a preview URL (`https://<project>--preview-v20-ssr-<hash>.web.app`)
with the full rewrite + function wiring. Best for end-to-end testing
against real Firestore data without touching production.

### Option C — Playwright E2E (already wired)

The Playwright suite (`tests/e2e/seo.spec.ts`) tests the SPA-side
contract: in-app navigation pushes `/products/:id` to the URL bar, the
detail view renders, and JSON-LD `Product` schema is injected
client-side. It does NOT test the SSR function (the suite runs against
`vite dev` with no Firebase env vars, so `getProductById` returns null
and the app falls back to the marketplace tab). The SSR path is
exercised only in Options A and B above.

### What to verify in production

After deploy, run these checks against `https://teronk.com/products/<real-product-id>`:

1. `curl -s https://teronk.com/products/<id> | grep '<title>'` — should
   show the product title, not "Teronk Agricultural Hub".
2. `curl -s https://teronk.com/products/<id> | grep 'og:image'` — should
   show the first product image URL.
3. `curl -s https://teronk.com/products/<id> | grep 'application/ld+json'`
   — should show the JSON-LD `Product` block with `offers.price`.
4. Paste the URL into WhatsApp / Telegram / X — the link preview should
   show the product title, image, and description.
5. Run Google's Rich Results Test
   (https://search.google.com/test/rich-results) on the URL — should
   detect the `Product` schema with no errors.
6. Check the `Cache-Control` header:
   `curl -sI https://teronk.com/products/<id> | grep -i cache-control`
   — should show `public, max-age=60, s-maxage=300`.

---

## The sitemap architecture

The sitemap is generated on-demand by the `sitemapXml` Cloud Function
(an `onRequest` function, not a scheduled job — it's cheap enough to
compute per-request because it's CDN-cached for an hour). Firebase
Hosting rewrites `/sitemap.xml` and `/sitemap-products-{page}.xml` to
this function (see the rewrite block above).

### Structure

- **`/sitemap.xml`** — a sitemap *index* (XML `<sitemapindex>`) listing
  one `<sitemap>` entry per paginated part. The number of parts is
  `ceil(productCount / 50000)` (50k URLs per part, the sitemap protocol
  max). Cached for 1 hour (`Cache-Control: public, max-age=3600,
  s-maxage=3600`).
- **`/sitemap-products-{page}.xml`** — a sitemap *urlset* (XML
  `<urlset>`) listing up to 50,000 product URLs. Page 1 also includes
  the static URLs (`/`, `/?tab=market`, `/?tab=transport`, etc.) with
  appropriate `priority` and `changefreq`. Pages >1 are product-only.
  Cached for 1 hour.

### What's included

- All products where `isSold == false` (sold listings are excluded —
  they redirect/404 and shouldn't waste crawl budget).
- Static pages (`/`, `/?tab=market`, `/?tab=transport`, `/?tab=services`,
  `/?tab=lands`) on page 1.
- Each product URL is `https://teronk.com/products/${encodeURIComponent(id)}`
  with `priority: 0.7`, `changefreq: weekly`.

### `generateSitemap` scheduler — REMOVED (V70.2 R9)

The `onSchedule('every 24 hours')` stub was a genuine no-op (the
worklog itself said "Sitemap generation is on-demand through
`sitemapXml`; no stored snapshot required") and its docblock falsely
claimed Storage writes. It was deleted: serving stays fully on-demand
behind a 1h CDN cache, saving a pointless daily invocation. The served
origin now comes from the `SITE_URL` functions param
(`functions/.env`) instead of a hard-coded teronk.com — set it if the
production domain differs.

### `robots.txt`

`public/robots.txt` is served as a static file (the
`{ "source": "/robots.txt", "destination": "/robots.txt" }` rewrite).
It should reference `https://teronk.com/sitemap.xml` in the `Sitemap:`
directive. Confirm this before indexing.

### Before going live

- Confirm `https://teronk.com` is the canonical production domain (the
  `productPage` function and `sitemapXml` both hard-code this in OG tags,
  canonical URLs, and sitemap URLs). If you deploy to a different
  domain, update the `SITE_URL` constant in both functions.
- Submit `https://teronk.com/sitemap.xml` in Google Search Console and
  Bing Webmaster Tools.
- Confirm `public/robots.txt` allows crawling of `/products/` and
  references the sitemap.
