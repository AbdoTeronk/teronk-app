import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { seedMockUser, waitForAppShell } from './_setup';

/**
 * Teronk — accessibility smoke test (added V54, gap-fill).
 *
 * Nothing in the delivered ZIP ran a real browser accessibility audit —
 * `tests/unit/accessibility.test.ts` only asserts ARIA attributes exist on
 * isolated components via RTL, not a rendered-page WCAG scan. This adds an
 * axe-core pass (wcag2a + wcag2aa + wcag21aa rule sets) over the app's main
 * authenticated surfaces.
 *
 * Runs against whichever server `playwright.config.ts` points at: local
 * `vite dev` by default, or the deployed staging URL when `STAGING_URL` is
 * set (see ci-cd.yml's `performance-accessibility` job). This is a SMOKE
 * test — 3 key screens, not exhaustive coverage of every view/modal/dialog.
 * Treat a red run as "investigate," not as a hard WCAG-AA certification;
 * pair it with a manual screen-reader pass (VoiceOver/NVDA) before
 * launch, which no automated tool substitutes for.
 */

test.describe('accessibility smoke (axe-core, wcag2a/2aa/21aa)', () => {
  test.beforeEach(async ({ page }) => {
    await seedMockUser(page);
  });

  test('homepage / marketplace has no critical or serious a11y violations', async ({ page }) => {
    await page.goto('/');
    await waitForAppShell(page);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();

    const blocking = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(
      blocking,
      formatViolations(blocking)
    ).toEqual([]);
  });

  test('product details view has no critical or serious a11y violations', async ({ page }) => {
    await page.goto('/');
    await waitForAppShell(page);

    // V62 FIX: explicitly click the Market tab to ensure the marketplace
    // view is mounted (some test runs hit a state where the page boots
    // with the price ticker visible but products haven't rendered yet).
    await page.getByRole('button', { name: /^السوق$|^Market$/ }).click();

    // Open the first product card from the mock catalog (see _setup.ts —
    // no live Firestore data needed for this smoke pass). Use
    // `page.locator('article')` (CSS tag selector) instead of
    // `getByRole('article')` — ProductCard.tsx renders
    // `<motion.article role="button">` (line 91-100), and the explicit
    // `role="button"` OVERRIDES the implicit `article` role, so
    // `getByRole('article')` returns 0 elements. The CSS selector still
    // matches the tag regardless of the role attribute.
    const firstProduct = page.locator('article').first();
    await firstProduct.waitFor({ state: 'attached', timeout: 15_000 });
    // Scroll the first article into view (it may sit below the price
    // ticker + filters + featured row), then click.
    await firstProduct.scrollIntoViewIfNeeded();
    await firstProduct.click();

    // Wait for the detail view to mount (proves the click registered and
    // the ProductDetailsView chunk loaded) before running axe — otherwise
    // axe scans the still-rendering view and reports transient violations.
    await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();

    const blocking = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(blocking, formatViolations(blocking)).toEqual([]);
  });

  test('login gate has no critical or serious a11y violations', async ({ page }) => {
    // No seeded user here on purpose — this is the unauthenticated
    // TeronkLogin screen every visitor hits first.
    await page.goto('/');

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();

    const blocking = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(blocking, formatViolations(blocking)).toEqual([]);
  });
});

function formatViolations(violations: Awaited<ReturnType<AxeBuilder['analyze']>>['violations']): string {
  if (violations.length === 0) return '';
  return violations
    .map(
      (v) =>
        `\n[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s)) — ${v.helpUrl}`
    )
    .join('');
}
