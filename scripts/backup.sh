#!/usr/bin/env bash
# V46 P0 #47 — Firestore backup script.
#
# Exports all Firestore collections, backs up firestore.rules,
# firestore.indexes.json, and firebase.json into a timestamped
# backup directory. Designed to be run as a cron job.
#
# Prerequisites:
#   - gcloud auth login (Application Default Credentials)
#   - gcloud config set project YOUR_FIREBASE_PROJECT
#   - gsutil (for GCS operations)
#   - Write access to the backup GCS bucket.
#
# Usage:
#   ./scripts/backup.sh [GCS_BUCKET]
#
# Cron (hourly):
#   0 * * * * cd /path/to/repo && ./scripts/backup.sh gs://teronk-firestore-backup >> /var/log/teronk-backup.log 2>&1
#
# Environment variables:
#   BACKUP_BUCKET — GCS bucket for Firestore exports (default: gs://teronk-firestore-backup)
#   BACKUP_LOCAL_DIR — Local directory for config backups (default: /tmp/teronk-backups)
#   BACKUP_RETAIN_LOCAL — Number of local backups to retain (default: 72 = 3 days)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# ── Configuration ───────────────────────────────────────────────────────────
# Prefer GCP_PROJECT (set by CI) over gcloud's default config, which a fresh
# GitHub-hosted runner may not have set even after WIF auth.
PROJECT="${GCP_PROJECT:-$(gcloud config get-value project 2>/dev/null || echo "")}"
if [[ -z "$PROJECT" ]]; then
  echo "ERROR: set GCP_PROJECT or run 'gcloud config set project <project>' first" >&2
  exit 2
fi

BACKUP_BUCKET="${1:-${BACKUP_BUCKET:-gs://teronk-firestore-backup}}"
BACKUP_LOCAL_DIR="${BACKUP_LOCAL_DIR:-/tmp/teronk-backups}"
BACKUP_RETAIN_LOCAL="${BACKUP_RETAIN_LOCAL:-72}"
STAMP=$(date +%Y%m%d-%H%M%S)
LOG_PREFIX="[backup $STAMP]"

# Timestamped directories
EXPORT_PATH="${BACKUP_BUCKET}/europe-west1/firestore-export-${STAMP}"
LOCAL_BACKUP_DIR="${BACKUP_LOCAL_DIR}/${PROJECT}/${STAMP}"

# ── Logging ─────────────────────────────────────────────────────────────────
log() {
  echo "${LOG_PREFIX} $(date -Iseconds) $*"
}

log_error() {
  echo "${LOG_PREFIX} $(date -Iseconds) ERROR: $*" >&2
}

log "Starting backup for project: $PROJECT"
log "Export path: $EXPORT_PATH"
log "Local backup dir: $LOCAL_BACKUP_DIR"

# ── 1. Export all Firestore collections to GCS ─────────────────────────────
log "[1/4] Exporting Firestore to GCS …"
if gcloud firestore export "$EXPORT_PATH" --project "$PROJECT" --quiet 2>&1; then
  # Verify the export produced output.
  if gsutil ls "$EXPORT_PATH" >/dev/null 2>&1; then
    EXPORT_SIZE=$(gsutil du -s "$EXPORT_PATH" 2>/dev/null | awk '{print $1}' || echo "unknown")
    log "  ✅ Firestore export complete (${EXPORT_SIZE} bytes)"
  else
    log_error "  ❌ Export bucket is empty after export — export failed silently"
    exit 1
  fi
else
  log_error "  ❌ Firestore export command failed"
  exit 1
fi

# ── 2. Create local backup directory ────────────────────────────────────────
log "[2/4] Backing up config files …"
mkdir -p "$LOCAL_BACKUP_DIR"

# Backup firestore.rules
if [[ -f "$ROOT_DIR/firestore.rules" ]]; then
  cp "$ROOT_DIR/firestore.rules" "$LOCAL_BACKUP_DIR/firestore.rules"
  log "  ✅ Backed up firestore.rules"
else
  log "  ⚠ firestore.rules not found at $ROOT_DIR/firestore.rules"
fi

# Backup firestore.indexes.json
if [[ -f "$ROOT_DIR/firestore.indexes.json" ]]; then
  cp "$ROOT_DIR/firestore.indexes.json" "$LOCAL_BACKUP_DIR/firestore.indexes.json"
  log "  ✅ Backed up firestore.indexes.json"
else
  log "  ⚠ firestore.indexes.json not found at $ROOT_DIR/firestore.indexes.json"
fi

# Backup firebase.json
if [[ -f "$ROOT_DIR/firebase.json" ]]; then
  cp "$ROOT_DIR/firebase.json" "$LOCAL_BACKUP_DIR/firebase.json"
  log "  ✅ Backed up firebase.json"
else
  log "  ⚠ firebase.json not found at $ROOT_DIR/firebase.json"
fi

# Backup storage.rules if it exists
if [[ -f "$ROOT_DIR/storage.rules" ]]; then
  cp "$ROOT_DIR/storage.rules" "$LOCAL_BACKUP_DIR/storage.rules"
  log "  ✅ Backed up storage.rules"
fi

# ── 3. Write a metadata file ────────────────────────────────────────────────
cat > "$LOCAL_BACKUP_DIR/backup-metadata.json" <<EOF
{
  "project": "$PROJECT",
  "timestamp": "$(date -Iseconds)",
  "stamp": "$STAMP",
  "exportPath": "$EXPORT_PATH",
  "exportSizeBytes": "${EXPORT_SIZE:-unknown}",
  "files": [
    "firestore.rules",
    "firestore.indexes.json",
    "firebase.json",
    "storage.rules"
  ]
}
EOF
log "  ✅ Wrote backup-metadata.json"

# ── 4. Prune old local backups (keep last N) ───────────────────────────────
log "[4/4] Pruning old local backups (keeping last ${BACKUP_RETAIN_LOCAL}) …"
PRUNED=0
if [[ -d "$BACKUP_LOCAL_DIR/$PROJECT" ]]; then
  ls -1d "$BACKUP_LOCAL_DIR/$PROJECT"/*/ 2>/dev/null | sort -r | tail -n +$((BACKUP_RETAIN_LOCAL + 1)) | while read -r old_dir; do
    log "  Removing old backup: $old_dir"
    rm -rf "$old_dir"
    PRUNED=$((PRUNED + 1))
  done
fi
if [[ "$PRUNED" -eq 0 ]]; then
  log "  No old backups to prune"
fi

# ── Summary ─────────────────────────────────────────────────────────────────
log "✅ Backup completed successfully"
log "  Project:         $PROJECT"
log "  Firestore export: $EXPORT_PATH"
log "  Config backup:   $LOCAL_BACKUP_DIR"
log "  Export size:     ${EXPORT_SIZE:-unknown} bytes"

exit 0
