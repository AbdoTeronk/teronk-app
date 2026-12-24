/**
 * k6 soak test for Teronk (V22 Phase 8).
 *
 * 20 VUs for 30 minutes. Catches:
 *   - Memory leaks (latency trend increases over time).
 *   - Connection pool exhaustion (latency spikes after ~15min).
 *   - Cold-start accumulation (Cloud Functions instance cap reached).
 *
 * Thresholds:
 *   - error rate < 1%
 *   - no increasing latency trend over time (the trend check is manual
 *     — review the .soak-summary.json + look for p(95) at minute 5 vs
 *     minute 25; if minute 25 > 1.5x minute 5, there's a leak).
 *
 * Run locally (will take 30min):
 *   k6 run tests/load/soak.k6.js
 *
 * Run against staging (nightly CI):
 *   k6 run -e BASE_URL=https://staging.teronk.com tests/load/soak.k6.js
 *
 * This is the test that catches the slow-burn regressions smoke + spike
 * miss. Run it nightly against staging (see .github/workflows/ci.yml
 * load-nightly job).
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';

const soakLatency = new Trend('soak_latency', true);
const soakErrors = new Rate('soak_errors');
const soakIterations = new Trend('soak_iterations_per_vu', true);

const PRODUCT_IDS = ['prod-1', 'prod-2', 'prod-3', 'prod-4', 'prod-5'];

export const options = {
  vus: 20,
  duration: '30m',
  thresholds: {
    'soak_latency':    ['p(95)<2000'],  // steady-state p(95) under 2s
    'soak_errors':     ['rate<0.01'],
    'http_req_failed': ['rate<0.01'],
  },
  tags: { test: 'soak' },
};

export default function () {
  // Mix of home + product + sitemap. The sitemap probe is a cheap
  // Firestore read — if Firestore connection pool is exhausted, the
  // sitemap latency spikes first.
  const choice = Math.random();
  let url;
  let endpoint;
  if (choice < 0.4) {
    url = `${BASE_URL}/`;
    endpoint = 'home';
  } else if (choice < 0.8) {
    url = `${BASE_URL}/products/${PRODUCT_IDS[Math.floor(Math.random() * PRODUCT_IDS.length)]}`;
    endpoint = 'product';
  } else {
    url = `${BASE_URL}/sitemap.xml`;
    endpoint = 'sitemap';
  }

  const r = http.get(url, { tags: { endpoint } });
  soakLatency.add(r.timings.waiting);
  soakErrors.add(r.status >= 400 ? 1 : 0);

  check(r, {
    'response 2xx/3xx': (x) => x.status < 400,
  });

  // 2s sleep — 20 VUs * 0.5 RPS = 10 RPS sustained for 30min = 18k
  // requests. Enough to surface a slow leak without burning Firebase
  // quota.
  sleep(2);
  soakIterations.add(1);
}

export function handleSummary(data) {
  return {
    'tests/load/.soak-summary.json': JSON.stringify(data, null, 2),
    stdout: textSummary(data),
  };
}

function textSummary(data) {
  const m = data.metrics || {};
  const fmt = (n) => typeof n === 'number' ? n.toFixed(0) : '?';
  const fmtRate = (n) => typeof n === 'number' ? (n * 100).toFixed(2) + '%' : '?';
  const lines = [
    '\n=== Teronk soak test summary ===',
    `soak_latency:    p(50)=${fmt(m.soak_latency?.values?.['p(50)'])}ms  p(95)=${fmt(m.soak_latency?.values?.['p(95)'])}ms  p(99)=${fmt(m.soak_latency?.values?.['p(99)'])}ms`,
    `soak_errors:     rate=${fmtRate(m.soak_errors?.values?.rate)}`,
    `http_req_failed: rate=${fmtRate(m.http_req_failed?.values?.rate)}`,
    `iterations: ${data.state?.testRunDurationMs ? (data.state.testRunDurationMs / 1000 / 60).toFixed(1) : '?'}min`,
    '',
    'Manual check: compare p(95) at minute 5 vs minute 25 in the JSON',
    'summary. If minute-25 p(95) > 1.5x minute-5 p(95), investigate a',
    'memory leak or connection-pool exhaustion.',
  ];
  return lines.join('\n') + '\n';
}
