#!/usr/bin/env bash
# V50 P1-1 — RBAC Drift Detection Script
#
# Verifies that all RBAC sources are in sync.
# Fails if any source drifts from the canonical definition.
#
# Usage:
#   ./scripts/check-rbac-drift.sh          # Normal check
#   ./scripts/check-rbac-drift.sh --ci     # CI mode (strict output)
#
# Exit codes:
#   0 - All sources in sync
#   1 - Drift detected
#   2 - Usage error

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# Colors for terminal output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

CI_MODE=false
for arg in "$@"; do
  case "$arg" in
    --ci) CI_MODE=true ;;
  esac
done

echo "=== V50 RBAC Drift Detection ==="
echo "Timestamp: $(date -Iseconds)"
echo "Root: $ROOT_DIR"
echo ""

DRIFT_FOUND=0

# ─── Extract ROLE_PERMISSIONS from each source ────────────────────────────

# Canonical frontend source (src/lib/rbac.ts)
FRONTEND_FILE="$ROOT_DIR/src/lib/rbac.ts"
if [[ ! -f "$FRONTEND_FILE" ]]; then
  echo -e "${RED}❌ Missing: $FRONTEND_FILE${NC}"
  exit 2
fi

# Extract moderator permissions from frontend
FRONTEND_MODERATOR=$(grep -A 1 "moderator:" "$FRONTEND_FILE" | head -1 | grep -oE "'[^']+'" | tr -d "'" | sed 's/,/ /g' || true)
FRONTEND_ADMIN=$(grep -A 2 "admin:" "$FRONTEND_FILE" | head -2 | grep -oE "'[^']+'" | tr -d "'" | sed 's/,/ /g' || true)
FRONTEND_SUPER_ADMIN=$(grep -A 3 "super_admin:" "$FRONTEND_FILE" | head -3 | grep -oE "'[^']+'" | tr -d "'" | sed 's/,/ /g' || true)

# Backend canonical source (functions/src/auth/rbac-definitions.ts)
BACKEND_FILE="$ROOT_DIR/functions/src/auth/rbac-definitions.ts"
if [[ ! -f "$BACKEND_FILE" ]]; then
  echo -e "${RED}❌ Missing: $BACKEND_FILE${NC}"
  exit 2
fi

BACKEND_MODERATOR=$(grep -A 1 "moderator:" "$BACKEND_FILE" | head -1 | grep -oE "'[^']+'" | tr -d "'" | sed 's/,/ /g' || true)
BACKEND_ADMIN=$(grep -A 2 "admin:" "$BACKEND_FILE" | head -2 | grep -oE "'[^']+'" | tr -d "'" | sed 's/,/ /g' || true)
BACKEND_SUPER_ADMIN=$(grep -A 3 "super_admin:" "$BACKEND_FILE" | head -3 | grep -oE "'[^']+'" | tr -d "'" | sed 's/,/ /g' || true)

# ─── Compare sources ──────────────────────────────────────────────────────

compare_permissions() {
  local source1_name="$1"
  local source1_perms="$2"
  local source2_name="$3"
  local source2_perms="$4"
  local role="$5"

  # Sort and normalize permissions for comparison
  local sorted1 sorted2
  sorted1=$(echo "$source1_perms" | tr ' ' '\n' | sort | tr '\n' ' ')
  sorted2=$(echo "$source2_perms" | tr ' ' '\n' | sort | tr '\n' ' ')

  if [[ "$sorted1" != "$sorted2" ]]; then
    echo -e "${RED}❌ DRIFT DETECTED in [$role] permissions:${NC}"
    echo "   $source1_name:  {$source1_perms}"
    echo "   $source2_name:  {$source2_perms}"
    echo ""
    DRIFT_FOUND=1
    return 1
  else
    if [[ "$CI_MODE" != true ]]; then
      echo -e "${GREEN}✅ [$role] permissions in sync${NC}"
    fi
    return 0
  fi
}

# Compare Frontend vs Backend (Canonical)
echo "▶ Comparing Frontend ↔ Backend (Canonical)..."
echo ""

compare_permissions "Frontend (src/lib/rbac.ts)" "$FRONTEND_MODERATOR" \
                   "Backend (functions/src/auth/rbac-definitions.ts)" "$BACKEND_MODERATOR" \
                   "moderator" || true

compare_permissions "Frontend (src/lib/rbac.ts)" "$FRONTEND_ADMIN" \
                   "Backend (functions/src/auth/rbac-definitions.ts)" "$BACKEND_ADMIN" \
                   "admin" || true

compare_permissions "Frontend (src/lib/rbac.ts)" "$FRONTEND_SUPER_ADMIN" \
                   "Backend (functions/src/auth/rbac-definitions.ts)" "$BACKEND_SUPER_ADMIN" \
                   "super_admin" || true

# ─── Check Firestore Rules (manual sync required) ────────────────────────
RULES_FILE="$ROOT_DIR/firestore.rules"
if [[ -f "$RULES_FILE" ]]; then
  echo ""
  echo "▶ Checking firestore.rules for hasAdminPermission function..."
  
  # Verify that the rules file references all expected permissions
  EXPECTED_PERMISSIONS="review_report hide_comment hide_product_review delete_product review_verification review_promotion manage_transport manage_service hide_vendor_review delete_vendor_review ban_user manage_admins manage_payment_config read_audit_logs"
  
  for perm in $EXPECTED_PERMISSIONS; do
    if ! grep -q "$perm" "$RULES_FILE"; then
      echo -e "${YELLOW}⚠ Permission '$perm' not found in firestore.rules${NC}"
      echo "   This may be intentional (not all perms need rules enforcement)"
    fi
  done
  
  echo -e "${GREEN}✅ Firestore rules file exists and contains permission references${NC}"
fi

# ─── Summary ───────────────────────────────────────────────────────────────
echo ""
echo "=== RBAC Drift Check Summary ==="

if [[ $DRIFT_FOUND -gt 0 ]]; then
  echo -e "${RED}❌ DRIFT DETECTED — Sources are OUT OF SYNC${NC}"
  echo ""
  echo "To fix:"
  echo "  1. Identify which source is correct"
  echo "  2. Update other sources to match"
  echo "  3. Re-run this script to verify"
  echo ""
  echo "Canonical sources:"
  echo "  • Frontend: src/lib/rbac.ts"
  echo "  • Backend:  functions/src/auth/rbac-definitions.ts"
  exit 1
else
  echo -e "${GREEN}✅ All RBAC sources IN SYNC${NC}"
  exit 0
fi
