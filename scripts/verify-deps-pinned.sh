#!/usr/bin/env bash
# =============================================================================
# TERONK V57 — Dependency Pinning Verification Script
# =============================================================================
#
# Verifies that project dependencies are properly pinned and secure.
# This script checks:
#   1. package-lock.json existence and synchronization with package.json
#   2. functions/package-lock.json existence and synchronization
#   3. npm-shrinkwrap conflicts (if present)
#   4. Duplicate dependencies that could cause issues
#   5. Version range validation (exact versions preferred for production)
#   6. Insecure dependency sources (git:, http:// protocols)
#   7. Known vulnerable dependency patterns
#
# Usage:
#   ./scripts/verify-deps-pinned.sh           # Verify all package files
#   ./scripts/verify-deps-pinned.sh --strict   # Fail on warnings too
#   ./scripts/verify-deps-pinned.sh --fix      # Attempt auto-fix where possible
#
# Exit Codes:
#   0 — All checks passed
#   1 — Errors found (critical issues)
#   2 — Script error (missing tools, permission issues)
#
# Integration:
#   Run as part of CI pipeline or via `npm run deps:verify`
#
# =============================================================================

set -euo pipefail

# ── Configuration ────────────────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# Colors
RED='\033[0;31m'
YELLOW='\033[1;33m'
GREEN='\033[0;32m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

# Counters
ERROR_COUNT=0
WARNING_COUNT=0
INFO_COUNT=0

# Flags
STRICT_MODE=false
AUTO_FIX=false

# Known vulnerable packages/patterns (package@version or just package name)
KNOWN_VULNERABLE_PATTERNS=(
  # Historically vulnerable packages that should be avoided or pinned carefully
  "lodash@<4.17.21"          # Prototype pollution vulnerabilities
  "node-forge@<1.3.1"        # Signature verification bypass
  "minimist@<1.2.6"          # Prototype pollution
  "yaml@<2.2.2"              # Code execution vulnerability
  "json5@<2.2.2"             # Prototype pollution
  "glob-parent@<5.1.3"       # ReDoS vulnerability
  "axios@<0.21.2"            # SSRF vulnerability
  "request@"                 # Deprecated, should use alternatives
  "debug@<4.3.3"             # Information exposure
)

# Packages that should have exact versions (not ranges) in production
CRITICAL_PACKAGES=(
  "firebase"
  "firebase-admin"
  "firebase-functions"
  "@sentry/react"
  "@sentry/node"
  "express"
  "react"
  "react-dom"
  "typescript"
)

# ── Argument Parsing ─────────────────────────────────────────────────────────

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --strict|-s)
        STRICT_MODE=true
        shift
        ;;
      --fix|-f)
        AUTO_FIX=true
        shift
        ;;
      --help|-h)
        show_help
        exit 0
        ;;
      *)
        echo "Unknown option: $1"
        echo "Use --help for usage information"
        exit 2
        ;;
    esac
  done
}

show_help() {
  cat <<'EOF'
Teronk V57 Dependency Pinning Verification

Usage:
  ./scripts/verify-deps-pinned.sh [options]

Options:
  --strict, -s    Fail on warnings as well as errors
  --fix, -f       Attempt auto-fix where possible (generates lockfiles)
  --help, -h      Show this help message

Checks Performed:
  1. Lockfile existence and synchronization
  2. Shrinkwrap conflict detection
  3. Duplicate dependency detection
  4. Version range validation
  5. Insecure dependency source detection
  6. Known vulnerable pattern detection

Exit Codes:
  0  All checks passed
  1  Errors found
  2  Script error
EOF
}

# ── Utility Functions ────────────────────────────────────────────────────────

log_error() {
  ERROR_COUNT=$((ERROR_COUNT + 1))
  echo -e "  ${RED}❌ ERROR:${NC} $1"
}

log_warning() {
  WARNING_COUNT=$((WARNING_COUNT + 1))
  echo -e "  ${YELLOW}⚠ WARNING:${NC} $1"
}

log_info() {
  INFO_COUNT=$((INFO_COUNT + 1))
  echo -e "  ${CYAN}ℹ INFO:${NC} $1"
}

log_success() {
  echo -e "  ${GREEN}✅ PASS:${NC} $1"
}

