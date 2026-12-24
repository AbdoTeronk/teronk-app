# TERONK V70 — Final Hardening Record

## Scope
This release hardening pass targets the V70 archive after static security and release review. No new product features were introduced.

## Applied fixes
- Repaired `scripts/grant-function-invoker.sh` parity: removed retired `verifyCaptcha` and added `assessRecaptchaEnterprise`.
- Removed `.env.local` and `functions/.env.local` from the release archive.
- Corrected the stale 51-function comment in `functions/src/index.ts` to 55.
- Updated captcha Rules/unit-test wording to the V70 reCAPTCHA Enterprise architecture.
- Removed obsolete hCaptcha CSP allowances from current security documentation.
- Updated current deployment, environment, monitoring, threat-model, rate-limit, and Free Tier documentation to the V70 provider/function names.
- Added this release record so future audits have an explicit V70 baseline.

## Deliberately unchanged
- Spark Free Tier behavior remains explicit: server-side Functions, real payment processing, and authoritative server-side reCAPTCHA verification require the appropriate paid Firebase/GCP setup.
- Cloudinary video support remains because it is part of the current product scope; unsigned uploads remain a deployment-time Cloudinary control and must be locked down in the Cloudinary dashboard.
- No new feature surface was added during hardening.

## Verification status
- Static invoker parity: expected PASS after this fix.
- Local environment secrets in archive: PASS (removed).
- Runtime unit/rules/build/e2e/Lighthouse/load/payment/backup verification: requires a dependency-complete environment and, where applicable, real staging credentials/project access.
