#!/usr/bin/env bash
set -euo pipefail
SCRIPT="${1:-scripts/migrate-sensitive-cloudinary-assets.mjs}"
[[ -f "$SCRIPT" ]] || { echo "Missing Cloudinary sensitive migration script" >&2; exit 1; }
grep -q -- "--confirm-cloud" "$SCRIPT" || { echo "Migration must require exact cloud confirmation" >&2; exit 1; }
grep -q -- "--apply" "$SCRIPT" || { echo "Migration must be opt-in" >&2; exit 1; }
grep -q "to_type: 'authenticated'" "$SCRIPT" || { echo "Migration must target authenticated delivery" >&2; exit 1; }
grep -q "invalidate: 'true'" "$SCRIPT" || { echo "Migration must invalidate cached public delivery" >&2; exit 1; }
grep -q "READ-ONLY" "$SCRIPT" || { echo "Migration must clearly report dry-run mode" >&2; exit 1; }
echo "Sensitive Cloudinary migration guard passed"

READ_FN="${2:-functions/src/media/cloudinary.ts}"
FIRESTORE_SCRIPT="${3:-scripts/apply-cloudinary-firestore-mapping.mjs}"
[[ -f "$READ_FN" ]] || { echo "Missing sensitive read-url callable source" >&2; exit 1; }
[[ -f "$FIRESTORE_SCRIPT" ]] || { echo "Missing Firestore mapping script" >&2; exit 1; }
grep -q "getSensitiveCloudinaryReadUrl" "$READ_FN" || { echo "Missing sensitive read URL callable" >&2; exit 1; }
grep -q "requireAdminRole(req, permission)" "$READ_FN" || { echo "Sensitive read must enforce RBAC/MFA" >&2; exit 1; }
grep -q "SENSITIVE_MEDIA_ENABLED.value() !== 'true'" "$READ_FN" || { echo "Sensitive media feature gate must default closed" >&2; exit 1; }
grep -q "expiresInSeconds: 120" "$READ_FN" || { echo "Sensitive read URL must be short-lived" >&2; exit 1; }
grep -q "parts\[2\] !== 'authenticated'" "$READ_FN" || { echo "Sensitive read must reject public delivery" >&2; exit 1; }
grep -q "asset.linkedResourceId !== documentId" "$READ_FN" || { echo "Sensitive read must verify the linked asset registry record" >&2; exit 1; }
grep -q -- "--confirm-project" "$FIRESTORE_SCRIPT" || { echo "Firestore mapping must require exact project confirmation" >&2; exit 1; }
grep -q "DRY-RUN" "$FIRESTORE_SCRIPT" || { echo "Firestore mapping must default to dry-run" >&2; exit 1; }
echo "Sensitive private delivery and Firestore migration guards passed"

RULES="${4:-firestore.rules}"
[[ -f "$RULES" ]] || { echo "Missing Firestore rules" >&2; exit 1; }
grep -q "allow delete: if false" <<< "$(grep -A60 "match /vendor_verifications" "$RULES")" || { echo "Verification delete must be denied" >&2; exit 1; }
grep -q "verifUrlOk(docId\|verifUrlOk(uid" <<< "$(grep -A60 "match /vendor_verifications" "$RULES")" || { echo "Verification create must validate own-folder Storage URLs" >&2; exit 1; }
grep -q "packagePrice(request.resource.data.packageId)" <<< "$(grep -A80 "match /promotion_requests" "$RULES")" || { echo "Promotion price must be enforced in rules" >&2; exit 1; }
grep -q "allow delete: if false" <<< "$(grep -A80 "match /promotion_requests" "$RULES")" || { echo "Promotion delete must be denied" >&2; exit 1; }
grep -q "allow read, update, delete: if false" <<< "$(grep -A5 "match /payment_transaction_locks" "$RULES")" || { echo "Payment locks: read/update/delete must be denied" >&2; exit 1; }
grep -q "reviewVerificationRequestRemote" src/lib/vendor-service.ts || { echo "Verification review must keep the trusted callable (Blaze)" >&2; exit 1; }
grep -q "reviewPromotionRequestRemote" src/lib/data-service.ts || { echo "Promotion review must keep the trusted callable (Blaze)" >&2; exit 1; }
echo "Spark-mode Firestore write guards passed"