command_exists() {
  command -v "$1" &>/dev/null
}

check_json_tool() {
  # Prefer jq, fallback to node
  if command_exists jq; then
    echo "jq"
  elif command_exists node; then
    echo "node"
  else
    echo ""
  fi
}

# Extract JSON value using available tool
json_extract() {
  local file="$1"
  local path="$2"
  
  local tool
  tool=$(check_json_tool)
  
  case "$tool" in
    jq)
      jq -r "$path" "$file" 2>/dev/null
      ;;
    node)
      node -e "const d=require('$file'); console.log($path)" 2>/dev/null
      ;;
    *)
      return 1
      ;;
  esac
}

# ── Check Functions ──────────────────────────────────────────────────────────

check_lockfile_exists() {
  local pkg_dir="$1"
  local pkg_name="$2"
  local lock_file="${pkg_dir}/package-lock.json"
  
  echo ""
  echo -e "${BOLD}[${pkg_name}] Checking lockfile existence...${NC}"
  
  if [[ ! -f "$lock_file" ]]; then
    log_error "package-lock.json not found in ${pkg_dir}"
    
    if [[ "$AUTO_FIX" == true ]]; then
      echo "     Attempting to generate lockfile..."
      (cd "$pkg_dir" && npm install --package-lock-only 2>/dev/null) || true
      
      if [[ -f "$lock_file" ]]; then
        log_info "Generated package-lock.json"
      else
        log_error "Failed to generate lockfile"
      fi
    else
      echo "     Run 'npm install' in ${pkg_dir} to generate it"
    fi
    return 1
  fi
  
  log_success "package-lock.json exists"
  return 0
}

check_lockfile_sync() {
  local pkg_dir="$1"
  local pkg_name="$2"
  local pkg_json="${pkg_dir}/package.json"
  local lock_file="${pkg_dir}/package-lock.json"
  
  echo ""
  echo -e "${BOLD}[${pkg_name}] Checking lockfile synchronization...${NC}"
  
  if [[ ! -f "$pkg_json" ]] || [[ ! -f "$lock_file" ]]; then
    log_error "Missing package.json or package-lock.json"
    return 1
  fi
  
  # Get package name from package.json
  local pkg_pkg_name
  pkg_pkg_name=$(json_extract "$pkg_json" ".name" 2>/dev/null || echo "unknown")
  
  # Check if lockfile's name matches package.json
  local lock_pkg_name
  lock_pkg_name=$(json_extract "$lock_file" ".name" 2>/dev/null || echo "")
  
  if [[ -n "$lock_pkg_name" ]] && [[ "$lock_pkg_name" != "$pkg_pkg_name" ]]; then
    log_warning "Package name mismatch: package.json=${pkg_pkg_name}, lockfile=${lock_pkg_name}"
  fi
  
  # Check lockfile version compatibility
  local lock_version
  lock_version=$(json_extract "$lock_file" ".lockfileVersion" 2>/dev/null || echo "unknown")
  
  case "$lock_version" in
    1|2|3)
      log_success "Lockfile format version ${lock_version} is valid"
      ;;
    *)
      log_warning "Unusual lockfile format version: ${lock_version}"
      ;;
  esac
  
  # Use npm to verify integrity (if available)
  if command_exists npm; then
    if (cd "$pkg_dir" && npm ls --depth=0 >/dev/null 2>&1); then
      log_success "Dependency tree is consistent"
    else
      log_warning "npm ls reported inconsistencies (may need 'npm install')"
      
      if [[ "$AUTO_FIX" == true ]]; then
        (cd "$pkg_dir" && npm install 2>/dev/null) || true
      fi
    fi
  fi
  
  return 0
}

check_shrinkwrap_conflicts() {
  local pkg_dir="$1"
  local pkg_name="$2"
  local shrinkwrap="${pkg_dir}/npm-shrinkwrap.json"
  local lock_file="${pkg_dir}/package-lock.json"
  
  echo ""
  echo -e "${BOLD}[${pkg_name}] Checking for shrinkwrap conflicts...${NC}"
  
  # If both exist, they might conflict
  if [[ -f "$shrinkwrap" ]] && [[ -f "$lock_file" ]]; then
    log_warning "Both npm-shrinkwrap.json and package-lock.json exist"
    echo "     This can cause confusion about which lockfile to use"
    echo "     Recommendation: Remove one (prefer package-lock.json)"
    return 1
  fi
  
  # If only shrinkwrap exists, note it
  if [[ -f "$shrinkwrap" ]]; then
    log_info "Using npm-shrinkwrap.json (no package-lock.json)"
  fi
  
  log_success "No shrinkwrap conflicts detected"
  return 0
}

