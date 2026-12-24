// ============================================================
//  V22 Phase 15 — SEO: SSR productPage (crawlers + link previews)
//  V50 P1-3   — Security Headers for Cloud Function responses
// ============================================================
//
//  productPage — onRequest. Returns a fully-formed HTML document
//  with the product's title/description/OG image/JSON-LD baked into
//  the <head>, so crawlers see rich metadata without executing JS.
//  Also handles /privacy + /terms with the correct meta tags.
//
//  renderShell — internal helper. Builds the minimal HTML shell.
//
//  escapeHtml — internal helper. HTML-attribute-safe escaping.
//
//  setSecurityHeaders — V50: Applies security headers to CF responses.
//  Firebase Hosting headers only apply to static files; Cloud Functions
//  must set their own security headers programmatically.
// ============================================================

import { onRequest } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import type { Response } from 'express';
import { SITE_URL, db, FUNCTION_REGION, Sentry } from '../config.js';

// V70.2 R9: served origin comes from the SITE_URL functions param
// (functions/.env) instead of a hard-coded teronk.com. Resolved once
// per cold start; falls back to the param's own default when unset.
const SITE = SITE_URL.value().replace(/\/+$/, '');

/**
 * V50 P1-3: Security headers for Cloud Function HTTP responses.
 *
 * Firebase Hosting's firebase.json headers configuration ONLY applies to
 * static files served from the hosting bucket. Cloud Functions that serve
 * HTML (like this SSR function) must set their own security headers.
 *
 * These headers mirror the firebase.json ** (global) configuration to ensure
 * consistent security posture across all response paths.
 */
function setSecurityHeaders(res: Response): void {
  const headers: Record<string, string> = {
    // Clickjacking protection
    'X-Frame-Options': 'DENY',
    // MIME-type sniffing protection
    'X-Content-Type-Options': 'nosniff',
    // Referrer policy - strict origin for cross-origin requests
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // HSTS - 2 years with preload eligibility
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    // Cross-origin isolation (see vite.config.ts for why 'same-origin' is
    // deliberately avoided: it breaks Firebase Auth's signInWithPopup(),
    // which needs postMessage access to the Google sign-in popup).
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Cross-Origin-Embedder-Policy': 'credentialless',
    'Cross-Origin-Resource-Policy': 'same-site',
    // Feature restrictions
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=(), usb=()',
    // DNS prefetch control
    'X-DNS-Prefetch-Control': 'on',
    // No Adobe cross-domain policies
    'X-Permitted-Cross-Domain-Policies': 'none',
    // Content Security Policy (same as firebase.json global config)
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'strict-dynamic' https://www.gstatic.com https://www.google.com https://apis.google.com https://js.sentry-cdn.com",
      "style-src 'self' 'sha256-U006O7rVdrskAxYW6dXTQw2esQWahCQ+uKt7gwKUHw4=' 'sha256-Zua2UqaVAYIHv6o5B+8NNf0hzi9nCeWgd1uBHNUdFig=' https://fonts.googleapis.com",
      "img-src 'self' data: blob: https://firebasestorage.googleapis.com https://res.cloudinary.com https://lh3.googleusercontent.com https://lh3.google.com https://unpkg.com https://*.cloudinary.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com https://firestore.googleapis.com https://firebasestorage.googleapis.com https://firebaseappcheck.googleapis.com https://firebase.googleapis.com https://www.google-analytics.com https://content-firebaseappcheck.googleapis.com https://firebaseremoteconfig.googleapis.com https://*.cloudfunctions.net https://api.frankfurter.app https://api.open-meteo.com https://api.cloudinary.com https://res.cloudinary.com https://*.sentry.io wss://*.firebaseio.com",
      "media-src 'self' https: blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "frame-src https://www.google.com https://*.firebaseapp.com https://*.paymob.com",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "upgrade-insecure-requests",
      "block-all-mixed-content",
      "report-uri https://o1.ingest.sentry.io/api/0/report/",
      "report-to csp-endpoint"
    ].join('; ')
  };

  for (const [key, value] of Object.entries(headers)) {
    res.set(key, value);
  }
}

