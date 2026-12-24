import { test, expect } from '@playwright/test';
import { seedMockUser, seedAppState, waitForAppShell } from './_setup';

/**
 * Teronk — full CRUD + security E2E spec.
 *
 * Sibling to `smoke.spec.ts` and `seo.spec.ts`. Where smoke covers the
 * load-and-render golden paths and seo covers the routing/JSON-LD contract,
 * this file exercises the **client-side CRUD surface + auth/UX security
 * gates** that the V20.1 hardening locked in:
 *
 *   1. Navigation & routing — in-app product navigation, back-to-market,
 *      deep-link graceful degradation (no crash overlay).
 *   2. Product engagement — like toggle (increment + decrement), view
 *      counter element renders (the actual +1 happens server-side via the
 *      `recordProductView` Cloud Function — only its wiring is testable
 *      here).
 *   3. Add-product form — UX validation (required fields, inline errors,
 *      submit gating). Submission itself needs the `createProduct` Cloud
 *      Function + Cloudinary signed upload, so we stop at the validation
 *      boundary.
 *   4. Report modal — open, reason picker, submit flow (the actual write
 *      needs the `createReport` Cloud Function; in mock mode it throws and
 *      the modal surfaces the error — we assert that UX flow).
 *   5. Login gate — with NO seeded user, the marketplace shell (BottomNav)
 *      does NOT render. This is the auth boundary that prevents
 *      unauthenticated access to the catalog.
 *   6. RTL/LTR + responsive — the app is Arabic-first; we pin `<html dir>`
 *      + `lang` for both locales and assert the mobile bottom nav doesn't
 *      horizontally scroll.
 *   7. Error boundary — no fatal-crash overlay on any of the 5 main tabs
 *      (regression guard against the lazy-loaded view chunks blowing up).
 *
 * ── Mock-mode caveat (read me before extending) ──────────────────────────
 * Tests run against `vite dev` with NO Firebase env vars (see
 * playwright.config.ts). That means:
 *   - `getDb()` returns null → `dataService.getProductById()` returns null
 *     (so cold-start deep-links to /products/{id} fall back to the
 *      marketplace — only the in-app click path can render a detail view).
 *   - `getFunctionsInstance()` returns null → all Cloud Function wrappers
 *     (`createReportRemote`, `createProductRemote`, etc.) throw. Tests
 *     that exercise submit flows assert the *error-path UX*, not the
 *     success path.
 *   - `recordProductViewRemote` is the one exception — it returns
 *     `{ recorded: false }` silently, so the view counter element renders
 *     but the count never moves.
 *
 * Selectors prefer `getByRole` / `getByText` over CSS so they survive
 * className refactors. No data-testid attributes are added to source — the
 * existing ARIA labels (back button "رجوع", report button
 * "الإبلاغ عن الإعلان", favorite "إضافة للمفضلة", dark-mode toggle
 * "تبديل الوضع الداكن") plus a few semantic placeholders are enough.
 */

