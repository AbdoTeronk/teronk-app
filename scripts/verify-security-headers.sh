#!/bin/bash
# TERONK V57 — Security Headers Verification
# Run against production URL to verify headers are correctly set

URL="${1:-https://teronk.com}"

echo "=== TERONK V57 Security Headers Verification ==="
echo "Target: $URL"
echo ""

# Fetch headers (follow redirects)
HEADERS=$(curl -sI -L --max-redirs 3 "$URL" 2>/dev/null)

if [ -z "$HEADERS" ]; then
  echo "❌ Failed to fetch headers from $URL"
  exit 1
fi

PASSED=0
FAILED=0
WARNED=0

check_header() {
  local name="$1"
  local expected="$2"
  local severity="${3:-FAIL}" # FAIL or WARN
  
  # V70.2 (R8): herestrings instead of `echo | grep` — uniform with the
  # SIGPIPE hardening applied to the other CI guards (no writer/reader
  # race regardless of whether pipefail is ever added to this script).
  if grep -qi "$name:" <<< "$HEADERS"; then
    local value=$(grep -i "$name:" <<< "$HEADERS" | tail -1 | cut -d: -f2- | tr -d '\r\n' | xargs)

    if [ -n "$expected" ] && ! grep -qi "$expected" <<< "$value"; then
      echo "⚠️  $name: '$value' (expected: $expected)"
      ((WARNED++))
    else
      echo "✅ $name: $value"
      ((PASSED++))
    fi
  else
    if [ "$severity" = "FAIL" ]; then
      echo "❌ $name: MISSING"
      ((FAILED++))
    else
      echo "⚠️  $name: MISSING (recommended)"
      ((WARNED++))
    fi
  fi
}

echo "--- Required Security Headers ---"
check_header "Strict-Transport-Security" "max-age=" "FAIL"
check_header "Content-Security-Policy" "" "FAIL"
check_header "X-Frame-Options" "DENY\|SAMEORIGIN" "FAIL"
check_header "X-Content-Type-Options" "nosniff" "FAIL"
check_header "Referrer-Policy" "" "FAIL"
check_header "Permissions-Policy" "" "WARN"
check_header "Cross-Origin-Opener-Policy" "" "WARN"
check_header "Cross-Origin-Embedder-Policy" "" "WARN"
check_header "Cross-Origin-Resource-Policy" "" "WARN"

echo ""
echo "--- Summary ---"
echo "✅ Passed: $PASSED"
echo "❌ Failed: $FAILED"
echo "⚠️  Warnings: $WARNED"

if [ $FAILED -gt 0 ]; then
  exit 1
fi
exit 0
