#!/usr/bin/env bash
# =============================================================================
# TERONK V57 — Comprehensive Secrets Scanner
# =============================================================================
#
# Enhanced secrets detection for CI/CD security gates.
# Scans source code, configuration files, and sensitive file types
# for potential secrets, credentials, and authentication data.
#
# Features:
#   - API Keys & Credentials (Google/Firebase, Stripe, Paymob, Cloudinary, Sentry)
#   - Authentication Data (Service accounts, PEM certs, private keys, JWT tokens)
#   - Sensitive Files (.env, credentials.yml, key files, database URLs)
#   - Pattern Exclusions (node_modules, test files, examples, lockfiles)
#   - Severity Classification (HIGH/MEDIUM/LOW)
#   - Detailed reporting with file paths and line numbers
#
# Usage:
#   ./scripts/scan-secrets-comprehensive.sh [directory] [--exclude=dir1,dir2]
#   ./scripts/scan-secrets-comprehensive.sh src functions public
#   ./scripts/scan-secrets-comprehensive.sh . --exclude=node_modules,.git,coverage,dist
#
# Exit Codes:
#   0 — No secrets found (clean scan)
#   1 — Potential secrets detected
#   2 — Script error (missing dependencies, permission issues)
#
# Integration:
#   Add to CI pipeline as a pre-commit or pre-push hook.
#   Run as part of npm run security:complete
#
# =============================================================================

set -euo pipefail

# ── Configuration ────────────────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# Default exclusions (comma-separated or space-separated after --exclude)
DEFAULT_EXCLUDES="node_modules,.git,coverage,dist,.next,build,.cache"

# Colors for terminal output
RED='\033[0;31m'
YELLOW='\033[1;33m'
GREEN='\033[0;32m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m' # No Color

# Counters for findings by severity
HIGH_COUNT=0
MEDIUM_COUNT=0
LOW_COUNT=0
TOTAL_FINDINGS=0

# Temporary file for collecting findings
FINDINGS_FILE=$(mktemp)
trap 'rm -f "$FINDINGS_FILE"' EXIT

# ── Argument Parsing ─────────────────────────────────────────────────────────

SCAN_DIRS=()
EXCLUDES="$DEFAULT_EXCLUDES"

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --exclude=*)
        EXCLUDES="${1#*=}"
        shift
        ;;
      --help|-h)
        show_help
        exit 0
        ;;
      -*)
        echo "Unknown option: $1"
        echo "Use --help for usage information"
        exit 2
        ;;
      *)
        SCAN_DIRS+=("$1")
        shift
        ;;
    esac
  done

  # Default to common source directories if none specified
  if [[ ${#SCAN_DIRS[@]} -eq 0 ]]; then
    SCAN_DIRS=("src" "functions" "public")
  fi
}

show_help() {
  cat <<'EOF'
Teronk V57 Comprehensive Secrets Scanner

Usage:
  ./scripts/scan-secrets-comprehensive.sh [options] [directories...]

Options:
  --exclude=DIRS    Comma-separated list of directories to exclude
                    (default: node_modules,.git,coverage,dist)
  --help, -h        Show this help message

Directories:
  Space-separated list of directories to scan
  (default: src functions public)

Examples:
  ./scripts/scan-secrets-comprehensive.sh src functions public
  ./scripts/scan-secrets-comprehensive.sh . --exclude=node_modules,.git,coverage,dist

Exit Codes:
  0  No secrets found
  1  Potential secrets detected
  2  Script error
EOF
}

# ── Utility Functions ────────────────────────────────────────────────────────

# Log a finding with severity and details
log_finding() {
  local severity="$1"
  local pattern_name="$2"
  local file_path="$3"
  local line_num="${4:-}"
  local match_content="${5:-}"

  local timestamp
  timestamp=$(date -Iseconds)

  echo "[$timestamp] [$severity] $pattern_name | $file_path:${line_num:-N/A}" >> "$FINDINGS_FILE"
  
  if [[ -n "$match_content" ]]; then
    echo "  Content: $match_content" >> "$FINDINGS_FILE"
  fi
  
  echo "" >> "$FINDINGS_FILE"

  case "$severity" in
    HIGH)   HIGH_COUNT=$((HIGH_COUNT + 1)) ;;
    MEDIUM) MEDIUM_COUNT=$((MEDIUM_COUNT + 1)) ;;
    LOW)    LOW_COUNT=$((LOW_COUNT + 1)) ;;
  esac
  TOTAL_FINDINGS=$((TOTAL_FINDINGS + 1))
}