// ── 1. Navigation & routing ──────────────────────────────────────────────
test.describe('navigation & routing', () => {
  test.beforeEach(async ({ page }) => {
    await seedMockUser(page);
  });

  test('in-app product navigation renders the detail view (back button + h2 title)', async ({ page }) => {
    // GOLDEN PATH: a user clicking a product card from the marketplace must
    // land on a fully-rendered detail view (back button + <h2> title + URL
    // /products/{id}). This is the routing contract the SSR `productPage`
    // Cloud Function relies on in production — the URL this click produces
    // is the same URL the SSR rewrite intercepts for crawlers.
    //
    // Why in-app click and not a cold-start deep-link to /products/prod-1?
    // In mock mode `getProductById()` returns null when `getDb()` is null
    // (src/lib/data-service.ts line 50), so a direct goto('/products/prod-1')
    // falls back to the marketplace — that graceful degradation is covered
    // by seo.spec.ts. The click path goes through `handleProductSelect`
    // (App.tsx line 557) which sets `selectedProduct` directly from the
    // already-loaded list, bypassing `getProductById` — that's the path
    // we exercise here.
    await page.goto('/');
    await waitForAppShell(page);

    // Capture the first card's title from its <h4> so we can assert the
    // SAME title reappears in the detail view's <h2>. Using textContent
    // (raw) bypasses the card's `line-clamp-1` CSS truncation. This keeps
    // the test robust to mock-data reordering.
    const firstCard = page.locator('article').first();
    await expect(firstCard).toBeVisible();
    const productTitle = ((await firstCard.locator('h4').textContent()) ?? '').trim();
    expect(productTitle.length).toBeGreaterThan(0);

    await firstCard.click();

    // App.tsx handleProductSelect → window.history.pushState('/products/{id}').
    await expect(page).toHaveURL(/\/products\//);

    // ProductDetailsView's back button (aria-label "رجوع"/"Back", line 214)
    // — its presence proves the detail view mounted. Semantic locator
    // (aria-label), no CSS.
    await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();

    // The product title reappears in the detail view's <h2> (line 375).
    // Ties the click target to the rendered detail — guards against a
    // stale/wrong product being shown.
    await expect(page.getByRole('heading', { level: 2 })).toContainText(productTitle);
  });

  test('back button from detail view returns to the marketplace', async ({ page }) => {
    // GOLDEN PATH: from a product detail, the user must be able to return
    // to the marketplace (the bottom-nav back arrow is the only escape
    // hatch on mobile — a broken back button traps the user on a detail
    // page).
    //
    // Note: this uses the in-app back button (aria-label "رجوع"), NOT the
    // browser back button. App.tsx has no popstate listener (only
    // `pushState` is called — grep confirms: src/App.tsx lines 560 + 761,
    // zero `popstate`), so the browser back button changes the URL but
    // doesn't sync React state — the view stays on the detail. The in-app
    // back button is the production-correct escape hatch and is what we
    // pin here. (Documenting this gap so a future fix adding a popstate
    // listener can swap the click for `page.goBack()`.)
    await page.goto('/');
    await waitForAppShell(page);

    await page.locator('article').first().click();
    await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();
    await expect(page).toHaveURL(/\/products\//);

    // Click the in-app back button → onBack handler (App.tsx line 761)
    // sets activeTab='market', clears selectedProduct, pushState('/').
    await page.getByRole('button', { name: /^رجوع$|^Back$/ }).click();

    // The marketplace tab's heading (MarketplaceView.tsx line 249) — the
    // most stable "we're back on the market" signal.
    await expect(page.getByRole('heading', { name: /^أحدث الإعلانات$|^Latest Listings$/ })).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });

  test('cold-start deep-link to /products/prod-1 degrades gracefully (no crash overlay)', async ({ page }) => {
    // SECURITY/RESILIENCE: navigating directly to a product URL must NEVER
    // trigger the ErrorBoundary's "حدث خطأ غير متوقع" overlay, even when
    // the product can't be fetched. In mock mode `getProductById` returns
    // null → `selectedProduct` stays null → `activeTab` stays 'market' →
    // the marketplace shell renders. In production this URL is intercepted
    // by the `productPage` SSR Cloud Function before the SPA loads.
    await page.goto('/products/prod-1');

    // The app shell must mount (BottomNav <nav> only renders after the
    // splash clears). Catches both "blank screen" and "spinner forever".
    await waitForAppShell(page);

    // The marketplace tab is the graceful fallback.
    await expect(page.getByRole('button', { name: /^السوق$|^Market$/ })).toBeVisible();

    // The ErrorBoundary (src/components/ErrorBoundary.tsx line 59) renders
    // this exact Arabic string on a fatal crash. Its absence is the
    // no-crash signal.
    await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
  });

  test('cold-start deep-link to /products/nonexistent degrades gracefully (no crash overlay)', async ({ page }) => {
    // SECURITY/RESILIENCE: an unknown product ID must NOT throw an
    // uncaught error inside the App.tsx fetchData effect (lines 396-422).
    // The effect catches everything in try/catch and falls back to the
    // marketplace; this test pins that contract so a future refactor
    // that moves the getProductById call out of the try block would
    // surface here.
    await page.goto('/products/nonexistent');
    await waitForAppShell(page);

    await expect(page.getByRole('button', { name: /^السوق$|^Market$/ })).toBeVisible();
    await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
  });
});

// ── 2. Product engagement (client-side CRUD surface) ─────────────────────
test.describe('product engagement', () => {
  test.beforeEach(async ({ page }) => {
    await seedMockUser(page);
  });

  test('like toggle increments then decrements the like count', async ({ page }) => {
    // CRUD SURFACE: ProductEngagement (src/components/ProductEngagement.tsx)
    // exposes a like button whose count is the visible write-surface for
    // `product.likes` + `product.likedBy`. The optimistic update happens
    // client-side in App.tsx `handleToggleLike` (lines 643-652); the
    // server-side `toggleLike` Cloud Function call is fire-and-forget and
    // fails silently in mock mode. This test pins the *client-side* half
    // of that contract — that clicking toggles `likedBy` membership and
    // recomputes `likes` as max(0, prev ± 1).
    //
    // Selector: ProductEngagement.tsx line 98-112 — the like button has
    // `aria-label="أضف إلى المفضلة"` (ar) / "Add to favorites" (en), which
    // OVERRIDES the visible text content for the accessible name. Match
    // by the aria-label, not by the "إعجاب" / "Likes" inner text.
    await page.goto('/');
    await waitForAppShell(page);

    // Navigate to a detail view — ProductEngagement only renders there.
    await page.locator('article').first().click();
    await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();

    const likeButton = page.getByRole('button', { name: /أضف إلى المفضلة|Add to favorites/ }).first();
    await expect(likeButton).toBeVisible();

    // Read the current count from the button's text. The mock catalog
    // (src/data.ts) doesn't set `likes`, so ProductEngagement's
    // `product.likes || 0` (line 22) makes the initial count 0 — but we
    // don't hard-code that, we parse it, so the test stays valid if a
    // future mock product ships with likes pre-set.
    const readCount = async (): Promise<number> => {
      const text = (await likeButton.textContent()) ?? '';
      const m = text.match(/\d+/);
      return m ? parseInt(m[0], 10) : 0;
    };
    const initial = await readCount();

    // First click → like (count + 1). The `Math.max(0, prev + 1)` in
    // App.tsx line 648 means even an initial count of 0 increments to 1.
    await likeButton.click();
    await expect(likeButton).toContainText(String(initial + 1));
    expect(await readCount()).toBe(initial + 1);

    // Second click → unlike (count - 1). The `Math.max(0, prev - 1)`
    // guard means a count of 1 decrements to 0, never -1.
    await likeButton.click();
    await expect(likeButton).toContainText(String(initial));
    expect(await readCount()).toBe(initial);
  });

  test('view counter element renders in the detail view header', async ({ page }) => {
    // CRUD SURFACE: ProductDetailsView (lines 107-113) calls
    // `dataService.incrementProductView(product.id)` on mount. In mock
    // mode `recordProductViewRemote` returns `{ recorded: false }`
    // silently (src/lib/firebase.ts line 286 — `if (!functions) return
    // { recorded: false }`), so the count never moves. We can't assert
    // the increment here — but we CAN pin the *wiring*: the view-count
    // UI element must render so that, in production, the user sees the
    // server-aggregated `views` cache (refreshed every 15 min by the
    // `aggregateViewCounters` scheduled function).
    //
    // Selector: the view count is a <span> with title="عدد المشاهدات"
    // (line 227) — there's no aria-label and no role, so we use the
    // `title` attribute via `page.locator`. This is the documented
    // fallback when no semantic locator exists (Playwright's locators
    // support CSS attribute selectors, but we prefer them only when
    // there's no alternative — here there isn't).
    await page.goto('/');
    await waitForAppShell(page);
    await page.locator('article').first().click();
    await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();

    const viewCounter = page.locator('[title="عدد المشاهدات"], [title="View count"]').first();
    await expect(viewCounter).toBeVisible();

    // The displayed value must be a non-negative integer (the
    // `.toLocaleString()` call renders Arabic-Indic digits in ar mode,
    // which we don't pin — just assert something numeric is shown).
    const text = (await viewCounter.textContent()) ?? '';
    // Strip non-digit characters (Arabic-Indic + Western) before parsing.
    // \p{N} matches any Unicode number digit under the `u` flag.
    const digits = text.match(/[\d\u0660-\u0669]+/);
    expect(digits, 'view counter must render a numeric value').not.toBeNull();
    // Sanity: the parsed value is finite and >= 0 (defends against a
    // NaN/undefined leak if product.views is ever a corrupt string).
    const value = parseInt((digits ?? ['0'])[0].replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))), 10);
    expect(Number.isFinite(value) && value >= 0).toBe(true);
  });
});

