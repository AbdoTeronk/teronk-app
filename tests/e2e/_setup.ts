import type { Page } from '@playwright/test';

/**
 * Shared setup helpers for the Teronk E2E smoke suite.
 *
 * This module is NOT a test file (its name doesn't match Playwright's
 * default `*.spec.ts` / `*.test.ts` testMatch), so the runner ignores it —
 * it's importable by the specs but never executed on its own.
 *
 * ── Why we need a mock user ─────────────────────────────────────────────
 * App.tsx gates the entire app behind authentication: when there's no
 * `currentUser` it returns `<TeronkLogin canSkip={false} />`, which has no
 * skip/guest path. With no Firebase env vars in CI, Firebase Auth never
 * initializes, so onAuthStateChanged never fires and the only way to reach
 * the marketplace / product details / bottom nav is to pre-seed
 * `localStorage.teronk_current_user` before the app's first paint.
 *
 * App.tsx (lines 119-135) reads that key on initial render and trusts the
 * stored user object (with `role` stripped as a security measure — admins
 * are re-verified from Firestore/claims, which never loads here). That's
 * exactly what we want for a backend-less smoke test.
 */
export const MOCK_USER = {
  uid: 'e2e-mock-user',
  name: 'E2E Tester',
  provider: 'google' as const,
  verified: true,
};

export interface SeedOptions {
  /** `'ar'` (default) or `'en'` — drives the app's `lang` state. */
  lang?: 'ar' | 'en';
  /** `'light'` (default) or `'dark'` — deterministic start for the theme test. */
  theme?: 'light' | 'dark';
  /** ISO country code; `'EG'` matches the bundled mock catalog. */
  country?: string;
  /** When true, do NOT inject `teronk_current_user` (used by the login-gate test). */
  skipUser?: boolean;
}

/**
 * Injects deterministic localStorage state before the app's first paint,
 * via `page.addInitScript` (runs in the page context after the document is
 * created but before any app script). Each call REPLACES the full set of
 * Teronk keys, so tests start from a clean, known baseline regardless of
 * what a previous test left behind.
 */
export async function seedAppState(page: Page, opts: SeedOptions = {}): Promise<void> {
  const {
    lang = 'ar',
    theme = 'light',
    country = 'EG',
    skipUser = false,
  } = opts;

  // The init script is serialized + run in the page context before any app
  // script, so it can't close over `opts` — everything it needs is passed
  // via the second `addInitScript` arg and destructured inside.
  await page.addInitScript(
    (cfg: { user: typeof MOCK_USER; lang: string; theme: string; country: string; skipUser: boolean }) => {
      try {
        window.localStorage.removeItem('teronk_app_mode');
        window.localStorage.removeItem('teronk_favorites');
        window.localStorage.setItem('lang', cfg.lang);
        window.localStorage.setItem('teronk_theme', cfg.theme);
        window.localStorage.setItem('teronk_current_country', cfg.country);
        // V62 FIX: pre-seed cookie consent so the CookieConsent banner
        // (role="dialog" aria-modal="true", z-[110]) doesn't appear and
        // intercept pointer events on the BottomNav (z-50) — which would
        // cause every `getByRole('button', { name: tab.name }).click()`
        // call to time out. The schema matches getCookieConsent()
        // (src/lib/cookie-consent.ts): { necessary: true, analytics: bool,
        // marketing: bool, ts: finite number }.
        window.localStorage.setItem(
          'teronk_cookie_consent',
          JSON.stringify({ necessary: true, analytics: false, marketing: false, ts: Date.now() }),
        );
        if (cfg.skipUser) {
          window.localStorage.removeItem('teronk_current_user');
        } else {
          window.localStorage.setItem('teronk_current_user', JSON.stringify(cfg.user));
        }
      } catch {
        /* localStorage can throw in some sandboxed contexts — non-fatal. */
      }
    },
    { user: MOCK_USER, lang, theme, country, skipUser },
  );
}

/**
 * Convenience: seed the mock user + default Arabic/light/EG state. This is
 * what every authenticated golden-path test wants.
 */
export async function seedMockUser(page: Page, opts: Omit<SeedOptions, 'skipUser'> = {}): Promise<void> {
  await seedAppState(page, opts);
}

/**
 * The app shows a full-screen `LoadingSplash` (with its own `<h1>TERONK</h1>`)
 * until `initialLoading` flips false. Asserting against header elements too
 * early races the splash. This helper waits for a post-load-only landmark —
 * the BottomNav `<nav>` (only rendered in the main shell) — so subsequent
 * assertions target the real app, not the splash.
 */
export async function waitForAppShell(page: Page): Promise<void> {
  await page.getByRole('navigation').first().waitFor({ state: 'visible' });
}
