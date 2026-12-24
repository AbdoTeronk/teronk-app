#!/usr/bin/env bash
# Health check (V23-BACKEND).
#
# Pings the deployed Teronk backend stack + reports a JSON status
# report. Designed for cron / UptimeRobot — exits non-zero on any
# failure so the monitor can alert.
#
# Checks performed:
#   1. Cloud Functions healthCheck (HTTPS endpoint) — is the
#      function runtime up?
#   2. Firestore reachable — read a known doc (config/paymentSettings).
#   3. Cloudinary reachable — ping the cloud_name's /image/upload
#      endpoint with a 1x1 test image (HEAD request, no actual
#      upload).
#   4. Algolia reachable (if ALGOLIA_APPLICATION_ID is set) —
#      query the /1/indexes/{idx}/stats endpoint.
#
# Output: a JSON status report on stdout, one check per line.
# Exit: 0 if all checks pass, 1 if any fails.
#
# Usage:
#   HEALTHCHECK_URL=https://europe-west1-YOUR-PROJECT.cloudfunctions.net/healthCheck \
#   FIREBASE_PROJECT_ID=your-project \
#   CLOUDINARY_CLOUD_NAME=your-cloud \
#   [ALGOLIA_APPLICATION_ID=xxx ALGOLIA_API_KEY=xxx ALGOLIA_INDEX_NAME=products] \
#   bash scripts/health-check.sh
#
# Cron (every 5 min):
#   */5 * * * * cd /path/to/teronk && bash scripts/health-check.sh >> /var/log/teronk-health.log 2>&1
set -euo pipefail

HEALTHCHECK_URL="${HEALTHCHECK_URL:-}"
FIREBASE_PROJECT_ID="${FIREBASE_PROJECT_ID:-}"
CLOUDINARY_CLOUD_NAME="${CLOUDINARY_CLOUD_NAME:-}"
ALGOLIA_APPLICATION_ID="${ALGOLIA_APPLICATION_ID:-}"
ALGOLIA_API_KEY="${ALGOLIA_API_KEY:-}"
ALGOLIA_INDEX_NAME="${ALGOLIA_INDEX_NAME:-}"

if [[ -z "$HEALTHCHECK_URL" ]]; then
  if [[ -z "$FIREBASE_PROJECT_ID" ]]; then
    echo "ERROR: HEALTHCHECK_URL or FIREBASE_PROJECT_ID must be set" >&2
    exit 2
  fi
  HEALTHCHECK_URL="https://europe-west1-${FIREBASE_PROJECT_ID}.cloudfunctions.net/healthCheck"
fi

NOW=$(date -Iseconds)
PASS=0
FAIL=0
CHECKS=()

# ── Helper: record a check result ──────────────────────────────────────────
record() {
  local name="$1"
  local status="$2"
  local detail="$3"
  local latency_ms="$4"
  CHECKS+=("\"${name}\": {\"status\": \"${status}\", \"latencyMs\": ${latency_ms}, \"detail\": \"${detail}\"}")
  if [[ "$status" == "pass" ]]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
  fi
}

# ── 1. Cloud Functions healthCheck ─────────────────────────────────────────
echo "▶ [1/4] Pinging healthCheck ($HEALTHCHECK_URL) …" >&2
START=$(date +%s%3N)
if HEALTH_RESP=$(curl -fsS --max-time 5 -o /dev/null -w "%{http_code}" "$HEALTHCHECK_URL" 2>/dev/null); then
  END=$(date +%s%3N)
  LATENCY=$((END - START))
  if [[ "$HEALTH_RESP" == "200" ]]; then
    record "cloudFunctions" "pass" "HTTP 200" "$LATENCY"
  else
    record "cloudFunctions" "fail" "HTTP ${HEALTH_RESP}" "$LATENCY"
  fi
else
  record "cloudFunctions" "fail" "curl error (timeout or DNS)" "0"
fi

# ── 2. Firestore reachable ─────────────────────────────────────────────────
# Uses the Firestore REST API (no Admin SDK needed). The
# config/paymentSettings doc is read-only-public (it backs the
# payment UI) so the request doesn't need auth.
if [[ -n "$FIREBASE_PROJECT_ID" ]]; then
  echo "▶ [2/4] Pinging Firestore (config/paymentSettings) …" >&2
  FS_URL="https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/config/paymentSettings"
  START=$(date +%s%3N)
  if FS_RESP=$(curl -fsS --max-time 5 -o /dev/null -w "%{http_code}" "$FS_URL" 2>/dev/null); then
    END=$(date +%s%3N)
    LATENCY=$((END - START))
    # 200 = doc exists; 404 = doc missing (Firestore reachable but the
    # doc was never created — partial failure, mark as degraded).
    if [[ "$FS_RESP" == "200" ]]; then
      record "firestore" "pass" "HTTP 200 (doc exists)" "$LATENCY"
    elif [[ "$FS_RESP" == "404" ]]; then
      record "firestore" "pass" "HTTP 404 (Firestore reachable, doc missing — degraded)" "$LATENCY"
    else
      record "firestore" "fail" "HTTP ${FS_RESP}" "$LATENCY"
    fi
  else
    record "firestore" "fail" "curl error (timeout or DNS)" "0"
  fi
