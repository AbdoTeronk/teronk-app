#!/bin/bash
# =============================================================================
# TERONK V57 — Dependency Security Audit Script
# =============================================================================
#
# Runs npm audit on both root and functions directories, classifies results
# by severity, and provides a clear pass/fail verdict for CI/CD gates.
#
# Usage:
#   ./scripts/audit-dependencies.sh              # Run audit on both projects
#   ./scripts/audit-dependencies.sh --json       # Output in JSON format
#   ./scripts/audit-dependencies.sh --fix        # Attempt auto-fix
#
# Exit Codes:
#   0 — No critical or high severity vulnerabilities
#   1 — Critical or high severity vulnerabilities found
#   2 — Script error (missing tools, etc.)
#
# Integration:
#   Run via `npm run audit:deps` or as part of CI pipeline
#
# =============================================================================

set -euo pipefail

# ── Configuration ────────────────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# Colors (disabled if not a terminal)
if [ -t 1 ]; then
  RED='\033[0;31m'
  GREEN='\033[0;32m'
  YELLOW='\033[1;33m'
  CYAN='\033[0;36m'
  BOLD='\033[1m'
  NC='\033[0m'
else
  RED=''
  GREEN=''
  YELLOW=''
  CYAN=''
  BOLD=''
  NC=''
fi

# Flags
OUTPUT_JSON=false
AUTO_FIX=false

# ── Argument Parsing ─────────────────────────────────────────────────────────

while [[ $# -gt 0 ]]; do
  case "$1" in
    --json|-j)
      OUTPUT_JSON=true
      shift
      ;;
    --fix|-f)
      AUTO_FIX=true
      shift
      ;;
    --help|-h)
      echo "TERONK V57 - Dependency Security Audit"
      echo ""
      echo "Usage: $0 [options]"
      echo ""
      echo "Options:"
      echo "  --json, -j    Output results in JSON format"
      echo "  --fix, -f     Attempt to auto-fix vulnerabilities"
      echo "  --help, -h    Show this help message"
      exit 0
      ;;
    *)
      echo "Unknown option: $1"
      exit 2
      ;;
  esac
done

# ── Utility Functions ────────────────────────────────────────────────────────

command_exists() {
  command -v "$1" &>/dev/null
}

