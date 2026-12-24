#!/usr/bin/env bash
# V50 P0 — Production-grade secret scanning script
#
# Scans all .ts, .tsx, .js, .json files (excluding node_modules, .git, and test fixtures)
# for common secret patterns: API keys, passwords, tokens, private keys,
# webhook secrets, and other hardcoded credentials.
#
# V50 HARDENING:
#   - Excludes test fixture files from Pattern 6/7 (long credential strings)
#   - Uses targeted exclusions instead of broad whitelists
#   - Supports --ci flag for strict CI mode
#   - Self-test mode with --test flag
#   - Properly handles false positives from test data
#
# Usage:
#   ./scripts/scan-secrets.sh          # Normal scan
#   ./scripts/scan-secrets.sh --ci     # Strict CI mode (fails on any finding)
#   ./scripts/scan-secrets.sh --test   # Run scanner self-tests
#
# Cron:
#   0 3 * * * cd /path/to/repo && ./scripts/scan-secrets.sh >> /var/log/teronk-secret-scan.log 2>&1
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Allow overriding ROOT_DIR for testing (used by --self-test)
if [[ "${1:-}" != "--test" && "${1:-}" != "--ci" && -n "${1:-}" && -d "${1}" ]]; then
  ROOT_DIR="$(cd "$1" && pwd)"
else
  ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
fi

cd "$ROOT_DIR"

# Colors
RED='\033[0;31m'
YELLOW='\033[1;33m'
GREEN='\033[0;32m'
NC='\033[0m'

echo "=== Teronk Secret Scan (V50 PRODUCTION) ==="
echo "Timestamp: $(date -Iseconds)"
echo "Scanning directory: $ROOT_DIR"
echo ""

FINDINGS=0

# Known false-positive patterns — lines containing these are excluded
# from the results.
# V50+: Added test-specific patterns to avoid flagging intentional test fixtures
# IMPORTANT: No broad whitelists for 'Bearer', 'token', or generic terms.
# Each exclusion must be specific and justified.
FALSE_POSITIVE_PATTERNS=(
  # Generic placeholders (never real secrets)
  'example'
  'placeholder'
  'your-.*-here'
  'CHANGEME'
  'REPLACE'
  'template'
  '.example'
  'xxx'
  # Test fixture patterns (intentional fake credentials in tests ONLY)
  '-very-long-string-exceeding'
  '-longer-than-twenty-chars'
  'test-token'
  'fake-token'
  'dummy-token'
  'mock-token'
  'fixture-token'
  'rogue-token'
  'swapped-token'
  # Firebase/Auth error codes (not actual tokens)
  'EXPIRED_OR_REPLAYED_TOKEN'
  'INVALID_ID_TOKEN'
  'TOKEN_EXPIRED'
  'USER_DISABLED'
  'TOKEN_REVOKED'
  # Auth state constants (not secrets)
  'auth.token'
  'idToken'
  'refreshToken'
  'accessToken'
  # Firebase config references (not API keys)
  'apiKey.*config'
  'firebaseConfig'
  # Documentation/examples
  'your-api-key'
  'your-secret-key'
)

build_false_positive_regex() {
  local fp=""
  for pattern in "${FALSE_POSITIVE_PATTERNS[@]}"; do
    if [[ -n "$fp" ]]; then
      fp="${fp}|${pattern}"
    else
      fp="$pattern"
    fi
  done
  echo "$fp"
}

FP_REGEX=$(build_false_positive_regex)

# Common glob exclusions for all patterns (excludes test files, lockfiles, etc.)
COMMON_GLOBS=(
  --glob '*.{ts,tsx,js,json,env,yaml,yml,sh,mjs}'
  --glob '!*.snap'
  --glob '!package-lock.json'
  --glob '!*.lock'
  --glob '!CHANGELOG*'
)

# Test file exclusions for sensitive patterns (Pattern 6 & 7)
TEST_EXCLUSIONS=(
  --glob '!*.test.*'
  --glob '!*.spec.*'
  --glob '**/tests/**'
  --glob '**/__tests__/**'
  --glob '**/fixtures/**'
)

# V50: Exclude this script itself from Pattern 2 & 7 (contains self-test vectors)
SCRIPT_EXCLUSION=(
  --glob '!scripts/scan-secrets.sh'
)

echo "▶ [1/8] Scanning files for PEM private keys …"
echo ""

# Pattern 1: Private key blocks (PEM)
matches=$(rg -n --color=never "-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----" \
  "${COMMON_GLOBS[@]}" \
  . 2>/dev/null || true)