# Print a finding to console with color coding
print_finding() {
  local severity="$1"
  local message="$2"

  case "$severity" in
    HIGH)
      echo -e "${RED}⛔ [HIGH]${NC} $message"
      ;;
    MEDIUM)
      echo -e "${YELLOW}⚠ [MEDIUM]${NC} $message"
      ;;
    LOW)
      echo -e "${CYAN}ℹ [LOW]${NC} $message"
      ;;
  esac
}

# Build ripgrep exclude patterns from comma-separated list into the
# EXCLUDE_GLOBS array (NOT via stdout/echo — that flattens the array to a
# single string and silently drops the -- glob structure ripgrep needs).
# EXCLUDE_GLOBS is populated once, right after $EXCLUDES is finalized below,
# and must be spliced into every rg invocation alongside COMMON_GLOBS or the
# exclusions (node_modules, .git, dist, ...) are never actually applied.
build_exclude_args() {
  local IFS=','
  read -ra exclude_array <<< "$EXCLUDES"
  EXCLUDE_GLOBS=()
  for excl in "${exclude_array[@]}"; do
    EXCLUDE_GLOBS+=("--glob" "!**/${excl}/**")
    EXCLUDE_GLOBS+=("--glob" "!${excl}")
  done
}

# Check if a command exists
command_exists() {
  command -v "$1" &>/dev/null
}

# ── False Positive Patterns ─────────────────────────────────────────────────

# These patterns indicate non-secret content that should be excluded from results
FALSE_POSITIVE_PATTERNS=(
  # Generic placeholders
  'example\.com'
  'example\.org'
  'placeholder'
  'your-.*-here'
  'CHANGEME'
  'REPLACE_ME'
  'template'
  '\.example'
  'xxx'
  'TODO.*key'
  'FIXME.*secret'
  # Test fixture indicators
  '-very-long-string-exceeding'
  '-longer-than-twenty-chars'
  'test-token'
  'fake-token'
  'dummy-token'
  'mock-token'
  'fixture-token'
  'rogue-token'
  'swapped-token'
  'sample-token'
  # Firebase/Auth error codes (not actual tokens)
  'EXPIRED_OR_REPLAYED_TOKEN'
  'INVALID_ID_TOKEN'
  'TOKEN_EXPIRED'
  'USER_DISABLED'
  'TOKEN_REVOKED'
  # Auth state variable names (not secrets)
  'auth\.token'
  'idToken[^:]'
  'refreshToken[^:]'
  'accessToken[^:]'
  # Firebase config references
  'apiKey.*config'
  'firebaseConfig'
  # Documentation strings
  'your-api-key'
  'your-secret-key'
  '<API_KEY>'
  '<SECRET>'
  '\$\{.*\}'  # Template literals
  # Common safe patterns
  'public_key'
  'publicKey'
  'verification[_-]token'
  'csrf[_-]token'
  'reset[_-]token'
  # JWT header only (not a full token)
  'eyJhbGciOiJub25lIi'
)

