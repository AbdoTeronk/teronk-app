// ============================================================
//  V22 Phase 15 — SEO: dynamic sitemap.xml
// ============================================================
//
//  sitemapXml — onRequest. Serves /sitemap.xml (index) and
//  /sitemap-products-{page}.xml (paginated product URLs). Cached for
//  1h on the CDN. Sourced from Firestore products collection.
//
//  V70.2 R9: the generateSitemap onSchedule('every 24 hours') stub was
//  removed — it did no work (on-demand serving needs no stored
//  snapshot) and its docblock falsely claimed Storage writes. The
//  served origin comes from the SITE_URL functions param instead of a
//  hard-coded teronk.com.
// ============================================================

import { onRequest } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
// V70.2 R9: SITE_URL is a deploy-time String param (functions/.env) —
// the sitemap (and SSR og:url) no longer hard-code teronk.com. The
// no-op generateSitemap scheduled function was REMOVED in the same
// round: serving is on-demand here with a 1h CDN cache, so a daily
// cron that logged "nothing to do" was pure dead weight (and misled
// readers — its docblock claimed it "saves to Storage").
import { SITE_URL, db, FUNCTION_REGION } from '../config.js';
import { isIndexableProduct } from './indexable.js';
// V70.2 (R8): the limiter moved to a dependency-free module so it can be
// unit-tested without booting the Admin SDK (see sitemap-rate-limit.ts).
import { createSitemapRateLimiter } from './sitemap-rate-limit.js';

// V70 AUDIT FIX (region consistency): this function previously had NO
// explicit region, silently deploying to us-central1 while every other
// function in the codebase deploys to europe-west1 (FUNCTION_REGION).
// firebase.json rewrites /sitemap.xml with an explicit region — if the
// two ever drift, Hosting answers 404 for the whole sitemap surface
// (exactly the bug class fixed for productPage/handleStripeWebhook).
// Pin BOTH the schedule and the onRequest handler to FUNCTION_REGION so
// deploy tooling can never separate them again.

// ─── Sitemap in-memory rate limiter ──────────────────────────────────────
// V70.2 (R8): implementation lives in ./sitemap-rate-limit.ts (pure,
// unit-tested). This is the per-instance limiter for this function —
// same sliding-window semantics, with LRU gradual eviction replacing
// the old Map.clear() that reset every client's rate budget at once.
const sitemapLimiter = createSitemapRateLimiter();

export const sitemapXml = onRequest(
  { region: FUNCTION_REGION, memory: '256MiB', timeoutSeconds: 10 },
  async (req, res) => {
  // V70 AUDIT FIX (round 2 — deferred MEDIUM): the sitemap surface used
  // to be protected only by CDN caching. The shared Firestore-backed
  // limiter is deliberately NOT used here (a Firestore outage must never
  // take SEO down with it, and a per-request DB read for a public crawl
  // surface is wasteful). Instead: a self-contained in-memory sliding
  // window per client IP. Limits are GENEROUS — real crawlers (Googlebot
  // et al.) fetch sitemaps a handful of times per minute per IP, and the
  // 1h CDN cache absorbs most traffic before it reaches this function —
  // so only scripted scrapers/enumeration ever hit the ceiling.
  const clientIp = (req.ip || String(req.headers['x-forwarded-for'] || '').split(',')[0]?.trim() || 'unknown').replace(/^::ffff:/, '');
  if (!sitemapLimiter.isAllowed(clientIp)) {
    res.set('Cache-Control', 'no-store');
    res.set('Retry-After', '60');
    res.status(429).send('too many requests');
    return;
  }
  void req; // req used for path routing below
  // V70.2 R9: production origin from the SITE_URL param (functions/.env).
  // Validated once per request: a misconfigured value (trailing slash,
  // http://, non-https) must never emit broken sitemap URLs.
  const rawSiteUrl = SITE_URL.value().replace(/\/+$/, '');
  if (!/^https:\/\//.test(rawSiteUrl)) {
    logger.error('SITE_URL must be an https:// origin — falling back to default', { SITE_URL: rawSiteUrl });
  }
  const SITE_URL_FINAL = /^https:\/\//.test(rawSiteUrl) ? rawSiteUrl : 'https://teronk.com';
  const path = req.path || '/sitemap.xml';
  const partMatch = path.match(/^\/sitemap-products-(\d+)\.xml$/);
  try {
    const staticUrls = [
      { loc: `${SITE_URL_FINAL}/`, priority: '1.0', changefreq: 'daily' },
      { loc: `${SITE_URL_FINAL}/?tab=market`, priority: '0.9', changefreq: 'daily' },
      { loc: `${SITE_URL_FINAL}/?tab=transport`, priority: '0.6', changefreq: 'weekly' },
      { loc: `${SITE_URL_FINAL}/?tab=services`, priority: '0.6', changefreq: 'weekly' },
      { loc: `${SITE_URL_FINAL}/?tab=lands`, priority: '0.6', changefreq: 'weekly' },
    ];
    // AUDIT (v33): both sitemap queries were missing the moderationStatus
    // filter that every other product-listing query in the app enforces
    // (see functions/src/products/geo.ts) — a product still `pending`
    // review (or even already `rejected`) was being submitted to Google
    // for indexing, bypassing the moderation pipeline entirely from the
    // search-engine/link-preview discovery surface.
    const countSnap = await db.collection('products').where('isSold', '==', false).where('moderationStatus', '==', 'approved').count().get();
    const total = countSnap.data().count || 0;
    const pages = Math.max(1, Math.ceil(total / 50000));
    const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (!partMatch) {
      const index = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`
        + `${pages ? Array.from({ length: pages }, (_, i) => `  <sitemap><loc>${SITE_URL_FINAL}/sitemap-products-${i + 1}.xml</loc></sitemap>`).join('\n') : ''}\n`
        + `</sitemapindex>`;
      res.set('Content-Type', 'application/xml');
      res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
      res.send(index);
      return;
    }
    const page = Number(partMatch[1]);
    if (!Number.isInteger(page) || page < 1 || page > pages) { res.status(404).send('not found'); return; }
    const snap = await db.collection('products').where('isSold', '==', false).where('moderationStatus', '==', 'approved').orderBy('__name__').offset((page - 1) * 50000).limit(50000).select('title', 'titleEn', 'hidden', 'banned', 'isSold', 'moderationStatus').get();
    const urls = page === 1 ? staticUrls : [];
    // V70.2 R10: drop hidden/banned products in code (see indexable.ts).
    // `total`/`pages` above are an UPPER bound (hidden docs are still
    // counted) — at worst the last page is slightly short or empty.
    const productUrls = snap.docs.filter((d) => isIndexableProduct(d.data())).map((d) => ({ loc: `${SITE_URL_FINAL}/products/${encodeURIComponent(d.id)}`, priority: '0.7', changefreq: 'weekly' }));
    const allUrls = [...urls, ...productUrls];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${allUrls.map((u) => `  <url><loc>${escape(u.loc)}</loc><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`).join('\n')}\n</urlset>`;
    res.set('Content-Type', 'application/xml');
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    res.send(xml);
  } catch (err) {
    logger.error('Failed to serve sitemap', { err });
    res.status(500).send('sitemap unavailable');
  }
  },
);
