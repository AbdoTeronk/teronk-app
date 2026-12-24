#!/usr/bin/env bash
set -euo pipefail
SRC_DIR="${1:-src}"
if [[ ! -d "$SRC_DIR" ]]; then echo "ERROR: $SRC_DIR directory not found" >&2; exit 2; fi

# FREE_TIER_MODE (V56): direct client-SDK email/password auth is allowed
# ONLY in this exact file, ONLY because it carries the FREE_TIER_MODE:
# marker documenting the Spark-plan/no-Blaze tradeoff. See
# docs/FREE_TIER_MODE.md. Any other file using these calls still hard-fails.
FREE_TIER_ALLOWLIST=(
  "src/lib/firebase/auth.ts"
)

is_allowlisted() {
  local f="$1"
  for a in "${FREE_TIER_ALLOWLIST[@]}"; do
    [[ "$f" == "$a" ]] && return 0
  done
  return 1
}

matches=$(grep -RInE --include='*.ts' --include='*.tsx' \
  'createUserWithEmailAndPassword|signInWithEmailAndPassword' "$SRC_DIR" \
  | awk -F: '{ line=$0; sub(/^[^:]*:[0-9]+:/, "", line); if (line !~ /^[[:space:]]*\/\//) print $0; }' || true)

if [[ -n "$matches" ]]; then
  hard_failures=()
  covered=()
  while IFS= read -r m; do
    [[ -z "$m" ]] && continue
    file="${m%%:*}"
    if is_allowlisted "$file" && grep -q "FREE_TIER_MODE:" "$file"; then
      covered+=("$m")
    else
      hard_failures+=("$m")
    fi
  done <<< "$matches"

  if [[ ${#hard_failures[@]} -gt 0 ]]; then
    printf '%s\n' "${hard_failures[@]}"
    echo "❌ P0 REGRESSION: direct email/password Firebase Auth SDK usage detected outside the FREE_TIER_MODE allowlist." >&2
    exit 1
  fi
  echo "⚠️  ${#covered[@]} direct email/password Auth SDK call(s) allowed under FREE_TIER_MODE (Spark plan, no Blaze):"
  printf '%s\n' "${covered[@]}"
fi

if ! grep -RInE --include='*.ts' --include='*.tsx' 'emailAuthRemote|emailAuth' "$SRC_DIR/lib/firebase" >/dev/null; then
  echo "❌ P0 REGRESSION: server-enforced email auth wrapper is missing." >&2
  exit 1
fi
echo "✅ Direct email/password client-auth guard passed."