/**
 * Minimal HTML shell with SEO/OG metadata baked into <head>. The SPA's
 * own index.html is the fallback for the JS bundle + #root mount — this
 * function returns the SAME structure but with the per-product <title>,
 * <meta description>, OG tags, and JSON-LD pre-rendered, so crawlers
 * and link-preview bots that don't execute JS still see rich metadata.
 *
 * The <body> contains the SPA mount point + a <script> that loads the
 * real bundle from /assets/*.js (Vite's hashed output). No client JS is
 * inlined here — the bundle is the single source of truth for the UI.
 */
function renderShell(opts: {
  title: string;
  description: string;
  url: string;
  image: string;
  jsonLd?: Record<string, unknown>;
  ogType?: string;
}): string {
  const jsonLdScript = opts.jsonLd
    ? `<script type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, '\\u003c')}</script>`
    : '';
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0" />
  <title>${escapeHtml(opts.title)}</title>
  <meta name="description" content="${escapeHtml(opts.description)}" />
  <link rel="canonical" href="${escapeHtml(opts.url)}" />
  <meta property="og:type" content="${escapeHtml(opts.ogType || 'website')}" />
  <meta property="og:title" content="${escapeHtml(opts.title)}" />
  <meta property="og:description" content="${escapeHtml(opts.description)}" />
  <meta property="og:image" content="${escapeHtml(opts.image)}" />
  <meta property="og:url" content="${escapeHtml(opts.url)}" />
  <meta property="og:site_name" content="Teronk" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(opts.title)}" />
  <meta name="twitter:description" content="${escapeHtml(opts.description)}" />
  <meta name="twitter:image" content="${escapeHtml(opts.image)}" />
  <meta name="theme-color" content="#0d9488" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="manifest" href="/manifest.json" />
  ${jsonLdScript}
</head>
<body>
  <div id="root"></div>
  <script type="module" src="/main.js"></script>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * V20: SSR / SEO-friendly product pages.
 *
 * Crawlers (Google, Facebook, Twitter/X, Telegram, WhatsApp) execute
 * little-to-no JavaScript, so a pure client-rendered SPA renders as a
 * blank page with no product metadata — terrible for SEO and for link
 * previews in chat apps. This onRequest Cloud Function returns a fully-
 * formed HTML document with the product's title/description/OG image/
 * JSON-LD baked into the <head>, so crawlers see rich metadata without
 * executing a single line of JS.
 *
 * Firebase Hosting rewrites /products/:id → this function (see
 * firebase.json). Human visitors get the same HTML — the SPA hydrates on
 * top of it (no flash, no double render) because the server-rendered
 * metadata is identical to what the client would inject.
 *
 * The function reads the product once from Firestore (Admin SDK, no
 * security rules), renders a minimal HTML shell, and sets a 60s CDN
 * cache — crawlers re-fetch at most once a minute, Firestore sees at
 * most one read per product per minute regardless of crawler load.
 *
 * V20.2: also serves /privacy and /terms with the correct <title> +
 * <meta description> + OG tags so crawlers and link-preview bots
 * (WhatsApp, Telegram, X) see the policy summary without executing JS.
 */
