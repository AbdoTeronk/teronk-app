# TERONK R13 — Targeted hardening pass

This pass applies focused fixes to issues identified while reviewing the supplied R13 archive and patch.

## Changes made

1. **Logger privacy:** warning/error message text is now PII-redacted before console/Sentry output. Errors forwarded to Sentry are rebuilt from sanitized name/message/code; original stack and cause are intentionally not forwarded because they can contain URLs, query strings, and user data.
2. **Market-price cache resilience:** localStorage access is guarded so blocked/quota-limited browser storage cannot break the market-price feature.
3. **Market-price payload validation:** Firestore and local cached prices must contain at least five valid entries with finite, non-negative values and coherent min/average/max ranges. Invalid payloads fall back safely.
4. **Market-price freshness:** missing, invalid, or future timestamps are never marked live.
5. **Market-price honesty:** hard-coded fallback prices no longer contain fabricated percentage changes. The header notification distinguishes indicative/stale prices from current market-bulletin data and does not claim a stable/up/down movement when no change data exists.
6. **Regression coverage:** tests were added for blocked localStorage, invalid Firestore payloads, missing timestamps, and PII redaction in error messages.

## Verification performed

- Shell security guards passed: legacy admin-rule guard, unsigned-preset allowlist guard, App Check callable-function guard (55/55), direct email/password auth allowlist guard, and function-invoker parity guard.
- Console-log audit passed: no direct console statements found under `src/`.
- `tsc --noEmit` was attempted but could not complete because dependencies are not installed in this environment (React, Firebase, Sentry, and related type packages are missing).
- `npm ci --offline` could not install dependencies because the required npm packages are not cached locally. Therefore Vitest, ESLint, production build, emulator rules tests, and browser E2E tests remain **unverified** here.

## Production blockers not safely removable in this source-only pass

- The project intentionally retains documented Spark/free-tier exceptions for direct email/password Firebase Auth and unsigned Cloudinary uploads. Client-side code cannot provide the same abuse resistance as a trusted server. Before public launch, move these flows to authenticated server-side endpoints/Functions, validate ownership and payloads server-side, and apply server-side rate limits.
- App Check enforcement must only be enabled after real production traffic metrics confirm valid tokens for every required client. Debug tokens must never be shipped in production.
- Deploy Firestore rules and indexes to the correct Firebase project, wait for indexes to become Enabled, then run emulator/rules and staging E2E tests.

This document records the scope and verification limits; it is not a claim that the application has passed a complete production certification.
