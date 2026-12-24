#!/usr/bin/env bash
# CI guard: fails if scripts/grant-function-invoker.sh's FUNCTIONS array
# drifts out of sync with the real onCall exports in functions/src.
#
# WHY THIS EXISTS (V54):
#   2nd-gen (Cloud Run-backed) onCall functions are rejected at the IAM
#   layer with a 403 BEFORE the function's own CORS handling ever runs,
#   if the function's invoker policy doesn't include allUsers. The
#   browser reports that as a misleading "blocked by CORS policy" error
#   (see scripts/grant-function-invoker.sh's header comment for the full
#   story — this bit the project twice already, V49 and V54).
#
#   grant-function-invoker.sh grants that binding from a hardcoded
#   FUNCTIONS array (gcloud has no "grant to every onCall" flag) — so if
#   someone adds a new onCall and forgets to add it there too, `npm run
#   deploy` silently ships a function that will 403/CORS-fail for every
#   caller. This guard catches that at CI time instead of in production.
set -euo pipefail

FN_DIR="${1:-functions/src}"
SCRIPT_PATH="${2:-scripts/grant-function-invoker.sh}"

if [[ ! -d "$FN_DIR" ]]; then
  echo "ERROR: $FN_DIR directory not found" >&2
  exit 2
fi
if [[ ! -f "$SCRIPT_PATH" ]]; then
  echo "ERROR: $SCRIPT_PATH not found" >&2
  exit 2
fi

# Real onCall exports: `export const X = onCall(`, skipping the index.ts
# barrel (re-exports only) and any occurrence inside a comment (JSDoc
# examples reference the pattern "export const myFunction = onCall(...)").
mapfile -t actual < <(
  find "$FN_DIR" -type f -name '*.ts' ! -name 'index.ts' -print0 \
    | xargs -0 grep -hnE 'export const [a-zA-Z0-9_]+ = onCall\(' \
    | grep -vE '^\s*[0-9]+:\s*(//|\*)' \
    | sed -E 's/^[0-9]+:\s*export const ([a-zA-Z0-9_]+) = onCall.*/\1/' \
    | sort -u
)

# Functions listed in the invoker script's FUNCTIONS=(...) array.
mapfile -t scripted < <(
  sed -n '/^FUNCTIONS=(/,/^)/p' "$SCRIPT_PATH" \
    | grep -v '^FUNCTIONS=\|^)' \
    | grep -v '^\s*#' \
    | tr -s ' \t' '\n' \
    | grep -v '^\s*$' \
    | sort -u
)

missing=$(comm -23 <(printf '%s\n' "${actual[@]}") <(printf '%s\n' "${scripted[@]}"))
stale=$(comm -13 <(printf '%s\n' "${actual[@]}") <(printf '%s\n' "${scripted[@]}"))

fail=0
if [[ -n "$missing" ]]; then
  echo "❌ REGRESSION: onCall function(s) missing from $SCRIPT_PATH's FUNCTIONS list:" >&2
  echo "$missing" | sed 's/^/    - /' >&2
  echo "   Without an invoker binding, calls to these will 403 and the browser will" >&2
  echo "   misreport it as a CORS error. Add them to the FUNCTIONS array." >&2
  fail=1
fi
if [[ -n "$stale" ]]; then
  echo "❌ REGRESSION: $SCRIPT_PATH lists function(s) that no longer exist in $FN_DIR:" >&2
  echo "$stale" | sed 's/^/    - /' >&2
  echo "   Remove them from the FUNCTIONS array (gcloud will just fail to find them)." >&2
  fail=1
fi

if [[ $fail -ne 0 ]]; then
  exit 1
fi

echo "✅ grant-function-invoker.sh is in sync with ${#actual[@]} real onCall functions."
