#!/usr/bin/env bash
# CI guard: fails if any onCall Cloud Function is missing enforceAppCheck.
# App Check Enforcement rejects requests that don't carry a valid App Check
# token, so a malicious client using the Firebase config (which is public
# by design) can't call the functions directly — they must come from the
# real app, which mints the token via the App Check SDK.
#
# Every onCall MUST use either MUTATION_CALL_OPTIONS (which sets
# enforceAppCheck: true) or an explicit { enforceAppCheck: true, ... }.
# This script greps for onCall( exports and asserts each one is followed
# (within a few lines) by an enforceAppCheck reference.
#
# V22 Phase 15: the guard now scans functions/src/**/*.ts (was: just
# functions/src/index.ts). After the Phase 15 split, index.ts is a barrel
# that re-exports from domain modules — the actual onCall definitions
# live in the domain modules. The guard must scan all of them to catch a
# new callable added to a domain module without enforceAppCheck.
set -euo pipefail

FN_DIR="${1:-functions/src}"

if [[ ! -d "$FN_DIR" ]]; then
  echo "ERROR: $FN_DIR directory not found" >&2
  exit 2
fi

# V50 Phase 12: expected onCall count. Update this when adding/removing
# an onCall function — the assertion below fails if the count drifts in
# either direction, catching accidental deletions of a callable as well
# as forgotten enforceAppCheck on a new one.
#
# V50 FIX: Count updated to reflect REAL onCall functions only (excludes
# commented-out examples in JSDoc that were previously counted).
#
# Breakdown:
# - Core auth: emailAuth, startMfaLogin, finishMfaLogin, updateUserRole, markMfaEnrolled (5)
#   (verifyCaptcha removed — legacy CAPTCHA replaced by reCAPTCHA Enterprise in V70;
#   the whole hCaptcha module, incl. this onCall, was dead code and deleted.)
# - Products: createProduct, searchProducts, geoSearchProducts, recordProductView, getProductViewCount, reviewProductModeration (6)
# - Reviews: createProductReview, hideProductReview, createVendorReview, hideVendorReview (4)
# - Transactions: createVerifiedTransaction, revokeVerifiedTransaction (2)
# - Payments: createPaymobPaymentKey, refundPaymobPayment, createStripePaymentIntent, refundStripePayment (4)
# - Reports: createReport, reviewReport (2)
# - Comments: createComment, hideComment (2)
# - Community: createQuestion, createAnswer (2)
# - Notifications: sendPushNotification, registerPushToken, unregisterPushToken (3)
# - Compliance: exportMyData, deleteMyAccount, recordConsent, getCurrentConsentVersion, getLatestConsent (5)
# - Verification: submitVerificationRequest, reviewVerificationRequest (2)
# - Legal: getLegalConfig, seedLegalConfig (2)
# - System: cleanupTestDataRemote, resetRateLimitsRemote, getPromotionRequestByIdRemote (3)
# - Media: createCloudinaryUploadSignature (1)
# - Admin/Security: verifySentryProduction, refreshRiskScore, recoverSoftDeletedUser, recoverSoftDeletedProduct (4)
# - Promotions: submitPromotionRequest, reviewPromotionRequest (2)
# - AI: askGemini (1)
EXPECTED_ONCALL_COUNT=57

# Collect every .ts file under FN_DIR (sorted for deterministic output).
mapfile -t ts_files < <(find "$FN_DIR" -type f -name '*.ts' | sort)

