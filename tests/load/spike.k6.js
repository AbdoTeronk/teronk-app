/**
 * k6 spike test for Teronk (V22 Phase 8).
 *
 * Simulates a viral-product traffic spike: 0 → 200 VUs in 10 seconds,
 * hold 30 seconds, drop to 0. Verifies the system doesn't crash under
 * sudden traffic spikes (viral product, marketing push, etc.).
 *
 * Thresholds:
 *   - error rate < 5% during spike (more lenient than the steady-state
 *     < 0.5% threshold — a spike is allowed to trip a few cold-start
 *     timeouts).
 *   - p(95) < 5s during spike (cold-start + queueing expected).
 *
 * Run locally:
 *   k6 run tests/load/spike.k6.js
 *
 * Run against staging:
 *   k6 run -e BASE_URL=https://staging.teronk.com tests/load/spike.k6.js
 *
 * Interpretation: a spike test that fails the error-rate threshold but
 * recovers within 30s of the spike ending is OK (cold-start capacity
 * is elastic). A spike test that fails the latency threshold for > 60s
 * after the spike ends indicates a stuck queue (Cloud Functions
 * instance cap, Firestore write contention) — investigate.
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';

const spikeLatency = new Trend('spike_latency', true);
const spikeErrors = new Rate('spike_errors');

const PRODUCT_IDS = ['prod-1', 'prod-2', 'prod-3', 'prod-4', 'prod-5'];

export const options = {
  stages: [
    { duration: '10s', target: 200 },  // spike up
    { duration: '30s', target: 200 },  // hold
    { duration: '10s', target: 0 },    // drop
  ],
  thresholds: {
    'spike_latency':   ['p(95)<5000'],
    'spike_errors':    ['rate<0.05'],
    'http_req_failed': ['rate<0.05'],
  },
  tags: { test: 'spike' },
};

export default function () {
  // Mixed workload: 50% home, 50% product detail. The product detail
  // is the SEO/crawler path — a spike on a viral product hits this
  // path hardest.
  const isProduct = Math.random() < 0.5;
  const url = isProduct
    ? `${BASE_URL}/products/${PRODUCT_IDS[Math.floor(Math.random() * PRODUCT_IDS.length)]}`
    : `${BASE_URL}/`;

  const r = http.get(url, { tags: { endpoint: isProduct ? 'product' : 'home' } });
  spikeLatency.add(r.timings.waiting);
  spikeErrors.add(r.status >= 500 ? 1 : 0);  // only 5xx counts as error in spike

  check(r, {
    'response received': (x) => x.status > 0,
  });

  // Short sleep — a spike is characterized by HIGH request rate, not
  // pacing. 0.1s sleep gives ~2000 RPS at 200 VUs.
  sleep(0.1);
}

export function handleSummary(data) {
  return {
    'tests/load/.spike-summary.json': JSON.stringify(data, null, 2),
    stdout: textSummary(data),
  };
}

function textSummary(data) {
  const m = data.metrics || {};
  const fmt = (n) => typeof n === 'number' ? n.toFixed(0) : '?';
  const fmtRate = (n) => typeof n === 'number' ? (n * 100).toFixed(2) + '%' : '?';
  const lines = [
    '\n=== Teronk spike test summary ===',
    `spike_latency:  p(95)=${fmt(m.spike_latency?.values?.['p(95)'])}ms  p(99)=${fmt(m.spike_latency?.values?.['p(99)'])}ms`,
    `spike_errors:   rate=${fmtRate(m.spike_errors?.values?.rate)}`,
    `http_req_failed: rate=${fmtRate(m.http_req_failed?.values?.rate)}`,
    `iterations: ${data.state?.testRunDurationMs ? (data.state.testRunDurationMs / 1000).toFixed(1) : '?'}s`,
  ];
  return lines.join('\n') + '\n';
}