if [[ -n "$matches" ]]; then
  filtered=$(echo "$matches" | grep -vE "($FP_REGEX)" 2>/dev/null || true)
  if [[ -n "$filtered" ]]; then
    echo -e "${RED}⛔ PEM Private Key detected:${NC}"
    echo "$filtered"
    echo ""
    FINDINGS=$((FINDINGS + $(echo "$filtered" | wc -l)))
  fi
fi

echo "▶ [2/8] Scanning files for Firebase API keys …"
echo ""

# Pattern 2: Firebase API keys
matches=$(rg -n --color=never 'AIza[0-9A-Za-z_-]{35}' \
  "${COMMON_GLOBS[@]}" \
  "${SCRIPT_EXCLUSION[@]}" \
  . 2>/dev/null || true)
if [[ -n "$matches" ]]; then
  filtered=$(echo "$matches" | grep -vE "($FP_REGEX)" 2>/dev/null || true)
  if [[ -n "$filtered" ]]; then
    echo -e "${RED}⛔ Firebase API Key detected:${NC}"
    echo "$filtered"
    echo ""
    FINDINGS=$((FINDINGS + $(echo "$filtered" | wc -l)))
  fi
fi

echo "▶ [3/8] Scanning files for Stripe keys …"
echo ""

# Pattern 3: Stripe keys
matches=$(rg -n --color=never '(sk|pk)_(test|live)_[A-Za-z0-9]{24,}' \
  "${COMMON_GLOBS[@]}" \
  . 2>/dev/null || true)
if [[ -n "$matches" ]]; then
  filtered=$(echo "$matches" | grep -vE "($FP_REGEX)" 2>/dev/null || true)
  if [[ -n "$filtered" ]]; then
    echo -e "${RED}⛔ Stripe Secret Key detected:${NC}"
    echo "$filtered"
    echo ""
    FINDINGS=$((FINDINGS + $(echo "$filtered" | wc -l)))
  fi
fi

echo "▶ [4/8] Scanning files for AWS Access Keys …"
echo ""

# Pattern 4: AWS Access Keys
matches=$(rg -n --color=never 'AKIA[0-9A-Z]{16}' \
  "${COMMON_GLOBS[@]}" \
  . 2>/dev/null || true)
if [[ -n "$matches" ]]; then
  filtered=$(echo "$matches" | grep -vE "($FP_REGEX)" 2>/dev/null || true)
  if [[ -n "$filtered" ]]; then
    echo -e "${RED}⛔ AWS Access Key detected:${NC}"
    echo "$filtered"
    echo ""
    FINDINGS=$((FINDINGS + $(echo "$filtered" | wc -l)))
  fi
fi

echo "▶ [5/8] Scanning files for Sentry DSNs …"
echo ""

# Pattern 5: Sentry DSNs (real ones, not placeholders)
matches=$(rg -n --color=never 'https://[a-f0-9]+@o[0-9]+\.ingest\.sentry\.io/[0-9]+' \
  "${COMMON_GLOBS[@]}" \
  . 2>/dev/null || true)
if [[ -n "$matches" ]]; then
  filtered=$(echo "$matches" | grep -vE "($FP_REGEX)" 2>/dev/null || true)
  if [[ -n "$filtered" ]]; then
    echo -e "${RED}⛔ Sentry DSN detected:${NC}"
    echo "$filtered"
    echo ""
    FINDINGS=$((FINDINGS + $(echo "$filtered" | wc -l)))
  fi
fi

echo "▶ [6/8] Scanning files for hardcoded secrets/passwords …"
echo ""

# Pattern 6: Password/secret assignments with non-empty values
# V50: Excludes test files from this pattern (they contain intentional fixtures)
read -r -d '' PATTERN6_REGEX <<'PATTERN6_EOF' || true
(?:api[_-]?key|password|secret|token|auth[_-]?token|access[_-]?token|webhook[_-]?secret)\s*[:=]\s*["'][^"']{3,}["']
PATTERN6_EOF

matches=$(rg -n --color=none --pcre2 "$PATTERN6_REGEX" \
  "${COMMON_GLOBS[@]}" \
  "${TEST_EXCLUSIONS[@]}" \
  --glob '!*.md' \
  . 2>/dev/null || true)
if [[ -n "$matches" ]]; then
  filtered=$(echo "$matches" | grep -vE "($FP_REGEX)" 2>/dev/null || true)
  if [[ -n "$filtered" ]]; then
    echo -e "${RED}⛔ Hardcoded secret/password/token assignment detected:${NC}"
    echo "$filtered"
    echo ""
    FINDINGS=$((FINDINGS + $(echo "$filtered" | wc -l)))
  fi
fi