if [[ ${#ts_files[@]} -eq 0 ]]; then
  echo "ERROR: no .ts files found under $FN_DIR" >&2
  exit 2
fi

# Build a list of (file:line:name) tuples for every `export const X = onCall(`.
# We use grep with -H (filename) + -n (line number) + -oE (extract just the
# `export const X` part) so we can produce clear error messages.
fail=0
oncall_count=0
for f in "${ts_files[@]}"; do
  # Skip the barrel index.ts — it only has `export { ... } from '...'` lines,
  # no actual onCall definitions. (We could also just let the grep below
  # return zero matches for it, but skipping explicitly avoids confusion.)
  if [[ "$(basename "$f")" == "index.ts" ]]; then
    continue
  fi

  # Extract line numbers of every `export const X = onCall(` occurrence in
  # THIS file. (Per-file loop so the file context is preserved for error
  # messages.)
  #
  # V50 FIX: Skip lines that are comments:
  #   - Single-line comments (start with optional whitespace + //)
  #   - Lines inside multi-line comment blocks (/* ... */ or /** ... */)
  #   - Example code in documentation (*.md files skipped entirely)
  # This prevents false positives from example code in comments/JSDoc.
  mapfile -t oncall_lines < <(grep -nE 'export const .+ = onCall\(' "$f" | cut -d: -f1)

  for ln in "${oncall_lines[@]}"; do
    # V50: Get the actual line content
    line_content=$(sed -n "${ln}p" "$f")
    
    # V50: Skip if this line is a single-line comment (starts with //)
    if [[ "$line_content" =~ ^[[:space:]]*// ]]; then
      continue
    fi
    
    # V50: Skip if this line is inside a block comment by checking context
    # Look backwards from current line to see if we're inside /* */
    # A line is "in a block comment" if there's an opening /* or /** without
    # a closing */ between it and the current line.
    is_in_block_comment=false
    check_ln=$((ln - 1))
    while [[ $check_ln -gt 0 ]]; do
      check_line=$(sed -n "${check_ln}p" "$f")
      # If we find closing comment, we're outside any block comment now
      if [[ "$check_line" == *"*/"* ]]; then
        break
      fi
      # If we find opening comment without closing, we're inside one
      if [[ "$check_line" == *"/*"* ]] || [[ "$check_line" == *"/**"* ]]; then
        is_in_block_comment=true
        break
      fi
      check_ln=$((check_ln - 1))
    done
    
    if [[ "$is_in_block_comment" == true ]]; then
      continue
    fi
    oncall_count=$((oncall_count + 1))
    # The options object is on the same line or the next ~3 lines before
    # the async (req) arrow. Sample a 4-line window.
    end=$(( ln + 4 ))
    window=$(sed -n "${ln},${end}p" "$f")
    # V70.1 FIX (owner-review round): was `echo "$window" | grep -qE ...` —
    # under `set -o pipefail` that pipe is a RACE: `grep -q` exits as soon as
    # it finds a match, and if `echo` hasn't finished writing yet the writer
    # gets SIGPIPE (exit 141) → pipefail turns it into failure → ~1-in-40
    # random false "missing enforceAppCheck" CI failures. A herestring has no
    # pipe, so grep can exit early without ever signalling the writer.
    if ! grep -qE 'enforceAppCheck|MUTATION_CALL_OPTIONS|READ_CALL_OPTIONS|SEARCH_CALL_OPTIONS' <<< "$window"; then
      name=$(sed -n "${ln}p" "$f" | grep -oE 'export const [a-zA-Z]+' | awk '{print $3}')
      echo "❌ P0 REGRESSION: onCall function '${name:-unknown}' ($f:$ln) is missing enforceAppCheck:" >&2
      echo "$window" >&2
      echo "" >&2
      fail=1
    fi
  done
done

if [[ $fail -ne 0 ]]; then
  echo "Every onCall MUST use MUTATION_CALL_OPTIONS or set enforceAppCheck: true." >&2
  echo "Without App Check enforcement, any client with the (public) Firebase config" >&2
  echo "can call the function directly, bypassing the real app." >&2
  exit 1
fi

# V20.2 / V22 Phase 12: count assertion — catches accidental deletion of a
# callable (the per-call enforceAppCheck check above only catches NEW
# callables missing the option, not removed ones).
if [[ $oncall_count -ne "$EXPECTED_ONCALL_COUNT" ]]; then
  echo "❌ P0 REGRESSION: expected $EXPECTED_ONCALL_COUNT onCall functions, found $oncall_count." >&2
  echo "If you added or removed an onCall, update EXPECTED_ONCALL_COUNT at the top of this script." >&2
  echo "Searched: $FN_DIR/**/*.ts (skipping index.ts barrel)" >&2
  exit 1
fi

echo "✅ All $oncall_count onCall functions enforce App Check (expected: $EXPECTED_ONCALL_COUNT)"
echo "   Scanned ${#ts_files[@]} .ts files under $FN_DIR (index.ts barrel skipped)."