// ── 3. Add-product form (UX validation, not submission) ──────────────────
test.describe('add-product form UX validation', () => {
  test.beforeEach(async ({ page }) => {
    await seedMockUser(page);
  });

  test('form fields render: title, description, category, location, phone, image upload, submit', async ({ page }) => {
    // GOLDEN PATH: the Add tab must render the full create-listing form.
    // The BottomNav "إضافة" button calls `onAddListingClick` →
    // `handleAddListingClick` (App.tsx line 564). With a seeded mock user
    // and no email-verification requirement, that flips `activeTab` to
    // 'add' and AddProductView mounts.
    //
    // Selectors: the form fields in AddProductView.tsx use `<label>`
    // wrappers without `htmlFor`, so `getByLabel` won't find them. We
    // fall back to `getByPlaceholder` (the placeholders are unique per
    // field) + `getByText` for the section headings. This is the
    // documented fallback when no ARIA association exists.
    await page.goto('/');
    await waitForAppShell(page);

    // Click the BottomNav "إضافة" tab — bottom nav is the only nav on
    // the page, and the "إضافة" label is unique (exact match to avoid
    // catching substrings).
    await page.getByRole('navigation').first().getByText('إضافة', { exact: true }).click();

    // Page heading (AddProductView.tsx line 263) — proves the view
    // mounted and the lazy chunk loaded.
    await expect(page.getByRole('heading', { name: /^أضف إعلانك|^Add your listing/ })).toBeVisible();

    // Image/video drop zone (line 294). The text is the only occurrence
    // of this string in the app.
    await expect(page.getByText(/اسحب الصور والفيديوهات هنا أو اضغط للاختيار|Drag photos & videos here or click to browse/)).toBeVisible();

    // Title input — located by placeholder (line 326).
    await expect(page.getByPlaceholder(/مثال: برتقال صيفي فرز أول|e\.g\. Valencia Oranges/)).toBeVisible();

    // Description textarea — located by placeholder (line 367).
    await expect(page.getByPlaceholder(/اكتب وصفاً تفصيلياً للمنتج|Describe your product/)).toBeVisible();

    // Location input — located by placeholder (line 390).
    await expect(page.getByPlaceholder(/مثال: المنوفية|e\.g\. Menofia/)).toBeVisible();

    // Farmer name input (no placeholder — the input is bare). Locate it
    // via its preceding <label> text (line 394). The label is a sibling
    // of the input inside the same parent <div>; `getByText(...).locator('xpath=following-sibling::input[1]')`
    // is brittle, so instead we just assert the label text renders
    // (proves the field block mounted).
    await expect(page.getByText(/^اسم المزارع \/ البائع \*$|^Farmer \/ seller name \*$/)).toBeVisible();

    // Phone input — located by placeholder (line 405).
    await expect(page.getByPlaceholder(/مثال: 01012345678|e\.g\. 01012345678/)).toBeVisible();

    // Category picker: 10 emoji buttons in a grid. Assert at least the
    // default-selected one (fruits) renders. The default state has
    // `f.category === 'fruits'`, so the fruits button is highlighted —
    // but we don't pin that, we just assert one of them is visible.
    // The button has no aria-label, so its accessible name comes from
    // the text content: emoji + label (e.g. "🍊 فواكه"). Use a partial
    // match (no anchoring) so the emoji prefix doesn't break it.
    await expect(page.getByRole('button', { name: /فواكه|Fruits/ })).toBeVisible();

    // Submit button (line 436). The text is "نشر الإعلان" / "Publish
    // listing" (or "نشر إعلان ممول" / "Publish Sponsored Ad" if a
    // promo package is selected — none is, by default).
    await expect(page.getByRole('button', { name: /^نشر الإعلان$|^Publish listing$/ })).toBeVisible();
  });

  test('submit with empty fields shows inline validation errors for every required field', async ({ page }) => {
    // SECURITY/UX: `validate()` (AddProductView.tsx lines 135-163) is the
    // client-side first line of defense against malformed listings. The
    // server re-validates everything in the `createProduct` Cloud
    // Function (defense-in-depth — see functions/src/index.ts), but a
    // working client gate is what stops the user from uploading images
    // and waiting for a network round-trip just to be told "title
    // required". Each error message is unique, so we assert each one
    // individually.
    //
    // Note: the validation strings are HARDCODED Arabic (AddProductView
    // doesn't i18n its error messages). The default seeded lang is 'ar',
    // so they appear as written in source.
    await page.goto('/');
    await waitForAppShell(page);
    await page.getByRole('navigation').first().getByText('إضافة', { exact: true }).click();

    // Pre-condition: the submit button is rendered (proves the form
    // mounted before we click).
    const submit = page.getByRole('button', { name: /^نشر الإعلان$|^Publish listing$/ });
    await expect(submit).toBeVisible();

    // Click submit with all fields empty (default state). `validate()`
    // runs synchronously and populates `errs`; the submit handler then
    // scrolls to top and returns without calling onPublish (line 201).
    await submit.click();

    // Each error is rendered by the <E> helper (line 62) as a <p> with
    // class "text-error" containing an AlertCircle + the message. We
    // locate by the message text itself — these strings are stable
    // (they're the exact literals from validate()).
    await expect(page.getByText('العنوان مطلوب (3 أحرف على الأقل)')).toBeVisible();
    await expect(page.getByText('الوصف مطلوب (10 أحرف على الأقل)')).toBeVisible();
    await expect(page.getByText('الموقع مطلوب')).toBeVisible();
    await expect(page.getByText('اسم المزارع مطلوب')).toBeVisible();
    await expect(page.getByText('رقم هاتف غير صالح (8-20 رقمًا)')).toBeVisible();

    // The V20.1 phone regex (`/^\+?\d{8,20}$/`, line 146) and the
    // price/quantity bounds (lines 151-160) are defense-in-depth against
    // javascript: URIs and NaN/negative values — but they're not visible
    // in this test (empty phone fails the regex, empty price is skipped
    // via `f.price.trim()` check). The price/quantity guards are
    // exercised by the firestore.rules + Cloud Function tests instead.
  });

  test('filling all required fields clears the inline errors (validation passes the UX gate)', async ({ page }) => {
    // GOLDEN PATH: after filling the required fields, validate() must
    // return true (no inline errors). The submit button is ALWAYS
    // enabled (`disabled={sending}` only — line 435), so "the button
    // becomes enabled" is trivially true and not a meaningful
    // assertion. The meaningful one is "validation errors disappear" —
    // this proves the user filled the form correctly and a subsequent
    // submit would proceed past validation.
    //
    // We don't actually submit: with no images, the next gate is the
    // media-required check (line 202, "⚠️ أضف صورة أو فيديو على الأقل")
    // which would short-circuit before any network call. But we stop
    // one step earlier — just assert the validation errors are cleared
    // by the `set()` calls (line 128: each field change deletes its
    // error key from `errs`).
    await page.goto('/');
    await waitForAppShell(page);
    await page.getByRole('navigation').first().getByText('إضافة', { exact: true }).click();

    // 1. Submit empty → errors appear (pre-condition).
    const submit = page.getByRole('button', { name: /^نشر الإعلان$|^Publish listing$/ });
    await submit.click();
    await expect(page.getByText('العنوان مطلوب (3 أحرف على الأقل)')).toBeVisible();

    // 2. Fill each required field. `set()` clears `errs[k]` for each.
    await page.getByPlaceholder(/مثال: برتقال صيفي فرز أول|e\.g\. Valencia Oranges/).fill('برتقال عضوي فاخر');
    await page.getByPlaceholder(/اكتب وصفاً تفصيلياً للمنتج|Describe your product/).fill('برتقال عضوي طبيعي 100% بدون مبيدات، فرز أول.');
    await page.getByPlaceholder(/مثال: المنوفية|e\.g\. Menofia/).fill('المنوفية - تلا');

    // Farmer name input — located via its id (AddProductView.tsx line 402
    // uses `<L htmlFor="product-farmer-name">` which renders as a <label>
    // with the input as a sibling, NOT a descendant — so the previous
    // `.locator('label').locator('input')` chain couldn't find it).
    await page.locator('#product-farmer-name').fill('مزارع تجريبي');

    // Phone input (line 405).
    await page.getByPlaceholder(/مثال: 01012345678|e\.g\. 01012345678/).fill('01012345678');

    // 3. Each cleared error is gone. We assert the title error first
    // (the most prominent one) and then a representative subset — the
    // `set()` helper clears all keys uniformly, so checking 3 of 5 is
    // sufficient regression coverage without making the test brittle
    // to a future i18n pass that might rephrase messages.
    await expect(page.getByText('العنوان مطلوب (3 أحرف على الأقل)')).toHaveCount(0);
    await expect(page.getByText('الوصف مطلوب (10 أحرف على الأقل)')).toHaveCount(0);
    await expect(page.getByText('الموقع مطلوب')).toHaveCount(0);
    await expect(page.getByText('اسم المزارع مطلوب')).toHaveCount(0);
    await expect(page.getByText('رقم هاتف غير صالح (8-20 رقمًا)')).toHaveCount(0);
  });
});