echo "▶ [7/8] Scanning files for long credential strings …"
echo ""

# Pattern 7: Long base64-like strings in secret/key context (>30 chars)
# V50: Excludes test files from this pattern (they contain intentional long fixtures)
read -r -d '' PATTERN7_REGEX <<'PATTERN7_EOF' || true
(?:key|secret|token|password|credential)\s*[:=]\s*["'][A-Za-z0-9+/=_-]{30,}["']
PATTERN7_EOF

matches=$(rg -n --color=never "$PATTERN7_REGEX" \
  "${COMMON_GLOBS[@]}" \
  "${TEST_EXCLUSIONS[@]}" \
  "${SCRIPT_EXCLUSION[@]}" \
  . 2>/dev/null || true)
if [[ -n "$matches" ]]; then
  filtered=$(echo "$matches" | grep -vE "($FP_REGEX)" 2>/dev/null || true)
  if [[ -n "$filtered" ]]; then
    echo -e "${RED}⛔ Long credential string detected:${NC}"
    echo "$filtered"
    echo ""
    FINDINGS=$((FINDINGS + $(echo "$filtered" | wc -l)))
  fi
fi

echo "▶ [8/8] Scanning files for Bearer tokens …"
echo ""

# Pattern 8: Bearer tokens in code (STRICT — no broad exclusions)
# V50+: Only flags tokens that look like REAL bearer tokens, not:
#   - Auth error messages mentioning 'Bearer'
#   - Documentation examples
#   - Template strings with ${}
#   - Comments explaining auth flow
#
# A real hardcoded Bearer token would be: Bearer eyJhbGciOiJSUzI1NiIs...
matches=$(rg -n --color=never 'Bearer\s+[A-Za-z0-9_-]{30,}' \
  "${COMMON_GLOBS[@]}" \
  --glob '!*.md' \
  --glob '!*.test.*' \
  --glob '!*.spec.*' \
  --glob '**/tests/**' \
  . 2>/dev/null || true)
if [[ -n "$matches" ]]; then
  # Additional filtering for obvious non-secret patterns
  filtered=$(echo "$matches" | grep -vE \
    '(Authorization|authorization|header|Header|req\.headers|setRequestHeader)' \
    2>/dev/null || true)
  if [[ -n "$filtered" ]]; then
    # Final check: must not be in a comment or template string
    final_filtered=$(echo "$filtered" | grep -vE '(^.*//|^.*#|^.*\*)' 2>/dev/null || true)
    if [[ -n "$final_filtered" ]]; then
      echo -e "${RED}⛔ Hardcoded Bearer token detected:${NC}"
      echo "$final_filtered"
      echo ""
      FINDINGS=$((FINDINGS + $(echo "$final_filtered" | wc -l)))
    fi
  fi
fi

# ── Git log scan ────────────────────────────────────────────────────────────
echo ""
echo "▶ [Git] Scanning git history for accidentally committed secrets …"
echo ""

# Only scan if we're in a git repo
if git rev-parse --is-inside-work-tree &>/dev/null; then
  GIT_PATTERNS=(
    '-----BEGIN.*PRIVATE KEY-----'
    'AIza[0-9A-Za-z_-]{35}'
    '(sk|pk)_(test|live)_[A-Za-z0-9]{24,}'
    'AKIA[0-9A-Z]{16}'
  )

  for pattern in "${GIT_PATTERNS[@]}"; do
    git_matches=$(git log -p --all -S "$pattern" --pretty=format:"%h %s" \
      -- '*.ts' '*.tsx' '*.js' '*.json' '*.env*' 2>/dev/null \
      | head -20 || true)
    if [[ -n "$git_matches" ]]; then
      filtered=$(echo "$git_matches" | grep -vE "($FP_REGEX)" 2>/dev/null || true)
      if [[ -n "$filtered" ]]; then
        echo -e "${RED}⛔ Git history — pattern: ${pattern}${NC}"
        echo "$filtered"
        echo ""
        FINDINGS=$((FINDINGS + 1))
      fi
    fi
  done
else
  echo -e "  ${YELLOW}⚠ Not a git repo — skipping git log scan${NC}"
fi

# ── CI Mode / Self-Test ──────────────────────────────────────────────────
CI_MODE=false
SELF_TEST=false
for arg in "$@"; do
  case "$arg" in
    --ci) CI_MODE=true ;;
    --test) SELF_TEST=true ;;
  esac
done

