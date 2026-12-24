#!/usr/bin/env bash
# Static regression checks for the server-side Cloudinary signing boundary.
set -euo pipefail
FILE="functions/src/media/cloudinary.ts"
CONFIG="functions/src/config.ts"
fail() { echo "❌ Cloudinary signer hardening: $1" >&2; exit 1; }
[[ -f "$FILE" && -f "$CONFIG" ]] || fail "source files missing"
grep -Fq 'secrets: [cloudinaryApiSecret, cloudinaryApiKey]' "$FILE" || fail "both Cloudinary secrets must be bound to the callable"
grep -Fq 'enforceAppCheck: true' "$FILE" || fail "App Check enforcement missing"
grep -Fq "if (!req.auth)" "$FILE" || fail "authentication check missing"
grep -Fq "req.auth.token.email_verified !== true" "$FILE" || fail "verified identity gate missing"
grep -Fq "req.auth.token.phone_number" "$FILE" || fail "verified phone identity alternative missing"
grep -Fq "profile.get('deletedAt')" "$FILE" || fail "deleted-account gate missing"
grep -Fq "folder !== productPrefix" "$FILE" || fail "UID-scoped folder allowlist missing"
grep -Fq "readRateLimit(tx, uid, 'mediaUpload')" "$FILE" || fail "media upload rate limit missing"
grep -Fq "mediaUpload: { windowMs: 24 * 60 * 60 * 1000, max: 40 }" "$CONFIG" || fail "media upload rate-limit policy missing"
echo "✅ Cloudinary signer: App Check, auth, verified email/phone identity, active account, UID folder, secrets, and rate limits verified"

# Spark-plan design: uploads go to Firebase Storage, secured by storage.rules.
CLIENT="${1:-src/lib/cloudinary.ts}"
UPLOAD="src/lib/storage-upload.ts"
RULES="storage.rules"
grep -q "uploadToStorage" "$CLIENT" || { echo "Client upload gateway must route to Firebase Storage" >&2; exit 1; }
if grep -Eqi "unsigned|upload_preset|api\.cloudinary\.com/v1_1" "$CLIENT"; then echo "Unsigned / preset-based upload path found in cloudinary.ts" >&2; exit 1; fi
grep -Fq "if (isSensitiveDoc)" "$UPLOAD" || { echo "Sensitive docs must be blocked when public Cloudinary preset is active" >&2; exit 1; }
grep -Fq "request.auth.uid == uid" "$RULES" || { echo "storage.rules: owner-only writes missing" >&2; exit 1; }
grep -Fq "email_verified" "$RULES" || { echo "storage.rules: verified e-mail gate missing" >&2; exit 1; }
if grep -Fq "image/svg" "$RULES"; then echo "storage.rules must never allow SVG uploads" >&2; exit 1; fi
grep -Fq "request.resource.size" "$RULES" || { echo "storage.rules: size limit missing" >&2; exit 1; }
grep -Fq "match /{allPaths=**}" "$RULES" || { echo "storage.rules: default deny missing" >&2; exit 1; }
for d in promotion-receipts verifications; do
  awk "/teronk\/$d\/\{uid\}/,/^    }/" "$RULES" | grep -Fq "allow read: if isOwner(uid) || isAdmin()" || { echo "storage.rules: $d must be owner/admin read only" >&2; exit 1; }
done
echo "Firebase Storage upload rules verified (owner-only, verified e-mail, type/size limits, private documents)"
