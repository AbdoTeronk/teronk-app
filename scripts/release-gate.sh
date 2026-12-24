#!/bin/bash
# ============================================================
#  TERONK V57 — Unified Release Gate
# ============================================================
#  Run this BEFORE any production deployment.
#  All gates must PASS (exit code 0) for deployment to proceed.
# ============================================================

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

PASSED=0
FAILED=0
WARNED=0

# NOTE: `((PASSED++))` looks equivalent to `PASSED=$((PASSED+1))` but is
# NOT under `set -e`: `((expr))` returns the exit status of `expr`, and a
# POST-increment from 0 evaluates to 0 (falsy) on the FIRST call, which
# `set -e` treats as a command failure and aborts the whole script right
# there — silently, with no error message, after the very first pass().
# `PASSED=$((...))` is a plain assignment, whose exit status is always 0.
pass() { echo -e "${GREEN}✅ $1${NC}"; PASSED=$((PASSED+1)); }
fail() { echo -e "${RED}❌ $1${NC}"; FAILED=$((FAILED+1)); }
warn() { echo -e "${YELLOW}⚠️  $1${NC}"; WARNED=$((WARNED+1)); }

command -v jq >/dev/null || { echo "ERROR: jq is required"; exit 2; }

echo "========================================"
echo "TERONK V57 — Release Gate"
echo "========================================"
echo ""

# ── 1. TypeCheck ────────────────────────────────────────────────
echo "── Gate 1: TypeScript Type Check ───"
if npx tsc --noEmit 2>/dev/null; then
  pass "Frontend typecheck"
else
  fail "Frontend typecheck"
fi

cd functions
if npx tsc --noEmit 2>/dev/null; then
  pass "Functions typecheck"
else
  fail "Functions typecheck"
fi
cd ..

# ── 2. Lint ─────────────────────────────────────────────────────
echo ""
echo "── Gate 2: ESLint ───"
if npx eslint src/ --max-warnings=0 2>/dev/null; then
  pass "ESLint"
else
  fail "ESLint"
fi

# ── 3. Unit Tests ───────────────────────────────────────────────
echo ""
echo "── Gate 3: Unit Tests ───"
if npx vitest run 2>/dev/null; then
  pass "Unit tests"
else
  fail "Unit tests"
fi

# ── 4. Coverage Threshold ──────────────────────────────────────
echo ""
echo "── Gate 4: Coverage Threshold ───"
# REAL gate: vitest.config.ts defines hard thresholds (lines/statements
# 70%, functions 65%, branches 55%) and `vitest run --coverage` exits
# non-zero when ANY of them is not met. Previously this gate captured
# the output with `|| true` (discarding the real exit code) and grepped
# for the literal string "Coverage threshold", which never appears in
# vitest's actual output ("ERROR: Coverage for lines (NN%) does not meet
# global threshold") — so this check ALWAYS fell through to a non-blocking
# warn(), regardless of actual coverage. Below, the command's own exit
# code is the source of truth and a shortfall is a hard FAIL, not a warn.
COVERAGE_LOG="$(mktemp)"
if npx vitest run --coverage >"$COVERAGE_LOG" 2>&1; then
  pass "Coverage thresholds met (lines/statements ≥70%, functions ≥65%, branches ≥55%)"
else
  fail "Coverage thresholds NOT met (see below)"
  grep -E "^(File|All files|ERROR: Coverage)" "$COVERAGE_LOG" | tail -30
fi
rm -f "$COVERAGE_LOG"

# ── 5. Firestore Rules Tests ───────────────────────────────────
echo ""
echo "── Gate 5: Firestore Rules ───"
if firebase emulators:exec --only firestore "npm run test:rules" 2>/dev/null; then
  pass "Firestore rules"
else
  fail "Firestore rules"
fi

