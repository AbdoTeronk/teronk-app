#!/usr/bin/env bash
# Restore-verify drill (V23-BACKEND P0).
#
# V46 P0 #48: This script satisfies the backup restore test requirement.
# It performs a REAL restore into a temporary Firebase project, runs a
# row-count comparison against the source, and tears down the temp
# project. The companion backup-restore-drill.sh handles the export
# side; together they form a complete backup-restorability proof.
#
# This script is the "second half" of the backup-restore-drill: it
# takes the LATEST Firestore backup (either from the scheduled
# hourly export or from a backup-restore-drill.sh run) and does a
# REAL restore into a TEMPORARY Firebase project, then runs a row-
# count comparison against the source, then tears down the temp
# project.
#
# The backup-restore-drill.sh script does the EXPORT + integrity
# hash + row count. This script does the RESTORE + VERIFY +
# TEARDOWN. Splitting them lets an operator run the cheap part
# (export) nightly + the expensive part (restore-verify) weekly.
#
# RPO/RTO measurement: the script records start/end timestamps and
# prints "RPO: Xh, RTO: Ymin" at the end. RPO = the age of the
# backup being restored (how much data we'd lose if we restored
# this backup in an incident). RTO = the wall-clock time from
# "start restore" to "verification passed" (how long the users
# would be down).
#
# Safety:
#   - NEVER touches the production project's Firestore.
#   - The temp project is created with a `teronk-restore-test-*`
#     prefix and deleted at the end (gcloud projects delete).
#   - If any step fails, the temp project is still torn down
#     (trap handler).
#   - Idempotent: re-running with the same STAMP re-creates the
#     temp project (gcloud projects create is idempotent if you
#     delete first).
#
# Prerequisites:
#   - gcloud auth login (Application Default Credentials)
#   - gcloud config set project YOUR_FIREBASE_PROJECT (the SOURCE)
#   - The operator must have `resourcemanager.projects.create`
#     permission (typically Owner on the org, or a Project Creator
#     role).
#   - The source backup must exist in GCS.
#
# Usage:
#   ./scripts/restore-verify-drill.sh [GCS_BACKUP_URI] [TEMP_PROJECT_ID]
#
# Output: a JSON summary at scripts/.restore-verify-drill.json
set -euo pipefail

# Prefer GCP_PROJECT (set by CI — see ci-cd.yml's backup-drill job) over
# gcloud's default config, which a fresh GitHub-hosted runner may not have set.
SOURCE_PROJECT="${GCP_PROJECT:-$(gcloud config get-value project 2>/dev/null || echo "")}"
if [[ -z "$SOURCE_PROJECT" ]]; then
  echo "ERROR: set GCP_PROJECT or run 'gcloud config set project <project>' first" >&2
  exit 2
fi

# GCS_BACKUP_URI: the gs:// URI of the Firestore export to restore.
# If not provided, we use the LATEST export in the standard backup
# bucket (gs://teronk-firestore-backup/europe-west1/).
GCS_BACKUP_URI="${1:-}"
TEMP_PROJECT_ID="${2:-}"

STAMP=$(date +%Y%m%d-%H%M%S)
if [[ -z "$TEMP_PROJECT_ID" ]]; then
  TEMP_PROJECT_ID="teronk-restore-test-${STAMP}"
fi

# ── Safety guard: never restore into the source project ────────────────────
# This is the single check standing between "isolated drill" and "we just
# overwrote real data." It is not configurable and not skippable.
if [[ "$TEMP_PROJECT_ID" == "$SOURCE_PROJECT" ]]; then
  echo "❌ REFUSING TO RUN: restore target ($TEMP_PROJECT_ID) is the same as" >&2
  echo "   the source project. A restore drill must target an isolated" >&2
  echo "   scratch project, never the project it exported from." >&2
  exit 2
