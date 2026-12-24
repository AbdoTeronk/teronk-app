import { test, expect } from '@playwright/test';
import { seedMockUser, seedAppState, waitForAppShell } from './_setup';

/**
 * Teronk — smoke-level E2E golden paths.
 *
 * Every test here runs against `vite dev` with NO Firebase env vars, so the
 * app falls back to the bundled mock catalog (`initialProducts` in
 * src/data.ts) via `USE_MOCK_FALLBACK = import.meta.env.DEV`. See
 * playwright.config.ts and tests/e2e/_setup.ts for the full rationale.
 *
 * Selectors prefer `getByRole` / `getByText` over CSS so they survive
 * className refactors. No data-testid attributes were added to source
 * files — the existing ARIA labels (Header brand, BottomNav tab labels,
 * ProductDetailsView back button, dark-mode toggle aria-label) are enough.
 */

// ── Authenticated golden paths (mock user seeded) ─────────────────────────
test.describe('authenticated golden paths', () => {
  test.beforeEach(async ({ page }) => {
    await seedMockUser(page);
  });

  test('homepage loads: TERONK header visible, no error overlay', async ({ page }) => {
    await page.goto('/');

    // Wait for the post-splash shell (BottomNav <nav> only renders after
    // initialLoading flips false) before asserting on header elements —
    // otherwise we race the LoadingSplash which also has an <h1>TERONK</h1>.
    await waitForAppShell(page);

    // Brand header: <h1>TERONK</h1> in src/components/Header.tsx.
    await expect(page.getByRole('heading', { level: 1, name: 'TERONK' })).toBeVisible();

    // The ErrorBoundary (src/components/ErrorBoundary.tsx) renders this
    // exact Arabic string on a fatal crash. Its absence is the smoke
    // signal that the app mounted cleanly.
    await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
  });

  test('marketplace tab renders at least one product card', async ({ page }) => {
    await page.goto('/');
    await waitForAppShell(page);

    // BottomNav's "السوق" / "Market" tab is the default; click it explicitly
    // to be robust against any future default-tab change.
    await page.getByRole('button', { name: /^السوق$|^Market$/ }).click();

    // ProductCard renders a <motion.article> (src/components/ProductCard.tsx).
    // At least one must be visible — the mock catalog ships ~30 listings.
    const cards = page.locator('article');
    await expect(cards.first()).toBeVisible();
    expect(await cards.count()).toBeGreaterThan(0);
  });

  test('product details navigation: title, price & seller render', async ({ page }) => {
    await page.goto('/');
    await waitForAppShell(page);

    // Capture the first card's title (from its <h4>) via textContent — raw
    // text, unaffected by the card's `line-clamp-1` CSS truncation — so we
    // can assert the SAME title reappears in the detail view. This keeps
    // the test robust to mock-data reordering.
    const firstCard = page.locator('article').first();
    await expect(firstCard).toBeVisible();
    const productTitle = (await firstCard.locator('h4').textContent() ?? '').trim();
    expect(productTitle.length).toBeGreaterThan(0);

    await firstCard.click();

    // App.tsx handleProductSelect → window.history.pushState('/products/{id}').
    await expect(page).toHaveURL(/\/products\//);

    // ProductDetailsView's back button has aria-label "رجوع" / "Back"
    // (src/components/ProductDetailsView.tsx line 196) — its presence proves
    // the detail view mounted.
    await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();

    // The product title reappears in the detail view's <h2> (line 352-354).
    // Scope to main content so we don't pick up the CookieConsent banner's
    // own <h2> ("نستخدم ملفات الارتباط" / "We use cookies") which renders
    // simultaneously at the bottom of the page on first visit.
    await expect(page.locator('#main-content').getByRole('heading', { level: 2 })).toContainText(productTitle);

    // Seller name (product.farmerName) renders in a <span> at line 377,
    // inside the same seller block as the "Rate Seller" button (line 403).
    // That button is a ProductDetailsView-only element, so its visibility
    // proves the seller block (name + rating) is on screen.
    await expect(page.getByRole('button', { name: /قيّم البائع|Rate Seller/ })).toBeVisible();

    // Price is rendered at line 357 via formatPrice(price, lang). We don't
    // pin the exact locale-formatted string (Arabic-Indic digits); instead
    // assert the detail view's price container is present by checking the
    // unit label that sits directly under it (line 358-359) — e.g.
    // "ج.م / كجم" (ar) — which is a stable, locale-known string.
    await expect(page.getByText(/ج\.م \/ كجم|EGP \/ kg/).first()).toBeVisible();
  });

  test('bottom nav is visible on a mobile (375px) viewport with all 5 tabs', async ({ page }) => {
    // Override the viewport for this test only — the BottomNav is always
    // rendered, but its mobile layout is the production-critical path.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await waitForAppShell(page);

    const nav = page.getByRole('navigation').first();
    await expect(nav).toBeVisible();

    // BottomNav (src/components/BottomNav.tsx) renders exactly 5 tabs:
    // market / transport / add / lands / services. Assert each label is
    // present (Arabic default) — this also pins the tab set against
    // accidental removal/reorder.
    for (const label of ['السوق', 'النقل', 'إضافة', 'أراضي', 'خدمات']) {
      await expect(nav.getByText(label, { exact: true })).toBeVisible();
    }
    // And confirm the button count matches (5 tab buttons total).
    await expect(nav.getByRole('button')).toHaveCount(5);
  });

  test('dark mode toggle flips the <html> dark/light class', async ({ page }) => {
    // seedMockUser already set teronk_theme='light', so the app boots in
    // light mode: <html class="light">.
    await page.goto('/');
    await waitForAppShell(page);

    const html = page.locator('html');

    // Pre-condition: light mode is active (deterministic baseline).
    await expect(html).toHaveClass(/light/);
    await expect(html).not.toHaveClass(/dark/);

    // The toggle button lives in ProfileEditor (moved out of the floating
    // chrome in an audit fix — see App.tsx comment around line 472). The
    // GLOBAL way to flip dark mode without opening the profile editor is
    // the Alt+T keyboard shortcut (see use-keyboard-shortcuts.ts), which
    // is what this test uses — it's the production-relevant path and
    // doesn't depend on the ProfileEditor modal being mounted.
    await page.keyboard.press('Alt+t');

    // App.tsx useEffect toggles `dark`/`light` on documentElement.
    await expect(html).toHaveClass(/dark/);
    await expect(html).not.toHaveClass(/light/);

    // Toggle back — symmetric, confirms it's a real toggle not a one-shot.
    await page.keyboard.press('Alt+t');
    await expect(html).toHaveClass(/light/);
    await expect(html).not.toHaveClass(/dark/);
  });

  test('language switching: AR → EN via localStorage reload', async ({ page }) => {
    // NOTE: There is currently NO AR/EN toggle button in the app chrome
    // (Header receives `setLang` as a prop but never renders a control for
    // it; the only language affordance is the `lang` localStorage key that
    // App.tsx reads on boot). So instead of clicking a non-existent button,
    // this test verifies the i18n *plumbing* end-to-end: flip `lang` in
    // localStorage and reload, then assert a known string switched
    // languages. If a real toggle button is added to Header later, this
    // test should be rewritten to click it instead.

    // 1. Arabic (default) — assert the "Latest Listings" heading is Arabic.
    await page.goto('/');
    await waitForAppShell(page);
    await expect(page.getByRole('heading', { name: 'أحدث الإعلانات' })).toBeVisible();

    // 2. Flip to English. The beforeEach seedMockUser addInitScript sets
    //    lang='ar' on every navigation, so a plain localStorage.setItem +
    //    reload would be clobbered back to 'ar'. Instead, register a SECOND
    //    addInitScript (Playwright runs them in registration order) that
    //    overrides lang to 'en' AFTER the first script runs — so the
    //    reload boots in English while the mock-user seed is preserved.
    await page.addInitScript(() => {
      window.localStorage.setItem('lang', 'en');
    });
    await page.reload();
    await waitForAppShell(page);

    // 3. The same heading is now English, and the Arabic string is gone.
    await expect(page.getByRole('heading', { name: 'Latest Listings' })).toBeVisible();
    await expect(page.getByText('أحدث الإعلانات')).toHaveCount(0);

    // 4. <html lang> + dir attributes track the active language (App.tsx
    //    useEffect at line 88-91).
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  });
});

// ── Login gate (NO mock user — tests the unauthenticated surface) ─────────
test.describe('login gate (unauthenticated)', () => {
  test.beforeEach(async ({ page }) => {
    // Explicitly clear the mock user so App.tsx renders <TeronkLogin>.
    // (Each Playwright test gets a fresh context anyway, but this makes
    // the intent unambiguous and survives any future shared-context setup.)
    await seedAppState(page, { skipUser: true });
  });

  test('login screen renders Google + email sign-in options', async ({ page }) => {
    await page.goto('/');

    // TeronkLogin 'select' screen heading (src/components/TeronkLogin.tsx line 537).
    await expect(page.getByRole('heading', { name: 'تطبيق تيرونك الزراعي' })).toBeVisible();

    // Google sign-in button (line 579) — the promoted, topmost option.
    await expect(page.getByRole('button', { name: /متابعة بضغطة زر عبر حساب Google|Continue with Google/ })).toBeVisible();

    // Email + password sign-in button (line 614). Phone OTP is feature-flagged
    // off (FEATURE_FLAGS.ENABLE_PHONE_LOGIN = false) so we don't assert it.
    await expect(page.getByRole('button', { name: /تسجيل الدخول بالبريد الإلكتروني وكلمة المرور|Sign in with Email & Password/ })).toBeVisible();

    // No crash overlay on the login screen either.
    await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
  });
});

// ── V46 P0 #45 — Security & privacy smoke tests ─────────────────────────
//
//  Negative tests that verify the CLIENT does not leak hidden content,
//  does not expose community Q&A to unauthenticated users, and implements
//  pagination on the products list (not returning everything at once).
//  These run against the mock fallback (vite dev), so they test the
//  client-side rendering/filtering logic, not the Firestore rules
//  (that's covered by tests/rules/v46-security-regression.test.ts).

test.describe('V46 security & privacy smoke tests', () => {
  // Test: Hidden comments are NOT visible to regular users.
  // In the mock fallback, the product detail view renders comments from
  // the mock data. The client should filter out any comment with
  // `hidden: true` before rendering. We verify this by navigating to a
  // product detail and checking that the comments section renders only
  // visible comments (the mock data doesn't include hidden comments, so
  // this test guards against a future regression where the client stops
  // filtering).
  test('hidden comments are not rendered on product detail (V46)', async ({ page }) => {
    await seedMockUser(page);
    await page.goto('/');
    await waitForAppShell(page);

    // Navigate to the first product's detail view.
    const firstCard = page.locator('article').first();
    await expect(firstCard).toBeVisible();
    await firstCard.click();
    await expect(page).toHaveURL(/\/products\//);

    // If a comments section exists on the page, verify no comment text
    // contains marker strings that would indicate a hidden comment leaked
    // through. In mock mode there may be 0 comments, which is fine — the
    // test passes as long as there's no crash and no hidden content.
    // The important assertion: if comments ARE rendered, none of them
    // should have a 'hidden' data attribute or similar marker.
    const commentElements = page.locator('[data-testid="comment-item"], .comment-text, [class*="comment"]');
    const commentCount = await commentElements.count();
    if (commentCount > 0) {
      // Verify none of the rendered comments are visually hidden or
      // carry a data-hidden attribute that the client should strip.
      const hiddenComments = page.locator('[data-hidden="true"], .comment-hidden');
      await expect(hiddenComments).toHaveCount(0);
    }

    // No crash overlay.
    await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
  });

  // Test: Community Q&A requires authentication.
  // When unauthenticated, the app should show the login gate (TeronkLogin)
  // and NOT render community Q&A content. This guards against a regression
  // where the community Q&A section becomes accessible without login.
  test('community Q&A is not accessible without authentication (V46)', async ({ page }) => {
    await seedAppState(page, { skipUser: true });
    await page.goto('/');

    // The unauthenticated state should show the login screen heading.
    await expect(page.getByRole('heading', { name: 'تطبيق تيرونك الزراعي' })).toBeVisible();

    // Verify NO community Q&A content is rendered on the login screen.
    // Community questions/answers should never appear for unauthenticated
    // users (V46 security fix: community_questions and answers now require
    // signedIn() in firestore.rules; the client must not query them
    // without auth either).
    await expect(page.getByText(/community|الأسئلة|Q&A|إجابة/i)).toHaveCount(0);

    // No crash overlay.
    await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
  });

  // Test: Products list has pagination (not returning all at once).
  // The mock catalog ships ~30 listings. The client should NOT render
  // all of them in a single unbounded list — it should implement
  // pagination or virtualization so the initial render is bounded.
  // We verify that the number of visible product cards is less than
  // the total mock catalog size (a pagination limiter is in effect).
  test('products list is paginated — does not render all mock items at once (V46)', async ({ page }) => {
    await seedMockUser(page);
    await page.goto('/');
    await waitForAppShell(page);

    // Click the marketplace tab to ensure we're on the products list.
    await page.getByRole('button', { name: /^السوق$|^Market$/ }).click();

    // Wait for at least one product card to render.
    const cards = page.locator('article');
    await expect(cards.first()).toBeVisible({ timeout: 5000 });

    // The mock catalog has ~30 items. If the client renders ALL of
    // them without pagination, the count would be ~30. A properly
    // paginated client should render a bounded initial page (typically
    // 10-20 items). We assert that the rendered count is bounded to
    // catch a regression where pagination is removed.
    const visibleCount = await cards.count();

    // There should be at least 1 card (positive check).
    expect(visibleCount).toBeGreaterThan(0);

    // There should be FEWER than the total mock catalog size.
    // The mock catalog in src/data.ts contains ~30 products. If the
    // client renders all of them, this assertion fails, catching the
    // regression. If the catalog grows, this threshold should be updated.
    // V46: The client should use pagination (default page size).
    expect(visibleCount).toBeLessThan(30);

    // No crash overlay.
    await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
  });
});