build_fp_regex() {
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

FP_REGEX=$(build_fp_regex)

# File type exclusions for certain patterns (test files may contain sample keys)
TEST_FILE_EXCLUSIONS=(
  --glob '!*.test.ts'
  --glob '!*.test.tsx'
  --glob '!*.test.js'
  --glob '!*.spec.ts'
  --glob '!*.spec.tsx'
  --glob '!*.spec.js'
  --glob '!**/__tests__/**'
  --glob '!**/tests/**'
  --glob '!**/fixtures/**'
  --glob '!**/*.snap'
)

LOCKFILE_EXCLUSIONS=(
  --glob '!package-lock.json'
  --glob '!yarn.lock'
  --glob '!pnpm-lock.yaml'
  --glob '!*.lock'
)

EXAMPLE_EXCLUSIONS=(
  --glob '!.env.example'
  --glob '!.env.sample'
  --glob '!.env.local.example'
  --glob '!*.sample'
  --glob '!*.example'
)

COMMON_GLOBS=(
  --glob '*.{ts,tsx,js,jsx,json,env,yaml,yml,sh,mjs,cjs,py,rb,go,java,php}'
)

# ── Scan Functions ───────────────────────────────────────────────────────────

# ---- 1. API Keys & Credentials ---------------------------------------------

scan_firebase_api_keys() {
  local pattern_name="Firebase/Google API Key"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[1/15] Scanning for ${pattern_name}...${NC}"

  local matches
  matches=$(rg -n --color=never --no-heading \
    'AIza[0-9A-Za-z_-]{35}' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${TEST_FILE_EXCLUSIONS[@]}" \
    "${LOCKFILE_EXCLUSIONS[@]}" \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      # Filter false positives
      if ! grep -qE "($FP_REGEX)" <<< "$content"; then
        log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "$content"
        print_finding "$severity" "$file_path:$line_num — AIza... API key detected"
      fi
    done <<< "$matches"
  fi
}

scan_stripe_keys() {
  local pattern_name="Stripe Secret/Live Key"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[2/15] Scanning for ${pattern_name}...${NC}"

  # Stripe secret keys (sk_live_, sk_test_) and publishable keys (pk_live_, pk_test_)
  local matches
  matches=$(rg -n --color=never --no-heading \
    '(sk|pk)_(live|test)_[A-Za-z0-9]{24,}' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${TEST_FILE_EXCLUSIONS[@]}" \
    "${LOCKFILE_EXCLUSIONS[@]}" \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      if ! grep -qE "($FP_REGEX)" <<< "$content"; then
        log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "$content"
        print_finding "$severity" "$file_path:$line_num — Stripe key detected"
      fi
    done <<< "$matches"
  fi
}

scan_paymob_keys() {
  local pattern_name="Paymob API Key"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[3/15] Scanning for ${pattern_name}...${NC}"

  # Paymob API keys typically start with specific prefixes or are long alphanumeric strings
  local matches
  matches=$(rg -n --color=never --no-heading \
    -i 'paymob[_-]?(api|secret|auth)?[_-]?key\s*[:=]\s*["\x27][A-Za-z0-9]{20,}["\x27]' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${TEST_FILE_EXCLUSIONS[@]}" \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "$content"
      print_finding "$severity" "$file_path:$line_num — Paymob API key detected"
    done <<< "$matches"
  fi
}

scan_cloudinary_secrets() {
  local pattern_name="Cloudinary API Secret"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[4/15] Scanning for ${pattern_name}...${NC}"

  # Cloudinary API secrets (long alphanumeric strings assigned to api_secret)
  local matches
  matches=$(rg -n --color=never --no-heading \
    -i 'cloudinary[_-]?api[_-]?secret\s*[:=]\s*["\x27][A-Za-z0-9+/=_-]{20,}["\x27]' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${TEST_FILE_EXCLUSIONS[@]}" \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "$content"
      print_finding "$severity" "$file_path:$line_num — Cloudinary API secret detected"
    done <<< "$matches"
  fi
}

scan_sentry_dsns() {
  local pattern_name="Sentry DSN"
  local severity="MEDIUM"
  
  echo -e "\n${BOLD}[5/15] Scanning for ${pattern_name}...${NC}"

  # Sentry DSNs: https://<key>@o<org>.ingest.sentry.io/<project>
  local matches
  matches=$(rg -n --color=never --no-heading \
    'https://[a-f0-9]+@o[0-9]+\.ingest\.sentry\.io/[0-9]+' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${EXAMPLE_EXCLUSIONS[@]}" \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      if ! grep -qE "($FP_REGEX)" <<< "$content"; then
        log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "$content"
        print_finding "$severity" "$file_path:$line_num — Sentry DSN detected"
      fi
    done <<< "$matches"
  fi
}

scan_long_hex_strings() {
  local pattern_name="Potential Key (40+ char hex/base64)"
  local severity="MEDIUM"
  
  echo -e "\n${BOLD}[6/15] Scanning for long hex/base64 strings (potential keys)...${NC}"

  # Long hex or base64 strings that could be API keys or secrets
  # Matches 40+ character hexadecimal strings
  # Also matches base64-like strings with 40+ chars
  local matches
  matches=$(rg -n --color=never --no-heading \
    '(?:key|secret|token|api|credential|auth)\s*[:=]\s*["\x27][A-Za-z0-9+/=_-]{40,}["\x27]' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${TEST_FILE_EXCLUSIONS[@]}" \
    "${LOCKFILE_EXCLUSIONS[@]}" \
    --glob '!*.md' \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      if ! grep -qE "($FP_REGEX)" <<< "$content"; then
        log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "${content:0:80}..."
        print_finding "$severity" "$file_path:$line_num — Long credential string detected"
      fi
    done <<< "$matches"
  fi
}

# ---- 2. Authentication Data -----------------------------------------------

scan_service_account_files() {
  local pattern_name="Service Account JSON (private_key)"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[7/15] Scanning for service account JSON files...${NC}"

  # Find JSON files containing private_key
  while IFS= read -r -d '' json_file; do
    if grep -q '"private_key"' "$json_file" 2>/dev/null; then
      # Check it's not an example file
      local basename
      basename=$(basename "$json_file")
      if [[ ! "$basename" =~ \.(example|sample)$ ]]; then
        log_finding "$severity" "$pattern_name" "$json_file" "" "Contains private_key field"
        print_finding "$severity" "$json_file — Service account JSON with private_key"
      fi
    fi
  done < <(find "${SCAN_DIRS[@]}" -name '*.json' -type f -print0 2>/dev/null || true)
}

scan_pem_certificates() {
  local pattern_name="PEM Certificate/Private Key"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[8/15] Scanning for PEM certificates/private keys...${NC}"

  # Find PEM encoded private keys
  local matches
  matches=$(rg -n --color=never --no-heading \
    '-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----' \
    --glob '!*.pub' \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      
      log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "PEM private key block"
      print_finding "$severity" "$file_path:$line_num — PEM private key detected"
    done <<< "$matches"
  fi
}

scan_passwords_in_code() {
  local pattern_name="Hardcoded Password/Credential"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[9/15] Scanning for hardcoded passwords...${NC}"

  # Password assignments with actual values (not empty or placeholder)
  local matches
  matches=$(rg -n --color=never --no-heading --pcre2 \
    '(?:password|pwd|passwd|pass)\s*[:=]\s*["\x27][^"\x27]{4,}["\x27]' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${TEST_FILE_EXCLUSIONS[@]}" \
    --glob '!*.md' \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      # Exclude obvious placeholders
      if ! echo "$content" | grep -qiE "(placeholder|changeme|replace|example|xxx|todo|fixme|\*\*\*|•••)"; then
        log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "$content"
        print_finding "$severity" "$file_path:$line_num — Hardcoded password detected"
      fi
    done <<< "$matches"
  fi
}

scan_jwt_tokens() {
  local pattern_name="JWT Token (eyJ pattern)"
  local severity="MEDIUM"
  
  echo -e "\n${BOLD}[10/15] Scanning for JWT tokens...${NC}"

  # JWT tokens start with eyJ (base64 of {"alg":...)
  # Match long JWT-looking strings but exclude test fixtures
  local matches
  matches=$(rg -n --color=never --no-heading \
    'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${TEST_FILE_EXCLUSIONS[@]}" \
    "${LOCKFILE_EXCLUSIONS[@]}" \
    --glob '!*.md' \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      # Only flag if it looks like a real token (has 3 parts separated by dots)
      if grep -qE 'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+' <<< "$content"; then
        if ! grep -qE "($FP_REGEX)" <<< "$content"; then
          log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "${content:0:50}..."
          print_finding "$severity" "$file_path:$line_num — JWT token detected"
        fi
      fi
    done <<< "$matches"
  fi
}

# ---- 3. Sensitive Files ----------------------------------------------------

scan_env_files() {
  local pattern_name="Potential .env file with secrets"
  local severity="MEDIUM"
  
  echo -e "\n${BOLD}[11/15] Scanning for .env files...${NC}"

  # Find .env files that aren't example/sample files
  while IFS= read -r -d '' env_file; do
    local basename
    basename=$(basename "$env_file")
    
    # Skip example/template files
    if [[ "$basename" =~ \.(example|sample|template)$ ]] || [[ "$basename" == ".env.example" ]]; then
      continue
    fi
    
    # Check if file contains actual values (not just comments/empty lines)
    if grep -qE '^[A-Z_]+=.+$' "$env_file" 2>/dev/null; then
      # Check for potential secrets (non-empty values that aren't obviously placeholder)
      local secret_count
      secret_count=$(grep -cE '^[A-Z_]+=(?!["\x27]?$)(?!["\x27]?.*[{}])[^"]{3,}' "$env_file" 2>/dev/null || echo "0")
      
      if [[ "$secret_count" -gt 0 ]]; then
        log_finding "$severity" "$pattern_name" "$env_file" "" "Contains $secret_count potential secrets"
        print_finding "$severity" "$env_file — .env file with potential secrets ($secret_count entries)"
      fi
    fi
  done < <(find "${SCAN_DIRS[@]}" -name '.env*' -o -name 'credentials.yml' -o -name 'secrets.yaml' -o -name 'secrets.yml' -type f -print0 2>/dev/null || true)
}

scan_ssh_key_files() {
  local pattern_name="SSH/Private Key File"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[12/15] Scanning for SSH/key files...${NC}"

  # Find SSH keys, PEM files, key files
  local dangerous_files
  dangerous_files=$(find "${SCAN_DIRS[@]}" \
    \( -name 'id_rsa' -o -name 'id_dsa' -o -name 'id_ecdsa' -o -name 'id_ed25519' \
    -o -name '*.pem' -o -name '*.key' -o -name '*.p12' -o -name '*.pfx' \
    -o -name '*.jks' -o -name '*.keystore' \) \
    -type f 2>/dev/null || true)

  if [[ -n "$dangerous_files" ]]; then
    while IFS= read -r file; do
      # Skip .pub files (public keys are okay)
      if [[ "$file" == *.pub ]]; then
        continue
      fi
      
      log_finding "$severity" "$pattern_name" "$file" "" "Sensitive key/certificate file"
      print_finding "$severity" "$file — Private key/certificate file detected"
    done <<< "$dangerous_files"
  fi
}

scan_database_urls_with_creds() {
  local pattern_name="Database URL with Embedded Credentials"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[13/15] Scanning for database URLs with credentials...${NC}"

  # Database connection strings with embedded usernames/passwords
  local matches
  matches=$(rg -n --color=never --no-heading \
    '(mongodb|postgresql?|mysql|redis|amqp)s?://[^$][^:]+:[^@]+@[^/\s]+' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${TEST_FILE_EXCLUSIONS[@]}" \
    "${EXAMPLE_EXCLUSIONS[@]}" \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      # Skip localhost/127.0.0.1 connections (development)
      if ! grep -qE '(localhost|127\.0\.0\.1|::1)' <<< "$content"; then
        # Mask password in output
        local masked_content
        masked_content=$(echo "$content" | sed -E 's://([^:]+):([^@]+)@://\1:****@:')
        
        log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "$masked_content"
        print_finding "$severity" "$file_path:$line_num — Database URL with embedded credentials"
      fi
    done <<< "$matches"
  fi
}

# ---- 4. Additional Security Checks -----------------------------------------

scan_bearer_tokens() {
  local pattern_name="Hardcoded Bearer Token"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[14/15] Scanning for Bearer tokens...${NC}"

  # Bearer tokens with actual token values
  local matches
  matches=$(rg -n --color=never --no-heading \
    'Bearer\s+[A-Za-z0-9._-]{30,}' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${TEST_FILE_EXCLUSIONS[@]}" \
    --glob '!*.md' \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      # Skip authorization header setup code
      if ! echo "$content" | grep -qiE '(authorization|header|setheader|req\.headers|config\.headers)'; then
        log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "${content:0:60}..."
        print_finding "$severity" "$file_path:$line_num — Hardcoded Bearer token"
      fi
    done <<< "$matches"
  fi
}

scan_aws_keys() {
  local pattern_name="AWS Access Key"
  local severity="HIGH"
  
  echo -e "\n${BOLD}[15/15] Scanning for AWS access keys...${NC}"

  # AWS Access Key IDs
  local matches
  matches=$(rg -n --color=never --no-heading \
    'AKIA[0-9A-Z]{16}' \
    "${COMMON_GLOBS[@]}" \
    "${EXCLUDE_GLOBS[@]}" \
    "${TEST_FILE_EXCLUSIONS[@]}" \
    "${LOCKFILE_EXCLUSIONS[@]}" \
    "${SCAN_DIRS[@]}" 2>/dev/null || true)

  if [[ -n "$matches" ]]; then
    while IFS= read -r line; do
      local file_path line_num content
      file_path=$(echo "$line" | cut -d: -f1)
      line_num=$(echo "$line" | cut -d: -f2)
      content=$(echo "$line" | cut -d: -f3-)
      
      if ! grep -qE "($FP_REGEX)" <<< "$content"; then
        log_finding "$severity" "$pattern_name" "$file_path" "$line_num" "$content"
        print_finding "$severity" "$file_path:$line_num — AWS Access Key ID detected"
      fi
    done <<< "$matches"
  fi
}

# ── Git History Scan ────────────────────────────────────────────────────────

scan_git_history() {
  echo -e "\n${BOLD}[Git] Scanning git history for committed secrets...${NC}"
  
  # Only scan if we're in a git repo
  if ! git rev-parse --is-inside-work-tree &>/dev/null; then
    echo -e "  ${YELLOW}⚠ Not a git repository — skipping history scan${NC}"
    return
  fi
  
  local git_patterns=(
    '-----BEGIN.*PRIVATE KEY-----'
    'AIza[0-9A-Za-z_-]{35}'
    '(sk|pk)_(live|test)_[A-Za-z0-9]{24,}'
    'AKIA[0-9A-Z]{16}'
  )
  
  for pattern in "${git_patterns[@]}"; do
    local git_matches
    git_matches=$(git log -p --all -S "$pattern" --pretty=format:"%h %s (%an)" \
      -- '*.ts' '*.tsx' '*.js' '*.json' '*.env*' 2>/dev/null \
      | head -10 || true)
    
    if [[ -n "$git_matches" ]]; then
      local filtered
      filtered=$(echo "$git_matches" | grep -vE "($FP_REGEX)" 2>/dev/null || true)
      if [[ -n "$filtered" ]]; then
        log_finding "HIGH" "Git History: $pattern" "" "" "$filtered"
        print_finding "HIGH" "Git history contains pattern: $pattern"
        echo -e "     ${YELLOW}$filtered${NC}"
      fi
    fi
  done
}

# ── Main Execution ──────────────────────────────────────────────────────────

main() {
  parse_args "$@"
  build_exclude_args
  
  # Change to project root directory
  cd "$PROJECT_ROOT"
  
  # Verify ripgrep is available
  if ! command_exists rg; then
    echo -e "${RED}Error: ripgrep (rg) is required but not installed.${NC}"
    echo "Install with: apt-get install ripgrep (Ubuntu) or brew install ripgrep (macOS)"
    exit 2
  fi
  
  # Print header
  echo -e "${BOLD}${CYAN}=================================================================${NC}"
  echo -e "${BOLD}${CYAN}  TERONK V57 — Comprehensive Secrets Scanner${NC}"
  echo -e "${BOLD}${CYAN}=================================================================${NC}"
  echo ""
  echo "Timestamp: $(date -Iseconds)"
  echo "Scan directories: ${SCAN_DIRS[*]}"
  echo "Exclusions: $EXCLUDES"
  echo "Working directory: $(pwd)"
  
  # Validate scan directories exist
  for dir in "${SCAN_DIRS[@]}"; do
    if [[ ! -d "$dir" ]]; then
      echo -e "${YELLOW}⚠ Warning: Directory '$dir' does not exist, skipping${NC}"
    fi
  done
  
  # Run all scans
  scan_firebase_api_keys
  scan_stripe_keys
  scan_paymob_keys
  scan_cloudinary_secrets
  scan_sentry_dsns
  scan_long_hex_strings
  scan_service_account_files
  scan_pem_certificates
  scan_passwords_in_code
  scan_jwt_tokens
  scan_env_files
  scan_ssh_key_files
  scan_database_urls_with_creds
  scan_bearer_tokens
  scan_aws_keys
  
  # Scan git history
  scan_git_history
  
  # ── Summary Report ────────────────────────────────────────────────────────
  echo ""
  echo -e "${BOLD}${CYAN}=================================================================${NC}"
  echo -e "${BOLD}${CYAN}  SECRETS SCAN SUMMARY${NC}"
  echo -e "${BOLD}${CYAN}=================================================================${NC}"
  echo ""
  echo -e "  ${BOLD}Severity Breakdown:${NC}"
  echo -e "    ${RED}HIGH:   $HIGH_COUNT${NC}"
  echo -e "    ${YELLOW}MEDIUM: $MEDIUM_COUNT${NC}"
  echo -e "    ${CYAN}LOW:    $LOW_COUNT${NC}"
  echo ""
  echo -e "  ${BOLD}Total Findings: $TOTAL_FINDINGS${NC}"
  echo ""
  
  # Output detailed findings if any were found
  if [[ $TOTAL_FINDINGS -gt 0 ]]; then
    echo -e "${BOLD}Detailed Findings:${NC}"
    echo -e "${YELLOW}─────────────────────────────────────────────────────────────────${NC}"
    cat "$FINDINGS_FILE"
    echo -e "${YELLOW}─────────────────────────────────────────────────────────────────${NC}"
    echo ""
    
    echo -e "${RED}❌ POTENTIAL SECRETS DETECTED — SCAN FAILED${NC}"
    echo ""
    echo "Recommendations:"
    echo "  1. Review each finding above for false positives"
    echo "  2. If confirmed as secrets:"
    echo "     - Rotate the compromised credentials immediately"
    echo "     - Remove from code and use environment variables/secrets manager"
    echo "     - If committed to git, use BFG Repo Cleaner or git-filter-repo"
    echo "  3. For false positives, add exclusion pattern to FALSE_POSITIVE_PATTERNS"
    echo ""
    
    exit 1
  fi
  
  echo -e "${GREEN}✅ NO SECRETS DETECTED — SCAN PASSED${NC}"
  echo ""
  exit 0
}

# Run main function with all arguments
main "$@"
