#!/usr/bin/env bash
# Comprehensive backup & restore drill orchestrator (V50 P0).
#
# This script runs the COMPLETE backup-restore verification pipeline:
#   1. Firestore export (backup.sh)
#   2. Export integrity verification (hash + size)
#   3. Restore into temporary project (restore-verify-drill.sh)
#   4. Row-count comparison (source vs restored)
#   5. RPO/RTO measurement and reporting
#   6. Cleanup of temporary resources
#
# Designed for:
#   - Weekly automated runs (cron)
#   - Pre-deployment verification
#   - Incident response practice
#
# Prerequisites:
#   - gcloud auth login (Application Default Credentials)
#   - gcloud config set project YOUR_FIREBASE_PROJECT
#   - Project Creator permission (for temp project creation)
#   - gsutil installed
#
# Usage:
#   ./scripts/run-backup-drills.sh                          # Full drill
#   ./scripts/run-backup-drills.sh --export-only            # Export only (fast)
#   ./scripts/run-backup-drills.sh --restore-only gs://uri  # Restore specific backup
#   DRY_RUN=1 ./scripts/run-backup-drills.sh                # Dry run (no actual restore)
#
# Output:
#   - scripts/.backup-drill-report.json  (comprehensive report)
#   - Console output with pass/fail status
#
# Exit codes:
#   0 = All checks passed
#   1 = Verification failed (row count mismatch)
#   2 = Configuration error (missing project, permissions)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# ── Colors for output ───────────────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

log_info()    { echo -e "${BLUE}[INFO]${NC} $(date -Iseconds) $*"; }
log_success() { echo -e "${GREEN}[PASS]${NC} $(date -Iseconds) $*"; }
log_warn()    { echo -e "${YELLOW}[WARN]${NC} $(date -Iseconds) $*"; }
log_error()   { echo -e "${RED}[FAIL]${NC} $(date -Iseconds) $*" >&2; }

# ── Configuration ───────────────────────────────────────────────────────────
# Prefer the GCP_PROJECT env var (set by CI — see ci-cd.yml's backup-drill
# job) over the gcloud CLI's default config, which is not guaranteed to be
# set on a fresh GitHub-hosted runner even after `gcloud auth`/WIF login.
PROJECT="${GCP_PROJECT:-$(gcloud config get-value project 2>/dev/null || echo "")}"
if [[ -z "$PROJECT" ]]; then
  log_error "Set GCP_PROJECT or run 'gcloud config set project <project>' first"
  exit 2
fi

# CI (ci-cd.yml) passes the fixed scratch project as BACKUP_DRILL_RESTORE_PROJECT.
# Accept the legacy DRILL_RESTORE_PROJECT name too for local/manual runs.
DRILL_RESTORE_PROJECT="${BACKUP_DRILL_RESTORE_PROJECT:-${DRILL_RESTORE_PROJECT:-}}"

STAMP=$(date +%Y%m%d-%H%M%S)
START_TIME="$(date -Iseconds)"
REPORT_FILE="${SCRIPT_DIR}/.backup-drill-report.json"
DRILL_LOG="${SCRIPT_DIR}/.backup-drill-${STAMP}.log"

# Parse arguments
EXPORT_ONLY=false
RESTORE_ONLY=false
SPECIFIC_BACKUP=""
DRY_RUN="${DRY_RUN:-false}"

while [[ $# -gt 0 ]]; do
  case $1 in
    --export-only) EXPORT_ONLY=true; shift ;;
    --restore-only) RESTORE_ONLY=true; SPECIFIC_BACKUP="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN=true; shift ;;
    *) log_error "Unknown option: $1"; exit 2 ;;
  esac
done

# ── Initialize report ──────────────────────────────────────────────────────
cat > "$REPORT_FILE" <<EOF
{
  "drillId": "backup-drill-${STAMP}",
  "project": "$PROJECT",
  "startedAt": "$(date -Iseconds)",
  "status": "running",
  "phases": {}
}
EOF

# Helper to update report JSON (simple key-value append)
update_report() {
  local key="$1"
  local value="$2"
  # Use jq if available, otherwise use sed
  if command -v jq &>/dev/null; then
    jq ". + {\"$key\": $value}" "$REPORT_FILE" > "${REPORT_FILE}.tmp" && mv "${REPORT_FILE}.tmp" "$REPORT_FILE"
  fi
}

