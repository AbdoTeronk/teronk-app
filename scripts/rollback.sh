#!/usr/bin/env bash
# V46 P0 #46 — Rollback script for Teronk deployments.
#
# This script provides a documented, one-command rollback path for
# Firebase Hosting and Cloud Functions. It should be run from the
# project root (where firebase.json lives).
#
# Rollback strategy:
#   1. HOSTING: Firebase Hosting keeps the last N versions of every
#      deployed file. `firebase hosting:rollback` re-deploys the
#      previous version without needing a local build. This is the
#      fastest path (seconds, not minutes).
#
#   2. CLOUD FUNCTIONS: Functions are deployed by version. The
#      previous version of each function remains traffic-eligible
#      until the new deployment fully rolls out. To roll back a
#      specific function, we redeploy the previous version's source.
#      For a FULL rollback, we use git to check out the previous
#      commit, rebuild, and redeploy all functions.
#
#   3. FIRESTORE RULES: Rules are versioned in the repo (firestore.rules).
#      Rollback = git checkout the previous version + `firebase deploy
#      --only firestore:rules`. This script does NOT auto-rollback
#      rules because it's a high-risk operation — the operator should
#      verify the target commit's rules are correct before deploying.
#
# Prerequisites:
#   - firebase-tools CLI, pinned to 15.28.1 (matches package.json & other drill scripts)
#   - gcloud CLI (for Functions rollback via source)
#   - git (to check out previous source)
#   - Authenticated with `firebase login` or `gcloud auth login`
#
# Usage:
#   # Rollback hosting to the previous version:
#   bash scripts/rollback.sh hosting
#
#   # Rollback hosting to a specific version number:
#   VERSION=3 bash scripts/rollback.sh hosting
#
#   # Rollback ALL cloud functions to the previous git commit:
#   bash scripts/rollback.sh functions
#
#   # Rollback a specific function to the previous commit:
#   FUNCTION=createProduct bash scripts/rollback.sh functions
#
#   # Full rollback (hosting + functions) to the previous commit:
#   bash scripts/rollback.sh full
#
#   # Dry-run: show what would be rolled back without executing:
#   DRY_RUN=1 bash scripts/rollback.sh full
#
# Environment variables:
#   VERSION       — Hosting version to rollback to (default: previous)
#   FUNCTION      — Specific Cloud Function name to rollback (default: all)
#   COMMIT        — Git commit to rollback to (default: HEAD~1)
#   PROJECT       — Firebase project ID (default: current gcloud project)
#   DRY_RUN       — Set to 1 to preview without executing
#   NO_CONFIRM    — Set to 1 to skip the confirmation prompt
set -euo pipefail

# ── Configuration ─────────────────────────────────────────────────────────
ACTION="${1:-}"
VERSION="${VERSION:-}"
FUNCTION="${FUNCTION:-}"
COMMIT="${COMMIT:-HEAD~1}"
PROJECT="${PROJECT:-}"
DRY_RUN="${DRY_RUN:-0}"
NO_CONFIRM="${NO_CONFIRM:-0}"

if [[ -z "$ACTION" ]]; then
  echo "Usage: bash scripts/rollback.sh <hosting|functions|full>"
  echo ""
  echo "Options:"
  echo "  hosting   — Rollback Firebase Hosting to a previous version"
  echo "  functions — Rollback Cloud Functions to a previous git commit"
  echo "  full      — Rollback both hosting and functions"
  echo ""
  echo "Environment variables:"
  echo "  VERSION       Hosting version number (default: previous)"
  echo "  FUNCTION      Specific function name (default: all)"
  echo "  COMMIT        Git commit SHA (default: HEAD~1)"
  echo "  PROJECT       Firebase project ID"
  echo "  DRY_RUN=1     Preview without executing"
  echo "  NO_CONFIRM=1  Skip confirmation prompt"
  exit 1
fi

# Resolve the project ID from gcloud if not provided.
if [[ -z "$PROJECT" ]]; then
  PROJECT=$(gcloud config get-value project 2>/dev/null || echo "")
  if [[ -z "$PROJECT" ]]; then
    echo "ERROR: Could not determine project. Set PROJECT or run 'gcloud config set project <id>'." >&2
    exit 2
  fi
fi

echo "=== Teronk Rollback (V46 P0 #46) ==="
echo "Project: $PROJECT"
echo "Action:  $ACTION"
echo "Dry run: $DRY_RUN"
echo ""

# ── Helper: confirm before destructive action ─────────────────────────────
confirm() {
  local msg="$1"
  if [[ "$NO_CONFIRM" == "1" ]]; then
    return 0
  fi
  echo -n "⚠️  $msg [y/N] "
  read -r response
  [[ "$response" =~ ^[Yy]$ ]]
}

# ── Helper: run or dry-run a command ───────────────────────────────────────
run() {
  if [[ "$DRY_RUN" == "1" ]]; then
    echo "[DRY RUN] $*"
  else
    echo "▶ Running: $*"
    if ! "$@"; then
      echo "❌ Command failed: $*" >&2
      return 1
    fi
  fi
}

# ── Helper: get the current git commit SHA ─────────────────────────────────
CURRENT_SHA=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
TARGET_SHA=$(git rev-parse --short "$COMMIT" 2>/dev/null || echo "unknown")