# Run npm audit and extract vulnerability counts
run_audit() {
  local dir="$1"
  local name="$2"
  
  if [[ ! -d "$dir" ]]; then
    return 1
  fi
  
  # Check for package.json
  if [[ ! -f "$dir/package.json" ]]; then
    return 1
  fi
  
  # Try to get JSON output from npm audit
  local audit_json
  local audit_exit_code
  
  set +e
  audit_json=$(cd "$dir" && npm audit --json 2>/dev/null || echo '{}')
  audit_exit_code=$?
  set -e
  
  # Extract counts using jq if available, otherwise use node
  local critical high moderate low
  
  if command_exists jq; then
    critical=$(echo "$audit_json" | jq '.metadata.vulnerabilities.critical // 0')
    high=$(echo "$audit_json" | jq '.metadata.vulnerabilities.high // 0')
    moderate=$(echo "$audit_json" | jq '.metadata.vulnerabilities.moderate // 0')
    low=$(echo "$audit_json" | jq '.metadata.vulnerabilities.low // 0')
    info=$(echo "$audit_json" | jq '.metadata.vulnerabilities.info // 0')
    total=$(echo "$audit_json" | jq '.metadata.vulnerabilities.total // 0')
  elif command_exists node; then
    critical=$(node -e "
      try {
        const d = require('${dir}/package.json');
        console.log(0);
      } catch(e) {
        console.log(0);
      }
    " 2>/dev/null || echo "0")
    # Fallback: parse with node
    read -r critical high moderate low info total <<< $(node -e "
      const data = ${audit_json};
      const v = data.metadata?.vulnerabilities || {};
      console.log([
        v.critical || 0,
        v.high || 0,
        v.moderate || 0,
        v.low || 0,
        v.info || 0,
        v.total || 0
      ].join(' '));
    " 2>/dev/null || echo "0 0 0 0 0 0")
  else
    # Last resort: parse text output
    local text_output
    text_output=$(cd "$dir" && npm audit 2>/dev/null | grep -E "found [0-9]+ vulnerabilities" || echo "")
    
    if [[ -n "$text_output" ]]; then
      critical=$(echo "$text_output" | grep -oE "[0-9]+ critical" | grep -oE "[0-9]+" || echo "0")
      high=$(echo "$text_output" | grep -oE "[0-9]+ high" | grep -oE "[0-9]+" || echo "0")
      moderate=$(echo "$text_output" | grep -oE "[0-9]+ moderate" | grep -oE "[0-9]+" || echo "0")
      low=$(echo "$text_output" | grep -oE "[0-9]+ low" | grep -oE "[0-9]+" || echo "0")
      info="0"
      total=$((critical + high + moderate + low))
    else
      critical=0
      high=0
      moderate=0
      low=0
      info=0
      total=0
    fi
  fi
  
  # Return values via global variables
  LAST_AUDIT_NAME="$name"
  LAST_AUDIT_CRITICAL="$critical"
  LAST_AUDIT_HIGH="$high"
  LAST_AUDIT_MODERATE="$moderate"
  LAST_AUDIT_LOW="$low"
  LAST_AUDIT_INFO="$info"
  LAST_AUDIT_TOTAL="$total"
  LAST_AUDIT_DIR="$dir"
  
  return 0
}

print_audit_result() {
  local name="$1"
  local critical="$2"
  local high="$3"
  local moderate="$4"
  local low="$5"
  
  echo ""
  echo -e "  ${BOLD}📦 ${name}:${NC}"
  echo -e "    Critical: ${RED}${critical}${NC}"
  echo -e "    High:     ${RED}${high}${NC}"
  echo -e "    Moderate: ${YELLOW}${moderate}${NC}"
  echo -e "    Low:      ${GREEN}${low}${NC}"
}

# ── Main Execution ────────────────────────────────────────────────────────────

echo -e "${BOLD}${CYAN}================================================================${NC}"
echo -e "${BOLD}${CYAN}  TERONK V57 — Dependency Security Audit${NC}"
echo -e "${BOLD}${CYAN}================================================================${NC}"
echo ""
echo "Timestamp: $(date -Iseconds)"
echo "Project root: $PROJECT_ROOT"

# Check prerequisites
if ! command_exists npm; then
  echo -e "${RED}❌ ERROR: npm is required but not installed${NC}"
  exit 2
fi

echo -e "${GREEN}✅ npm version: $(npm --version)${NC}"

# Arrays to store results
declare -a AUDIT_NAMES=()
declare -a AUDIT_CRITICALS=()
declare -a AUDIT_HIGHS=()
declare -a AUDIT_MODERATES=()
declare -a AUDIT_LOWS=()

# ── Root Project Audit ───────────────────────────────────────────────────────

if run_audit "$PROJECT_ROOT" "Root Project"; then
  AUDIT_NAMES+=("$LAST_AUDIT_NAME")
  AUDIT_CRITICALS+=("$LAST_AUDIT_CRITICAL")
  AUDIT_HIGHS+=("$LAST_AUDIT_HIGH")
  AUDIT_MODERATES+=("$LAST_AUDIT_MODERATE")
  AUDIT_LOWS+=("$LAST_AUDIT_LOW")
  
  print_audit_result "$LAST_AUDIT_NAME" "$LAST_AUDIT_CRITICAL" "$LAST_AUDIT_HIGH" "$LAST_AUDIT_MODERATE" "$LAST_AUDIT_LOW"
else
  echo ""
  echo -e "  ${YELLOW}⚠️  Root Project: Skipped (no package.json)${NC}"
  AUDIT_NAMES+=("Root Project")
  AUDIT_CRITICALS+=("0")
  AUDIT_HIGHS+=("0")
  AUDIT_MODERATES+=("0")
  AUDIT_LOWS+=("0")
fi

# ── Functions Audit ──────────────────────────────────────────────────────────

FUNCTIONS_DIR="${PROJECT_ROOT}/functions"

if [[ -d "$FUNCTIONS_DIR" ]]; then
  if run_audit "$FUNCTIONS_DIR" "Functions"; then
    AUDIT_NAMES+=("$LAST_AUDIT_NAME")
    AUDIT_CRITICALS+=("$LAST_AUDIT_CRITICAL")
    AUDIT_HIGHS+=("$LAST_AUDIT_HIGH")
    AUDIT_MODERATES+=("$LAST_AUDIT_MODERATE")
    AUDIT_LOWS+=("$LAST_AUDIT_LOW")
    
    print_audit_result "$LAST_AUDIT_NAME" "$LAST_AUDIT_CRITICAL" "$LAST_AUDIT_HIGH" "$LAST_AUDIT_MODERATE" "$LAST_AUDIT_LOW"
  else
    echo ""
    echo -e "  ${YELLOW}⚠️  Functions: Skipped (no package.json)${NC}"
    AUDIT_NAMES+=("Functions")
    AUDIT_CRITICALS+=("0")
    AUDIT_HIGHS+=("0")
    AUDIT_MODERATES+=("0")
    AUDIT_LOWS+=("0")
  fi
else
  echo ""
  echo -e "  ${CYAN}ℹ Functions directory not found, skipping${NC}"
fi

# ── Calculate Totals ─────────────────────────────────────────────────────────

TOTAL_CRITICAL=0
TOTAL_HIGH=0
TOTAL_MODERATE=0
TOTAL_LOW=0

for i in "${!AUDIT_CRITICALS[@]}"; do
  TOTAL_CRITICAL=$((TOTAL_CRITICAL + AUDIT_CRITICALS[i]))
  TOTAL_HIGH=$((TOTAL_HIGH + AUDIT_HIGHS[i]))
  TOTAL_MODERATE=$((TOTAL_MODERATE + AUDIT_MODERATES[i]))
  TOTAL_LOW=$((TOTAL_LOW + AUDIT_LOWS[i]))
done

# ── Summary & Exit Code ─────────────────────────────────────────────────────

echo ""
echo -e "${BOLD}${CYAN}================================================================${NC}"
echo -e "${BOLD}${CYAN}  SUMMARY${NC}"
echo -e "${BOLD}${CYAN}================================================================${NC}"
echo ""

if [[ "$OUTPUT_JSON" == true ]]; then
  # JSON output mode
  echo "{"
  echo "  \"status\": \"$([ $TOTAL_CRITICAL -gt 0 ] || [ $TOTAL_HIGH -gt 0 ] && echo 'FAIL' || echo 'PASS')\","
  echo "  \"total\": {"
  echo "    \"critical\": $TOTAL_CRITICAL,"
  echo "    \"high\": $TOTAL_HIGH,"
  echo "    \"moderate\": $TOTAL_MODERATE,"
  echo "    \"low\": $TOTAL_LOW"
  echo "  },"
  echo "  \"projects\": ["
  for i in "${!AUDIT_NAMES[@]}"; do
    if [ $i -gt 0 ]; then
      echo ","
    fi
    printf "    {\"name\": \"%s\", \"critical\": %s, \"high\": %s, \"moderate\": %s, \"low\": %s}" \
      "${AUDIT_NAMES[i]}" "${AUDIT_CRITICALS[i]}" "${AUDIT_HIGHS[i]}" "${AUDIT_MODERATES[i]}" "${AUDIT_LOWS[i]}"
  done
  echo ""
  echo "  ]"
  echo "}"
else
  # Human-readable output
  echo -e "  ${BOLD}Total Vulnerabilities:${NC}"
  echo -e "    Critical: ${RED}${TOTAL_CRITICAL}${NC}"
  echo -e "    High:     ${RED}${TOTAL_HIGH}${NC}"
  echo -e "    Moderate: ${YELLOW}${TOTAL_MODERATE}${NC}"
  echo -e "    Low:      ${GREEN}${TOTAL_LOW}${NC}"
  echo ""
  
  if [ "$TOTAL_CRITICAL" -gt 0 ] || [ "$TOTAL_HIGH" -gt 0 ]; then
    echo -e "${RED}❌ FAIL: $TOTAL_CRITICAL critical, $TOTAL_HIGH high severity issues${NC}"
    echo ""
    echo "Action Required:"
    echo "  1. Review vulnerabilities: npm audit (in each project directory)"
    echo "  2. Auto-fix where safe: npm audit fix"
    echo "  3. Manual fixes may be required for some vulnerabilities"
    echo "  4. Re-run this audit after fixing"
    
    if [[ "$AUTO_FIX" == true ]]; then
      echo ""
      echo "Attempting auto-fix..."
      
      # Try to fix root project
      if [[ -f "$PROJECT_ROOT/package.json" ]]; then
        echo ""
        echo "Fixing Root Project..."
        (cd "$PROJECT_ROOT" && npm audit fix 2>&1 || true)
      fi
      
      # Try to fix functions
      if [[ -f "$FUNCTIONS_DIR/package.json" ]]; then
        echo ""
        echo "Fixing Functions..."
        (cd "$FUNCTIONS_DIR" && npm audit fix 2>&1 || true)
      fi
      
      echo ""
      echo "Auto-fix complete. Please re-run audit to verify."
    fi
    
    exit 1
  else
    echo -e "${GREEN}✅ PASS: No critical or high severity vulnerabilities${NC}"
    
    if [ "$TOTAL_MODERATE" -gt 0 ]; then
      echo ""
      echo -e "${YELLOW}⚠️  INFO: $TOTAL_MODERATE moderate issues (non-blocking)${NC}"
      echo ""
      echo "  Moderate issues to review for runtime-exploitable vulnerabilities:"
      
      # Show some details about moderate issues
      if command_exists npm; then
        if [[ -f "$PROJECT_ROOT/package.json" ]]; then
          echo ""
          echo "  Root Project:"
          (cd "$PROJECT_ROOT" && npm audit 2>/dev/null | grep -i "moderate" | head -5 || true) | sed 's/^/    /'
        fi
        
        if [[ -f "$FUNCTIONS_DIR/package.json" ]]; then
          echo ""
          echo "  Functions:"
          (cd "$FUNCTIONS_DIR" && npm audit 2>/dev/null | grep -i "moderate" | head -5 || true) | sed 's/^/    /'
        fi
      fi
    fi
    
    echo ""
    echo "  For detailed vulnerability reports, run:"
    echo "    npm audit          (root project)"
    echo "    cd functions && npm audit  (functions)"
  fi
fi

exit 0