// ── 4. Report modal ──────────────────────────────────────────────────────
test.describe('report modal', () => {
  test.beforeEach(async ({ page }) => {
    // MOCK_USER.uid = 'e2e-mock-user' (from _setup.ts). The report
    // button only renders when `currentUser.uid !== product.ownerId`
    // (ProductDetailsView.tsx line 233) — mock products have
    // `ownerId: 'demo-seed'`, so the button is visible. Seeding a
    // different user would hide it; this is the implicit contract.
    await seedMockUser(page);
  });

  test('report modal opens from detail view and renders all 6 reason options', async ({ page }) => {
    // GOLDEN PATH: a logged-in non-owner user must be able to open the
    // report modal from a product detail. The modal renders 6 reason
    // radio options (ReportModal.tsx lines 13-20) — pinning all 6
    // guards against accidental removal of a reason category.
    await page.goto('/');
    await waitForAppShell(page);
    await page.locator('article').first().click();
    await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();

    // The report button has aria-label "الإبلاغ عن الإعلان"/"Report
    // listing" (ProductDetailsView.tsx line 238). Semantic locator.
    await page.getByRole('button', { name: /^الإبلاغ عن الإعلان$|^Report listing$/ }).click();

    // ReportModal heading (line 66) — proves the modal mounted.
    await expect(page.getByRole('heading', { name: /^الإبلاغ عن إعلان$|^Report listing$/ })).toBeVisible();

    // Each reason is a <label> wrapping a radio + text (lines 85-101).
    // The text is unique per reason — getByText finds each one.
    const reasons = [
      'محتوى مزعج / إعلان مكرر',
      'احتيال أو نصب',
      'محتوى غير لائق',
      'معلومات أو سعر غير صحيح',
      'تم البيع بالفعل',
      'سبب آخر',
    ];
    for (const reason of reasons) {
      await expect(page.getByText(reason, { exact: true })).toBeVisible();
    }
  });

  test('selecting a reason and submitting hits the server-error UX path (modal stays open)', async ({ page }) => {
    // SECURITY/UX: the report submit flow calls `dataService.submitReport`
    // → `createReportRemote` (src/lib/firebase.ts line 231) which throws
    // `Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت')` when
    // `getFunctionsInstance()` returns null (mock mode). ReportModal's
    // `handleSubmit` (lines 30-48) catches it and shows the generic
    // error message "تعذّر إرسال البلاغ — حاول مرة أخرى" (line 43).
    //
    // In production the Cloud Function would return `{id}` and the modal
    // would show the success message "تم إرسال بلاغك — شكرًا لمساعدتنا"
    // (line 76) then auto-close after 1.6s. We can't exercise the
    // success path here, but we CAN pin the full UX flow up to and
    // including the error state — which proves:
    //   (a) the reason selection actually sets state (otherwise the
    //       submit button stays disabled — line 116),
    //   (b) the submit handler runs onSubmit,
    //   (c) the error is caught and surfaced (not thrown through),
    //   (d) the modal stays open on error (the success path closes it).
    await page.goto('/');
    await waitForAppShell(page);
    await page.locator('article').first().click();
    await expect(page.getByRole('button', { name: /^رجوع$|^Back$/ })).toBeVisible();
    await page.getByRole('button', { name: /^الإبلاغ عن الإعلان$|^Report listing$/ }).click();

    // Select a reason by clicking its <label> (the radio inside is
    // hidden behind accent-* CSS — clicking the label is the real UX).
    await page.getByText('احتيال أو نصب', { exact: true }).click();

    // The submit button (line 114) is now enabled (reason is set).
    const submitButton = page.getByRole('button', { name: /^إرسال البلاغ$|^Submit report$/ });
    await expect(submitButton).toBeEnabled();
    await submitButton.click();

    // The error message (line 43) appears — the catch branch ran.
    // Either Arabic or English depending on seeded lang (default 'ar').
    await expect(page.getByText(/تعذّر إرسال البلاغ — حاول مرة أخرى|Could not submit report — try again/)).toBeVisible();

    // The modal heading is STILL visible — the modal did NOT close on
    // error (only the success path's `setTimeout(onClose, 1600)` would
    // close it). This pins the "don't lose the user's input on
    // transient failure" contract.
    await expect(page.getByRole('heading', { name: /^الإبلاغ عن إعلان$|^Report listing$/ })).toBeVisible();
  });
});