# ══════════════════════════════════════════════════════════════════════════
#  1. HOSTING ROLLBACK
# ══════════════════════════════════════════════════════════════════════════
rollback_hosting() {
  echo "── Rolling back Firebase Hosting ──"
  echo "Current commit: $CURRENT_SHA"

  if [[ -n "$VERSION" ]]; then
    echo "Target version: $VERSION"
  else
    echo "Target version: previous (auto-detected)"
  fi

  # List recent hosting versions for the operator's reference.
  echo ""
  echo "Recent hosting versions:"
  run npx -y firebase-tools@15.28.1 hosting:versions:list --project "$PROJECT" 2>/dev/null || \
    echo "  (Could not list versions — continuing with rollback)"

  if ! confirm "Rollback Firebase Hosting on project '$PROJECT' to version ${VERSION:-previous}?"; then
    echo "Aborted."
    exit 0
  fi

  if [[ -n "$VERSION" ]]; then
    run npx -y firebase-tools@15.28.1 hosting:rollback --version "$VERSION" --project "$PROJECT"
  else
    run npx -y firebase-tools@15.28.1 hosting:rollback --project "$PROJECT"
  fi

  echo ""
  echo "✅ Hosting rollback complete."
  echo "   Verify: open the live URL and check the deployed version in"
  echo "   the Firebase Console → Hosting → Deployments."
}

# ══════════════════════════════════════════════════════════════════════════
#  2. CLOUD FUNCTIONS ROLLBACK
# ══════════════════════════════════════════════════════════════════════════
rollback_functions() {
  echo "── Rolling back Cloud Functions ──"
  echo "Current commit: $CURRENT_SHA"
  echo "Target commit:  $TARGET_SHA ($COMMIT)"

  # Verify the target commit exists.
  if ! git rev-parse "$COMMIT" >/dev/null 2>&1; then
    echo "❌ Target commit '$COMMIT' does not exist." >&2
    exit 1
  fi

  if [[ -n "$FUNCTION" ]]; then
    echo "Target function: $FUNCTION"
  else
    echo "Target function: ALL"
  fi

  if ! confirm "Rollback Cloud Functions on project '$PROJECT' to commit $TARGET_SHA?"; then
    echo "Aborted."
    exit 0
  fi

  # Stash any uncommitted changes before checking out the target commit.
  STASHED=0
  if ! git diff --quiet 2>/dev/null || ! git diff --cached --quiet 2>/dev/null; then
    echo ""
    echo "▶ Stashing uncommitted changes …"
    run git stash push -m "rollback-stash-$(date +%Y%m%d-%H%M%S)"
    STASHED=1
  fi

  # Check out the target commit.
  echo ""
  echo "▶ Checking out $COMMIT ($TARGET_SHA) …"
  run git checkout "$COMMIT"

  # Rebuild the Functions bundle.
  echo ""
  echo "▶ Building Cloud Functions …"
  run npm run build:functions 2>/dev/null || run npx tsc -p functions/tsconfig.json

  # Deploy.
  echo ""
  if [[ -n "$FUNCTION" ]]; then
    echo "▶ Deploying function '$FUNCTION' …"
    run npx -y firebase-tools@15.28.1 deploy --only "functions:$FUNCTION" --project "$PROJECT"
  else
    echo "▶ Deploying ALL functions …"
    run npx -y firebase-tools@15.28.1 deploy --only functions --project "$PROJECT"
  fi

  # Return to the original branch.
  ORIGINAL_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "main")
  # After checkout, we're in detached HEAD state. Get the branch name
  # from the stash ref or just go back to main.
  echo ""
  echo "▶ Returning to previous branch …"
  # Try to find the original branch from git reflog.
  PREV_BRANCH=$(git reflog show -1 | grep -oE 'checkout: moving from [^ ]+' | head -1 | sed 's/checkout: moving from //' || echo "main")
  run git checkout "$PREV_BRANCH" 2>/dev/null || run git checkout main 2>/dev/null || true

  # Restore stashed changes if we stashed them.
  if [[ "$STASHED" == "1" ]]; then
    echo "▶ Restoring stashed changes …"
    run git stash pop
  fi

  echo ""
  echo "✅ Functions rollback complete."
  echo "   Verify: check Cloud Functions logs in Firebase Console."
  echo "   If issues persist, run: npx -y firebase-tools@15.28.1 functions:log --project $PROJECT"
}

# ══════════════════════════════════════════════════════════════════════════
#  3. FULL ROLLBACK (hosting + functions)
# ══════════════════════════════════════════════════════════════════════════
rollback_full() {
  echo "── Full Rollback (Hosting + Functions) ──"
  echo ""

  # Rollback hosting first (fastest, lowest risk).
  rollback_hosting
  echo ""
  echo "────────────────────────────────────"
  echo ""

  # Then rollback functions.
  rollback_functions

  echo ""
  echo "═══════════════════════════════════════════════════════════════"
  echo "Full rollback complete."
  echo ""
  echo "Post-rollback checklist:"
  echo "  1. Open the live URL — verify the hosting version is correct"
  echo "  2. Check Cloud Functions logs for errors"
  echo "  3. Run health check: bash scripts/health-check.sh"
  echo "  4. Monitor error rates in Firebase Console / Sentry for 30 min"
  echo "  5. If the rollback itself caused issues, re-deploy the current"
  echo "     version: npm run deploy"
  echo "═══════════════════════════════════════════════════════════════"
}

# ══════════════════════════════════════════════════════════════════════════
#  DISPATCH
# ══════════════════════════════════════════════════════════════════════════
case "$ACTION" in
  hosting)
    rollback_hosting
    ;;
  functions)
    rollback_functions
    ;;
  full)
    rollback_full
    ;;
  *)
    echo "ERROR: Unknown action '$ACTION'. Use: hosting, functions, or full." >&2
    exit 1
    ;;
esac
