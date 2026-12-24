#!/usr/bin/env bash
# CI guard: fails if the legacy boolean isAdmin() / isAdminWithMfa() shims
# are reintroduced in firestore.rules outside of deprecation comments.
#
# V20.1 removed both shims because isAdmin() did NOT enforce MFA — a stolen
# admin password was enough to read all user PII, vendor ID docs, promotion
# payment IDs, and the report queue. Any new use of these names is a P0
# regression.
#
# This script greps firestore.rules for `isAdmin()` / `isAdminWithMfa()` as
# FUNCTION CALLS (not as text inside comments). A call is a name followed
# by `(` that is NOT preceded by `function `. The grep -v filter strips
# comment lines (lines whose first non-whitespace token is `//`).
#
# Run by CI (`.github/workflows/ci.yml → rules-tests` job) before the
# emulator tests, so a regression fails the build in ~1s instead of after
# the full emulator boot.
set -euo pipefail

RULES_FILE="${1:-firestore.rules}"

if [[ ! -f "$RULES_FILE" ]]; then
  echo "ERROR: $RULES_FILE not found" >&2
  exit 2
fi

# Find lines that REFERENCE the legacy names as calls. We deliberately
# match inside comments too, then filter — this way a comment that says
# "do not call isAdmin()" still passes, but an actual `allow read: if isAdmin()`
# fails. The filter: a real call has the name immediately followed by `()`
# and is NOT part of a `function NAME()` definition and is NOT on a `//` line.
violations=$(grep -nE '(isAdmin|isAdminWithMfa)\(\)' "$RULES_FILE" \
  | grep -vE '^[0-9]+:\s*//' \
  | grep -vE 'function (isAdmin|isAdminWithMfa)\(\)' \
  | grep -vE 'has been REMOVED|legacy boolean|shim|Removed|deprecated|removed' \
  || true)

if [[ -n "$violations" ]]; then
  echo "❌ P0 REGRESSION: legacy isAdmin() / isAdminWithMfa() shim used in $RULES_FILE:" >&2
  echo "$violations" >&2
  echo "" >&2
  echo "These shims were removed in V20.1 because they did not enforce MFA." >&2
  echo "Use readAdminData() for admin READS, hasAdminPermission(perm) for admin WRITES." >&2
  exit 1
fi

echo "✅ No legacy isAdmin() / isAdminWithMfa() calls in $RULES_FILE"
