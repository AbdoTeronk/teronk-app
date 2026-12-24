#!/usr/bin/env bash
# Zero-tolerance CI guard: no client-side unsigned Cloudinary uploads.
set -euo pipefail
SRC_DIR="${1:-src}"
[[ -d "$SRC_DIR" ]] || { echo "ERROR: $SRC_DIR not found" >&2; exit 2; }
violations=$(grep -rnE "unsigned_upload|unsignedUpload|VITE_CLOUDINARY_UNSIGNED" "$SRC_DIR" \
  | grep -vE '^\s*(//|\*|/\*)' \
  || true)
if [[ -n "$violations" ]]; then
  echo "❌ P0: unsigned Cloudinary upload support must not exist in client source:" >&2
  printf '%s\n' "$violations" >&2
  exit 1
fi
echo "✅ No unsigned Cloudinary upload support in $SRC_DIR"
