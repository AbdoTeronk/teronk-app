# Changelog — Teronk V57

> History of major version changes, significant features, and
> breaking changes. For detailed release notes, see version-specific
> documents in `docs/archive/`. For the current release status, see
> `RELEASE_STATUS.md` at the repo root (not a version-dated report —
> kept up to date in place).

## Version Timeline

```
V18 (Initial) → V19 → V20 → V21 → ... → V47 → V48 → V49 → V50 → V51 → V54 → V57 (Current)
```

Note: no `V52`, `V53`, `V55`, or `V56` exists in this repo's history —
the jumps (V51 → V54, V54 → V57) are real, not gaps introduced by this
changelog.

---

## V57 — release-gate.sh hardening, functions build fix, coverage, domain migration

- `release-gate.sh`: fixed a `set -e` + `((PASSED++))` bug that silently
  aborted the entire gate script right after its first `pass()` call —
  every gate after Gate 1 never actually ran in any prior invocation.
  Also fixed the Coverage gate (previously unconditionally non-blocking
  regardless of actual coverage) and two `pipefail`-related bugs in the
  Dependency Audit and Console Log Audit gates that crashed the script
  with an "integer expression expected" error. Dependency Audit now
  matches the project's own `--omit=dev` policy instead of blocking
  releases on devDependency-only tooling CVEs.
- `functions/`: fixed 26 real TypeScript errors (`noUncheckedIndexedAccess`
  null-safety gaps across 13 files, plus a `readonly`-tuple type error in
  `config.ts`) that meant `functions/` did not build at all. `npm run
  build` now succeeds cleanly.
- Coverage: 59.75% → 85.64% (verified via `vitest run --coverage` exit
  code), closing four modules that were previously at 0% coverage
  (`correlation.ts`, `error-taxonomy.ts`, `lib/schemas/index.ts`,
  `version.ts`).
- Domain migration `teronk.app` → `teronk.com`, including a real
  production CORS-allowlist bug in `functions/src/cors.ts` and a stale
  Firebase-default domain in `public/robots.txt` / `sitemap.xml`.
- Version unified to `57.0.0` across `src/lib/version.ts`, both
  `package.json` files, every CI script banner, and documentation
  banners across `docs/`.
- Removed `.env.local` (root and `functions/`) from the distributed
  archive — both contained live secrets that must be rotated.
- `src/lib/cloudinary.ts`: added a single `uploadToCloudinary()` gateway
  so all 4 upload call sites now actually respect `FREE_TIER_MODE`
  (previously hardcoded to the unsigned path regardless of the flag).