# ── 6. Dependency Audit ────────────────────────────────────────
echo ""
echo "── Gate 6: Dependency Audit ───"
# BUG FIX: `$(npm audit --json 2>/dev/null || echo '{}')` looks safe but
# isn't: `npm audit` exits non-zero whenever ANY vulnerability is found
# (even low/moderate), regardless of stdout. Since it had ALREADY printed
# valid JSON before failing, `|| echo '{}'` then appended a second `{}`
# document to the same captured string. jq treats concatenated JSON as a
# stream and emits ONE line of output per document, so `jq '...critical'`
# returned two lines ("0\n0") instead of one — which is exactly what made
# `[ "$CRITICAL" -eq 0 ]` blow up with "integer expression expected".
# Fix: use `|| true` (prints nothing, just neutralizes the exit code)
# instead of `|| echo '{}'` (prints a second document) — this also
# matters under `set -e`: `VAR=$(cmd)` propagates a failing `cmd`'s exit
# status to the assignment itself, so without `|| true` the whole script
# would silently abort right here every time any vulnerability exists.
# The `${VAR:-{\}}` default only covers the edge case of npm audit
# crashing with truly empty output.
#
# BUG FIX #2: this gate audited ALL dependencies including devDeps, but
# the project's OWN declared policy (see the `audit:security` script in
# package.json) is `npm audit --audit-level=high --omit=dev` — devDeps
# (build/CI/test tooling) never ship to the browser or the Functions
# runtime, so a devDep-only CVE cannot affect production and shouldn't
# be release-blocking. Without --omit=dev this gate silently diverged
# from the project's actual policy and would permanently block every
# release over tooling CVEs (e.g. Lighthouse's transitive extract-zip
# dependency) that have no production impact and, in some cases, no
# upstream fix available at all yet. Prod-dependency vulnerabilities
# still hard-fail below; devDep vulnerabilities are surfaced as a
# non-blocking warning so they stay visible without blocking release.
AUDIT_OUTPUT=$(npm audit --omit=dev --json 2>/dev/null || true); AUDIT_OUTPUT="${AUDIT_OUTPUT:-{\}}"
echo "$AUDIT_OUTPUT" | jq empty 2>/dev/null || AUDIT_OUTPUT='{}'
CRITICAL=$(echo "$AUDIT_OUTPUT" | jq '.metadata.vulnerabilities.critical // 0')
HIGH=$(echo "$AUDIT_OUTPUT" | jq '.metadata.vulnerabilities.high // 0')

if [ "$CRITICAL" -eq 0 ] && [ "$HIGH" -eq 0 ]; then
  pass "Dependency audit (0 critical, 0 high, prod deps)"
else
  fail "Dependency audit ($CRITICAL critical, $HIGH high)"
fi

# Dev-only vulnerabilities: informational, never blocking (see rationale above).
DEV_AUDIT_OUTPUT=$(npm audit --json 2>/dev/null || true); DEV_AUDIT_OUTPUT="${DEV_AUDIT_OUTPUT:-{\}}"
echo "$DEV_AUDIT_OUTPUT" | jq empty 2>/dev/null || DEV_AUDIT_OUTPUT='{}'
DEV_HIGH=$(echo "$DEV_AUDIT_OUTPUT" | jq '.metadata.vulnerabilities.high // 0')
DEV_CRITICAL=$(echo "$DEV_AUDIT_OUTPUT" | jq '.metadata.vulnerabilities.critical // 0')
DEV_ONLY_HIGH=$((DEV_HIGH - HIGH)); DEV_ONLY_CRITICAL=$((DEV_CRITICAL - CRITICAL))
if [ "$DEV_ONLY_HIGH" -gt 0 ] || [ "$DEV_ONLY_CRITICAL" -gt 0 ]; then
  warn "devDependency-only vulnerabilities present ($DEV_ONLY_CRITICAL critical, $DEV_ONLY_HIGH high) — not release-blocking, run 'npm audit' for details"
fi