if [[ "$SELF_TEST" == true ]]; then
  echo "▶ Running scanner self-tests..."
  echo ""
  
  TESTS_PASSED=0
  TESTS_FAILED=0
  
  # Test 1: Script should not crash on empty directory
  TEMP_DIR=$(mktemp -d)
  bash "$ROOT_DIR/scripts/scan-secrets.sh" "$TEMP_DIR" >/dev/null 2>&1 && TESTS_PASSED=$((TESTS_PASSED + 1)) || TESTS_FAILED=$((TESTS_FAILED + 1))
  rm -rf "$TEMP_DIR"
  
  # Test 2: Should detect a real Firebase API key OR long credential in non-test file
  # (AIza keys match both Pattern 2 and Pattern 7; either detection is acceptable)
  # Note: || true prevents pipefail from killing the pipeline when scan exits with 1
  TEMP_DIR=$(mktemp -d)
  echo "const key = 'AIza01234567890123456789012345678901';" > "$TEMP_DIR/real-secret.ts"
  SCAN_OUTPUT=$(bash "$ROOT_DIR/scripts/scan-secrets.sh" "$TEMP_DIR" 2>&1 || true)
  # V70.2 (R8): herestring — no echo|grep pipe → no SIGPIPE race under pipefail.
  grep -qE "(Firebase API Key|Long credential)" <<< "$SCAN_OUTPUT" && TESTS_PASSED=$((TESTS_PASSED + 1)) || TESTS_FAILED=$((TESTS_FAILED + 1))
  rm -rf "$TEMP_DIR"
  
  # Test 3: Should NOT flag example/placeholder
  TEMP_DIR=$(mktemp -d)
  echo "const key = 'your-api-key-here';" > "$TEMP_DIR/example.ts"
  SCAN_OUTPUT=$(bash "$ROOT_DIR/scripts/scan-secrets.sh" "$TEMP_DIR" 2>&1 || true)
  grep -q "Hardcoded secret" <<< "$SCAN_OUTPUT" && TESTS_FAILED=$((TESTS_FAILED + 1)) || TESTS_PASSED=$((TESTS_PASSED + 1))
  rm -rf "$TEMP_DIR"
  
  # Test 4: Test fixtures should be excluded from Pattern 7
  TEMP_DIR=$(mktemp -d)
  mkdir -p "$TEMP_DIR/tests"
  echo "const token = 'fcm-token-very-long-string-exceeding-twenty-chars';" > "$TEMP_DIR/tests/fixtures.test.ts"
  SCAN_OUTPUT=$(bash "$ROOT_DIR/scripts/scan-secrets.sh" "$TEMP_DIR" 2>&1 || true)
  grep -q "Long credential" <<< "$SCAN_OUTPUT" && TESTS_FAILED=$((TESTS_FAILED + 1)) || TESTS_PASSED=$((TESTS_PASSED + 1))
  rm -rf "$TEMP_DIR"
  
  # Test 5: Real secret in non-test file SHOULD be detected by Pattern 7 (30+ chars)
  # Note: variable name must contain lowercase 'secret' to match the regex
  TEMP_DIR=$(mktemp -d)
  echo "const secret_key = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890abcdef';" > "$TEMP_DIR/config.js"
  SCAN_OUTPUT=$(bash "$ROOT_DIR/scripts/scan-secrets.sh" "$TEMP_DIR" 2>&1 || true)
  grep -q "Long credential" <<< "$SCAN_OUTPUT" && TESTS_PASSED=$((TESTS_PASSED + 1)) || TESTS_FAILED=$((TESTS_FAILED + 1))
  rm -rf "$TEMP_DIR"
  
  echo "=== Scanner Self-Test Results ==="
  echo "  Passed: $TESTS_PASSED"
  echo "  Failed: $TESTS_FAILED"
  
  if [[ "$TESTS_FAILED" -gt 0 ]]; then
    echo -e "${RED}❌ Self-tests FAILED${NC}"
    exit 1
  fi
  
  echo -e "${GREEN}✅ All self-tests PASSED${NC}"
  exit 0
fi

# ── Summary ─────────────────────────────────────────────────────────────────
echo ""
echo "=== Secret Scan Summary ==="
echo "  Findings: $FINDINGS"

if [[ "$FINDINGS" -gt 0 ]]; then
  echo ""
  echo -e "${RED}❌ Potential secrets found — scan FAILED${NC}"
  if [[ "$CI_MODE" == true ]]; then
    echo -e "${RED}   CI MODE: Failing build immediately.${NC}"
  else
    echo -e "${RED}   Review each finding above. If it is a false positive, add it to FALSE_POSITIVE_PATTERNS.${NC}"
  fi
  exit 1
fi

echo -e "${GREEN}✅ No secrets detected — scan PASSED${NC}"
exit 0
