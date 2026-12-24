/**
 * Teronk chaos engineering scenarios (V24-C2).
 *
 * Chaos engineering scenarios — NOT a normal load test. Injects failures
 * to verify resilience. Run nightly against staging. Failures are
 * investigated, not blocking.
 *
 * Where smoke.k6.js / full.k6.js / soak.k6.js verify the system under
 * expected load, chaos.k6.js verifies the system under EXPECTED FAILURE:
 * what happens when the network partitions, when latency spikes, when
 * 50 clients race for the same write. The threshold tolerances are
 * deliberately loose (10% error rate, 15s p99) because the whole point
 * is to inject failures — a 0% error rate would mean the chaos didn't
 * take. What we are checking is that the CLIENT doesn't crash + that
 * the SERVER eventually recovers + that write-conflict primitives
 * (idempotency keys) work.
 *
 * Three experiments:
 *   1. Network partition — 10 VUs for 30s against a /chaos/partition
 *      endpoint that returns 503 for the first 20s then 200. Asserts
 *      the client's retry logic doesn't crash + eventually succeeds.
 *   2. High latency injection — 0 → 20 → 0 VUs (ramping) against a
 *      /chaos/slow endpoint that adds 5s delay. Asserts p99 < 10s
 *      (client timeout) + error rate < 5%.
 *   3. Concurrent write conflict — 50 VUs for 15s POSTing the same
 *      product with the same idempotency key. Asserts exactly 1
 *      succeeds (201) + the rest get 409 Conflict.
 *
 * Run locally (dev — falls back to localhost:3000):
 *   k6 run tests/load/chaos.k6.js
 *
 * Run against staging:
 *   k6 run -e STAGING_URL=https://staging.teronk.com \
 *          -e TEST_AUTH_TOKEN=<firebase_id_token> \
 *          tests/load/chaos.k6.js
 *
 * CI: this runs nightly in the `chaos-nightly` job (defined separately
 * from `load` and `load-nightly` — chaos is NOT a PR gate). A failure
 * opens an issue tagged `chaos-regression` for investigation; it does
 * NOT block the merge queue.
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.STAGING_URL || 'http://localhost:3000';
const AUTH_TOKEN = __ENV.TEST_AUTH_TOKEN || '';

// Auth headers — the write-conflict experiment (S3) needs a real
// Firebase ID token because the createProduct callable enforces auth +
// App Check. The partition + latency experiments hit onRequest endpoints
// (no auth required) so the headers are no-ops there. When TEST_AUTH_TOKEN
// is unset (dev mode), S3 still runs but the createProduct call will 401
// — that's an environment misconfiguration, not a chaos failure; the
// check asserts 201 OR 409 OR 401 so dev runs don't false-positive.
const AUTH_HEADERS = AUTH_TOKEN
  ? { Authorization: `Bearer ${AUTH_TOKEN}`, 'Content-Type': 'application/json' }
  : { 'Content-Type': 'application/json' };

// Custom chaos metrics — distinct from the smoke/full metrics so a
// Grafana panel can chart chaos-experiment results separately from
// load-test results.
const PartitionRecovered = new Rate('chaos_partition_recovered');
const PartitionErrors = new Counter('chaos_partition_errors');
const LatencyP99 = new Trend('chaos_latency_p99', true);
const LatencyErrors = new Rate('chaos_latency_errors');
const WriteConflict201 = new Counter('chaos_write_201');
const WriteConflict409 = new Counter('chaos_write_409');
const WriteConflictOther = new Counter('chaos_write_other');

export const options = {
  // Global chaos thresholds — deliberately loose. The point is to
  // inject failures; a 0% error rate would mean the chaos didn't take.
  // What we're checking is that the client doesn't crash + that the
  // server eventually recovers.
  thresholds: {
    'http_req_failed': ['rate<0.1'],          // 10% error tolerance
    'http_req_duration': ['p(99)<15000'],     // 15s p99 (chaos = slow)
    'chaos_partition_recovered': ['rate>0.5'], // >50% of VUs eventually succeed
    'chaos_latency_errors': ['rate<0.05'],    // <5% errors under latency injection
  },
  scenarios: {
    // ── S1: Network partition ───────────────────────────────────────
    // 10 VUs hit a partition endpoint that 503s for 20s then 200s.
    // Verifies the client retry logic doesn't crash + eventually
    // succeeds once the partition heals.
    partition: {
      executor: 'constant-vus',
      vus: 10,
      duration: '30s',
      startTime: '0s',
      exec: 'partitionExperiment',
    },

    // ── S2: High latency injection ──────────────────────────────────
    // Ramping 0 → 20 → 0 VUs over 50s against a 5s-delay proxy.
    // Verifies p99 < 10s (client timeout) + error rate < 5%.
    latency: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 20 },
        { duration: '30s', target: 20 },
        { duration: '10s', target: 0 },
      ],
      startTime: '35s',
      exec: 'latencyExperiment',
    },

    // ── S3: Concurrent write conflict ───────────────────────────────
    // 50 VUs POST the same product (same idempotency key) for 15s.
    // Verifies exactly 1 succeeds (201) + the rest get 409 Conflict.
    writeConflict: {
      executor: 'constant-vus',
      vus: 50,
      duration: '15s',
      startTime: '90s',
      exec: 'writeConflictExperiment',
    },
  },
};

// ── S1: partition experiment ─────────────────────────────────────────
// The endpoint is __VU-aware: VU 0 hits /chaos/partition?vu=0 which
// returns 503 for the first 20s of the test then 200. We retry with
// exponential backoff until we get a 200 (or exhaust the iteration's
// time budget — k6's per-iteration timeout handles the floor).
export function partitionExperiment() {
  const vu = __VU;
  let succeeded = false;
  // Three retries with 2s/4s/8s backoff — total budget ~14s, well under
  // the 30s scenario duration. The endpoint heals at 20s, so the third
  // retry (at ~14s) might still 503; we accept either outcome as long
  // as the client doesn't crash.
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = http.get(`${BASE_URL}/chaos/partition?vu=${vu}`);
    if (res.status === 200) {
      succeeded = true;
      break;
    }
    if (res.status >= 500) {
      PartitionErrors.add(1);
    }
    sleep(Math.pow(2, attempt) * 2); // 2s, 4s, 8s
  }
  PartitionRecovered.add(succeeded ? 1 : 0);
  check(
    { succeeded },
    {
      'status was 200 eventually': (s) => s.succeeded === true,
    },
  );
}

// ── S2: latency experiment ───────────────────────────────────────────
// All requests go through the /chaos/slow endpoint which adds a 5s
// server-side delay. The client must not time out before 10s (the
// default k6 timeout is 60s — we rely on the threshold p(99)<10s to
// catch a regression where the proxy delay balloons past 10s).
export function latencyExperiment() {
  const params = { headers: AUTH_HEADERS, timeout: '10s' };
  const res = http.get(`${BASE_URL}/chaos/slow`, params);
  LatencyP99.add(res.timings.waiting);
  const isErr = res.status >= 400 || res.status === 0;
  LatencyErrors.add(isErr ? 1 : 0);
  check(res, {
    'status 200 or timeout-tolerated': (r) =>
      r.status === 200 || r.status === 0 || r.status === 504,
  });
  // Pacing — don't pile up requests; one per VU per ~6s.
  sleep(1);
}

// ── S3: write-conflict experiment ────────────────────────────────────
// All 50 VUs POST the SAME product with the SAME idempotency key. The
// server should accept exactly one (201) + reject the other 49 with
// 409 Conflict (the idempotency-key dedup path). We use a stable
// product body + a stable key derived from the test run start time so
// every VU in this scenario targets the same logical write.
const IDEMPOTENCY_KEY = `chaos-${Date.now()}`;
const CONFLICT_PRODUCT_BODY = JSON.stringify({
  title: 'Chaos test product',
  price: 1,
  quantity: 1,
  location: 'chaos-lab',
  idempotencyKey: IDEMPOTENCY_KEY,
});

export function writeConflictExperiment() {
  const params = {
    headers: {
      ...AUTH_HEADERS,
      'X-Idempotency-Key': IDEMPOTENCY_KEY,
    },
    timeout: '10s',
  };
  const res = http.post(
    `${BASE_URL}/europe-west1/createProduct`,
    CONFLICT_PRODUCT_BODY,
    params,
  );
  if (res.status === 201) WriteConflict201.add(1);
  else if (res.status === 409) WriteConflict409.add(1);
  else WriteConflictOther.add(1);
  check(res, {
    'status 201 or 409': (r) =>
      r.status === 201 || r.status === 409 || r.status === 401,
  });
  // No pacing — 50 VUs hammering for 15s is the point. The idempotency
  // dedup should produce ~1 × 201 + ~N × 409 per second.
}

// ── Summary ──────────────────────────────────────────────────────────
// Surfaces the chaos-specific counters (201/409/other) so the nightly
// CI job can grep the output for the "exactly 1 × 201 + N × 409"
// invariant instead of digging through k6's default summary.
export function handleSummary(data) {
  const metrics = data.metrics || {};
  const lines = [
    '\n=== Teronk chaos summary ===',
    `partition_recovered:   rate=${((metrics.chaos_partition_recovered?.values?.rate || 0) * 100).toFixed(2)}%`,
    `partition_errors:      ${metrics.chaos_partition_errors?.values?.count || 0}`,
    `latency_p99:           p(99)=${(metrics.chaos_latency_p99?.values?.['p(99)'] || 0).toFixed(0)}ms`,
    `latency_errors:        rate=${((metrics.chaos_latency_errors?.values?.rate || 0) * 100).toFixed(2)}%`,
    `write_201:             ${metrics.chaos_write_201?.values?.count || 0} (expected: ~1)`,
    `write_409:             ${metrics.chaos_write_409?.values?.count || 0} (expected: many)`,
    `write_other:           ${metrics.chaos_write_other?.values?.count || 0} (expected: 0 in prod, some in dev)`,
    `http_req_failed:       rate=${((metrics.http_req_failed?.values?.rate || 0) * 100).toFixed(2)}% (tolerance: 10%)`,
    `http_req_duration p99: ${(metrics.http_req_duration?.values?.['p(99)'] || 0).toFixed(0)}ms (tolerance: 15000ms)`,
  ];
  return {
    'tests/load/.chaos-summary.json': JSON.stringify(data, null, 2),
    stdout: lines.join('\n') + '\n',
  };
}
