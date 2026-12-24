#!/usr/bin/env bash
# =============================================================================
# verify-build.sh — Production Build Verification Pipeline
# =============================================================================
#
# P0-2: Clean production build pipeline that starts from scratch and passes
# all checks. This script performs a complete clean build verification:
#
#   1. Clean install (npm ci or npm install)
#   2. Root project: typecheck → lint → build
#   3. Functions: typecheck → build
#   4. Reports clear PASS/FAIL for each step
#   5. Exits with code 0 only if ALL steps pass
#
# Usage:
#   ./scripts/verify-build.sh              # Full clean build (deletes node_modules)
#   ./scripts/verify-build.sh --no-clean   # Skip clean install (faster for iteration)
#   ./scripts/verify-build.sh --verbose    # Show full command output
#
# Environment variables:
#   NO_COLOR=1          Disable colored output
#   SKIP_CLEAN=1        Skip npm ci/npm install step
#   VERBOSE=1           Show full output from commands
#
# =============================================================================

set -euo pipefail

# ─── Configuration ───────────────────────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
FUNCTIONS_DIR="$PROJECT_ROOT/functions"

# Track overall status
PASSED=0
FAILED=0
SKIPPED=0
STEPS=()

# ─── Color Output Helpers ────────────────────────────────────────────────────
if [[ "${NO_COLOR:-}" == "1" ]]; then
    RED="" GREEN="" YELLOW="" BLUE="" BOLD="" RESET=""
else
    RED='\033[0;31m'
    GREEN='\033[0;32m'
    YELLOW='\033[0;33m'
    BLUE='\033[0;34m'
    BOLD='\033[1m'
    RESET='\033[0m'
fi

log_info()  { echo -e "${BLUE}[INFO]${RESET} $*"; }
log_ok()    { echo -e "${GREEN}[PASS]${RESET} $*"; }
log_fail()  { echo -e "${RED}[FAIL]${RESET} $*"; }
log_warn()  { echo -e "${YELLOW}[WARN]${RESET} $*"; }
log_header() { echo -e "\n${BOLD}═══ $* ═══${RESET}\n"; }

# ─── Step Runner ─────────────────────────────────────────────────────────────
# Runs a command, captures output, reports PASS/FAIL
run_step() {
    local name="$1"
    shift
    local cmd="$*"

    STEPS+=("$name")

    log_info "Running: $name"
    log_info "Command: $cmd"

    local output
    local exit_code=0

    # Capture output (show in verbose mode or on failure)
    output=$(eval "$cmd" 2>&1) && exit_code=0 || exit_code=$?

    if [[ $exit_code -eq 0 ]]; then
        log_ok "$name"
        ((PASSED++))
        if [[ "${VERBOSE:-}" == "1" && -n "$output" ]]; then
            echo "$output" | head -50
            [[ $(echo "$output" | wc -l) -gt 50 ]] && echo "... (truncated)"
        fi
        return 0
    else
        log_fail "$name (exit code: $exit_code)"
        ((FAILED++))
        # Always show output on failure
        echo "$output" | tail -30
        return 1
    fi
}

# ─── Pre-flight Checks ──────────────────────────────────────────────────────
preflight_check() {
    log_header "Pre-flight Checks"

    # Check Node.js
    if command -v node &>/dev/null; then
        local node_version
        node_version=$(node --version)
        log_ok "Node.js found: $node_version"
    else
        log_fail "Node.js not found"
        return 1
    fi

    # Check npm
    if command -v npm &>/dev/null; then
        local npm_version
        npm_version=$(npm --version)
        log_ok "npm found: $npm_version"
    else
        log_fail "npm not found"
        return 1
    fi

    # Check package.json exists
    if [[ -f "$PROJECT_ROOT/package.json" ]]; then
        log_ok "Root package.json exists"
    else
        log_fail "Root package.json not found at $PROJECT_ROOT"
        return 1
    fi

    # Check functions/package.json exists
    if [[ -f "$FUNCTIONS_DIR/package.json" ]]; then
        log_ok "Functions package.json exists"
    else
        log_fail "Functions package.json not found at $FUNCTIONS_DIR"
        return 1
    fi

    return 0
}