// ── 5. Login gate security ───────────────────────────────────────────────
test.describe('login gate security', () => {
  test.beforeEach(async ({ page }) => {
    // Explicitly skip seeding the mock user. App.tsx (line 775) returns
    // <TeronkLogin canSkip={false}/> when `currentUser` is null — that's
    // the auth boundary. canSkip={false} means there's NO guest/skip
    // path; the user MUST sign in.
    await seedAppState(page, { skipUser: true });
  });

  test('without a user, login screen renders and the app shell (BottomNav) does NOT', async ({ page }) => {
    // SECURITY: the marketplace shell must NOT render for an
    // unauthenticated visitor. App.tsx line 775 returns <TeronkLogin>
    // BEFORE the BottomNav is mounted (line 945) — so the absence of
    // the nav is the verifiable signal that the gate held. If a future
    // refactor moves the nav above the gate (or renders it inside
    // TeronkLogin), this test fails.
    await page.goto('/');

    // TeronkLogin 'select' screen heading (src/components/TeronkLogin.tsx
    // line 551) — proves the login screen mounted.
    await expect(page.getByRole('heading', { name: /^تطبيق تيرونك الزراعي$|^Teronk Agritech$/ })).toBeVisible();

    // The BottomNav <nav> is the app shell landmark (App.tsx line 945).
    // It must NOT exist on the login screen — `toHaveCount(0)` is the
    // strong assertion (not "not visible", which could be satisfied by
    // `display:none`).
    await expect(page.getByRole('navigation')).toHaveCount(0);

    // No crash overlay on the login screen either.
    await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
  });

  test('Google + email sign-in buttons are present on the login screen', async ({ page }) => {
    // GOLDEN PATH: the two production-enabled sign-in methods must be
    // reachable from the login screen. Phone OTP is feature-flagged off
    // (`FEATURE_FLAGS.ENABLE_PHONE_LOGIN = false`) so we don't assert
    // it — see tests/e2e/README.md "Limitations".
    await page.goto('/');

    // Google sign-in (TeronkLogin.tsx line 594) — the promoted option.
    await expect(page.getByRole('button', { name: /متابعة بضغطة زر عبر حساب Google|Continue with Google/ })).toBeVisible();

    // Email + password sign-in (line 629).
    await expect(page.getByRole('button', { name: /تسجيل الدخول بالبريد الإلكتروني وكلمة المرور|Sign in with Email & Password/ })).toBeVisible();
  });
});