- ESLint: fixed a `no-console` failure under `--max-warnings=0` by
  exempting `src/lib/logger.ts` (the app's one designated console sink)
  and routing `App.tsx`'s one stray `console.warn` through `logger`.
- `npm audit` (prod deps, root + functions): 0 critical, 0 high (3
  moderate fixed via `package.json` `overrides`). See `RELEASE_STATUS.md`
  for the one remaining devDependency-only advisory (unpatched upstream,
  non-blocking) and the Firestore-rules-gate environment note.
- Verified — not changed, both confirmed correctly scoped: `FREE_TIER_MODE
  = true` (Spark plan, no Blaze yet) and its two narrowly-allowlisted,
  guard-enforced exceptions (unsigned Cloudinary upload, direct
  email/password Auth). See `docs/FREE_TIER_MODE.md`.

---

## V54 — Release management cleanup

- Unified version across `package.json`, both lockfiles, and `functions/`
  to `54.0.0`.
- Renamed version-suffixed living docs (`*_V50.md`) to canonical
  unsuffixed names; moved point-in-time audit reports (V19/V20/V46
  reviews, duplicate V50 monitoring audit, duplicate security-headers
  analysis) to `docs/archive/`.
- Rebuilt `docs/README.md`, which referenced files that don't exist in
  this repo (`V49_FIXES_SUMMARY.md` and others).
- Retitled `DEPLOYMENT_CHECKLIST.md` (was still "Teronk v7").
- Ran the full static verification suite from a clean install: 0 npm
  high/critical vulnerabilities, typecheck/lint/build/security-guards all
  pass, secret scan clean. Found and fixed 2 contradictory unit-test
  assertions in `rbac-parity-v50.test.ts` (test bug, not a runtime bug —
  see `RELEASE_STATUS.md` for detail). Firestore rules tests and E2E could
  not run in this environment (no emulator network access, no staging URL).
- All other engineering/security items from the V54 review are tracked as
  OPEN in `RELEASE_STATUS.md` — not claimed fixed by this pass.

---

## V51 — App Check init fix + CI gates made real

**Status**: Candidate
**Focus**: Fixed a production-blocking App Check regression and closed four
CI/CD gates that looked green without actually verifying anything.

- Fixed App Check never initializing client-side in production (dead
  lazy-init chain — nothing called it).
- CSP CI check now runs against real staging and fails on a missing CSP
  header, not just an `unsafe-inline` one.
- Root + functions dependency audits are now blocking at High/Critical
  (`|| true` removed).
- Backup/restore drill job now actually runs the export→restore→verify
  drill against a scratch project, and `deployment-gate` now depends on it.
- See `RELEASE_STATUS.md` for the full list and outstanding items.

---

## V50 — Production Hardening (Current)

**Status**: In Development  
**Focus**: Design system, documentation restructure, disaster recovery hardening

### P2-2: Design System & Accessibility
- ✅ Created `src/styles/tokens.ts` — Single source of truth for design tokens
  - Colors (primary, secondary, semantic status colors)
  - Spacing scale (xs to 4xl)
  - Border radius system
  - Shadow elevations with focus rings
  - Typography (fonts, sizes, weights, line heights)
  - Breakpoints (mobile-first, up to large desktop)
  - Z-index layer system
  - Animation/transition tokens
- ✅ Created `docs/COMPONENT_STATES_V50.md` — Component state patterns
  - Loading state (skeleton + spinner guidelines)
  - Empty state (illustration + CTA requirements)
  - Error state (retry + error association)
  - Success state (toast + confirmation patterns)
  - Offline state (banner + action queuing)
  - Unauthorized state (login prompt by reason)
  - Not Found state (404 with suggestions)
- ✅ Created `docs/ACCESSIBILITY_V50.md` — WCAG 2.1 AA checklist
  - Keyboard navigation (Tab order, shortcuts, custom widgets)
  - Focus management (focus traps, programmatic focus)
  - ARIA labels & semantics (required attributes per element type)
  - Color contrast requirements (verified token pairs)
  - Reduced motion support (`prefers-reduced-motion`)
  - Screen reader testing notes (VoiceOver, NVDA, TalkBack)
  - RTL support for Arabic locale

### P2-3: Documentation & Disaster Recovery
- ✅ Restructured documentation hierarchy:
  - `AUTH.md` — Authentication flow, MFA, sessions
  - `RBAC.md` — Role definitions, permission matrix
  - `PAYMENTS.md` — Payment flow, providers, state machine
  - `FIREBASE.md` — All Firebase services used
  - `CLOUDINARY.md` — Media upload policy, transformations
  - `ENVIRONMENT.md` — All env vars, secrets management
- ✅ Created `docs/INCIDENT_RESPONSE.md` — Runbooks for:
  - Secret leaked (revoke → rotate → invalidate → audit → deploy fix)
  - Payment attack pattern (block source → refund victims → investigate)
  - Account takeover (disable account → notify user → force password reset)
  - Firestore abuse (block IP → rate limit → data cleanup)
  - DDoS attack (enable CDN protection → scale up → alert authorities)
  - Data corruption (restore from backup → root cause analysis → prevent recurrence)
- ✅ Updated `docs/DISASTER_RECOVERY.md`:
  - Added Firebase Auth export/import procedures
  - Added "untested backup = no backup" warning
  - Added quick reference restore commands
  - Added RTO/RPO summary table
  - Added testing cadence summary
- ✅ Archived version-specific docs to `docs/archive/`:
  - `PRODUCTION_HARDENING_V18.md`
  - `PRODUCTION_HARDENING_V19.md`
  - `PRODUCTION_HARDENING_V20.md`
  - `CHANGELOG_V18.md`
- ✅ Created this `CHANGELOG.md` as central version history

---

## V49 — Production Final

**Status**: Released  
**Focus**: Security hardening finalization, RBAC parity verification

### Key Changes
- Final security audit and remediation
- RBAC parity tests between Firestore rules and code
- Admin MFA enforcement verification
- Production deployment checklist completion
- Release notes finalization (`RELEASE_NOTES_V49_FINAL.md`)

### Documentation
- `SECURITY_HARDENING_V49.md`
- `V49_FIXES_SUMMARY.md`
- `RELEASE_NOTES_V49_FINAL.md`

---

## V47-V48 — Security Hardening Iterations

**Status**: Released  
**Focus**: CSP hardening, security headers, rate limiting

### Key Changes (V47)
- Content Security Policy hardening
- Security headers optimization
- Rate limiting implementation

### Key Changes (V48)
- N+1 query fixes
- Counter system hardening
- Function contracts documentation

### Documentation
- `CSP_HARDENING_V50.md`
- `SECURITY_HEADERS_V50.md`
- `RATE_LIMITING_V50.md`
- `N_PLUS_1_FIXES_V50.md`
- `COUNTERS_V50.md`
- `FUNCTION_CONTRACTS_V50.md`

---

## V21-V23 — Backend Architecture

**Status**: Released  
**Focus**: Backend refactoring, search indexing, legal compliance

### Key Changes (V21)
- Full backend architecture documentation
- Search integration (Algolia)
- Geo-indexing with geohashes
- AI gateway (Gemini integration)

### Key Changes (V22-V23)
- Legal config system (privacy policy, terms of service)
- GDPR compliance (data export, account deletion)
- Soft delete policy implementation
- Disaster recovery procedures established
- Admin RBAC + MFA enforcement

### Documentation
- `ARCHITECTURE.md` (updated)
- `DATABASE.md`
- `API.md`
- `SSR_SEO.md`
- `PRIVACY.md`
- `MODERATION.md`
- `DISASTER_RECOVERY.md` (initial)
- `ADMIN_RBAC_MFA.md`
- `SOFT_DELETE_POLICY_V50.md`
- `STAGING_PARITY.md`

---

## V18-V20 — Initial Production Hardening

**Status**: Archived  
**Location**: `docs/archive/`

### Key Changes (V18)
- Initial production hardening baseline
- Security fundamentals established
- First deployment runbook

### Key Changes (V19)
- Extended hardening measures
- Additional security controls
- Monitoring basics

### Key Changes (V20)
- Disaster recovery initial setup
- Backup procedures established
- Incident response framework

### Documentation (Archived)
- `PRODUCTION_HARDENING_V18.md`
- `PRODUCTION_HARDENING_V19.md`
- `PRODUCTION_HARDENING_V20.md`
- `CHANGELOG_V18.md`

---

## Documentation Index

### Current Documentation (V50)

| Document | Description | Last Updated |
|---|---|---|
| `ARCHITECTURE.md` | System overview, tech stack, data flow | V21 |
| `SECURITY.md` | Security posture, headers, encryption | V50 |
| `AUTH.md` | Authentication flow, MFA, sessions | **V50 NEW** |
| `RBAC.md` | Role definitions, permissions matrix | **V50 NEW** |
| `PAYMENTS.md` | Payment flow, providers, state machine | **V50 NEW** |
| `FIREBASE.md` | Firebase services used | **V50 NEW** |
| `CLOUDINARY.md` | Media upload policy, transformations | **V50 NEW** |
| `DEPLOYMENT.md` | Deploy process, environments, rollbacks | Pre-V50 |
| `ENVIRONMENT.md` | All env vars, secrets management | **V50 NEW** |
| `TESTING.md` | Test strategy, running tests, coverage | Pre-V50 |
| `MONITORING_V50.md` | Dashboards, alerts, logging | V50 |
| `INCIDENT_RESPONSE.md` | Runbooks for common incidents | **V50 NEW** |
| `DISASTER_RECOVERY.md` | Backup/restore procedures | **V50 UPDATED** |
| `COMPONENT_STATES_V50.md` | Component UI states | **V50 NEW** |
| `ACCESSIBILITY_V50.md` | WCAG 2.1 AA checklist | **V50 NEW** |
| `CHANGELOG.md` | This file | **V50 NEW** |

### Archived Documentation

Located in `docs/archive/`:

| Document | Version |
|---|---|
| `PRODUCTION_HARDENING_V18.md` | V18 |
| `PRODUCTION_HARDENING_V19.md` | V19 |
| `PRODUCTION_HARDENING_V20.md` | V20 |
| `CHANGELOG_V18.md` | V18 |

---

## Migration Guide

When upgrading between major versions:

1. **Read the version-specific changelog** in `docs/archive/`
2. **Check for breaking changes** in API contracts
3. **Run the full test suite** before deploying
4. **Create a backup** before any migration
5. **Follow the deployment checklist** in `DEPLOYMENT.md`

For V49 → V50 migration:
- No breaking changes expected
- New design tokens are additive (no removals)
- New documentation doesn't affect runtime
- Review new security runbooks for operational readiness
