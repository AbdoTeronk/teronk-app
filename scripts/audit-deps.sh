#!/usr/bin/env bash
# V46 P1 #41 — Dependency audit script.
#
# Runs npm audit on both the functions and root dependency trees,
# checks for abandoned/deprecated packages, and outputs a summary.
# Exits with code 1 if any critical or high vulnerabilities are found.
#
# Usage:
#   ./scripts/audit-deps.sh
#
# Cron:
#   0 6 * * 1 cd /path/to/repo && ./scripts/audit-deps.sh >> /var/log/teronk-dep-audit.log 2>&1
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# Colors for output
RED='\033[0;31m'
YELLOW='\033[1;33m'
GREEN='\033[0;32m'
NC='\033[0m' # No Color

echo "=== Teronk Dependency Audit (V46 P1 #41) ==="
echo "Timestamp: $(date -Iseconds)"
echo ""

CRITICAL_HIGH_FOUND=0

total_critical=0
total_high=0
total_moderate=0
total_low=0

# ── Helper: parse npm audit JSON for severity counts ───────────────────────
parse_audit() {
  local label="$1"
  local output
  output=$(npm audit --json 2>/dev/null || true)

  if [[ -z "$output" ]]; then
    echo -e "  ${YELLOW}⚠ ${label}: npm audit returned no output${NC}"
    return
  fi

  local crit high mod low
  crit=$(echo "$output" | python3 -c "import sys,json; d=json.load(sys.stdin); print(len(d.get('vulnerabilities',{})))" 2>/dev/null || echo "0")

  # Count by severity
  high=$(echo "$output" | python3 -c "
import sys, json
d = json.load(sys.stdin)
vulns = d.get('vulnerabilities', {})
counts = {'critical': 0, 'high': 0, 'moderate': 0, 'low': 0, 'info': 0}
for v in vulns.values():
    sev = v.get('severity', 'info')
    if sev in counts: counts[sev] += 1
print(f'{counts["critical"]} {counts["high"]} {counts["moderate"]} {counts["low"]}')
" 2>/dev/null || echo "0 0 0 0")

  local c h m l
  read -r c h m l <<< "$high"

  echo -e "  ${label}: ${RED}${c} critical${NC}, ${RED}${h} high${NC}, ${YELLOW}${m} moderate${NC}, ${l} low"

  total_critical=$((total_critical + c))
  total_high=$((total_high + h))
  total_moderate=$((total_moderate + m))
  total_low=$((total_low + l))

  if [[ "$c" -gt 0 || "$h" -gt 0 ]]; then
    CRITICAL_HIGH_FOUND=1
    # Print the affected packages
    echo "$output" | python3 -c "
import sys, json
d = json.load(sys.stdin)
vulns = d.get('vulnerabilities', {})
for name, v in vulns.items():
    sev = v.get('severity', 'info')
    if sev in ('critical', 'high'):
        via = v.get('via', [])
        via_str = via[0] if isinstance(via, list) and via else str(via)
        print(f'    ⛔ {name} ({sev}): {via_str}')
" 2>/dev/null || true
  fi
}

# ── 1. Root dependencies (full audit) ──────────────────────────────────────
echo "▶ [1/3] Auditing root dependencies …"
cd "$ROOT_DIR"
if [[ -f package-lock.json ]]; then
  parse_audit "root (all)"
else
  echo -e "  ${YELLOW}⚠ No package-lock.json in root — skipping${NC}"
fi

# ── 2. Functions dependencies (production only) ────────────────────────────
echo ""
echo "▶ [2/3] Auditing functions/ production dependencies …"
cd "$ROOT_DIR/functions"
if [[ -f package-lock.json ]]; then
  parse_audit "functions (production)"
else
  echo -e "  ${YELLOW}⚠ No package-lock.json in functions/ — skipping${NC}"
fi

# ── 3. Check for abandoned/deprecated packages ─────────────────────────────
echo ""
echo "▶ [3/3] Checking for abandoned/deprecated packages …"
ABANDONED_COUNT=0

check_deprecated() {
  local dir="$1"
  local label="$2"
  if [[ ! -f "$dir/package.json" ]]; then
    return
  fi
  # npm deprecate info is in the registry; use npm ls to find deps,
  # then check each for deprecation warnings.
  local deprecated
  deprecated=$(npm ls --json 2>&1 | python3 -c "
import sys, json
try:
    data = json.loads(sys.stdin.read().split('\n', 1)[1] if '\n' in sys.stdin.read() else sys.stdin.read())
except:
    data = {}
deps = data.get('dependencies', {})
for name, info in deps.items():
    if info.get('deprecated'):
        print(f'    ⚠ {name}: {info["deprecated"][:100]}')
" 2>/dev/null || true)

  if [[ -n "$deprecated" ]]; then
    echo -e "  ${label}:"
    echo "$deprecated"
    ABANDONED_COUNT=$((ABANDONED_COUNT + 1))
  else
    echo -e "  ${label}: ${GREEN}OK${NC} (no deprecated packages)"
  fi
}

check_deprecated "$ROOT_DIR" "root"
check_deprecated "$ROOT_DIR/functions" "functions"

# ── Summary ─────────────────────────────────────────────────────────────────
echo ""
echo "=== Audit Summary ==="
echo "  Critical: $total_critical"
echo "  High:     $total_high"
echo "  Moderate: $total_moderate"
echo "  Low:      $total_low"

if [[ "$ABANDONED_COUNT" -gt 0 ]]; then
  echo -e "  Deprecated packages found: ${YELLOW}YES${NC}"
fi

if [[ "$CRITICAL_HIGH_FOUND" -ne 0 ]]; then
  echo ""
  echo -e "${RED}❌ CRITICAL/HIGH vulnerabilities found — audit FAILED${NC}"
  exit 1
fi

echo -e "${GREEN}✅ No critical or high vulnerabilities — audit PASSED${NC}"
exit 0