// ── 6. RTL/LTR + responsive ─────────────────────────────────────────────
test.describe('RTL/LTR + responsive', () => {
  test('Arabic: <html dir="rtl"> and lang="ar"', async ({ page }) => {
    // GOLDEN PATH: the app is Arabic-first. App.tsx (lines 88-91) syncs
    // `document.documentElement.dir` and `.lang` to the active `lang`
    // state. The default seeded lang is 'ar' (seedMockUser →
    // seedAppState with lang='ar'), so the app must boot in RTL Arabic.
    // This is also a CSP/bidi-security contract: a missing `dir="rtl"`
    // would cause Arabic text to render LTR (incorrect glyph shaping)
    // and could mis-order directional inputs.
    //
    // V62 FIX: this describe block has NO beforeEach, so we must call
    // seedMockUser explicitly — without it the app renders the TeronkLogin
    // screen (no BottomNav) and waitForAppShell times out.
    await seedMockUser(page);
    await page.goto('/');
    await waitForAppShell(page);

    const html = page.locator('html');
    await expect(html).toHaveAttribute('lang', 'ar');
    await expect(html).toHaveAttribute('dir', 'rtl');
  });

  test('English (localStorage lang=en + reload): <html dir="ltr"> and lang="en"', async ({ page }) => {
    // GOLDEN PATH: the i18n plumbing must propagate to <html> attrs on
    // a fresh boot with lang=en. App.tsx reads `localStorage.getItem('lang')`
    // as the initial state (line 67), so we set it via a second
    // addInitScript (registered after the seedMockUser script, so it
    // wins) and reload.
    //
    // NOTE: there's no AR/EN toggle button in the app chrome (Header
    // receives `setLang` but never renders a control for it — see
    // tests/e2e/README.md "Limitations"). This test exercises the
    // plumbing end-to-end; if a real toggle is added, rewrite it to
    // click the button.
    await seedMockUser(page);
    // Override lang AFTER the seed script (Playwright runs init scripts
    // in registration order).
    await page.addInitScript(() => {
      window.localStorage.setItem('lang', 'en');
    });

    await page.goto('/');
    await waitForAppShell(page);

    const html = page.locator('html');
    await expect(html).toHaveAttribute('lang', 'en');
    await expect(html).toHaveAttribute('dir', 'ltr');

    // And the marketplace heading is now English (proves the lang
    // state actually reached the components, not just the <html> attrs).
    await expect(page.getByRole('heading', { name: 'Latest Listings' })).toBeVisible();
  });

  test('mobile viewport (375×812): bottom nav visible, all 5 tabs fit, no horizontal nav overflow', async ({ page }) => {
    // GOLDEN PATH: the bottom nav is the primary navigation on mobile.
    // At 375px (iPhone-X width), all 5 tabs must render without
    // horizontal scroll — BottomNav uses `grid-cols-5` (line 24) so
    // each tab gets 1/5 of the width. A horizontal-scroll here would
    // mean a tab label is too wide (or the grid was changed to
    // non-equal columns) and a tab would be unreachable on a real
    // phone.
    //
    // Extends smoke.spec.ts's "bottom nav visible on 375px" test by
    // also asserting NO horizontal overflow on the nav element itself.
    await page.setViewportSize({ width: 375, height: 812 });
    await seedMockUser(page);
    await page.goto('/');
    await waitForAppShell(page);

    const nav = page.getByRole('navigation').first();
    await expect(nav).toBeVisible();

    // All 5 tab labels render (BottomNav TABS array, lines 12-18).
    for (const label of ['السوق', 'النقل', 'إضافة', 'أراضي', 'خدمات']) {
      await expect(nav.getByText(label, { exact: true })).toBeVisible();
    }
    // 5 tab buttons total — pins the tab count against accidental
    // add/remove.
    await expect(nav.getByRole('button')).toHaveCount(5);

    // The nav itself must not horizontally overflow its container at
    // 375px. `scrollWidth > clientWidth` would mean a tab is clipped
    // and reachable only by scrolling — which on a fixed bottom nav
    // is impossible (no scroll affordance).
    const overflow = await nav.evaluate((el: HTMLElement) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(overflow.scrollWidth, 'bottom nav must not horizontally clip at 375px').toBeLessThanOrEqual(overflow.clientWidth);
  });
});

// ── 7. Error boundary (no crash overlay on golden-path tabs) ─────────────
test.describe('error boundary (no crash overlay on golden-path tabs)', () => {
  test.beforeEach(async ({ page }) => {
    await seedMockUser(page);
  });

  test('visiting each of the 5 bottom-nav tabs never triggers the ErrorBoundary overlay', async ({ page }) => {
    // REGRESSION GUARD: each of the 5 tabs lazy-loads its view chunk
    // (App.tsx lines 20-26 — MarketplaceView, TransportView, AddProductView,
    // LandsView, ServicesView). A bad lazy import, a thrown effect, or a
    // missing prop in any one of them would crash the chunk and the
    // ErrorBoundary (src/components/ErrorBoundary.tsx line 59) would
    // render "حدث خطأ غير متوقع". This test visits each tab and asserts
    // the overlay NEVER appears — catches a regression in any single
    // view without needing a per-view spec.
    //
    // We don't deep-assert each tab's content (smoke.spec.ts already
    // covers Marketplace; the others are out of smoke scope). The
    // contract here is just "no crash".
    await page.goto('/');
    await waitForAppShell(page);

    const tabs = ['السوق', 'النقل', 'إضافة', 'أراضي', 'خدمات'] as const;
    for (const label of tabs) {
      // Click each tab in the bottom nav (exact match to avoid
      // catching substrings — "النقل" is a prefix of nothing else,
      // but "خدمات" appears inside ServicesView copy).
      await page.getByRole('navigation').first().getByText(label, { exact: true }).click();

      // Give the lazy chunk a moment to load + mount. The error
      // overlay (if any) renders synchronously after the chunk
      // fails, so we wait briefly then assert. waitForAppShell is
      // the strongest "the shell is still alive" signal — if the
      // boundary had caught a crash, the nav would be unmounted.
      await waitForAppShell(page);

      // The ErrorBoundary's crash string must NOT be visible after
      // visiting this tab. (The boundary catches errors thrown by
      // ANY descendant — so a crash in TransportView would surface
      // here when we visit the النقل tab.)
      await expect(page.getByText('حدث خطأ غير متوقع')).toHaveCount(0);
    }
  });
});
