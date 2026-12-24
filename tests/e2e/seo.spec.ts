import { test, expect } from '@playwright/test';
import { seedMockUser, waitForAppShell } from './_setup';

/**
 * Teronk — SEO / routing smoke tests.
 *
 * Production SEO for product pages is delivered by the `productPage` Cloud
 * Function (functions/src/index.ts) under Firebase Hosting: it rewrites
 * `/products/{id}` into server-rendered HTML with JSON-LD + OG meta tags for
 * crawlers. That function only runs under Firebase Hosting — NOT under
 * `vite dev` — so these tests verify the SPA-side routing contract instead:
 *
 *   1. The document `<title>` is non-empty on the homepage (basic SEO
 *      hygiene — App.tsx sets it dynamically, index.html ships a static
 *      fallback).
 *   2. In-app product navigation pushes a real `/products/{id}` URL (so the
 *      SSR rewrite would fire for a crawler hitting that URL in production).
 *   3. A cold-start deep-link to `/products/{id}` degrades gracefully — no
 *      blank screen, no crash overlay. (Without Firebase, getProductById
 *      returns null and the app falls back to the marketplace tab. In
 *      production, the Cloud Function renders the product HTML instead.)
 */

test.beforeEach(async ({ page }) => {
  await seedMockUser(page);
});

test('homepage has a non-empty document title', async ({ page }) => {
  await page.goto('/');
  await waitForAppShell(page);

  // App.tsx (line 468-474) sets document.title to 'تيرونك — السوق الزراعي
  // الذكي' (ar) / 'Teronk Agricultural Hub' (en). index.html ships a static
  // <title>Teronk Agricultural Hub</title> as the pre-hydration fallback.
  // Either way it must be non-empty — a blank title is an SEO red flag.
  await expect(page).toHaveTitle(/\S/);
});

test('in-app product click pushes a /products/{id} URL the SSR rewrite can serve', async ({ page }) => {
  await page.goto('/');
  await waitForAppShell(page);

  const firstCard = page.locator('article').first();
  await expect(firstCard).toBeVisible();
  await firstCard.click();

  // App.tsx handleProductSelect (line 549):
  //   window.history.pushState({ productId }, '', `/products/${encodeURIComponent(id)}`)
  // This is the URL the Firebase Hosting `productPage` rewrite matches in
  // production (firebase.json: /products/{id} → productPage). Asserting it
  // here pins the client-side half of that contract.
  await expect(page).toHaveURL(/\/products\/[^/]+$/);

  // And the detail view actually rendered (not just the URL changing).
  await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();
});

test('cold-start deep-link to /products/{id} degrades gracefully (no blank screen, no crash)', async ({ page }) => {
  // Navigate directly to a product URL on a fresh load. App.tsx (lines
  // 387-395) tries dataService.getProductById(routeProductId). With no
  // Firebase, getDb() returns null → getProductById returns null (line 50:
  // `if (!db) return null;`) → selectedProduct stays null → activeTab stays
  // 'market'. The app renders the marketplace shell, NOT a blank page.
  //
  // In production this path is intercepted by the `productPage` Cloud
  // Function before the SPA loads, so crawlers get SSR HTML. This test
  // only asserts the dev/mock-mode fallback is graceful.
  await page.goto('/products/prod-1');

  // The app shell must mount (bottom nav visible) — i.e. NOT a blank screen.
  await waitForAppShell(page);

  // The marketplace tab content is visible (the graceful fallback).
  await expect(page.getByRole('button', { name: /^السوق$|^Market$/ })).toBeVisible();

  // No crash overlay (ErrorBoundary's "حدث خطأ غير متوقع").
  await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
});

test('unknown route falls back to the app shell (no blank screen)', async ({ page }) => {
  // The SPA has no catch-all router — App.tsx only special-cases
  // /products/{id}. Any other path lands on the default 'market' tab.
  // Assert that an arbitrary unknown path still renders the shell rather
  // than a blank/404 page (Vite dev server serves index.html for all
  // routes via its SPA fallback).
  await page.goto('/this-route-does-not-exist');
  await waitForAppShell(page);
  await expect(page.getByRole('heading', { level: 1, name: 'TERONK' })).toBeVisible();
  await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
});

test('product detail view injects JSON-LD structured data for crawlers', async ({ page }) => {
  // ProductDetailsView (lines 54-95) injects a <script type="application/ld+json">
  // with schema.org/Product markup into <head> whenever a product is shown.
  // This is the client-side complement to the SSR Cloud Function — present
  // for any user navigating in-app, and mirrors what the crawler gets from
  // the SSR HTML in production.
  await page.goto('/');
  await waitForAppShell(page);

  await page.locator('article').first().click();
  await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();

  // index.html ships two static JSON-LD blocks (Organization + WebSite)
  // without ids; ProductDetailsView injects its own with id="product-jsonld"
  // (line 88) so it can be cleanly replaced on product change. Target that
  // id to avoid matching the two static blocks.
  const jsonld = page.locator('script#product-jsonld');
  await expect(jsonld).toHaveCount(1);

  const raw = await jsonld.textContent();
  expect(raw).not.toBeNull();
  const parsed = JSON.parse(raw!) as Record<string, unknown>;
  expect(parsed['@type']).toBe('Product');
  expect(parsed).toHaveProperty('offers');
  expect(parsed).toHaveProperty('name');
});
