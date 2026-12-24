// ============================================================
//  scripts/health-probe.mjs — Uptime probe for the healthCheck callable
// ============================================================
//
//  Replaces the previous inline `curl ... europe-west1-YOUR-PROJECT
//  .cloudfunctions.net/healthCheck` line in package.json. The hardcoded
//  `YOUR-PROJECT` placeholder was a P0 ship-blocker flagged in the
//  v38 audit (a manual edit was required before deploying). This script
//  resolves the project id from the environment so `npm run health:probe`
//  works out-of-the-box in any environment.
//
//  Resolution order (first non-empty wins):
//    1. $HEALTH_PROBE_URL  — full URL override (e.g. for staging-vs-prod
//                            without changing project config)
//    2. $STAGING_FIREBASE_PROJECT_ID or $VITE_FIREBASE_PROJECT_ID
//       ( whichever is set ) → builds the europe-west1 default URL
//    3. fails with a clear error message + exit code 1
//
//  Exit codes:
//    0  — healthCheck returned 2xx
//    1  — config missing (no env var set)
//    2  — network failure / non-2xx response
//
//  Usage:
//    HEALTH_PROBE_URL=https://... npm run health:probe
//    STAGING_FIREBASE_PROJECT_ID=my-proj npm run health:probe
//    VITE_FIREBASE_PROJECT_ID=my-proj   npm run health:probe
// ============================================================

import { spawnSync } from 'node:child_process';

const REGION = process.env.HEALTH_PROBE_REGION || 'europe-west1';
const FN_NAME = process.env.HEALTH_PROBE_FN_NAME || 'healthCheck';

let url = process.env.HEALTH_PROBE_URL;
if (!url) {
  const projectId =
    process.env.STAGING_FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    process.env.GCLOUD_PROJECT;
  if (!projectId) {
    console.error(
      '[health:probe] No target configured. Set one of:\n' +
        '  HEALTH_PROBE_URL              (full URL override)\n' +
        '  STAGING_FIREBASE_PROJECT_ID   (project id → builds the URL)\n' +
        '  VITE_FIREBASE_PROJECT_ID      (project id → builds the URL)\n' +
        '  GCLOUD_PROJECT                (gcloud default project)',
    );
    process.exit(1);
  }
  url = `https://${REGION}-${projectId}.cloudfunctions.net/${FN_NAME}`;
}

console.log(`[health:probe] GET ${url}`);

// Use curl if available (matches the previous behaviour); fall back to
// node's fetch on systems where curl isn't installed.
const result = spawnSync('curl', ['-fsS', '--max-time', '10', url], {
  stdio: 'inherit',
});

if (result.error) {
  // curl isn't installed — fall back to fetch.
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      console.error(`[health:probe] HTTP ${res.status} ${res.statusText}`);
      process.exit(2);
    }
    const body = await res.text();
    console.log(body || '[health:probe] OK (empty body)');
    process.exit(0);
  } catch (err) {
    console.error('[health:probe] request failed:', err.message);
    process.exit(2);
  }
}

process.exit(result.status === 0 ? 0 : 2);
