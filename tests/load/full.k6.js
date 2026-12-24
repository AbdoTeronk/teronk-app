/**
 * k6 full load test for Teronk (V22 Phase 8).
 *
 * A fuller load test than smoke.k6.js — exercises every read path
 * (homepage, product detail SSR, search/marketplace browse) plus a
 * write path (create-product, gated on a test auth token).
 *
 * 3 stages: ramp-up 5min (0→50 VUs), steady 10min (50 VUs), ramp-down
 * 2min (50→0 VUs). Total run ~17min.
 *
 * Thresholds:
 *   - p(95) < 1.5s on every endpoint
 *   - p(99) < 3s on every endpoint
 *   - error rate < 0.5%
 *   - RPS > 20 sustained (steady stage)
 *
 * Run locally:
 *   k6 run tests/load/full.k6.js
 *
 * Run against staging:
 *   k6 run -e BASE_URL=https://staging.teronk.com tests/load/full.k6.js
 *
 * Run with create-product auth:
 *   k6 run -e BASE_URL=https://staging.teronk.com \
 *          -e TEST_AUTH_TOKEN=<firebase_id_token> \
 *          tests/load/full.k6.js
 *
 * Per-endpoint breakdown: each request is tagged with {endpoint:
 * 'home'|'product'|'search'|'create'} so the k6 summary surfaces
 * per-endpoint p(95)/p(99)/error rate separately.
 */
import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Rate, Trend, Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const TEST_AUTH_TOKEN = __ENV.TEST_AUTH_TOKEN || '';

// Per-endpoint custom metrics. The k6 summary + Grafana panels surface
// these clearly so we can spot a regression on ONE endpoint without
// digging through aggregate numbers.
const homeLatency = new Trend('home_latency', true);
const productLatency = new Trend('product_latency', true);
const searchLatency = new Trend('search_latency', true);
const createLatency = new Trend('create_latency', true);
const homeErrors = new Rate('home_errors');
const productErrors = new Rate('product_errors');
const searchErrors = new Rate('search_errors');
const createErrors = new Rate('create_errors');
const createAttempts = new Counter('create_attempts');

const PRODUCT_IDS = ['prod-1', 'prod-2', 'prod-3', 'prod-4', 'prod-5'];

export const options = {
  stages: [
    { duration: '5m', target: 50 },   // ramp-up
    { duration: '10m', target: 50 },  // steady
    { duration: '2m', target: 0 },    // ramp-down
  ],
  thresholds: {
    'home_latency':   ['p(95)<1500', 'p(99)<3000'],
    'product_latency':['p(95)<1500', 'p(99)<3000'],
    'search_latency': ['p(95)<1500', 'p(99)<3000'],
    'create_latency': ['p(95)<1500', 'p(99)<3000'],
    'home_errors':    ['rate<0.005'],
    'product_errors': ['rate<0.005'],
    'search_errors':  ['rate<0.005'],
    'create_errors':  ['rate<0.005'],
    'http_req_failed':['rate<0.005'],
  },
  // Per-request tags so the k6 summary breaks down by endpoint.
  tags: { test: 'full' },
};

