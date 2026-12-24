import { test, expect, type Page } from '@playwright/test';
import { seedMockUser, seedAppState, waitForAppShell } from './_setup';

/**
 * Teronk — visual regression baselines (V24-C1).
 *
 * This suite captures 5 visual snapshots of the most layout-sensitive screens
 * (login desktop/mobile, marketplace grid, product details, dark-mode login)
 * and fails the build if a future change shifts pixels by more than 1%.
 *
 * ── How Playwright snapshot tests work ──────────────────────────────────────
 * On the first run there are no baseline PNGs, so Playwright fails every
 * `toHaveScreenshot()` call. To generate the baselines, run:
 *
 *   npx playwright test --project=default tests/e2e/visual-regression.spec.ts \
 *     --update-snapshots
 *
 * That writes PNGs to tests/e2e/visual-regression.spec.ts-snapshots/. Commit
 * them. From then on, `npx playwright test` compares each render against the
 * committed baseline; a pixel-diff above the threshold fails the test.
 *
 * ── Tolerance ───────────────────────────────────────────────────────────────
 * Each `toHaveScreenshot()` call uses:
 *   { maxDiffPixelRatio: 0.01, threshold: 0.2 }
 *   - maxDiffPixelRatio: 0.01 → up to 1% of pixels may differ (absorbs the
 *     small anti-aliasing / font-hinting variance between the runner that
 *     generated the baseline and the runner that re-runs).
 *   - threshold: 0.2 → per-pixel YIQ difference below 0.2 is ignored
 *     (Playwright's default — matches the WCAG perceptual difference).
 *
 * ── Masked dynamic content ──────────────────────────────────────────────────
 * All `<time>` elements are masked (filled with a solid pink rectangle) so
 * time-ago strings ("منذ 5 دقائق" / "5 minutes ago") that depend on the run's
 * wall-clock don't show up as false-positive diffs. Other dynamic content
 * (mock product catalog) is deterministic across runs.
 *
 * ── Why no test-id attributes ───────────────────────────────────────────────
 * Per the smoke-suite convention: selectors prefer getByRole / getByText /
 * getByLabel so they survive className refactors. The existing ARIA labels
 * (Header brand h1, BottomNav tab labels, dark-mode toggle aria-label,
 * ProductDetailsView back button aria-label) are enough — no source-file
 * changes are needed.
 *
 * ── CI behavior ────────────────────────────────────────────────────────────
 * The `visual-regression` job in .github/workflows/ci.yml runs this file on
 * every PR. On `main`, the job has `continue-on-error: true` so a visual
 * diff is a non-blocking warning for hotfixes; on PRs it's blocking.
 */

// ── Shared viewport constants ──────────────────────────────────────────────
const DESKTOP = { width: 1280, height: 720 } as const;
const MOBILE = { width: 375, height: 667 } as const;

// ── Visual baseline options (1% pixel-diff tolerance, per-pixel threshold) ─
const VISUAL_OPTS = {
  maxDiffPixelRatio: 0.01,
  threshold: 0.2,
} as const;

/**
 * Mask every <time> element so time-ago strings ("منذ 5 دقائق") don't show
 * up as false-positive diffs when the snapshot is re-run at a different
 * wall-clock. Returns the locator array to pass as `mask` to
 * `toHaveScreenshot()`.
 */
function timeMasks(page: Page) {
  return [page.locator('time')];
}

// ============================================================================
//  1. Login page — desktop, light mode
// ============================================================================
test.describe('visual regression — login', () => {
  /**
   * Captures the unauthenticated TeronkLogin screen at 1280x720 in light mode.
   * Verifies the Arabic heading "تطبيق تيرونك الزراعي", the Google sign-in
   * button (topmost), and the email/password option all render at their
   * baseline positions. Catches regressions in the login layout (e.g. a
   * redesigned hero image pushing the buttons off-screen).
   *
   * Update baseline:
   *   npx playwright test --project=default tests/e2e/visual-regression.spec.ts \
   *     --update-snapshots -g "login page — desktop light"
   */
  test('login page — desktop light', async ({ page }) => {
    // No mock user → App.tsx renders <TeronkLogin canSkip={false} />.
    await seedAppState(page, { skipUser: true, theme: 'light' });
    await page.setViewportSize(DESKTOP);
    await page.goto('/');

    // Wait for the login screen heading (proves the screen mounted cleanly
    // and we're not racing the splash).
    await expect(page.getByRole('heading', { name: 'تطبيق تيرونك الزراعي' })).toBeVisible();

    await expect(page).toHaveScreenshot('login-light.png', {
      ...VISUAL_OPTS,
      mask: timeMasks(page),
    });
  });

  /**
   * Captures the same login screen at 375x667 (iPhone SE viewport). Verifies
   * the responsive layout: the buttons stack full-width on mobile instead of
   * side-by-side, and the hero image (if any) scales down. Catches mobile
   * layout regressions that a desktop-only check would miss.
   *
   * Update baseline:
   *   npx playwright test --project=default tests/e2e/visual-regression.spec.ts \
   *     --update-snapshots -g "login page — mobile"
   */
  test('login page — mobile', async ({ page }) => {
    await seedAppState(page, { skipUser: true, theme: 'light' });
    await page.setViewportSize(MOBILE);
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'تطبيق تيرونك الزراعي' })).toBeVisible();

    await expect(page).toHaveScreenshot('login-mobile.png', {
      ...VISUAL_OPTS,
      mask: timeMasks(page),
    });
  });

  /**
   * Captures the login screen in DARK mode. The app boots with the dark
   * theme via the seeded `teronk_theme='dark'` localStorage key (App.tsx
   * reads it on mount → applies `class="dark"` to <html>). Verifies the
   * login screen's dark palette (background, text, button contrast) is
   * stable. Catches regressions in dark-mode CSS variables / Tailwind
   * `dark:` variants.
   *
   * Update baseline:
   *   npx playwright test --project=default tests/e2e/visual-regression.spec.ts \
   *     --update-snapshots -g "login page — dark mode"
   */
  test('login page — dark mode', async ({ page }) => {
    await seedAppState(page, { skipUser: true, theme: 'dark' });
    await page.setViewportSize(DESKTOP);
    await page.goto('/');

    // Pre-condition: dark mode is actually applied (catches a regression
    // where the seed is silently ignored).
    await expect(page.locator('html')).toHaveClass(/dark/);

    await expect(page.getByRole('heading', { name: 'تطبيق تيرونك الزراعي' })).toBeVisible();

    await expect(page).toHaveScreenshot('login-dark.png', {
      ...VISUAL_OPTS,
      mask: timeMasks(page),
    });
  });
});

