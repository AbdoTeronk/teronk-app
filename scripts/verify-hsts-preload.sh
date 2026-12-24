#!/usr/bin/env bash
# HSTS Preload Verification Script (V50)
#
# Verifies that the domain meets all requirements for HSTS preload submission.
# Run this before submitting to https://hstspreload.org/
#
# Usage:
#   ./scripts/verify-hsts-preload.sh [DOMAIN]
#
# Examples:
#   ./scripts/verify-hsts-preload.sh teronk.com
#   ./scripts/verify-hsts-preload.sh staging-teronk.web.app
set -euo pipefail

# ── Configuration ───────────────────────────────────────────────────────────
DOMAIN="${1:-}"
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

if [[ -z "$DOMAIN" ]]; then
  # Try to extract from firebase.json or .firebaserc
  if [[ -f ".firebaserc" ]]; then
    DOMAIN=$(grep -oP '"default":\s*"\K[^"]+' .firebaserc 2>/dev/null || echo "")
    if [[ -n "$DOMAIN" ]] && [[ "$DOMAIN" != *"."* ]]; then
      DOMAIN="${DOMAIN}.web.app"
    fi
  fi
  
  if [[ -z "$DOMAIN" ]]; then
    echo "Usage: $0 [DOMAIN]"
    echo ""
    echo "Example: $0 teronk.com"
    exit 1
  fi
fi

PASS=0
FAIL=0
WARN=0

pass() { echo -e "${GREEN}✅ PASS${NC}: $1"; ((PASS++)); }
fail() { echo -e "${RED}❌ FAIL${NC}: $1"; ((FAIL++)); }
warn() { echo -e "${YELLOW}⚠️  WARN${NC}: $1"; ((WARN++)); }
info() { echo -e "${BLUE}ℹ️  INFO${NC}: $1"; }

echo "╔══════════════════════════════════════════════════════════╗"
echo "║        HSTS Preload Verification Report                  ║"
echo "║        Domain: ${DOMAIN}$(printf '%*s' $((42-${#DOMAIN})) '')║"
echo "╚══════════════════════════════════════════════════════════╝"
echo ""
echo "Timestamp: $(date -Iseconds)"
echo ""

# ── Test 1: HTTPS Availability ──────────────────────────────────────────────
info "Test 1: HTTPS availability"

HTTP_CODE=$(curl -sI -o /dev/null -w "%{http_code}" --max-time 10 "https://$DOMAIN" 2>/dev/null || echo "000")

if [[ "$HTTP_CODE" == "000" ]]; then
  fail "Domain not reachable via HTTPS (code: $HTTP_CODE)"
elif [[ "$HTTP_CODE" -ge 200 && "$HTTP_CODE" -lt 400 ]]; then
  pass "HTTPS available (HTTP $HTTP_CODE)"
else
  warn "HTTPS returned HTTP $HTTP_CODE (may be redirect)"
fi

# ── Test 2: HTTP → HTTPS Redirect ───────────────────────────────────────────
echo ""
info "Test 2: HTTP to HTTPS redirect"

REDIRECT_CODE=$(curl -sI -o /dev/null -w "%{http_code}" --max-time 10 "http://$DOMAIN" 2>/dev/null || echo "000")
REDIRECT_LOCATION=$(curl -sI --max-time 10 "http://$DOMAIN" 2>/dev/null | grep -i "^location:" || echo "")

if [[ "$REDIRECT_CODE" == "301" || "$REDIRECT_CODE" == "302" || "$REDIRECT_CODE" == "307" || "$REDIRECT_CODE" == "308" ]]; then
  pass "HTTP redirects to HTTPS ($REDIRECT_CODE)"
  if [[ "$REDIRECT_LOCATION" == *"https"* ]]; then
    pass "Redirect target is HTTPS"
  else
    warn "Redirect location doesn't look like HTTPS: $REDIRECT_LOCATION"
  fi
else
  # Firebase Hosting handles this at edge, so we might get a connection refused
  # which is actually OK (means no HTTP listener)
  warn "HTTP response: $REDIRECT_CODE (Firebase may handle at edge)"
fi

# ── Test 3: HSTS Header Presence ────────────────────────────────────────────
echo ""
info "Test 3: HSTS header presence and format"

HSTS_HEADER=$(curl -sI --max-time 10 "https://$DOMAIN" 2>/dev/null | grep -i "^strict-transport-security:" || echo "")

if [[ -z "$HSTS_HEADER" ]]; then
  fail "No HSTS header found!"
else
  # Extract value (case-insensitive)
  HSTS_VALUE=$(echo "$HSTS_HEADER" | sed 's/.*:\s*//' | tr -d '\r\n')
  
  info "Header value: $HSTS_VALUE"
  
  # Check for required components
  if [[ "$HSTS_VALUE" == *"preload"* ]]; then
    pass "Contains 'preload' directive"
  else
    fail "Missing 'preload' directive (required for preload list)"
  fi
  
  if [[ "$HSTS_VALUE" == *"includeSubDomains"* ]]; then
    pass "Contains 'includeSubDomains'"
  else
    fail "Missing 'includeSubDomains' (required)"
  fi
  
  if [[ "$HSTS_VALUE" == *"max-age="* ]]; then
    MAX_AGE=$(echo "$HSTS_VALUE" | grep -oE 'max-age=[0-9]+' | cut -d= -f2)
    
    if [[ "$MAX_AGE" -ge 31536000 ]]; then
      DAYS=$(( MAX_AGE / 86400 ))
      pass "max-age >= 31536000 (yours: ${MAX_AGE} = ~${DAYS} days)"
    else
      fail "max-age too low: ${MAX_AGE} (minimum: 31536000 = 365 days)"
    fi
  else
    fail "Missing 'max-age' directive"
  fi
