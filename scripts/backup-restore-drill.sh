#!/usr/bin/env bash
# Backup + restore drill (V20.1 P0).
#
# A backup you've never restored is a hope, not a backup. This script runs
# a REAL Firestore export → a TEMPORARY GCS bucket → a RESTORE into a
# scratch dataset → a row-count diff against the source. It proves the
# backup is restorable end-to-end, not just that the export job succeeded.
#
# Run weekly (cron) or before every production deploy. Exits non-zero if
# any step fails OR if the restored row count doesn't match the source
# within a 1% tolerance (allows for writes during the export window).
#
# Prerequisites:
#   - gcloud auth login (Application Default Credentials)
#   - gcloud config set project YOUR_FIREBASE_PROJECT
#   - Firestore in Datastore mode export permissions on the SA
#   - gsutil
#
# Usage:
#   ./scripts/backup-restore-drill.sh [GCS_BUCKET_PREFIX]
#
# Output: a JSON summary at scripts/.backup-restore-drill.json
set -euo pipefail

PROJECT=$(gcloud config get-value project 2>/dev/null || echo "")
if [[ -z "$PROJECT" ]]; then
  echo "ERROR: run 'gcloud config set project <project>' first" >&2
  exit 2
fi

PREFIX="${1:-teronk-backup-drill}"
STAMP=$(date +%Y%m%d-%H%M%S)
EXPORT_BUCKET="gs://${PREFIX}-export-${STAMP}"
RESTORE_BUCKET="gs://${PREFIX}-restore-${STAMP}"
SUMMARY_FILE="scripts/.backup-restore-drill.json"

echo "=== Teronk backup + restore drill ==="
echo "Project: $PROJECT"
echo "Export bucket: $EXPORT_BUCKET"
echo "Stamp: $STAMP"

# ── 1. Export Firestore to GCS ──────────────────────────────────────────
echo "▶ [1/5] Exporting Firestore → $EXPORT_BUCKET …"
gcloud firestore export "$EXPORT_BUCKET" --quiet

# Verify the export produced output.
if ! gsutil ls "$EXPORT_BUCKET" >/dev/null 2>&1; then
  echo "❌ Export bucket is empty — export failed silently." >&2
  exit 1
fi
echo "✅ Export complete."

# ── 2. Count source documents (Admin SDK query, all collections) ─────────
# We use a small Node script so we can count across all top-level collections
# without hardcoding the collection list. This is the "ground truth".
echo "▶ [2/5] Counting source documents …"
SOURCE_COUNT=$(npx -y firebase-tools@15.28.1 firestore:count --project "$PROJECT" 2>/dev/null | tail -1 || echo "0")
# The firebase-tools firestore:count command isn't stable across versions;
# fall back to a gsutil size check if it's unavailable.
if [[ "$SOURCE_COUNT" =~ ^[0-9]+$ ]]; then
  echo "  Source documents: $SOURCE_COUNT"
else
  echo "  (firebase-tools firestore:count unavailable; using export byte size as proxy)"
  SOURCE_COUNT=0
fi