// ============================================================================
//  2. Marketplace — desktop, with mock products loaded
// ============================================================================
test.describe('visual regression — marketplace', () => {
  /**
   * Captures the marketplace view (default tab) at 1280x720 with the bundled
   * mock catalog (~30 products) loaded. Verifies the ProductCard grid layout,
   * the "أحدث الإعلانات" / "Latest Listings" heading, and the BottomNav bar
   * are at their baseline positions. Catches regressions in card sizing,
   * grid gaps, image aspect ratios, and the dark-on-light header contrast.
   *
   * Update baseline:
   *   npx playwright test --project=default tests/e2e/visual-regression.spec.ts \
   *     --update-snapshots -g "marketplace — desktop"
   */
  test('marketplace — desktop', async ({ page }) => {
    await seedMockUser(page, { theme: 'light' });
    await page.setViewportSize(DESKTOP);
    await page.goto('/');
    await waitForAppShell(page);

    // Wait for the first product card (proves the mock catalog loaded) so
    // the snapshot isn't an empty grid. Scroll into view first — the
    // first card may sit below the price ticker + filters + featured row.
    const firstCard = page.locator('article').first();
    await firstCard.scrollIntoViewIfNeeded();
    await expect(firstCard).toBeVisible();

    // Pin the latest-listings heading visible (proves the marketplace view
    // is on screen, not a different tab).
    await expect(page.getByRole('heading', { name: 'أحدث الإعلانات' })).toBeVisible();

    // V62 FIX: scroll back to top so the screenshot captures the
    // marketplace from the header (otherwise the screenshot would start
    // from the scrolled-to card position).
    await page.evaluate(() => window.scrollTo(0, 0));

    await expect(page).toHaveScreenshot('marketplace.png', {
      ...VISUAL_OPTS,
      mask: timeMasks(page),
    });
  });

  /**
   * Captures the ProductDetailsView at 1280x720. Clicks the first product
   * card on the marketplace, waits for the detail view to mount (verified by
   * the "رجوع" / "Back" button aria-label), then captures the full screen.
   * Verifies the detail layout: title <h2>, price + unit label, seller block
   * with "Rate Seller" button, description, and image gallery are all at
   * their baseline positions.
   *
   * Update baseline:
   *   npx playwright test --project=default tests/e2e/visual-regression.spec.ts \
   *     --update-snapshots -g "product details — desktop"
   */
  test('product details — desktop', async ({ page }) => {
    await seedMockUser(page, { theme: 'light' });
    await page.setViewportSize(DESKTOP);
    await page.goto('/');
    await waitForAppShell(page);

    // Click the first product card → ProductDetailsView. Scroll it into
    // view first — some cards may be below the initial viewport (the
    // marketplace has a price ticker + filters + featured section above
    // the regular grid).
    const firstCard = page.locator('article').first();
    await firstCard.scrollIntoViewIfNeeded();
    await expect(firstCard).toBeVisible();
    await firstCard.click();

    // Wait for the detail view's back button (proves ProductDetailsView mounted).
    await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();

    // V62 FIX: scroll back to top before the screenshot so the detail
    // view's header (not its footer) is captured. The click above may
    // have left the page scrolled down from the marketplace position.
    await page.evaluate(() => window.scrollTo(0, 0));

    await expect(page).toHaveScreenshot('product-details.png', {
      ...VISUAL_OPTS,
      mask: timeMasks(page),
    });
  });
});