# ─── Clean Install ──────────────────────────────────────────────────────────
clean_install() {
    log_header "Clean Install"

    local do_clean="${1:-1}"

    if [[ "$do_clean" != "1" || "${SKIP_CLEAN:-}" == "1" ]]; then
        log_warn "Skipping clean install (use without --no-clean to enable)"
        ((SKIPPED++))
        return 0
    fi

    # Root project clean install
    log_info "Cleaning root node_modules..."
    if [[ -d "$PROJECT_ROOT/node_modules" ]]; then
        rm -rf "$PROJECT_ROOT/node_modules"
        log_ok "Removed root node_modules"
    fi

    # Use npm ci if lockfile exists, otherwise npm install
    if [[ -f "$PROJECT_ROOT/package-lock.json" ]]; then
        run_step "Root: npm ci" "cd '$PROJECT_ROOT' && npm ci"
    else
        run_step "Root: npm install" "cd '$PROJECT_ROOT' && npm install"
    fi

    # Functions clean install
    log_info "Cleaning functions node_modules..."
    if [[ -d "$FUNCTIONS_DIR/node_modules" ]]; then
        rm -rf "$FUNCTIONS_DIR/node_modules"
        log_ok "Removed functions node_modules"
    fi

    # Functions may have engine restrictions; use --force if needed
    if [[ -f "$FUNCTIONS_DIR/package-lock.json" ]]; then
        run_step "Functions: npm ci" "cd '$FUNCTIONS_DIR' && npm ci --force"
    else
        run_step "Functions: npm install" "cd '$FUNCTIONS_DIR' && npm install --force"
    fi
}

# ─── Root Project Build Steps ───────────────────────────────────────────────
root_build_steps() {
    log_header "Root Project Build Pipeline"

    # Step 1: TypeScript Type Check
    run_step "Root: typecheck" "cd '$PROJECT_ROOT' && npm run typecheck"

    # Step 2: ESLint
    run_step "Root: lint" "cd '$PROJECT_ROOT' && npm run lint"

    # Step 3: Production Build
    run_step "Root: build" "cd '$PROJECT_ROOT' && npm run build"
}

# ─── Functions Build Steps ──────────────────────────────────────────────────
functions_build_steps() {
    log_header "Cloud Functions Build Pipeline"

    # Step 1: TypeScript Type Check
    run_step "Functions: typecheck" "cd '$FUNCTIONS_DIR' && npm run typecheck"

    # Step 2: ESLint (optional but recommended)
    run_step "Functions: lint" "cd '$FUNCTIONS_DIR' && npm run lint"

    # Step 3: Production Build (TypeScript compilation)
    run_step "Functions: build" "cd '$FUNCTIONS_DIR' && npm run build"
}

# ─── Summary Report ─────────────────────────────────────────────────────────
print_summary() {
    log_header "Build Verification Summary"

    local total=$((PASSED + FAILED + SKIPPED))
    echo -e "  Total steps: ${BOLD}$total${RESET}"
    echo -e "  ${GREEN}Passed:${RESET}   ${BOLD}$PASSED${RESET}"
    echo -e "  ${RED}Failed:${RESET}   ${BOLD}$FAILED${RESET}"
    echo -e "  ${YELLOW}Skipped:${RESET}  ${BOLD}$SKIPPED${RESET}"
    echo ""

    if [[ $FAILED -eq 0 ]]; then
        echo -e "${GREEN}${BOLD}✓ ALL CHECKS PASSED — Build is production-ready${RESET}"
        echo ""
        return 0
    else
        echo -e "${RED}${BOLD}✗ BUILD FAILED — $FAILED step(s) failed${RESET}"
        echo ""
        echo -e "Failed steps:"
        for step in "${STEPS[@]}"; do
            echo -e "  ${RED}• $step${RESET}"
        done
        echo ""
        return 1
    fi
}

# ─── Main ────────────────────────────────────────────────────────────────────
main() {
    local do_clean="1"

    # Parse arguments
    for arg in "$@"; do
        case "$arg" in
            --no-clean)  do_clean="0" ;;
            --verbose)   export VERBOSE="1" ;;
            --help|-h)
                echo "Usage: $0 [--no-clean] [--verbose] [--help]"
                echo ""
                echo "Options:"
                echo "  --no-clean  Skip rm node_modules + npm ci step"
                echo "  --verbose   Show full command output"
                echo "  --help      Show this help message"
                exit 0
                ;;
            *)
                log_warn "Unknown argument: $arg"
                ;;
        esac
    done

    echo -e "${BOLD}╔══════════════════════════════════════════════════════════╗${RESET}"
    echo -e "${BOLD}║     Teronk V50 — Production Build Verification Pipeline     ║${RESET}"
    echo -e "${BOLD}╚══════════════════════════════════════════════════════════╝${RESET}"
    echo ""
    echo -e "  Project:  ${BLUE}$PROJECT_ROOT${RESET}"
    echo -e "  Time:     $(date -u '+%Y-%m-%d %H:%M:%S UTC')"
    echo -e "  Node:     $(node --version 2>/dev/null || echo 'unknown')"
    echo ""

    # Run all steps
    preflight_check || true
    clean_install "$do_clean" || true
    root_build_steps || true
    functions_build_steps || true

    # Print summary and exit appropriately
    print_summary
}

# Entry point
main "$@"