check_duplicate_dependencies() {
  local pkg_dir="$1"
  local pkg_name="$2"
  
  echo ""
  echo -e "${BOLD}[${pkg_name}] Checking for duplicate dependencies...${NC}"
  
  if ! command_exists npm; then
    log_info "npm not available, skipping duplicate check"
    return 0
  fi
  
  # Use npm ls to find duplicates.
  # V70 R4: `npm ls --dedup` was never a valid npm flag — modern npm emits
  # "Unknown cli config '--dedup'" whose warning text contains "dedup",
  # which the grep below then matched, making this check ALWAYS report a
  # false-positive "duplicate dependencies" warning (it was warning at
  # itself). Fixed by dropping the flag; `npm dedupe` remains the fix path.
  local dup_output
  dup_output=$(cd "$pkg_dir" && npm ls --depth=0 2>&1 || true)

  # Look for dedup hints in output (npm only suggests this when real
  # duplicates exist: "Run 'npm dedupe' to fix" / "npm dedupe")
  if echo "$dup_output" | grep -qi "npm dedupe"; then
    log_warning "Duplicate dependencies found:"
    echo "$dup_output" | grep -i "dedup" | head -10 | sed 's/^/     /'
    
    if [[ "$AUTO_FIX" == true ]]; then
      echo "     Attempting to deduplicate..."
      (cd "$pkg_dir" && npm dedupe 2>/dev/null) || true
    else
      echo "     Run 'npm dedupe' to fix"
    fi
    return 1
  fi
  
  log_success "No obvious duplicate dependencies found"
  return 0
}

check_version_ranges() {
  local pkg_dir="$1"
  local pkg_name="$2"
  local pkg_json="${pkg_dir}/package.json"

  echo ""
  echo -e "${BOLD}[${pkg_name}] Checking version range pinning...${NC}"

  if [[ ! -f "$pkg_json" ]]; then
    log_error "package.json not found"
    return 1
  fi

  local report
  report=$(node - "$pkg_json" <<'NODE'
const fs = require('node:fs');
const pkg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const critical = new Set([
  'firebase', 'firebase-admin', 'firebase-functions',
  '@sentry/react', '@sentry/node', 'express', 'react', 'react-dom', 'typescript'
]);
const exact = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const issues = [];
for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
  for (const [name, version] of Object.entries(pkg[section] || {})) {
    if (critical.has(name) && (typeof version !== 'string' || !exact.test(version))) {
      issues.push(`${name}: ${version}`);
    }
  }
}
if (issues.length) process.stdout.write(issues.join('\n'));
NODE
  ) || {
    log_error "Could not parse ${pkg_json} for dependency pinning"
    return 1
  }

  if [[ -n "$report" ]]; then
    log_warning "Critical packages using version ranges (pin exact versions):"
    while IFS= read -r line; do echo "     - $line"; done <<< "$report"
  else
    log_success "Critical packages are pinned to exact versions"
  fi

  local total_ranges
  total_ranges=$(node - "$pkg_json" <<'NODE'
const p = require(process.argv[2]);
let count = 0;
for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
  for (const version of Object.values(p[section] || {})) {
    if (typeof version === 'string' && /^[~^><*]|\bx\b/i.test(version)) count++;
  }
}
process.stdout.write(String(count));
NODE
  )
  if [[ "${total_ranges:-0}" -gt 0 ]]; then
    log_info "Non-critical dependencies using version ranges: ${total_ranges}"
  fi
  return 0
}