export const productPage = onRequest({ region: FUNCTION_REGION, memory: '256MiB', timeoutSeconds: 10 }, async (req, res) => {
  const pathname = String(req.path || '').replace(/\/+$/, '');
  if (pathname === '/privacy') {
    setSecurityHeaders(res);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=600, s-maxage=3600');
    res.send(renderShell({
      title: 'سياسة الخصوصية — تيرونك | Privacy Policy — Teronk',
      description: 'سياسة الخصوصية لتطبيق تيرونك: البيانات التي نجمعها، الأساس القانوني، فترات الاحتفاظ، حقوق المستخدم (GDPR / CCPA / LGPD).',
      url: `${SITE}/privacy`,
      image: `${SITE}/og-default.png`,
      ogType: 'article',
    }));
    return;
  }
  if (pathname === '/terms') {
    setSecurityHeaders(res);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=600, s-maxage=3600');
    res.send(renderShell({
      title: 'الشروط والأحكام — تيرونك | Terms of Service — Teronk',
      description: 'شروط استخدام تطبيق تيرونك: مسؤوليات الحساب، الإعلانات الممنوعة، نظام التقييم، إنهاء الحساب، حل النزاعات، حدود المسؤولية.',
      url: `${SITE}/terms`,
      image: `${SITE}/og-default.png`,
      ogType: 'article',
    }));
    return;
  }

  const productId = String(req.params.id || req.query.id || '').slice(0, 128);
  if (!productId || !/^[A-Za-z0-9_-]+$/.test(productId)) {
    setSecurityHeaders(res);
    res.status(404).set('Cache-Control', 'public, max-age=60').send(renderShell({
      title: 'Teronk',
      description: 'السوق الزراعي العربي الأول — تيرونك',
      url: `${SITE}`,
      image: `${SITE}/og-default.png`,
    }));
    return;
  }

  try {
    const snap = await db.collection('products').doc(productId).get();
    if (!snap.exists) {
      setSecurityHeaders(res);
      res.status(404).set('Cache-Control', 'public, max-age=60').send(renderShell({
        title: 'إعلان غير موجود — تيرونك',
        description: 'هذا الإعلان لم يعد متاحًا.',
        url: `${SITE}/products/${productId}`,
        image: `${SITE}/og-default.png`,
      }));
      return;
    }
    const p = snap.data() || {};
    // V20.1: don't render SSR metadata for hidden/banned/sold-elsewhere
    // listings — otherwise crawlers and link-preview bots keep indexing
    // moderated content, defeating the moderation action from the
    // SEO/discovery surface. The SPA itself also hides these.
    // AUDIT (v33): only checked hidden/banned/isSold — a `pending` (not
    // yet reviewed) or `rejected` product still rendered full SEO
    // metadata + JSON-LD here, so an unmoderated listing could be
    // indexed by Google or shown in a rich WhatsApp/social link preview
    // before a human ever reviewed it. Every other listing surface in
    // the app gates on moderationStatus == 'approved' — this one didn't.
    if (p.hidden === true || p.banned === true || p.isSold === true || p.moderationStatus !== 'approved') {
      setSecurityHeaders(res);
      res.status(404).set('Cache-Control', 'public, max-age=60, s-maxage=300').send(renderShell({
        title: 'إعلان غير متاح — تيرونك',
        description: 'هذا الإعلان لم يعد متاحًا.',
        url: `${SITE}/products/${productId}`,
        image: `${SITE}/og-default.png`,
      }));
      return;
    }
    const titleAr = String(p.title || p.titleEn || 'إعلان على تيرونك');
    const titleEn = String(p.titleEn || p.title || 'Listing on Teronk');
    const descAr = String(p.description || p.descriptionEn || '').slice(0, 300);
    const descEn = String(p.descriptionEn || p.description || '').slice(0, 300);
    const image = Array.isArray(p.images) && p.images.length > 0 ? String(p.images[0]) : `${SITE}/og-default.png`;
    const price = typeof p.price === 'number' ? p.price : 0;
    const currency = String(p.currency || 'EGP');
    const availability = p.isSold ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock';
    const farmerName = String(p.farmerName || '');
    const url = `${SITE}/products/${productId}`;

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: titleEn,
      description: descEn,
      image: p.images || [image],
      offers: {
        '@type': 'Offer',
        price,
        priceCurrency: currency,
        availability,
        ...(farmerName ? { seller: { '@type': 'Person', name: farmerName } } : {}),
      },
      ...(typeof p.rating === 'number' && p.rating > 0 && typeof p.reviewsCount === 'number' && p.reviewsCount > 0
        ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: p.rating, reviewCount: p.reviewsCount } }
        : {}),
    };

    setSecurityHeaders(res);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=60, s-maxage=300');
    res.send(renderShell({
      title: `${titleAr} — تيرونك`,
      description: descAr || descEn,
      url,
      image,
      jsonLd,
      ogType: 'product',
    }));
  } catch (err) {
    logger.error('productPage SSR failed', { productId, err });
    Sentry.captureException(err, { tags: { productId, function: 'productPage' } });
    setSecurityHeaders(res);
    res.status(500).set('Cache-Control', 'public, max-age=10').send(renderShell({
      title: 'تيرونك',
      description: 'السوق الزراعي العربي الأول',
      url: `${SITE}`,
      image: `${SITE}/og-default.png`,
    }));
  }
});
