/**
 * k6 smoke load test for Teronk (V20.1 P0, V22 Phase 8 updated).
 *
 * The fast PR-gate — runs in 70s and fails the build if the two
 * production-critical read paths regress. The CI `load` job runs
 * this on every PR; the `load-nightly` job (separate) runs the
 * longer soak.k6.js on a schedule.
 *
 * V22 Phase 8: now also exercises the healthCheck onRequest endpoint
 * (a cheap up probe — if THIS fails, the whole function runtime is
 * down, not just one path). Pass --env SCENARIO=full to switch to
 * the full.k6.js scenarios (3-endpoint breakdown + create-product).
 *
 * Exercises three production-critical paths:
 *   1. The productPage SSR Cloud Function (Firebase Hosting rewrite
 *      /products/{id} → productPage). This is the SEO/crawler path and
 *      the link-preview path — a slow/failed SSR is a revenue + SEO hit.
 *   2. The SPA shell (index.html) — the cold-start path every new visitor
 *      hits. A slow shell inflates LCP and bounces users.
 *   3. The healthCheck endpoint — /healthCheck (or the Firebase
 *      Functions URL). If THIS fails, the whole function runtime is
 *      down — the LB should pull the instance.
 *
 * Run locally:
 *   k6 run tests/load/smoke.k6.js
 *
 * Run against staging (replace __BASE_URL__):
 *   k6 run -e BASE_URL=https://staging.teronk.com tests/load/smoke.k6.js
 *
 * Run the full.k6.js scenarios instead (slower, more thorough):
 *   k6 run -e SCENARIO=full tests/load/smoke.k6.js
 *
 * CI gate: the GitHub Actions `load` job runs this with a 1-minute ramp
 * and fails if p(95) > 2s or error_rate > 1%. See .github/workflows/ci.yml.
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const SCENARIO = __ENV.SCENARIO || 'smoke';

// Custom metrics so the k6 summary + Grafana panels surface them clearly.
const SSR_p95 = new Trend('product_page_p95', true);
const Shell_p95 = new Trend('spa_shell_p95', true);
const Health_p95 = new Trend('health_check_p95', true);
const ErrorRate = new Rate('errors');

// A representative sample of product IDs from the seed catalog. In a real
// run against staging, these resolve to real Firestore docs; locally they
// hit the Vite dev server's SPA fallback (still exercises the shell).
const PRODUCT_IDS = ['prod-1', 'prod-2', 'prod-3', 'prod-4', 'prod-5'];

export const options = {
  scenarios: SCENARIO === 'full' ? {
    // V22 Phase 8: --env SCENARIO=full switches to a 3-stage ramp that
    // mirrors full.k6.js but keeps the smoke-test endpoint set (home +
    // product + health — no create-product, which requires auth).
    full: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '2m', target: 30 },
        { duration: '5m', target: 30 },
        { duration: '1m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  } : undefined,
  stages: SCENARIO === 'full' ? undefined : [
    // Ramp from 0 → 20 VUs over 20s (warm the CDN + Cloud Function instances).
    { duration: '20s', target: 20 },
    // Hold 20 VUs for 40s (steady-state measurement).
    { duration: '40s', target: 20 },
    // Ramp down to 0 over 10s (let in-flight requests finish cleanly).
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    // P0 gate: p(95) under 2s, error rate under 1%. If these breach, the
    // CI job fails — do not deploy a regression.
    'product_page_p95': ['p(95)<2000'],
    'spa_shell_p95': ['p(95)<2000'],
    'health_check_p95': ['p(95)<500'],
    'errors': ['rate<0.01'],
    'http_req_failed': ['rate<0.01'],
  },
};

export default function () {
  // ── 1. SPA shell (cold start) ──────────────────────────────────────────
  const shellRes = http.get(`${BASE_URL}/`);
  Shell_p95.add(shellRes.timings.waiting);
  ErrorRate.add(shellRes.status >= 400 ? 1 : 0);
  check(shellRes, {
    'shell returns 200': (r) => r.status === 200,
    'shell contains #root': (r) => r.body && r.body.includes('id="root"'),
  });

  // ── 2. SSR product page (the SEO-critical path) ───────────────────────
  const pid = PRODUCT_IDS[Math.floor(Math.random() * PRODUCT_IDS.length)];
  const ssrRes = http.get(`${BASE_URL}/products/${pid}`);
  SSR_p95.add(ssrRes.timings.waiting);
  ErrorRate.add(ssrRes.status >= 400 ? 1 : 0);
  check(ssrRes, {
    'product page returns 200': (r) => r.status === 200,
    'product page has <title>': (r) => r.body && r.body.includes('<title>'),
    'product page has JSON-LD or og:title': (r) =>
      r.body && (r.body.includes('application/ld+json') || r.body.includes('og:title')),
  });

  // ── 3. healthCheck endpoint (V22 Phase 8) ──────────────────────────────
  // The Firebase Functions URL pattern is /{region}/{functionId}. We
  // probe /europe-west1/healthCheck — if it returns non-200, the LB
  // should pull the instance. p(95) threshold is 500ms (the function
  // does zero I/O, so it should be < 100ms; 500ms leaves margin for
  // cold start).
  const healthRes = http.get(`${BASE_URL}/europe-west1/healthCheck`);
  Health_p95.add(healthRes.timings.waiting);
  ErrorRate.add(healthRes.status >= 400 ? 1 : 0);
  check(healthRes, {
    'healthCheck returns 200': (r) => r.status === 200,
    'healthCheck has ok:true': (r) => {
      try {
        const body = typeof r.body === 'string' ? JSON.parse(r.body) : r.json?.();
        return body?.ok === true;
      } catch {
        return false;
      }
    },
  });

  // Pacing: each VU does ~3 requests per iteration. 1s sleep keeps the
  // aggregate RPS in the ~60 range at 20 VUs — enough to surface p(95)
  // regressions without burning Firebase quota.
  sleep(1);
}

export function handleSummary(data) {
  return {
    'tests/load/.smoke-summary.json': JSON.stringify(data, null, 2),
    stdout: textSummary(data),
  };
}

// Minimal text summary — k6's built-in `textSummary` is verbose; this
// surfaces just the thresholds + the custom metrics the CI gate checks.
function textSummary(data) {
  const metrics = data.metrics || {};
  const lines = [
    '\n=== Teronk load test summary ===',
    `product_page_p95: p(95)=${metrics.product_page_p95?.values?.['p(95)']?.toFixed(0)}ms`,
    `spa_shell_p95:    p(95)=${metrics.spa_shell_p95?.values?.['p(95)']?.toFixed(0)}ms`,
    `health_check_p95: p(95)=${metrics.health_check_p95?.values?.['p(95)']?.toFixed(0)}ms`,
    `errors:           rate=${(metrics.errors?.values?.rate * 100).toFixed(2)}%`,
    `http_req_failed:  rate=${(metrics.http_req_failed?.values?.rate * 100).toFixed(2)}%`,
    `iterations:       ${data.state?.testRunDurationMs ? (data.state.testRunDurationMs / 1000).toFixed(1) : '?'}s`,
    `scenario:         ${SCENARIO}`,
  ];
  return lines.join('\n') + '\n';
}
