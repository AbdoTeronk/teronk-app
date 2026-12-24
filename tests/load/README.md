# Teronk load tests (V22 Phase 8)

This directory holds the k6 load tests for the Teronk marketplace. Four
scenarios cover the full lifecycle: PR-gate smoke, full pre-prod, viral-
product spike, and nightly soak.

## Files

| File             | When                       | Duration | VUs          | Thresholds                                  |
|------------------|----------------------------|----------|--------------|---------------------------------------------|
| `smoke.k6.js`    | every PR (CI `load` job)   | ~70s     | 0→20→0       | p(95)<2s, errors<1%                         |
| `full.k6.js`     | pre-prod / manual          | ~17min   | 0→50→0       | p(95)<1.5s, p(99)<3s, errors<0.5%, RPS>20   |
| `spike.k6.js`    | pre-prod / manual          | ~50s     | 0→200→0      | p(95)<5s, errors<5%                         |
| `soak.k6.js`     | nightly CI (`load-nightly`) | 30min    | 20 steady    | p(95)<2s, errors<1%, no increasing trend    |

## Running locally

```bash
# Smoke (against local dev server)
npm run dev &
k6 run tests/load/smoke.k6.js

# Full (against staging — requires BASE_URL + optional TEST_AUTH_TOKEN)
k6 run -e BASE_URL=https://staging.teronk.com tests/load/full.k6.js
k6 run -e BASE_URL=https://staging.teronk.com \
       -e TEST_AUTH_TOKEN=<firebase_id_token> \
       tests/load/full.k6.js

# Spike (against staging)
k6 run -e BASE_URL=https://staging.teronk.com tests/load/spike.k6.js

# Soak (against staging — takes 30min)
k6 run -e BASE_URL=https://staging.teronk.com tests/load/soak.k6.js

# Smoke with the "full" scenario (longer ramp, same endpoints)
k6 run -e SCENARIO=full tests/load/smoke.k6.js
```

## CI integration

The `.github/workflows/ci.yml` `load` job runs `smoke.k6.js` on every
PR (blocks merge if p(95) > 2s or error rate > 1%). The
`load-nightly` job (defined in the same file, scheduled at
`0 2 * * *`) runs `soak.k6.js` against staging every night.

## Per-endpoint breakdown

`smoke.k6.js` tags each request with `{endpoint: 'home'|'product'|
'health'}`. `full.k6.js` adds a `'search'` and `'create'` tag. The k6
summary surfaces per-endpoint p(95) / p(99) / error rate so a regression
on ONE endpoint is visible without digging through aggregate numbers.

## Interpreting results

### Smoke (PR gate)
- **p(95) > 2s**: the SSR Cloud Function or the SPA shell regressed.
  Check the build size (shell bloat inflates LCP) + the productPage
  function logs.
- **error rate > 1%**: a request is failing. Check the function logs
  for the failing endpoint.

### Full (pre-prod)
- **p(99) > 3s**: tail latency is too high. Look at Cloud Functions
  cold-start metrics — p(99) is dominated by cold starts.
- **RPS < 20 sustained**: the test pacing is wrong (sleep too long), OR
  the Firebase quota is throttling. Check the Firestore read quota in
  the Firebase Console.
- **create_errors > 0**: the createProduct callable is failing. With
  TEST_AUTH_TOKEN unset, the create group is a no-op; with it set,
  the 11th call per hour returns 429 (rate limit) — that's expected,
  not an error.

### Spike (viral product)
- **error rate > 5% during spike**: cold-start capacity is insufficient.
  Bump `maxInstances` on the productPage function in `firebase.json` (it
  currently has no maxInstances cap — Firebase applies a project-wide
  default of 1000).
- **p(95) > 5s for > 60s after spike ends**: stuck queue. Check
  Firestore write contention on hot documents (view_shards, commentCount
  on the viral product).

### Soak (nightly)
- **p(95) at minute 25 > 1.5x p(95) at minute 5**: memory leak or
  connection-pool exhaustion. Review the `.soak-summary.json` (the k6
  output is per-minute; check the trend). Common causes:
  - Cloud Functions instance holding references to stale Firestore
    listeners (shouldn't happen with the V22 split — each callable
    closes its db connection at end of invocation — but verify).
  - Firebase Admin SDK Auth connection pool leaking (the
    `requireAdminRole` auth.getUser call opens a new connection per
    call; the SDK pools internally, but a misconfigured pool cap can
    leak).
- **error rate > 1%**: usually a quota throttle after sustained load.
  Check the Firestore read quota in the Firebase Console.

## Custom metrics

Each test defines custom Trend / Rate metrics so the k6 summary +
Grafana panels surface them clearly. The metric names are stable across
runs so a Grafana dashboard can chart them over time:

- `product_page_p95` — SSR product detail latency.
- `spa_shell_p95` — SPA shell latency (cold start).
- `health_check_p95` — healthCheck endpoint latency (V22 Phase 8).
- `home_latency`, `product_latency`, `search_latency`, `create_latency`
  — per-endpoint latency in full.k6.js.
- `home_errors`, `product_errors`, `search_errors`, `create_errors`
  — per-endpoint error rate in full.k6.js.
- `spike_latency`, `spike_errors` — aggregate metrics in spike.k6.js.
- `soak_latency`, `soak_errors` — aggregate metrics in soak.k6.js.

## Adding a new endpoint

1. Add a new `Trend` + `Rate` metric pair at the top of the test file.
2. Add a new `group('endpoint', () => { ... })` block in the default
   function.
3. Add the new metric to the `thresholds` object.
4. Add the new metric to the `textSummary` function so it surfaces in
   the k6 stdout.
