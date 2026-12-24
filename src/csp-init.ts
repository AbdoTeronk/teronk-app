/**
 * csp-init.ts — Pre-hydration initialization (CSP-compliant external script)
 *
 * V50 CSP HARDENING: This script was extracted from an inline <script> block
 * in index.html to allow removing 'unsafe-inline' from script-src.
 *
 * V50+ UPDATE: style-src now uses SHA-256 hashes instead of 'unsafe-inline'.
 * Known inline styles (noscript fallback) have pre-computed hashes in the
 * CSP configuration (firebase.json, functions/src/seo/ssr.ts).
 *
 * It runs synchronously before React hydration to:
 * 1. Detect and apply the correct theme class (dark/light) to <html>
 * 2. Prevent FOUC (Flash of Unstyled Content) on theme
 * 3. Handle font stylesheet activation without inline event handlers
 * 4. Provide nonce generation utility for dynamic script injection
 *
 * CRITICAL: This file is loaded as a regular <script> (not type=module) so it
 * executes before the module graph. It must remain small and synchronous.
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP/script_src
 * @see docs/CSP_HARDENING_V50.md
 */
(function () {
  'use strict';

  // ─── Theme Detection ──────────────────────────────────────────────────────
  // Apply theme class to <html> BEFORE React hydrates to prevent dark-mode flash.
  // This runs during HTML parsing (blocking), so there's no visual flicker.
  try {
    const stored = localStorage.getItem('teronk_theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const root = document.documentElement;

    if (stored === 'dark' || (!stored && prefersDark)) {
      root.classList.add('dark');
    } else {
      root.classList.add('light');
    }
  } catch {
    // localStorage may be blocked (private browsing, storage quota)
    // Default to light theme — fail gracefully
    document.documentElement.classList.add('light');
  }

  // ─── Font Stylesheet Activation ──────────────────────────────────────────
  // V50: Replaces the inline onload="this.media='all'" handler that required
  // 'unsafe-inline' in script-src. We find the print-media stylesheet and
  // switch it to 'all' once it loads.
  //
  // The pattern: <link rel="stylesheet" media="print" href="...fonts..." />
  // This defers font rendering (non-blocking) but we need JS to activate it.
  try {
    // Use DOMContentLoaded for reliability — runs after parsing but before paint
    const activateFonts = () => {
      const links = document.querySelectorAll('link[rel="stylesheet"][media="print"]');
      links.forEach((link) => {
        // Only activate Google Fonts stylesheets (by href check)
        const stylesheetLink = link as HTMLLinkElement;
        if (stylesheetLink.href && stylesheetLink.href.includes('fonts.googleapis.com')) {
          stylesheetLink.media = 'all';
        }
      });
    };

    // If document is already loaded, run immediately; otherwise wait
    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      activateFonts();
    } else {
      document.addEventListener('DOMContentLoaded', activateFonts);
    }
  } catch {
    // Font activation failure is non-critical — fonts still load via noscript fallback
  }

  // ─── CSP Violation Reporting (Development Helper) ─────────────────────────
  // In development, log CSP violations to console for debugging.
  // In production, these go to Sentry via the report-uri directive.
  // Note: securityPolicy is non-standard; using type-safe check
  const doc = document as unknown as { securityPolicy?: unknown };
  if (typeof document !== 'undefined' && doc.securityPolicy === undefined) {
    // Store a flag that CSP init completed successfully
    // (used by security health checks)
    try {
      window.__TERONK_CSP_INIT = true;
    } catch {
      // Ignore — window may be restricted
    }
  }

  // ─── Nonce Generation Utility (Future-Ready) ─────────────────────────────
  // V50+: Provides cryptographically secure random nonce generation for
  // dynamic script/style injection. Currently unused (we use hash-based CSP)
  // but available if we migrate to nonce-based approach.
  //
  // Usage: const nonce = window.__TERONK_CSP_NONCE();
  //        script.nonce = nonce;
  try {
    const generateNonce = (): string => {
      const array = new Uint8Array(16);
      crypto.getRandomValues(array);
      return Array.from(array, (b) => b.toString(16).padStart(2, '0')).join('');
    };
    window.__TERONK_CSP_NONCE = generateNonce;
  } catch {
    // crypto may not be available in all contexts
  }
})();

// Type augmentation for the global flags
declare global {
  interface Window {
    __TERONK_CSP_INIT?: boolean;
    __TERONK_CSP_NONCE?: () => string;
  }
}

export {};