check_insecure_sources() {
  local pkg_dir="$1"
  local pkg_name="$2"
  local pkg_json="${pkg_dir}/package.json"
  
  echo ""
  echo -e "${BOLD}[${pkg_name}] Checking for insecure dependency sources...${NC}"
  
  if [[ ! -f "$pkg_json" ]]; then
    log_error "package.json not found"
    return 1
  fi
  
  local insecure_found=false
  
  # Check for git: protocol (unencrypted)
  if grep -qE 'git://' "$pkg_json" 2>/dev/null; then
    log_error "Found git:// protocol usage (unencrypted):"
    grep -n 'git://' "$pkg_json" 2>/dev/null | sed 's/^/     /'
    insecure_found=true
  fi
  
  # Check for http: protocol (unencrypted)
  if grep -qE '"http://[^"]*\.tgz?"' "$pkg_json" 2>/dev/null; then
    log_error "Found http:// tarball URL (unencrypted):"
    grep -n 'http://.*\.tgz' "$pkg_json" 2>/dev/null | sed 's/^/     /'
    insecure_found=true
  fi
  
  # Check for GitHub shorthand without https (these are actually okay but worth noting)
  if grep -qE '"[a-zA-Z0-9-]+/[a-zA-Z0-9.-]+"' "$pkg_json" 2>/dev/null; then
    # These are GitHub shorthand references, generally safe
    local github_deps
    github_deps=$(grep -oE '"[a-zA-Z0-9-]+/[a-zA-Z0-9.-]+"' "$pkg_json" 2>/dev/null | wc -l || echo "0")
    if [[ "$github_deps" -gt 0 ]]; then
      log_info "GitHub shorthand dependencies found (${github_deps}) - these resolve to https"
    fi
  fi
  
  if [[ "$insecure_found" == false ]]; then
    log_success "All dependency sources use secure protocols"
  fi
  
  return 0
}

check_vulnerable_patterns() {
  local pkg_dir="$1"
  local pkg_name="$2"
  local pkg_json="${pkg_dir}/package.json"
  local lock_file="${pkg_dir}/package-lock.json"
  
  echo ""
  echo -e "${BOLD}[${pkg_name}] Checking for known vulnerable patterns...${NC}"
  
  local vuln_found=false
  
  # Check against known vulnerable patterns
  for pattern in "${KNOWN_VULNERABLE_PATTERNS[@]}"; do
    local pkg_pattern="${pattern%%@*}"  # Package name part
    local ver_pattern="${pattern#*@}"   # Version part
    
    # Search in package.json
    if grep -q "\"${pkg_pattern}\"" "$pkg_json" 2>/dev/null; then
      # Get actual version
      local actual_ver
      actual_ver=$(grep -A0 "\"${pkg_pattern}\"" "$pkg_json" 2>/dev/null | grep -oE '"[0-9][^"]*"' | tr -d '"' | head -1 || echo "")
      
      if [[ -n "$actual_ver" ]]; then
        # Simple version comparison (basic check)
        if [[ "$ver_pattern" == "<"* ]]; then
          local min_ver="${ver_pattern#<}"
          # Warn if version might be below threshold (simplified check)
          log_warning "Review '${pkg_pattern}@${actual_ver}' - ensure it meets minimum: ${pattern}"
          vuln_found=true
        elif [[ "$ver_pattern" == "@" ]]; then
          # Just package name, flag for review
          log_info "Package '${pkg_pattern}' found at version ${actual_ver} - review for known issues"
        fi
      fi
    fi
    
    # Also search in lockfile for transitive dependencies
    if [[ -f "$lock_file" ]]; then
      if grep -q "\"${pkg_pattern}\"" "$lock_file" 2>/dev/null; then
        local lock_ver
        lock_ver=$(grep "\"${pkg_pattern}\"" "$lock_file" 2>/dev/null | grep -oE '"version":\s*"[^"]*"' | head -1 | grep -oE '"[^"]*"$' | tr -d '"' || echo "")
        
        if [[ -n "$lock_ver" ]] && [[ "$ver_pattern" == "<"* ]]; then
          log_info "Transitive dependency '${pkg_pattern}@${lock_ver}' found in lockfile"
        fi
      fi
    fi
  done
  
  # Check for deprecated packages
  local deprecated_pkgs=("request" "debug@" "mkdirp@<1")
  for dep in "${deprecated_pkgs[@]}"; do
    if grep -q "\"${dep%:*}\"" "$pkg_json" 2>/dev/null; then
      log_warning "Deprecated package '${dep%:*}' found - consider migrating to alternative"
      vuln_found=true
    fi
  done
  
  if [[ "$vuln_found" == false ]]; then
    log_success "No obvious vulnerable patterns detected"
  fi
  
  return 0
}

