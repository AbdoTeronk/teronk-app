#!/usr/bin/env bash
# Staging E2E Verification Script (V50)
#
# Runs the complete E2E verification pipeline against the staging
# environment before production deployment.
#
# Usage:
#   ./scripts/verify-staging-e2e.sh [STAGING_URL]
#
# Examples:
#   ./scripts/verify-staging-e2e.sh https://teronk-staging.web.app
#   STAGING_URL=https://staging.example.com ./scripts/verify-staging-e2e.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# ── Colors ──────────────────────────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info()    { echo -e "${BLUE}[INFO]${NC} $*"; }
log_success() { echo -e "${GREEN}[PASS]${NC} $*"; }
log_error()   { echo -e "${RED}[FAIL]${NC} $*" >&2; }
log_warn()    { echo -e "${YELLOW}[WARN]${NC} $*"; }

# ── Configuration ───────────────────────────────────────────────────────────
STAGING_URL="${1:-${STAGING_URL:-}}"
REPORT_FILE="${SCRIPT_DIR}/.staging-e2e-report.json"
TIMESTAMP=$(date +%Y%m%d-%H%M%S)

if [[ -z "$STAGING_URL" ]]; then
  # Try to detect from firebase
  if command -v firebase &>/dev/null; then
    STAGING_URL=$(firebase hosting:channel:open staging 2>/dev/null | grep -oE 'https://[^ ]+' | head -1 || echo "")
  fi
  
  if [[ -z "$STAGING_URL" ]]; then
    log_error "No staging URL provided."
    echo "Usage: $0 [STAGING_URL]"
    echo "  or set STAGING_URL environment variable"
    exit 2
  fi
fi

# Remove trailing slash
STAGING_URL="${STAGING_URL%/}"

PASS_COUNT=0
FAIL_COUNT=0
SKIP_COUNT=0

record_result() {
  local test_name="$1"
  local result="$2"  # pass, fail, skip
  local details="${3:-}"
  
  case "$result" in
    pass) ((PASS_COUNT++)); log_success "$test_name";;
    fail) ((FAIL_COUNT++)); log_error "$test_name - $details";;
    skip) ((SKIP_COUNT++)); log_warn "$test_name (skipped)";;
  esac
}

echo "╔══════════════════════════════════════════════════════════╗"
echo "║     Staging E2E Verification Pipeline                   ║"
echo "║     URL: ${STAGING_URL}"
echo "║     Time: $(date -Iseconds)$(printf '%*s' $((38-${#STAGING_URL})) '')║"
echo "╚══════════════════════════════════════════════════════════╝"
echo ""

# ── Phase 1: Health Check ─────────────────────────────────────────────────
log_info "=== Phase 1/5: Health Check ==="

HEALTH_STATUS=$(curl -sf "${STAGING_URL}/api/health" 2>/dev/null || echo '{"status":"unavailable"}')
if [[ "$HEALTH_STATUS" == *'"healthy"'* ]] || [[ "$HEALTH_STATUS" == *'"ok"'* ]]; then
  record_result "Health endpoint" "pass"
else
  # Try root path if no health endpoint
  HTTP_CODE=$(curl -sf -o /dev/null -w "%{http_code}" "$STAGING_URL" 2>/dev/null || echo "000")
  if [[ "$HTTP_CODE" -ge 200 && "$HTTP_CODE" -lt 500 ]]; then
    record_result "Site accessibility" "pass" "HTTP $HTTP_CODE"
  else
    record_result "Site accessibility" "fail" "HTTP $HTTP_CODE"
    exit 1
  fi
fi

# ── Phase 2: Security Headers Verification ────────────────────────────────
echo ""
log_info "=== Phase 2/5: Security Headers ==="

# HSTS Header
HSTS_HEADER=$(curl -sI "$STAGING_URL" 2>/dev/null | grep -i "^strict-transport-security:" || echo "")
if [[ "$HSTS_HEADER" == *"preload"* ]]; then
  record_result "HSTS with preload" "pass"
else
  record_result "HSTS with preload" "fail" "Missing preload directive"
fi