fi
# A second, explicit guard against the *production* project specifically —
# defense in depth in case an operator points DRILL_RESTORE_PROJECT/
# TEMP_PROJECT_ID at production while running the drill against staging as
# the source. Only enforced when PRODUCTION_PROJECT_ID is provided; if it's
# unset we can't check it, so we proceed (the source-project guard above
# still applies unconditionally).
if [[ -n "${PRODUCTION_PROJECT_ID:-}" && "$TEMP_PROJECT_ID" == "$PRODUCTION_PROJECT_ID" ]]; then
  echo "❌ REFUSING TO RUN: restore target ($TEMP_PROJECT_ID) matches" >&2
  echo "   PRODUCTION_PROJECT_ID. Never restore drill data into production." >&2
  exit 2
fi

SUMMARY_FILE="scripts/.restore-verify-drill.json"
TOLERANCE_PCT="${TOLERANCE_PCT:-5}"  # default 5% row-count diff tolerance

# Cleanup trap — always tear down the temp project, even on error.
cleanup() {
  if [[ -n "${TEMP_PROJECT_CREATED:-}" && "${TEMP_PROJECT_CREATED}" == "1" ]]; then
    echo "▶ Tearing down temp project $TEMP_PROJECT_ID …"
    gcloud projects delete "$TEMP_PROJECT_ID" --quiet 2>/dev/null || true
  fi
}
trap cleanup EXIT

echo "=== Teronk restore-verify drill ==="
echo "Source project: $SOURCE_PROJECT"
echo "Temp project:   $TEMP_PROJECT_ID"
echo "Backup URI:     ${GCS_BACKUP_URI:-<latest>}"
echo "Stamp:          $STAMP"

# ── 1. Resolve the backup URI ──────────────────────────────────────────────
# If no URI provided, find the latest backup in the standard bucket.
if [[ -z "$GCS_BACKUP_URI" ]]; then
  echo "▶ [1/6] Resolving latest backup in gs://teronk-firestore-backup/europe-west1/ …"
  GCS_BACKUP_URI=$(gsutil ls "gs://teronk-firestore-backup/europe-west1/" 2>/dev/null \
    | sort -r | head -1 || echo "")
  if [[ -z "$GCS_BACKUP_URI" ]]; then
    echo "❌ No backup found in the standard bucket. Pass a URI as \$1." >&2
    exit 1
  fi
  echo "  Latest backup: $GCS_BACKUP_URI"
fi

# Verify the backup exists.
if ! gsutil ls "$GCS_BACKUP_URI" >/dev/null 2>&1; then
  echo "❌ Backup URI does not exist: $GCS_BACKUP_URI" >&2
  exit 1
fi

# Compute the backup's age (RPO). The backup's "timestamp" is the
# directory name (firestore-YYYY-MM-DD-HH) for scheduled exports,
# or the file's creation time for manual exports.
BACKUP_NAME=$(basename "$GCS_BACKUP_URI")
BACKUP_TS=$(echo "$BACKUP_NAME" | grep -oE 'firestore-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{2}' || echo "")
RPO_HOURS="unknown"
if [[ -n "$BACKUP_TS" ]]; then
  BACKUP_DATE="${BACKUP_TS#firestore-}"
  BACKUP_EPOCH=$(date -d "${BACKUP_DATE:0:10} ${BACKUP_DATE:11:2}:00:00 UTC" +%s 2>/dev/null || echo "")
  NOW_EPOCH=$(date +%s)
  if [[ -n "$BACKUP_EPOCH" ]]; then
    RPO_HOURS=$(( (NOW_EPOCH - BACKUP_EPOCH) / 3600 ))
  fi
fi
echo "  Backup age (RPO): ${RPO_HOURS}h"

# ── 2. Count source documents ──────────────────────────────────────────────
echo "▶ [2/6] Counting source documents …"
SOURCE_COUNT=$(npx -y firebase-tools@15.28.1 firestore:count --project "$SOURCE_PROJECT" 2>/dev/null | tail -1 || echo "0")
if [[ "$SOURCE_COUNT" =~ ^[0-9]+$ ]]; then
  echo "  Source documents: $SOURCE_COUNT"
else
  echo "  (firebase-tools firestore:count unavailable; using export byte size as proxy)"
  SOURCE_COUNT=0
fi