check_ci_install_method() {
  local pkg_dir="$1"
  local pkg_name="$2"
  local pkg_json="${pkg_dir}/package.json"
  
  echo ""
  echo -e "${BOLD}[${pkg_name}] Checking CI install method recommendation...${NC}"
  
  if [[ ! -f "$pkg_json" ]]; then
    log_info "package.json not found, skipping CI check"
    return 0
  fi
  
  # Check if ci:install script exists
  local has_ci_install
  has_ci_install=$(grep -E '"ci:install"' "$pkg_json" 2>/dev/null || echo "")
  
  if [[ -n "$has_ci_install" ]]; then
    # Verify it uses npm ci
    if grep -A1 '"ci:install"' "$pkg_json" | grep -q "npm ci"; then
      log_success "CI install script uses 'npm ci' (correct)"
    else
      log_warning "CI install script found but doesn't use 'npm ci'"
      echo "     Recommendation: Use 'npm ci' for reproducible CI builds"
    fi
  else
    log_info "No 'ci:install' script defined"
    echo "     Recommendation: Add \"ci:install\": \"npm ci\" to package.json scripts"
  fi
  
  # Check for common anti-patterns in scripts
  local uses_npm_install_in_ci
  uses_npm_install_in_ci=$(grep -E '"(ci|build|deploy):.*"' "$pkg_json" 2>/dev/null | grep "npm install" || echo "")
  
  if [[ -n "$uses_npm_install_in_ci" ]]; then
    log_warning "Found 'npm install' in CI-related scripts:"
    echo "$uses_npm_install_in_ci" | sed 's/^/     /'
    echo "     Consider using 'npm ci' for deterministic builds"
  fi
  
  return 0
}

check_npm_audit() {
  local pkg_dir="$1"
  local pkg_name="$2"
  
  echo ""
  echo -e "${BOLD}[${pkg_name}] Running npm audit summary...${NC}"
  
  if ! command_exists npm; then
    log_info "npm not available, skipping audit"
    return 0
  fi
  
  # Run audit and capture output
  local audit_output
  local audit_exit_code
  
  set +e
  audit_output=$(cd "$pkg_dir" && npm audit --audit-level=moderate 2>&1)
  audit_exit_code=$?
  set -e
  
  # Parse results
  if [[ $audit_exit_code -eq 0 ]]; then
    log_success "No known vulnerabilities (or all below threshold)"
  else
    # Extract vulnerability counts
    local vuln_summary
    vuln_summary=$(echo "$audit_output" | grep -E "found [0-9]+ vulnerabilities" || true)
    
    if [[ -n "$vuln_summary" ]]; then
      log_warning "Vulnerabilities found:"
      echo "     $vuln_summary"
      
      # Show fix command
      echo ""
      echo "     To fix: cd ${pkg_dir} && npm audit fix"
    else
      log_info "Audit completed with exit code ${audit_exit_code}"
    fi
  fi
  
  return 0
}

# ── Main Execution ──────────────────────────────────────────────────────────