cd functions
FUNC_AUDIT=$(npm audit --omit=dev --json 2>/dev/null || true); FUNC_AUDIT="${FUNC_AUDIT:-{\}}"
echo "$FUNC_AUDIT" | jq empty 2>/dev/null || FUNC_AUDIT='{}'
FUNC_CRITICAL=$(echo "$FUNC_AUDIT" | jq '.metadata.vulnerabilities.critical // 0')
FUNC_HIGH=$(echo "$FUNC_AUDIT" | jq '.metadata.vulnerabilities.high // 0')

if [ "$FUNC_CRITICAL" -eq 0 ] && [ "$FUNC_HIGH" -eq 0 ]; then
  pass "Functions dependency audit (prod deps)"
else
  fail "Functions dependency audit ($FUNC_CRITICAL critical, $FUNC_HIGH high)"
fi
cd ..

# ── 7. Build ───────────────────────────────────────────────────
echo ""
echo "── Gate 7: Build ───"
if npm run build 2>/dev/null; then
  pass "Frontend build"
else
  fail "Frontend build"
fi

cd functions
if npm run build 2>/dev/null; then
  pass "Functions build"
else
  fail "Functions build"
fi
cd ..

# ── 8. Secrets Scan ────────────────────────────────────────────
echo ""
echo "── Gate 8: Secrets Scan ───"
if [ -f "scripts/scan-secrets-comprehensive.sh" ]; then
  SECRETS_RESULT=$(bash scripts/scan-secrets-comprehensive.sh 2>&1 || true)
  # V70.1 FIX (owner-review round): herestring instead of `echo | grep -q` —
  # under pipefail, `grep -q` early-exit can SIGPIPE the echo writer
  # (exit 141) and flip a passing scan into a random failure.
  if grep -q "No secrets found\|PASS" <<< "$SECRETS_RESULT"; then
    pass "Secrets scan"
  else
    warn "Secrets scan (review output)"
    echo "$SECRETS_RESULT" | head -20
  fi
else
  warn "Secrets scan script not found"
fi

# ── 9. Console Log Audit ──────────────────────────────────────
echo ""
echo "── Gate 9: Console Log Audit ───"
if [ -f "scripts/audit-console-logs.mjs" ]; then
  LOG_RESULT=$(node scripts/audit-console-logs.mjs 2>&1 || true)
  # BUG FIX: same root cause as Gate 6. `set -o pipefail` (top of file)
  # makes `grep -v ... | grep -E ... | wc -l` report the PIPELINE's exit
  # status as failure whenever the `grep -E` stage matches nothing (exit
  # 1), even though `wc -l` itself always succeeds and already printed a
  # correct "0". That non-zero pipeline status then triggered the
  # `|| echo "0"` fallback TOO, appending a second "0" line — so
  # PROBLEM_LOGS became the two-line string "0\n0" instead of "0",
  # breaking `[ "$PROBLEM_LOGS" -eq 0 ]` the same way Gate 6 broke.
  # Fix: `grep -c` never fails just because the count is zero — it exits
  # non-zero only on a real error, and always prints exactly one line.
  PROBLEM_LOGS=$(echo "$LOG_RESULT" | grep -v "DEV_ONLY" | grep -cE "console\.(log|debug|info)" || true)
  PROBLEM_LOGS="${PROBLEM_LOGS:-0}"
  if [ "$PROBLEM_LOGS" -eq 0 ]; then
    pass "Console log audit"
  else
    warn "Console logs found (may be acceptable in DEV)"
  fi
else
  warn "Console log audit script not found"
fi

# ── Summary ───────────────────────────────────────────────────
echo ""
echo "========================================"
echo "Release Gate Summary"
echo "========================================"
echo -e "${GREEN}Passed: $PASSED${NC}"
echo -e "${RED}Failed: $FAILED${NC}"
echo -e "${YELLOW}Warnings: $WARNED${NC}"
echo ""

if [ $FAILED -gt 0 ]; then
  echo -e "${RED}🚫 GATES FAILED — Do not deploy!${NC}"
  exit 1
else
  echo -e "${GREEN}✅ ALL CRITICAL GATES PASSED — Ready for deployment${NC}"
  exit 0
fi