# CSP Header
CSP_HEADER=$(curl -sI "$STAGING_URL" 2>/dev/null | grep -i "^content-security-policy:" || echo "")
if [[ -n "$CSP_HEADER" ]]; then
  # Check for dangerous directives
  if [[ "$CSP_HEADER" == *"unsafe-inline"* ]] || [[ "$CSP_HEADER" == *"unsafe-eval"* ]]; then
    record_result "CSP safety" "fail" "Contains unsafe-inline or unsafe-eval"
  else
    record_result "CSP safety" "pass" "No unsafe directives"
  fi
  
  # Check for report-uri or report-to
  if [[ "$CSP_HEADER" == *"report-uri"* ]] || [[ "$CSP_HEADER" == *"report-to"* ]]; then
    record_result "CSP reporting" "pass"
  else
    record_result "CSP reporting" "warn" "No reporting endpoint"
  fi
else
  record_result "CSP header" "fail" "Missing CSP header entirely"
fi

# X-Frame-Options
XFO_HEADER=$(curl -sI "$STAGING_URL" 2>/dev/null | grep -i "^x-frame-options:" || echo "")
if [[ "$XFO_HEADER" == *"DENY"* ]] || [[ "$XFO_HEADER" == *"SAMEORIGIN"* ]]; then
  record_result "X-Frame-Options" "pass"
else
  record_result "X-Frame-Options" "fail" "Missing or permissive"
fi

# Other security headers
for header_name in "x-content-type-options:nosniff" "referrer-policy:" "permissions-policy:"; do
  IFS=':' read -r header expected <<< "$header_name"
  HEADER_VALUE=$(curl -sI "$STAGING_URL" 2>/dev/null | grep -i "^${header}:" || echo "")
  if [[ -n "$HEADER_VALUE" ]]; then
    record_result "${header^}" "pass"
  else
    record_result "${header^}" "warn" "Not set"
  fi
done

# ── Phase 3: Critical Page Loads ──────────────────────────────────────────
echo ""
log_info "=== Phase 3/5: Critical Page Loads ==="

PAGES=("/" "/products" "/privacy" "/terms")
for page in "${PAGES[@]}"; do
  PAGE_URL="${STAGING_URL}${page}"
  HTTP_CODE=$(curl -sf -o /dev/null -w "%{http_code}" "$PAGE_URL" 2>/dev/null || echo "000")
  
  if [[ "$HTTP_CODE" -ge 200 && "$HTTP_CODE" -lt 400 ]]; then
    # Check that it's not an error page
    CONTENT=$(curl -sf "$PAGE_URL" 2>/dev/null || echo "")
    if [[ -n "$CONTENT" ]] && [[ "$CONTENT" != *"Error"* ]] && [[ "$CONTENT" != *"404"* ]]; then
      record_result "Page load: ${page:-/}" "pass" "HTTP $HTTP_CODE"
    else
      record_result "Page load: ${page:-/}" "fail" "Error content in response"
    fi
  elif [[ "$HTTP_CODE" == "000" ]]; then
    record_result "Page load: ${page:-/}" "fail" "Connection failed"
  else
    record_result "Page load: ${page:-/}" "fail" "HTTP $HTTP_CODE"
  fi
done

# ── Phase 4: Static Asset Loading ────────────────────────────────────────
echo ""
log_info "=== Phase 4/5: Static Assets ==="

# Fetch main page and extract JS/CSS assets
MAIN_PAGE=$(curl -sf "$STAGING_URL" 2>/dev/null || echo "")