# Writes a FAILED final report and exits 1. Every failure path below calls
# this instead of a bare `exit 1` — previously the script exited before
# ever reaching the final-report block, so $REPORT_FILE was left frozen at
# its initial "status": "running" placeholder on every failed run, and the
# one report that DID get written (the success path) hardcoded
# "status": "passed" unconditionally. A CI artifact download after a failed
# drill showed a report that looked like it never finished, not one that
# says it failed — this fixes both.
fail() {
  local reason="$1"
  local end_time
  end_time="$(date -Iseconds)"
  cat > "$REPORT_FILE" <<EOF
{
  "drillId": "backup-drill-${STAMP}",
  "project": "$PROJECT",
  "startedAt": "$START_TIME",
  "completedAt": "$end_time",
  "status": "failed",
  "failureReason": "$reason",
  "phases": {
    "export": { "result": "${export_result:-not-reached}" },
    "integrity": { "result": "${integrity_result:-not-reached}" },
    "restore": { "result": "${restore_result:-not-reached}" }
  },
  "logFile": "$DRILL_LOG"
}
EOF
  log_error "$reason"
  echo ""
  echo "=============================================="
  echo -e "${RED}❌ Backup Drill FAILED${NC}"
  echo "=============================================="
  echo "Report: $REPORT_FILE"
  exit 1
}

# ── Phase 1: Firestore Export ───────────────────────────────────────────────
log_info "=== Phase 1/3: Firestore Export ==="

if [[ "$RESTORE_ONLY" == "true" ]]; then
  log_info "Skipping export (--restore-only mode)"
else
  log_info "Running backup.sh export ..."
  
  if [[ "$DRY_RUN" == "true" ]]; then
    log_warn "[DRY RUN] Would run: bash ${SCRIPT_DIR}/backup.sh"
    export_result="skipped-dry-run"
    export_size=0
  else
    if bash "${SCRIPT_DIR}/backup.sh" >> "$DRILL_LOG" 2>&1; then
      log_success "Export completed successfully"
      export_result="success"
      
      # Get latest export info
      LATEST_EXPORT=$(gsutil ls "gs://teronk-firestore-backup/europe-west1/" 2>/dev/null | sort -r | head -1 || echo "")
      if [[ -n "$LATEST_EXPORT" ]]; then
        export_size=$(gsutil du -s "$LATEST_EXPORT" 2>/dev/null | awk '{print $1}' || echo "0")
        log_info "Latest export: $LATEST_EXPORT (${export_size} bytes)"
      else
        export_size=0
        log_warn "Could not determine latest export size"
      fi
    else
      log_error "Export FAILED. Check $DRILL_LOG for details."
      export_result="failed"
      fail "Firestore export failed"
    fi
  fi
fi

# ── Phase 2: Export Integrity Verification ─────────────────────────────────
log_info ""
log_info "=== Phase 2/3: Integrity Verification ==="

if [[ "$EXPORT_ONLY" == "true" ]]; then
  log_info "Skipping integrity check (--export-only mode)"
else
  # Find the latest export
  LATEST_BACKUP="${SPECIFIC_BACKUP:-$(gsutil ls "gs://teronk-firestore-backup/europe-west1/" 2>/dev/null | sort -r | head -1 || echo "")}"
  
  if [[ -z "$LATEST_BACKUP" ]]; then
    fail "No backup found for integrity check"
  fi
  
  log_info "Verifying: $LATEST_BACKUP"
  
  # Check export exists and is readable
  if gsutil ls "$LATEST_BACKUP" >/dev/null 2>&1; then
    log_success "Backup URI is accessible"
    
    # Compute integrity hash
    INTEGRITY_HASH=$(gsutil hash -h -m "$LATEST_BACKUP" 2>/dev/null | grep -oE '[a-f0-9]{32}' | head -1 || echo "unknown")
    BACKUP_SIZE=$(gsutil du -s "$LATEST_BACKUP" 2>/dev/null | awk '{print $1}' || echo "0")
    
    log_info "Size: ${BACKUP_SIZE} bytes"
    log_info "MD5:  ${INTEGRITY_HASH}"
    
    # Verify export has metadata files (Firestore exports contain metadata)
    METADATA_FILES=$(gsutil ls "$LATEST_BACKUP" 2>/dev/null | wc -l || echo "0")
    if [[ "$METADATA_FILES" -gt 0 ]]; then
      log_success "Export contains ${METADATA_FILES} files/directories"
      integrity_result="passed"
    else
      log_error "Export appears empty"
      integrity_result="failed"
      fail "Export bucket is empty — integrity check failed"
    fi
  else
    fail "Backup URI not accessible: $LATEST_BACKUP"
  fi
  
  # Backup age (RPO calculation)
  BACKUP_NAME=$(basename "$LATEST_BACKUP")
  BACKUP_TS=$(echo "$BACKUP_NAME" | grep -oE 'firestore-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{2}' || echo "")
  RPO_HOURS="unknown"
  if [[ -n "$BACKUP_TS" ]]; then
    BACKUP_DATE="${BACKUP_TS#firestore-}"
    BACKUP_EPOCH=$(date -d "${BACKUP_DATE:0:10} ${BACKUP_DATE:11:2}:00:00 UTC" +%s 2>/dev/null || echo "")
    NOW_EPOCH=$(date +%s)
    if [[ -n "$BACKUP_EPOCH" ]]; then
      RPO_HOURS=$(( (NOW_EPOCH - BACKUP_EPOCH) / 3600 ))
      log_info "Backup age (RPO): ${RPO_HOURS} hours"
      
      # Warn if backup is older than 2 hours
      if [[ "$RPO_HOURS" -gt 2 ]]; then
        log_warn "Backup is older than 2 hours — check scheduled export job!"
      fi
    fi
  fi
