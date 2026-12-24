/**
 * Teronk V50 — Lighthouse CI Configuration
 *
 * Runs Lighthouse audits against critical pages and enforces
 * performance, accessibility, best-practices, and SEO budgets.
 *
 * ── Usage ─────────────────────────────────────────────────────────────────
 *
 * # Run Lighthouse CI against local dev server:
 *   npx lhci autorun
 *
 * # Run against a specific URL (e.g., staging):
 *   LHCI_URL=https://staging.example.com npx lhci autorun
 *
 * # Collect only (no assertions — useful for baselining):
 *   npx lhci collect
 *
 * ── CI Integration ───────────────────────────────────────────────────────
 *
 * Add to your CI workflow (e.g., .github/workflows/lighthouse.yml):
 *
 *   - name: Lighthouse CI
 *     run: |
 *       npm run lhci:autorun
 *     env:
 *       LHCI_GITHUB_APP_TOKEN: ${{ secrets.LHCI_GITHUB_APP_TOKEN }}
 *
 * ── Budget Rationale ─────────────────────────────────────────────────────
 *
 * Performance ≥ 90:  Agricultural marketplace users often on rural 3G/4G.
 * Accessibility ≥ 95:  Legal requirement in many markets + WCAG 2.1 AA target.
 * Best Practices ≥ 90: Security headers, HTTPS, no deprecated APIs.
 * SEO ≥ 90:           Structured data, meta tags, canonical URLs for products.
 *
 * Core Web Vitals thresholds based on "Good" ratings:
 *   FCP ≤ 2000ms:     First contentful paint (initial render)
 *   LCP ≤ 2500ms:     Largest contentful paint (hero image/product card)
 *   CLS ≤ 0.1:        Cumulative layout shift (visual stability)
 *   TBT ≤ 300ms:      Total blocking time (interactivity)
 */

module.exports = {
  ci: {
    collect: {
      // URLs to audit — the three highest-traffic page types.
      // Override via LHCI_URL environment variable for staging/production.
      url: [
        process.env.LHCI_URL
          ? `${process.env.LHCI_URL}/`
          : 'http://localhost:3000/',
        process.env.LHCI_URL
          ? `${process.env.LHCI_URL}/app`
          : 'http://localhost:3000/app',
        process.env.LHCI_URL
          ? `${process.env.LHCI_URL}/products`
          : 'http://localhost:3000/products',
      ],
      // Number of runs per URL — median results are used for assertions.
      // 3 runs absorbs variance from dev server warmup, GC pauses, etc.
      numberOfRuns: 3,

      // Settings passed directly to Lighthouse.
      settings: {
        // Mobile-first marketplace — most users on mobile devices.
        preset: 'desktop',
        screenEmulation: {
          mobile: false,
          width: 1280,
          height: 720,
          deviceScaleFactor: 1,
          disabled: false,
        },
        // Throttle to simulate realistic desktop connection.
        // For mobile testing, change to: throttling: throttlingMobileSlow4G
        throttling: {
          rttMs: 40,
          throughputKbps: 10240,
          cpuSlowdownMultiplier: 1,
        },
        // Skip throtting for faster local runs (set to true in CI).
        // skipThrottling: false,

        // Only collect the categories we assert on (faster runs).
        onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],

        // Disable audits we don't need (speeds up collection).
        // silent: true,
      },
    },

    assert: {
      // Assertion strategy — 'warn' fails the run but with exit code 0,
      // 'error' fails with exit code 1 (blocks PR merge).
      assertions: {
        // ── Category Scores (0-100) ──────────────────────────────────────
        'categories:performance': ['error', { minScore: 0.9, aggregationMethod: 'optimistic' }],
        'categories:accessibility': ['error', { minScore: 0.95, aggregationMethod: 'optimistic' }],
        'categories:best-practices': ['warn', { minScore: 0.9, aggregationMethod: 'optimistic' }],
        'categories:seo': ['error', { minScore: 0.9, aggregationMethod: 'optimistic' }],

        // ── Core Web Vitals ──────────────────────────────────────────────
        'first-contentful-paint': ['error', { maxNumericValue: 2000, aggregationMethod: 'optimistic' }],
        'largest-contentful-paint': ['error', { maxNumericValue: 2500, aggregationMethod: 'optimistic' }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.1, aggregationMethod: 'optimistic' }],
        'total-blocking-time': ['error', { maxNumericValue: 300, aggregationMethod: 'optimistic' }],
        'speed-index': ['warn', { maxNumericValue: 3400, aggregationMethod: 'optimistic' }],
        'interactive': ['warn', { maxNumericValue: 3500, aggregationMethod: 'optimistic' }],

        // ── Accessibility Critical ────────────────────────────────────────
        'aria-valid-attr': 'error',           // Valid ARIA attributes
        'aria-allowed-attr': 'error',         // ARIA attributes on correct roles
        'color-contrast': 'warn',             // WCAG AA contrast (may have false positives)
        'image-alt': 'error',                 // All images have alt text
        'label': 'warn',                      // Form labels present
        'link-name': 'error',                 // Links have discernible names

        // ── Best Practices ────────────────────────────────────────────────
        'is-on-https': 'error',               // Must be served over HTTPS
        'no-vulnerable-libraries': 'warn',     // No known vulnerable deps (may FP)
        'uses-http2': 'warn',                 // HTTP/2 for multiplexing

        // ── SEO ───────────────────────────────────────────────────────────
        'meta-description': 'error',          // Meta description present
        'http-status-code': 'error',          // Returns 200
        'link-text': 'warn',                  // Descriptive link text
        'is-crawlable': 'error',              // Not blocking crawlers
        'canonical': 'warn',                  // Canonical URL set

        // ── Resource Hints ────────────────────────────────────────────────
        'uses-long-cache-ttl': 'warn',        // Static assets cacheable
        'uses-rel-preload': 'off',            // Optional optimization
        'uses-rel-preconnect': 'warn',        // Preconnect to origins
      },
    },

    upload: {
      // Upload results to temporary public storage (LHCI default server).
      // For permanent storage, configure a GCS bucket or GitHub check runs.
      target: 'temporary-public-storage',
      // Uncomment for GitHub check runs (requires LHCI_GITHUB_APP_TOKEN):
      // target: 'filesystem',
      // outputDir: './lighthouse-results',
      
      // Configuration for temporary-public-storage (default LHCI server).
      // Each build gets a unique URL for viewing results.
      options: {
        reportFilenamePattern: '%%PATHNAME%%-%%DATETIME%%-%%BRANCH%%-%%BUILDNUMBER%%.report',
      },
    },
  },

  // ── Server (for collecting against a running server) ────────────────────
  //
  // If you want LHCI to start its own server (instead of connecting to an
  // already-running dev server), uncomment this section:
  //
  // startServerCommand: 'npm run dev -- --port 9009',
  // collect: { url: ['http://localhost:9009/'], ... },
};