5. Update the per-endpoint breakdown table in this README.

## Gotchas

- **`TEST_AUTH_TOKEN`**: the full.k6.js create-product group requires a
  real Firebase ID token. Mint one with `firebase auth:login` + the
  Firebase Admin SDK, or grab one from the browser devtools
  (Application → IndexedDB → firebaseLocalStorageDb → firebaseLocalStorage
  → value.stsTokenManager.accessToken). The token expires in 1h —
  refresh before re-running.
- **Cloud Functions cold start**: the first request after a deploy
  takes 5-10s (Node.js module loading). The smoke test's 20s ramp
  absorbs this; the spike test's 10s ramp does NOT (the first 200 VUs
  all hit cold starts). Don't be surprised by p(99) > 10s on the first
  spike run after a deploy.
- **Firestore emulator**: the smoke test runs against the Vite dev
  server, which uses mock data. The product detail SSR function will
  return 404 for `prod-1`..`prod-5` because those IDs don't exist in
  the emulator — the `product page returns 200` check will fail. This
  is expected in dev; the check passes against staging where real
  product IDs exist.

## Chaos Engineering

`chaos.k6.js` (added V24-C2) is NOT a normal load test — it injects
failures to verify the platform's resilience under EXPECTED FAILURE
(network partitions, latency spikes, write races). Run it nightly
against staging; do NOT run it on PRs (the chaos-injected failures
would block the merge queue).

### The 3 experiments

| # | Scenario               | Executor      | VUs     | Duration | What it verifies                                          |
|---|------------------------|---------------|---------|----------|-----------------------------------------------------------|
| 1 | Network partition      | constant-vus  | 10      | 30s      | Client retry logic doesn't crash + eventually succeeds    |
| 2 | High latency injection | ramping-vus   | 0→20→0  | 50s      | p99 < 10s (client timeout) + error rate < 5%              |
| 3 | Concurrent write race  | constant-vus  | 50      | 15s      | Idempotency-key dedup: exactly 1 × 201 + N × 409 Conflict |

- **S1 (partition)**: 10 VUs hit `/chaos/partition?vu=__VU` which
  returns 503 for the first 20s then 200. Each VU retries 3× with
  exponential backoff (2s/4s/8s). The check `status was 200 eventually`
  asserts the client's retry path didn't crash + the recovery succeeded
  once the partition healed.
- **S2 (latency)**: a ramping 0 → 20 → 0 VU profile hits `/chaos/slow`
  which adds a 5s server-side delay. The threshold `p(99) < 10s` is the
  client-timeout boundary; exceeding it means the latency-injection
  proxy is ballooning past 10s, which would mask real regressions.
- **S3 (write conflict)**: 50 VUs simultaneously POST the same product
  (same body, same `X-Idempotency-Key`) to `/europe-west1/createProduct`.
  The server should accept exactly ONE (201) + reject the rest with
  409 Conflict (the idempotency-key dedup path). The counters
  `chaos_write_201` / `chaos_write_409` / `chaos_write_other` surface
  this invariant in the summary so the nightly job can grep for it.

### When to run

- **Nightly against staging** — the `chaos-nightly` CI job (separate
  from `load` and `load-nightly`). Scheduled at `0 3 * * *` (1h after
  the soak test finishes so the two don't compete for staging quota).
- **NOT on PRs** — chaos is supposed to break things; an intermittent
  5% error rate under latency injection is expected, not a regression.
- **Manual before a major deploy** — run it once against staging
  pre-deploy to baseline the new code's resilience vs the previous
  release.

### How to interpret results

- **10% error tolerance is intentional.** The `http_req_failed
  ['rate<0.1']` threshold is loose because chaos injects failures; a
  0% error rate would mean the chaos didn't take. What we are checking
  is that the CLIENT doesn't crash + that the SERVER eventually
  recovers.
- **15s p99 tolerance** — same logic. Latency-injection pushes p99
  past the normal 2s SLO; we set the tolerance at 15s so the test
  doesn't false-positive on the injected delay but still catches a
  regression where the proxy delay balloons past 10s.
- **S3 invariant (1 × 201 + N × 409)** — if `chaos_write_other > 0`
  in production (with `TEST_AUTH_TOKEN` set), the idempotency-key
  dedup is leaking: two writes with the same key are both succeeding
  (or both 500ing). Investigate `createProduct`'s idempotency
  transaction.
- **In dev (no `TEST_AUTH_TOKEN`)**, S3 will produce `chaos_write_other`
  counts because createProduct 401s. The check asserts `201 OR 409 OR
  401` so dev runs don't false-positive; the counters are still
  surfaced for visibility.

### Relationship to docs/DISASTER_RECOVERY.md

The DR runbook's incident-response playbook references the chaos
experiments by name (S1/S2/S3) — when an SLO alert fires, the on-call
engineer can re-run the matching chaos experiment to reproduce the
failure mode in isolation. The DR runbook's "Monitoring & Alerting"
section maps each SLO to its chaos counterpart:

| SLO                          | Chaos experiment that exercises it |
|------------------------------|------------------------------------|
| SLO 1 Availability            | S1 Network partition               |
| SLO 2 Latency p95             | S2 High latency injection          |
| SLO 3 Error rate              | S1 + S2 (both inflate error rate)  |
| SLO 6 Push delivery           | (none — FCM partition is covered by the DR runbook's vendor-status check) |

The chaos dashboard (Grafana panel keyed on `chaos_*` metrics) is the
real-time view; the DR runbook is the response playbook. They are
designed to be used together — see `dashboards/README.md` for the SLO
dashboard + `docs/DISASTER_RECOVERY.md` for the response steps.