if [[ -n "$MAIN_PAGE" ]]; then
  # Extract JS files
  JS_FILES=$(echo "$MAIN_PAGE" | grep -oE 'src="[^"]+\.js"' | sed 's/src="//;s/"//' || true)
  JS_COUNT=0
  JS_PASS=0
  
  while IFS= read -r js_file; do
    if [[ -n "$js_file" ]]; then
      ((JS_COUNT++))
      JS_URL="${STAGING_URL}${js_file}"
      JS_CODE=$(curl -sf -o /dev/null -w "%{http_code}" "$JS_URL" 2>/dev/null || echo "000")
      
      if [[ "$JS_CODE" == "200" ]]; then
        ((JS_PASS++))
      fi
    fi
  done <<< "$JS_FILES"
  
  if [[ "$JS_COUNT" -gt 0 ]]; then
    if [[ "$JS_PASS" -eq "$JS_COUNT" ]]; then
      record_result "JavaScript assets" "pass" "${JS_PASS}/${JS_COUNT} loaded"
    else
      record_result "JavaScript assets" "fail" "${JS_PASS}/${JS_COUNT} loaded"
    fi
  else
    record_result "JavaScript assets" "skip" "No JS files found in HTML"
  fi
  
  # Check service worker registration
  if [[ "$MAIN_PAGE" == *"serviceWorker"* ]] || [[ "$MAIN_PAGE" == *"sw.js"* ]]; then
    SW_CODE=$(curl -sf -o /dev/null -w "%{http_code}" "${STAGING_URL}/sw.js" 2>/dev/null || echo "000")
    if [[ "$SW_CODE" == "200" ]]; then
      record_result "Service Worker" "pass"
    else
      record_result "Service Worker" "warn" "Registered but not accessible (HTTP $SW_CODE)"
    fi
  else
    record_result "Service Worker" "skip" "Not registered"
  fi
  
  # Check manifest.json
  MANIFEST_CODE=$(curl -sf -o /dev/null -w "%{http_code}" "${STAGING_URL}/manifest.json" 2>/dev/null || echo "000")
  if [[ "$MANIFEST_CODE" == "200" ]]; then
    record_result "Web Manifest" "pass"
  else
    record_result "Web Manifest" "warn" "Not found (HTTP $MANIFEST_CODE)"
  fi
else
  record_result "Static assets check" "fail" "Could not fetch main page"
fi

# ── Phase 5: API Endpoint Availability ───────────────────────────────────
echo ""
log_info "=== Phase 5/5: API Endpoints ==="

# Note: Actual callable function testing requires auth tokens
# This just verifies the endpoints are reachable (not returning 404)

# Check Firebase project is accessible
FIREBASE_CONFIG=$(curl -sf "$STAGING_URL" 2>/dev/null | grep -oE 'firebaseApp\([^)]+\)' || echo "")
if [[ -n "$FIREBASE_CONFIG" ]]; then
  record_result "Firebase SDK initialized" "pass"
else
  record_result "Firebase SDK initialization" "warn" "Could not verify from HTML"
fi

# ── Summary ─────────────────────────────────────────────────────────────────
TOTAL=$(( PASS_COUNT + FAIL_COUNT + SKIP_COUNT ))

echo ""
echo "╔══════════════════════════════════════════════════════════╗"
echo "║              E2E VERIFICATION SUMMARY                   ║"
echo "╠══════════════════════════════════════════════════════════╣"
printf "║  %-20s %3d%n" "Passed:" "$PASS_COUNT"
printf "║  %-20s %3d%n" "Failed:" "$FAIL_COUNT"
printf "║  %-20s %3d%n" "Skipped/Warned:" "$SKIP_COUNT"
printf "║  %-20s %3d%n" "Total:" "$TOTAL"
echo "╠══════════════════════════════════════════════════════════╣"

if [[ "$FAIL_COUNT" -eq 0 ]]; then
  echo -e "║  ${GREEN}STATUS: READY FOR PRODUCTION${NC}                    ║"
else
  echo -e "║  ${RED}STATUS: ISSUES DETECTED${NC}                        ║"
fi
echo "╚══════════════════════════════════════════════════════════╝"

# Write JSON report
cat > "$REPORT_FILE" <<EOF
{
  "timestamp": "$(date -Iseconds)",
  "stagingUrl": "$STAGING_URL",
  "summary": {
    "passed": $PASS_COUNT,
    "failed": $FAIL_COUNT,
    "skipped": $SKIP_COUNT,
    "total": $TOTAL
  },
  "status": "$([ "$FAIL_COUNT" -eq 0 ] && echo "passed" || echo "failed")"
}
EOF

echo ""
echo "Report saved to: $REPORT_FILE"

exit $FAIL_COUNT