main() {
  parse_args "$@"
  
  # Print header
  echo -e "${BOLD}${CYAN}=================================================================${NC}"
  echo -e "${BOLD}${CYAN}  TERONK V57 — Dependency Pinning Verification${NC}"
  echo -e "${BOLD}${CYAN}=================================================================${NC}"
  echo ""
  echo "Timestamp: $(date -Iseconds)"
  echo "Project root: $PROJECT_ROOT"
  echo "Strict mode: $STRICT_MODE"
  echo "Auto-fix: $AUTO_FIX"
  
  # Verify required tools
  echo ""
  echo -e "${BOLD}Prerequisites Check:${NC}"
  
  if ! command_exists npm; then
    log_error "npm is required but not installed"
    exit 2
  fi
  log_success "npm available: $(npm --version)"
  
  local json_tool
  json_tool=$(check_json_tool)
  if [[ -z "$json_tool" ]]; then
    log_warning "Neither jq nor node available - some checks will be limited"
  else
    log_success "JSON parser available: $json_tool"
  fi
  
  # ── Root Package Checks ───────────────────────────────────────────────────
  echo ""
  echo -e "${BOLD}═══════════════════════════════════════════════════════════════${NC}"
  echo -e "${BOLD}  ROOT PACKAGE (${PROJECT_ROOT})${NC}"
  echo -e "${BOLD}═══════════════════════════════════════════════════════════════${NC}"
  
  check_lockfile_exists "$PROJECT_ROOT" "root"
  check_lockfile_sync "$PROJECT_ROOT" "root"
  check_shrinkwrap_conflicts "$PROJECT_ROOT" "root"
  check_duplicate_dependencies "$PROJECT_ROOT" "root"
  check_version_ranges "$PROJECT_ROOT" "root"
  check_insecure_sources "$PROJECT_ROOT" "root"
  check_vulnerable_patterns "$PROJECT_ROOT" "root"
  check_ci_install_method "$PROJECT_ROOT" "root"
  check_npm_audit "$PROJECT_ROOT" "root"
  
  # ── Functions Package Checks ──────────────────────────────────────────────
  local FUNCTIONS_DIR="${PROJECT_ROOT}/functions"
  
  if [[ -d "$FUNCTIONS_DIR" ]]; then
    echo ""
    echo -e "${BOLD}═══════════════════════════════════════════════════════════════${NC}"
    echo -e "${BOLD}  FUNCTIONS PACKAGE (${FUNCTIONS_DIR})${NC}"
    echo -e "${BOLD}═══════════════════════════════════════════════════════════════${NC}"
    
    check_lockfile_exists "$FUNCTIONS_DIR" "functions"
    check_lockfile_sync "$FUNCTIONS_DIR" "functions"
    check_shrinkwrap_conflicts "$FUNCTIONS_DIR" "functions"
    check_duplicate_dependencies "$FUNCTIONS_DIR" "functions"
    check_version_ranges "$FUNCTIONS_DIR" "functions"
    check_insecure_sources "$FUNCTIONS_DIR" "functions"
    check_vulnerable_patterns "$FUNCTIONS_DIR" "functions"
    check_ci_install_method "$FUNCTIONS_DIR" "functions"
    check_npm_audit "$FUNCTIONS_DIR" "functions"
  else
    echo ""
    log_info "Functions directory not found, skipping functions package checks"
  fi
  
  # ── Summary Report ────────────────────────────────────────────────────────
  echo ""
  echo -e "${BOLD}${CYAN}=================================================================${NC}"
  echo -e "${BOLD}${CYAN}  DEPENDENCY VERIFICATION SUMMARY${NC}"
  echo -e "${BOLD}${CYAN}=================================================================${NC}"
  echo ""
  echo -e "  ${BOLD}Results:${NC}"
  echo -e "    ${GREEN}✅ Info:   $INFO_COUNT${NC}"
  echo -e "    ${YELLOW}⚠ Warnings: $WARNING_COUNT${NC}"
  echo -e "    ${RED}❌ Errors: $ERROR_COUNT${NC}"
  echo ""
  
  # Determine exit code
  if [[ $ERROR_COUNT -gt 0 ]]; then
    echo -e "${RED}❌ VERIFICATION FAILED — Errors found${NC}"
    echo ""
    echo "Action Required:"
    echo "  1. Review errors above and fix critical issues"
    echo "  2. Run 'npm install' to regenerate lockfiles if needed"
    echo "  3. Consider running 'npm audit fix' for vulnerabilities"
    echo "  4. Re-run this script after fixes"
    echo ""
    exit 1
  fi
  
  if [[ $WARNING_COUNT -gt 0 ]]; then
    if [[ "$STRICT_MODE" == true ]]; then
      echo -e "${RED}❌ VERIFICATION FAILED (Strict Mode) — Warnings treated as errors${NC}"
      echo ""
      exit 1
    else
      echo -e "${YELLOW}⚠ VERIFICATION PASSED WITH WARNINGS${NC}"
      echo ""
      echo "Recommendations:"
      echo "  1. Review warnings above when convenient"
      echo "  2. Consider pinning exact versions for production stability"
      echo "  3. Migrate deprecated packages to modern alternatives"
      echo ""
      exit 0
    fi
  fi
  
  echo -e "${GREEN}✅ ALL CHECKS PASSED — Dependencies are properly configured${NC}"
  echo ""
  exit 0
}

# Run main function
main "$@"