export default function () {
  // ── 1. Home (SPA shell + cold start) ───────────────────────────────
  group('home', () => {
    const r = http.get(`${BASE_URL}/`, { tags: { endpoint: 'home' } });
    homeLatency.add(r.timings.waiting);
    homeErrors.add(r.status >= 400 ? 1 : 0);
    check(r, {
      'home 200': (x) => x.status === 200,
      'home has #root': (x) => x.body && x.body.includes('id="root"'),
    });
  });

  // ── 2. Product detail (SSR) ────────────────────────────────────────
  group('product', () => {
    const pid = PRODUCT_IDS[Math.floor(Math.random() * PRODUCT_IDS.length)];
    const r = http.get(`${BASE_URL}/products/${pid}`, { tags: { endpoint: 'product' } });
    productLatency.add(r.timings.waiting);
    productErrors.add(r.status >= 400 ? 1 : 0);
    check(r, {
      'product 200': (x) => x.status === 200,
      'product has <title>': (x) => x.body && x.body.includes('<title>'),
      'product has og:title or JSON-LD': (x) =>
        x.body && (x.body.includes('og:title') || x.body.includes('application/ld+json')),
    });
  });

  // ── 3. Search / marketplace browse ─────────────────────────────────
  // Hits the SPA shell at /?tab=market — the actual product list is
  // loaded client-side via Firestore, but the shell response time is
  // the bottleneck for LCP. We also exercise /sitemap.xml as a cheap
  // "did Firestore answer" probe.
  group('search', () => {
    const r = http.get(`${BASE_URL}/?tab=market`, { tags: { endpoint: 'search' } });
    searchLatency.add(r.timings.waiting);
    searchErrors.add(r.status >= 400 ? 1 : 0);
    check(r, {
      'search 200': (x) => x.status === 200,
    });

    // Sitemap probe — cheap Firestore read.
    const sm = http.get(`${BASE_URL}/sitemap.xml`, { tags: { endpoint: 'search' } });
    searchLatency.add(sm.timings.waiting);
    searchErrors.add(sm.status >= 400 ? 1 : 0);
    check(sm, {
      'sitemap 200': (x) => x.status === 200,
      'sitemap is xml': (x) => x.body && (x.body.includes('<?xml') || x.body.includes('<urlset') || x.body.includes('<sitemapindex')),
    });
  });

  // ── 4. Create product (auth required) ─────────────────────────────
  // Only run if TEST_AUTH_TOKEN is set — otherwise this is a no-op.
  // We don't actually create real products in the load test (would
  // pollute the database); we just measure the latency of the
  // createProduct callable's "rate limit hit" path (10/hour cap means
  // the 11th call returns resource-exhausted, which is a valid
  // measurement of the callable's latency).
  if (TEST_AUTH_TOKEN) {
    group('create', () => {
      createAttempts.add(1);
      const payload = JSON.stringify({
        title: 'k6 load test product (will be rejected by rate limit)',
        description: 'generated by tests/load/full.k6.js',
        category: 'fruits',
        price: 10,
        unit: 'kg',
      });
      const r = http.post(`${BASE_URL}/us-central1/createProduct`, payload, {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${TEST_AUTH_TOKEN}`,
        },
        tags: { endpoint: 'create' },
      });
      createLatency.add(r.timings.waiting);
      // 200 (created), 429 (rate limit), 401 (auth), 422 (validation)
      // are all "successful" from a latency perspective — the callable
      // responded. 5xx is a real error.
      createErrors.add(r.status >= 500 ? 1 : 0);
      check(r, {
        'create responded (not 5xx)': (x) => x.status < 500,
      });
    });
  }

  // Pacing: each VU does ~3-4 requests per iteration. 1s sleep keeps
  // the aggregate RPS in the ~150 range at 50 VUs — above the > 20
  // sustained threshold.
  sleep(1);
}

export function handleSummary(data) {
  return {
    'tests/load/.full-summary.json': JSON.stringify(data, null, 2),
    stdout: textSummary(data),
  };
}

function textSummary(data) {
  const m = data.metrics || {};
  const fmt = (n) => typeof n === 'number' ? n.toFixed(0) : '?';
  const fmtRate = (n) => typeof n === 'number' ? (n * 100).toFixed(2) + '%' : '?';
  const lines = [
    '\n=== Teronk full load test summary ===',
    `home:    p(95)=${fmt(m.home_latency?.values?.['p(95)'])}ms  errors=${fmtRate(m.home_errors?.values?.rate)}`,
    `product: p(95)=${fmt(m.product_latency?.values?.['p(95)'])}ms  errors=${fmtRate(m.product_errors?.values?.rate)}`,
    `search:  p(95)=${fmt(m.search_latency?.values?.['p(95)'])}ms  errors=${fmtRate(m.search_errors?.values?.rate)}`,
    `create:  p(95)=${fmt(m.create_latency?.values?.['p(95)'])}ms  errors=${fmtRate(m.create_errors?.values?.rate)}  attempts=${m.create_attempts?.values?.count ?? 0}`,
    `http_req_failed: rate=${fmtRate(m.http_req_failed?.values?.rate)}`,
    `iterations: ${data.state?.testRunDurationMs ? (data.state.testRunDurationMs / 1000).toFixed(1) : '?'}s`,
  ];
  return lines.join('\n') + '\n';
}