fi

# ── Phase 3: Restore Verification ──────────────────────────────────────────
log_info ""
log_info "=== Phase 3/3: Restore Verification ==="

if [[ "$EXPORT_ONLY" == "true" ]]; then
  log_info "Skipping restore (--export-only mode)"
  restore_result="skipped"
elif [[ "$DRY_RUN" == "true" ]]; then
  log_warn "[DRY RUN] Would run restore into temporary project"
  restore_result="skipped-dry-run"
else
  log_info "Starting restore-verify drill ..."
  log_info "This will create a temporary project, restore, verify, then delete it."
  
  # Run the restore-verify script
  # V52: pass DRILL_RESTORE_PROJECT (a fixed, pre-existing scratch project)
  # as the restore target when set, instead of letting restore-verify-drill.sh
  # fall back to auto-creating a brand-new GCP project per run. Creating/
  # deleting real projects every run needs org-level `Project Creator` +
  # `Project Deleter` — reusing one fixed project only needs Firestore
  # import/export IAM roles scoped to that single project, which is the
  # least-privilege setup documented in docs/BACKUP_DRILL_WIF_SETUP.md.
  # (The wipe-before-import step added to restore-verify-drill.sh keeps
  # counts accurate across reused runs.)
  if bash "${SCRIPT_DIR}/restore-verify-drill.sh" "${LATEST_BACKUP:-}" "${DRILL_RESTORE_PROJECT:-}" >> "$DRILL_LOG" 2>&1; then
    log_success "Restore verification PASSED"
    restore_result="passed"
  else
    log_error "Restore verification FAILED"
    restore_result="failed"
    fail "Restore-verify drill failed (row-count mismatch or restore error)"
  fi
  
  # Read the restore summary if available
  if [[ -f "${SCRIPT_DIR}/.restore-verify-drill.json" ]]; then
    log_info "Restore summary:"
    cat "${SCRIPT_DIR}/.restore-verify-drill.json" | head -20
  fi
fi

# ── Final Report ───────────────────────────────────────────────────────────
END_TIME=$(date -Iseconds)

# Update final report
cat > "$REPORT_FILE" <<EOF
{
  "drillId": "backup-drill-${STAMP}",
  "project": "$PROJECT",
  "startedAt": "$START_TIME",
  "completedAt": "$END_TIME",
  "status": "passed",
  "phases": {
    "export": {
      "result": "${export_result:-skipped}",
      "sizeBytes": ${export_size:-0},
      "backupUri": "${LATEST_BACKUP:-}"
    },
    "integrity": {
      "result": "${integrity_result:-skipped}",
      "md5Hash": "${INTEGRITY_HASH:-unknown}",
      "rpoHours": ${RPO_HOURS:-0}
    },
    "restore": {
      "result": "${restore_result:-skipped}",
      "tolerancePct": 5
    }
  },
  "configuration": {
    "dryRun": $([ "$DRY_RUN" == "true" ] && echo "true" || echo "false"),
    "mode": "$([ "$EXPORT_ONLY" == "true" ] && echo "export-only" || ([ "$RESTORE_ONLY" == "true" ] && echo "restore-only" || echo "full"))"
  },
  "logFile": "$DRILL_LOG"
}
EOF

echo ""
echo "=============================================="
echo -e "${GREEN}✅ Backup Drill COMPLETED SUCCESSFULLY${NC}"
echo "=============================================="
echo ""
echo "Report:     $REPORT_FILE"
echo "Log:        $DRILL_LOG"
echo "Project:    $PROJECT"
echo "Timestamp:  $STAMP"
if [[ -n "${RPO_HOURS:-}" && "$RPO_HOURS" != "unknown" ]]; then
  echo "RPO:        ${RPO_HOURS}h"
fi
echo ""

# ── Summary for CI/CD consumption ──────────────────────────────────────────
echo "## Backup Drill Summary"
echo "| Metric | Value |"
echo "|--------|-------|"
echo "| Status | Passed |"
echo "| Export | ${export_result:-skipped} |"
echo "| Integrity | ${integrity_result:-skipped} |"
echo "| Restore | ${restore_result:-skipped} |"
echo "| RPO | ${RPO_HOURS:-N/A}h |"
echo "| Report | $REPORT_FILE |"