fi

# ── Test 4: No Mixed Content ────────────────────────────────────────────────
echo ""
info "Test 4: Mixed content check (sample)"

# Fetch page and look for HTTP resources
PAGE_CONTENT=$(curl -s --max-time 10 "https://$DOMAIN" 2>/dev/null || echo "")

if [[ -z "$PAGE_CONTENT" ]]; then
  warn "Could not fetch page content for mixed content check"
else
  # Check for common mixed content patterns
  HTTP_SCRIPTS=$(echo "$PAGE_CONTENT" | grep -oE 'src="http://[^"]*"' | wc -l || echo "0")
  HTTP_STYLES=$(echo "$PAGE_CONTENT" | grep -oE 'href="http://[^"]*\.css"' | wc -l || echo "0")
  HTTP_IFRAMES=$(echo "$PAGE_CONTENT" | grep -oE 'src="http://[^"]*"' | grep -i iframe | wc -l || echo "0")
  
  TOTAL_MIXED=$(( HTTP_SCRIPTS + HTTP_STYLES + HTTP_IFRAMES ))
  
  if [[ "$TOTAL_MIXED" -eq 0 ]]; then
    pass "No obvious mixed active content detected"
  else
    fail "Found ${TOTAL_MIXED} potential mixed-content resources (${HTTP_SCRIPTS} scripts, ${HTTP_STYLES} styles)"
  fi
fi

# ── Test 5: Subdomain HSTS (if applicable) ────────────────────────────────
echo ""
info "Test 5: Subdomain coverage"

# Check www subdomain if it exists
WWW_HSTS=$(curl -sI --max-time 5 "https://www.${DOMAIN}" 2>/dev/null | grep -i "^strict-transport-security:" || echo "")

if [[ -n "$WWW_HSTS" ]]; then
  if [[ "$WWW_HSTS" == *"preload"* ]]; then
    pass "www subdomain also serves HSTS with preload"
  else
    warn "www subdomain serves HSTS but without preload"
  fi
else
  info "www subdomain not accessible or doesn't serve HSTS (may be OK)"
fi

# ── Test 6: Firebase Configuration Check ──────────────────────────────────
echo ""
info "Test 6: Local configuration check"

if [[ -f "firebase.json" ]]; then
  if grep -q "Strict-Transport-Security" firebase.json && grep -q "preload" firebase.json; then
    pass "firebase.json contains HSTS with preload directive"
    
    # Verify max-age in config
    CONFIG_MAX_AGE=$(grep -A1 "Strict-Transport-Security" firebase.json | grep -oE 'max-age=[0-9]+' | head -1 || echo "")
    if [[ -n "$CONFIG_MAX_AGE" ]]; then
      CONFIG_AGE_VAL=$(echo "$CONFIG_MAX_AGE" | cut -d= -f2)
      if [[ "$CONFIG_AGE_VAL" -ge 31536000 ]]; then
        pass "Config max-age is sufficient: $CONFIG_MAX_AGE"
      else
        fail "Config max-age too low: $CONFIG_AGE_VAL"
      fi
    fi
  else
    fail "firebase.json missing HSTS preload configuration"
  fi
else
  warn "firebase.json not found (running outside project root?)"
fi

# ── Summary ─────────────────────────────────────────────────────────────────
TOTAL=$(( PASS + FAIL + WARN ))

echo ""
echo "╔══════════════════════════════════════════════════════════╗"
echo "║                    VERIFICATION SUMMARY                  ║"
echo "╠══════════════════════════════════════════════════════════╣"
printf "║  %-20s %s%n" "Passed:" "$PASS"
printf "║  %-20s %s%n" "Failed:" "$FAIL"
printf "║  %-20s %s%n" "Warnings:" "$WARN"
printf "║  %-20s %s%n" "Total:" "$TOTAL"
echo "╠══════════════════════════════════════════════════════════╣"

if [[ "$FAIL" -eq 0 ]]; then
  echo -e "║  ${GREEN}STATUS: READY FOR SUBMISSION${NC}               ║"
else
  echo -e "║  ${RED}STATUS: ISSUES DETECTED${NC}                      ║"
fi
echo "╚══════════════════════════════════════════════════════════╝"
echo ""

if [[ "$FAIL" -eq 0 ]]; then
  echo "Next steps:"
  echo "  1. Visit https://hstspreload.org/"
  echo "  2. Enter domain: ${DOMAIN}"
  echo "  3. Submit for inclusion"
  echo ""
  echo "Expected timeline: 8-12 weeks after submission"
else
  echo "Fix the above failures before submitting."
fi

# Exit with failure code if any tests failed
exit $FAIL
