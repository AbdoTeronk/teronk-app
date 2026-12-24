#!/usr/bin/env bash
# ============================================================================
# grant-function-invoker.sh
#
# AUDIT (v28) — root cause of a real bug found in production testing:
#
#   Browser console showed "blocked by CORS policy: No 'Access-Control-
#   Allow-Origin' header" on onCall functions (getCurrentConsentVersion,
#   getLatestConsent — and, as a direct consequence, createProduct, which
#   made "post a product" fail outright).
#
#   That message is misleading. onCall (2nd-gen / Cloud Run-backed)
#   functions are rejected at the Cloud Run IAM layer with a 403 BEFORE
#   the function's own CORS handling ever runs if the function's invoker
#   policy doesn't include allUsers. The browser reports that as a CORS
#   failure because the 403 response has no CORS headers on it — the
#   real cause is a missing IAM binding, not a code bug.
#
#   `firebase deploy --only functions` does not reliably (re-)grant public
#   invoker access on every deploy for 2nd-gen functions, especially after
#   a function is renamed/recreated or if org policy briefly blocked it on
#   a prior deploy. This script makes that step explicit, idempotent, and
#   re-runnable — and it's now wired into `npm run deploy` (see
#   functions/package.json) so it can't be forgotten again.
#
# USAGE:
#   PROJECT_ID=teronkabdo-org ./scripts/grant-function-invoker.sh
#   (or just run it after `firebase use <project>` — it reads the active
#   Firebase project if PROJECT_ID isn't set)
#
# REQUIRES: gcloud CLI, authenticated with an account that has
#   roles/cloudfunctions.admin (or equivalent) on the project.
# ============================================================================
set -euo pipefail

REGION="europe-west1"
PROJECT_ID="${PROJECT_ID:-$(firebase use 2>/dev/null | grep -oE '[a-z0-9-]+$' || true)}"

if [ -z "$PROJECT_ID" ]; then
  echo "ERROR: could not determine project ID. Set PROJECT_ID=<your-project> and re-run." >&2
  exit 1
fi

# Every onCall export in functions/src/index.ts — kept as an explicit list
# (rather than parsed at runtime) so a partial/broken build can't silently
# skip functions. Update this list when adding/removing an onCall function.
#
# V49 FIX (P0): Added 4 missing functions that were causing 403/CORS errors:
#   - emailAuth        (email/passwordless auth flow)
#   - startMfaLogin    (MFA challenge initiation)
#   - finishMfaLogin   (MFA challenge completion)
#   - hideVendorReview (vendor review moderation)
#
# V54 FIX: Added 2 more missing functions found the same way — grep-diffed
# every `export const X = onCall(...)` in functions/src against this list.
# Both are admin-only (requireAdminRole), but the callable protocol still
# needs the Cloud Run invoker binding regardless of the in-function auth
# check — same root cause as the V49 fix above:
#   - recoverSoftDeletedUser    (functions/src/shared/soft-delete.ts)
#   - recoverSoftDeletedProduct (functions/src/shared/soft-delete.ts)
#
# TOTAL: 57 onCall functions (verified against functions/src/index.ts)
FUNCTIONS=(
  # ─── Auth: RBAC + MFA + Email Auth (6) ──────────────────────────────
  askGemini assessRecaptchaEnterprise markMfaEnrolled updateUserRole
  emailAuth startMfaLogin finishMfaLogin
  
  # ─── Comments (3) ───────────────────────────────────────────────────
  createComment hideComment replyToComment ownerDeleteComment createQuestion createAnswer
  
  # ─── Compliance & GDPR (5) ──────────────────────────────────────────
  verifySentryProduction recordConsent getCurrentConsentVersion
  getLatestConsent exportMyData deleteMyAccount
  
  # ─── Media: Cloudinary (1) ──────────────────────────────────────────
  createCloudinaryUploadSignature uploadSensitiveCloudinaryAsset getSensitiveCloudinaryReadUrl
  
  # ─── Moderation: Fraud (1) ──────────────────────────────────────────
  refreshRiskScore
  
  # ─── Notifications: Push (3) ────────────────────────────────────────
  sendPushNotification registerPushToken unregisterPushToken
  
  # ─── Payments: Stripe + Paymob (4) ──────────────────────────────────
  createPaymobPaymentKey refundPaymobPayment createStripePaymentIntent
  refundStripePayment
  
  # ─── Products (6) ───────────────────────────────────────────────────
  createProduct geoSearchProducts reviewProductModeration searchProducts
  recordProductView getProductViewCount

  # ─── Products: Saved searches / price alerts (2) ────────────────────
  createSavedSearch deleteSavedSearch
  
  # ─── Promotions (2) ─────────────────────────────────────────────────
  submitPromotionRequest reviewPromotionRequest
  
  # ─── Reports (2) ────────────────────────────────────────────────────
  createReport reviewReport
  
  # ─── Reviews: Product + Vendor (5) ──────────────────────────────────
  createProductReview hideProductReview createVerifiedTransaction
  revokeVerifiedTransaction createVendorReview hideVendorReview
  
  # ─── System: Legal + Test Cleanup (5) ───────────────────────────────
  getLegalConfig seedLegalConfig cleanupTestDataRemote
  resetRateLimitsRemote getPromotionRequestByIdRemote
  
  # ─── Verification (2) ───────────────────────────────────────────────
  submitVerificationRequest reviewVerificationRequest

  # ─── Shared: Soft-delete recovery (2) ────────────────────────────────
  recoverSoftDeletedUser recoverSoftDeletedProduct
)

echo "Project: $PROJECT_ID   Region: $REGION   Functions: ${#FUNCTIONS[@]}"
echo ""

failed=()
org_policy_blocked=()

for fn in "${FUNCTIONS[@]}"; do
  printf '  %-32s ' "$fn"
  if output=$(gcloud functions add-invoker-policy-binding "$fn" \
      --region="$REGION" --project="$PROJECT_ID" --member="allUsers" 2>&1); then
    echo "OK"
  else
    # V70.2 (R8): herestring instead of `echo | grep -qi` — same SIGPIPE
    # race fixed in tests/grep-appcheck-enforced.sh (R7): under
    # `set -o pipefail`, grep -q's early exit can signal the writer with
    # SIGPIPE (exit 141) and randomly flip this branch. No pipe → no race.
    if grep -qi "org.polic\|constraint\|allowedPolicyMemberDomains" <<< "$output"; then
      echo "BLOCKED (org policy)"
      org_policy_blocked+=("$fn")
    else
      echo "FAILED"
      failed+=("$fn")
    fi
  fi
done

echo ""
if [ "${#org_policy_blocked[@]}" -gt 0 ]; then
  echo "⚠️  ${#org_policy_blocked[@]} function(s) blocked by an Org Policy that restricts"
  echo "    public (allUsers) IAM bindings — this is NOT fixable from this script or"
  echo "    from application code. It needs a GCP Org Policy exception for"
  echo "    'constraints/iam.allowedPolicyMemberDomains' on this project, granted by"
  echo "    whoever administers your Google Cloud Organization."
  echo "    Blocked: ${org_policy_blocked[*]}"
fi
if [ "${#failed[@]}" -gt 0 ]; then
  echo "❌ ${#failed[@]} function(s) failed for another reason — check the output above."
  echo "    Failed: ${failed[*]}"
  exit 1
fi
echo "Done."