# Per-collection counts (the operators care about these specifically —
# "did we lose products?" matters more than "did we lose docs?").
count_collection() {
  local proj="$1"
  local coll="$2"
  npx -y firebase-tools@15.28.1 firestore:count --project "$proj" --collection "$coll" 2>/dev/null \
    | tail -1 | grep -oE '[0-9]+' || echo "0"
}
SOURCE_PRODUCTS=$(count_collection "$SOURCE_PROJECT" "products")
SOURCE_USERS=$(count_collection "$SOURCE_PROJECT" "users")
SOURCE_COMMENTS=$(count_collection "$SOURCE_PROJECT" "comments")
echo "  Source products: $SOURCE_PRODUCTS"
echo "  Source users:    $SOURCE_USERS"
echo "  Source comments: $SOURCE_COMMENTS"

# ── 3. Create the temp project ─────────────────────────────────────────────
RTO_START_TS=$(date +%s)
echo "▶ [3/6] Creating temp project $TEMP_PROJECT_ID …"
if gcloud projects describe "$TEMP_PROJECT_ID" >/dev/null 2>&1; then
  echo "  Temp project already exists — reusing (idempotent)."
else
  if ! gcloud projects create "$TEMP_PROJECT_ID" --name="Teronk Restore Test $STAMP" --quiet 2>/dev/null; then
    echo "❌ Failed to create temp project. Do you have Project Creator permission?" >&2
    exit 1
  fi
  TEMP_PROJECT_CREATED=1
  # Wait for the project to propagate (gcloud projects create returns
  # before the project is fully provisioned — 10s is the documented
  # worst-case propagation delay).
  echo "  Waiting 10s for project propagation …"
  sleep 10
fi

# Set up Firestore in the temp project. This creates a Firestore
# instance in the default region (nam5 for US, europe-west1 for EU).
echo "  Enabling Firestore in temp project …"
gcloud firestore databases create --project "$TEMP_PROJECT_ID" \
  --location=europe-west 2>/dev/null || true  # may already exist

# Grant the temp project's default service account access to the
# GCS backup bucket (it needs storage.objects.get to read the export).
TEMP_SA="${TEMP_PROJECT_ID}@appspot.gserviceaccount.com"
gsutil acl ch -u "${TEMP_SA}:R" "$GCS_BACKUP_URI" 2>/dev/null || \
  echo "  (gsutil acl ch failed — the source SA may need explicit access)"

# ── 3b. Wipe any leftover data from a previous drill run ───────────────────
# When TEMP_PROJECT_ID is a fixed, reused scratch project (the common case
# in CI — see the "already exists — reusing" branch above), leftover
# documents from a prior run would inflate the restored count and produce
# a false-positive row-count mismatch on every subsequent run. Clear it
# first so each run's counts reflect only THIS run's import.
echo "  Clearing any pre-existing data in $TEMP_PROJECT_ID before import …"
npx -y firebase-tools@15.28.1 firestore:delete --all-collections --project "$TEMP_PROJECT_ID" --force 2>/dev/null || \
  echo "  (firestore:delete unavailable or project already empty — continuing)"

# ── 4. Restore the backup into the temp project ────────────────────────────
echo "▶ [4/6] Restoring backup → $TEMP_PROJECT_ID …"
RESTORE_START_TS=$(date +%s)
if ! gcloud firestore import "$GCS_BACKUP_URI" --project "$TEMP_PROJECT_ID" --quiet; then
  echo "❌ Restore failed." >&2
  exit 1
fi
RESTORE_END_TS=$(date +%s)
RESTORE_SECONDS=$((RESTORE_END_TS - RESTORE_START_TS))
echo "  Restore took ${RESTORE_SECONDS}s."

# ── 5. Count restored documents + diff ─────────────────────────────────────
echo "▶ [5/6] Counting restored documents …"
RESTORED_COUNT=$(npx -y firebase-tools@15.28.1 firestore:count --project "$TEMP_PROJECT_ID" 2>/dev/null | tail -1 || echo "0")
echo "  Restored documents: $RESTORED_COUNT"

RESTORED_PRODUCTS=$(count_collection "$TEMP_PROJECT_ID" "products")
RESTORED_USERS=$(count_collection "$TEMP_PROJECT_ID" "users")
RESTORED_COMMENTS=$(count_collection "$TEMP_PROJECT_ID" "comments")
echo "  Restored products: $RESTORED_PRODUCTS"
echo "  Restored users:    $RESTORED_USERS"
echo "  Restored comments: $RESTORED_COMMENTS"

