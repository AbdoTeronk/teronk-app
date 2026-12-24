#!/bin/bash
# Verify .env.production.local has all required variables set

ENV_FILE=".env.production.local"
TEMPLATE_FILE="env.production.template"

if [ ! -f "$ENV_FILE" ]; then
  echo "❌ Error: $ENV_FILE not found"
  echo "   Copy $TEMPLATE_FILE to $ENV_FILE and fill in values"
  exit 1
fi

# Check for [REQUIRED] placeholders still present
if grep -q "\[REQUIRED\]" "$ENV_FILE"; then
  echo "❌ Error: Required environment variables not set:"
  grep "\[REQUIRED\]" "$ENV_FILE"
  exit 1
fi

# Check for template default values that shouldn't be in production
BAD_PATTERNS=(
  "N/A"
  "TBD"
  "TODO"
  "your_"
  "change_me"
  "placeholder"
)

for pattern in "${BAD_PATTERNS[@]}"; do
  if grep -qi "$pattern" "$ENV_FILE"; then
    echo "⚠️  Warning: Possible placeholder value found matching: $pattern"
  fi
done

echo "✅ Environment variables look valid"
exit 0