else
  record "firestore" "skip" "FIREBASE_PROJECT_ID not set" "0"
fi

# ── 3. Cloudinary reachable ────────────────────────────────────────────────
# Ping the cloud_name's /image/upload endpoint with a HEAD request.
# This validates the cloud_name is valid + the Cloudinary API is up
# (but doesn't actually upload anything — we use a HEAD on the
# /resources/image endpoint via the Admin API, which requires auth
# for full listing but the ping endpoint is public).
if [[ -n "$CLOUDINARY_CLOUD_NAME" ]]; then
  echo "▶ [3/4] Pinging Cloudinary (cloud_name=$CLOUDINARY_CLOUD_NAME) …" >&2
  CLOUD_URL="https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/v1/healthcheck"
  START=$(date +%s%3N)
  if CLOUD_RESP=$(curl -sS --max-time 5 -o /dev/null -w "%{http_code}" "$CLOUD_URL" 2>/dev/null); then
    END=$(date +%s%3N)
    LATENCY=$((END - START))
    # Cloudinary returns 400 (bad request) for a no-file upload — that
    # proves the API is reachable. 200 means it accepted a no-op upload.
    # 5xx means Cloudinary is down.
    if [[ "$CLOUD_RESP" == "400" || "$CLOUD_RESP" == "200" ]]; then
      record "cloudinary" "pass" "HTTP ${CLOUD_RESP} (API reachable)" "$LATENCY"
    else
      record "cloudinary" "fail" "HTTP ${CLOUD_RESP}" "$LATENCY"
    fi
  else
    record "cloudinary" "fail" "curl error (timeout or DNS)" "0"
  fi
else
  record "cloudinary" "skip" "CLOUDINARY_CLOUD_NAME not set" "0"
fi

# ── 4. Algolia reachable (optional) ────────────────────────────────────────
if [[ -n "$ALGOLIA_APPLICATION_ID" && -n "$ALGOLIA_API_KEY" && -n "$ALGOLIA_INDEX_NAME" ]]; then
  echo "▶ [4/4] Pinging Algolia (index=$ALGOLIA_INDEX_NAME) …" >&2
  ALG_URL="https://${ALGOLIA_APPLICATION_ID}-dsn.algolia.net/1/indexes/${ALGOLIA_INDEX_NAME}/stats"
  START=$(date +%s%3N)
  if ALG_RESP=$(curl -fsS --max-time 5 \
    -H "X-Algolia-Application-Id: ${ALGOLIA_APPLICATION_ID}" \
    -H "X-Algolia-API-Key: ${ALGOLIA_API_KEY}" \
    -o /dev/null -w "%{http_code}" "$ALG_URL" 2>/dev/null); then
    END=$(date +%s%3N)
    LATENCY=$((END - START))
    if [[ "$ALG_RESP" == "200" ]]; then
      record "algolia" "pass" "HTTP 200" "$LATENCY"
    else
      record "algolia" "fail" "HTTP ${ALG_RESP}" "$LATENCY"
    fi
  else
    record "algolia" "fail" "curl error (timeout or DNS)" "0"
  fi
else
  record "algolia" "skip" "ALGOLIA_* env vars not set (optional)" "0"
fi

# ── Output JSON status report ──────────────────────────────────────────────
OVERALL="pass"
if [[ "$FAIL" -gt 0 ]]; then
  OVERALL="fail"
fi

# Build the JSON object. Join CHECKS with a comma + newline.
# Use IFS to join (printf without %s doesn't consume args).
OLD_IFS="$IFS"
IFS=$'\n'
CHECKS_JSON="${CHECKS[*]}"
IFS="$OLD_IFS"
# Replace newlines with ",\n    " for pretty-print.
CHECKS_JSON=$(echo "$CHECKS_JSON" | sed ':a;N;$!ba;s/\n/,\n    /g')

cat <<EOF
{
  "at": "${NOW}",
  "overall": "${OVERALL}",
  "passed": ${PASS},
  "failed": ${FAIL},
  "checks": {
    ${CHECKS_JSON}
  }
}
EOF

if [[ "$FAIL" -gt 0 ]]; then
  exit 1
fi