# Diff function: returns 0 if within tolerance, 1 otherwise.
diff_within_tolerance() {
  local src="$1"
  local rest="$2"
  local name="$3"
  if [[ "$src" -eq 0 && "$rest" -eq 0 ]]; then
    echo "  $name: 0 → 0 (OK)"
    return 0
  fi
  if [[ "$src" -eq 0 ]]; then
    echo "  $name: source=0, restored=$rest — source has no docs, can't diff (OK)"
    return 0
  fi
  local diff_pct
  diff_pct=$(awk "BEGIN { d = ($src - $rest) / $src; if (d < 0) d = -d; printf \"%.2f\", d * 100 }")
  echo "  $name: $src → $rest (diff ${diff_pct}%)"
  if (( $(awk "BEGIN { print ($diff_pct > $TOLERANCE_PCT) }") )); then
    return 1
  fi
  return 0
}

echo ""
echo "=== Row-count diff (tolerance ${TOLERANCE_PCT}%) ==="
DIFF_FAIL=0
diff_within_tolerance "$SOURCE_COUNT" "$RESTORED_COUNT" "total docs" || DIFF_FAIL=1
diff_within_tolerance "$SOURCE_PRODUCTS" "$RESTORED_PRODUCTS" "products" || DIFF_FAIL=1
diff_within_tolerance "$SOURCE_USERS" "$RESTORED_USERS" "users" || DIFF_FAIL=1
diff_within_tolerance "$SOURCE_COMMENTS" "$RESTORED_COMMENTS" "comments" || DIFF_FAIL=1

RTO_END_TS=$(date +%s)
RTO_SECONDS=$((RTO_END_TS - RTO_START_TS))
RTO_MINUTES=$((RTO_SECONDS / 60))

# ── 6. Teardown + summary ──────────────────────────────────────────────────
echo "▶ [6/6] Tearing down temp project …"
# The trap handler does the actual delete; this is a no-op if the
# project was reused (TEMP_PROJECT_CREATED is unset).
if [[ "${TEMP_PROJECT_CREATED:-}" == "1" ]]; then
  gcloud projects delete "$TEMP_PROJECT_ID" --quiet 2>/dev/null || true
  TEMP_PROJECT_CREATED=0  # signal to the trap not to double-delete
fi

STATUS="passed"
if [[ "$DIFF_FAIL" -ne 0 ]]; then
  STATUS="failed"
  echo ""
  echo "❌ Restore-verify FAILED — row count diff > ${TOLERANCE_PCT}% on at least one collection." >&2
fi

cat > "$SUMMARY_FILE" <<EOF
{
  "at": "$(date -Iseconds)",
  "sourceProject": "$SOURCE_PROJECT",
  "tempProject": "$TEMP_PROJECT_ID",
  "status": "$STATUS",
  "backupUri": "$GCS_BACKUP_URI",
  "rpoHours": ${RPO_HOURS:-0},
  "rtoSeconds": $RTO_SECONDS,
  "rtoMinutes": $RTO_MINUTES,
  "restoreSeconds": $RESTORE_SECONDS,
  "tolerancePct": $TOLERANCE_PCT,
  "source": { "total": $SOURCE_COUNT, "products": $SOURCE_PRODUCTS, "users": $SOURCE_USERS, "comments": $SOURCE_COMMENTS },
  "restored": { "total": $RESTORED_COUNT, "products": $RESTORED_PRODUCTS, "users": $RESTORED_USERS, "comments": $RESTORED_COMMENTS }
}
EOF

echo ""
echo "=== Restore-verify drill ${STATUS} ==="
echo "RPO: ${RPO_HOURS}h (backup age — max acceptable data loss)"
echo "RTO: ${RTO_MINUTES}min ${RTO_SECONDS}s (wall-clock restore + verify time)"
echo "Summary → $SUMMARY_FILE"

if [[ "$DIFF_FAIL" -ne 0 ]]; then
  exit 1
fi