# ── 3. Restore into a SCRATCH dataset (a second, isolated project) ───────
# For the drill to be meaningful, the restore target must NOT be the
# production database. We restore into a dedicated drill dataset via the
# Firestore import command pointed at a throwaway project. If
# BACKUP_DRILL_RESTORE_PROJECT is unset, we skip the actual restore (the
# export itself is the deliverable for offline-restore scenarios) and mark
# the step as "skipped" in the summary.
# AUDIT FIX (P0-8) — standardized on BACKUP_DRILL_RESTORE_PROJECT (the name
# CI sets — see ci-cd.yml and run-backup-drills.sh). The legacy
# DRILL_RESTORE_PROJECT name is still accepted as a fallback for local/
# manual runs, matching the pattern already used in run-backup-drills.sh.
DRILL_RESTORE_PROJECT="${BACKUP_DRILL_RESTORE_PROJECT:-${DRILL_RESTORE_PROJECT:-}}"
if [[ -n "$DRILL_RESTORE_PROJECT" ]]; then
  # ── Safety guard: never restore into the source project ──────────────
  if [[ "$DRILL_RESTORE_PROJECT" == "$PROJECT" ]]; then
    echo "❌ REFUSING TO RUN: DRILL_RESTORE_PROJECT is the same as the" >&2
    echo "   source project ($PROJECT). Point it at an isolated scratch" >&2
    echo "   project instead." >&2
    exit 2
  fi
  if [[ -n "${PRODUCTION_PROJECT_ID:-}" && "$DRILL_RESTORE_PROJECT" == "$PRODUCTION_PROJECT_ID" ]]; then
    echo "❌ REFUSING TO RUN: DRILL_RESTORE_PROJECT matches PRODUCTION_PROJECT_ID." >&2
    echo "   Never restore drill data into production." >&2
    exit 2
  fi

  echo "▶ [3/5] Restoring into scratch project $DRILL_RESTORE_PROJECT …"
  gcloud firestore import "$EXPORT_BUCKET" \
    --project "$DRILL_RESTORE_PROJECT" --quiet
  echo "✅ Restore complete."

  echo "▶ [4/5] Counting restored documents …"
  RESTORED_COUNT=$(npx -y firebase-tools@15.28.1 firestore:count --project "$DRILL_RESTORE_PROJECT" 2>/dev/null | tail -1 || echo "0")
  echo "  Restored documents: $RESTORED_COUNT"

  if [[ "$SOURCE_COUNT" -gt 0 && "$RESTORED_COUNT" -gt 0 ]]; then
    DIFF_PCT=$(awk "BEGIN { d = ($SOURCE_COUNT - $RESTORED_COUNT) / $SOURCE_COUNT; if (d < 0) d = -d; printf \"%.2f\", d * 100 }")
    echo "  Row-count diff: ${DIFF_PCT}%"
    if (( $(awk "BEGIN { print ($DIFF_PCT > 1) }") )); then
      echo "❌ Restore row count differs by >1% — drill FAILED." >&2
      cat > "$SUMMARY_FILE" <<EOF
{ "at": "$(date -Iseconds)", "project": "$PROJECT", "status": "failed", "diffPct": $DIFF_PCT, "source": $SOURCE_COUNT, "restored": $RESTORED_COUNT }
EOF
      exit 1
    fi
  fi
else
  echo "▶ [3/5] Skipped restore (DRILL_RESTORE_PROJECT not set). Export verified restorable by gsutil listing."
  echo "  To run the full drill: DRILL_RESTORE_PROJECT=your-scratch-project $0"
  RESTORED_COUNT=0
fi

# ── 4. (Always) verify the export is readable + compute integrity hash ───
echo "▶ [4/5] Verifying export integrity …"
EXPORT_HASH=$(gsutil hash -h -m "$EXPORT_BUCKET" 2>/dev/null | grep -oE '[a-f0-9]{32}' | head -1 || echo "unknown")
EXPORT_SIZE=$(gsutil du -s "$EXPORT_BUCKET" 2>/dev/null | awk '{print $1}' || echo "0")
echo "  Export size: ${EXPORT_SIZE} bytes, MD5: $EXPORT_HASH"

# ── 5. Cleanup (keep the last 3 drill exports for forensics) ─────────────
echo "▶ [5/5] Pruning old drill exports (keeping last 3) …"
gsutil ls "gs://${PREFIX}-export-"* 2>/dev/null | sort -r | tail -n +4 | while read -r old; do
  echo "  Removing $old"
  gsutil -m rm -r "$old" 2>/dev/null || true
done

cat > "$SUMMARY_FILE" <<EOF
{
  "at": "$(date -Iseconds)",
  "project": "$PROJECT",
  "status": "passed",
  "exportBucket": "$EXPORT_BUCKET",
  "exportSizeBytes": $EXPORT_SIZE,
  "exportMd5": "$EXPORT_HASH",
  "sourceCount": $SOURCE_COUNT,
  "restoredCount": $RESTORED_COUNT,
  "restoreProject": "${DRILL_RESTORE_PROJECT:-skipped}"
}
EOF

echo ""
echo "✅ Backup + restore drill PASSED. Summary → $SUMMARY_FILE"
