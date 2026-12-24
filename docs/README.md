# Teronk V57 — Documentation Index

**Last Updated**: V57 documentation refresh
**Status**: This file lists only documents that physically exist in this
repo right now. Previous versions of this index linked to files
(`V49_FIXES_SUMMARY.md`, `SECURITY_HARDENING_V49.md`, `RELEASE_NOTES_V49_FINAL.md`)
that are not present in this ZIP — those links were removed rather than
carried forward as broken references.

See `/RELEASE_STATUS.md` at the repo root for the single source of truth
on what's actually verified vs. outstanding.

## Core references

| Doc | Covers |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System architecture |
| [DATABASE.md](./DATABASE.md) | Firestore data model |
| [API.md](./API.md) | Callable Functions / API surface |
| [FUNCTION_CONTRACTS.md](./FUNCTION_CONTRACTS.md) | Cloud Function contracts catalog |
| [AUTH.md](./AUTH.md) | Authentication |
| [RBAC.md](./RBAC.md) | Roles & permissions |
| [AUTHORIZATION_MATRIX.md](./AUTHORIZATION_MATRIX.md) | Full permission matrix |
| [ADMIN_RBAC_MFA.md](./ADMIN_RBAC_MFA.md) | Admin roles + MFA |

## Security

| Doc | Covers |
|---|---|
| [SECURITY.md](./SECURITY.md) | Security overview |
| [THREAT_MODEL.md](./THREAT_MODEL.md) | Threat model |
| [SECURITY_HEADERS.md](./SECURITY_HEADERS.md) | CSP / security headers |
| [CSP_HARDENING.md](./CSP_HARDENING.md) | CSP hardening detail |
| [BACKUP_DRILL_WIF_SETUP.md](./BACKUP_DRILL_WIF_SETUP.md) | GitHub→GCP OIDC/WIF setup for backup drills |

## Operations

| Doc | Covers |
|---|---|
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Deployment process |
| [ENVIRONMENT.md](./ENVIRONMENT.md) | Environment variables/config |
| [RUNBOOK.md](./RUNBOOK.md) | Operational runbook |
| [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) | Incident response |
| [DISASTER_RECOVERY.md](./DISASTER_RECOVERY.md) | DR plan |
| [MONITORING.md](./MONITORING.md) | Monitoring & alerting |
| [TESTING.md](./TESTING.md) | Test strategy |

Staging setup guide lives at repo root: `STAGING_DEPLOYMENT_GUIDE.md`.

## Product areas

| Doc | Covers |
|---|---|
| [PAYMENTS.md](./PAYMENTS.md) | Payment state machine |
| [CLOUDINARY.md](./CLOUDINARY.md) | Media uploads |
| [CLOUDINARY_ASSET_POLICY.md](./CLOUDINARY_ASSET_POLICY.md) | Upload/asset policy |
| [MODERATION.md](./MODERATION.md) | Content moderation |
| [PRIVACY.md](./PRIVACY.md) | Privacy / consent |
| [SSR_SEO.md](./SSR_SEO.md) | SEO/SSR |

## Engineering detail

| Doc | Covers |
|---|---|
| [COUNTERS.md](./COUNTERS.md) | Server-side counters |
| [SOFT_DELETE_POLICY.md](./SOFT_DELETE_POLICY.md) | Soft delete & retention |
| [RATE_LIMITING.md](./RATE_LIMITING.md) | Rate limiting architecture |
| [N_PLUS_1_FIXES.md](./N_PLUS_1_FIXES.md) | Firestore N+1 query notes |
| [BUNDLE_OPTIMIZATION.md](./BUNDLE_OPTIMIZATION.md) | Bundle/perf optimization |
| [COMPONENT_STATES.md](./COMPONENT_STATES.md) | UI component states |
| [ACCESSIBILITY.md](./ACCESSIBILITY.md) | WCAG checklist |
| [CHANGELOG.md](./CHANGELOG.md) | Full version history |

## Archive

`docs/archive/legacy/` — pre-V49 point-in-time reviews (V19/V20/V46), kept
for history only, **do not use for current operational decisions**.
`docs/archive/v50/` — a duplicate V50 monitoring audit and a duplicate
security-headers analysis, superseded by the canonical docs above.
`docs/archive/{v49,v51,v52}/` — reserved for future archival; nothing from
those specific version tags existed as standalone reports in this ZIP.

### Build Commands
```bash
# Frontend
npm run build          # Production build
npm run typecheck      # TypeScript check
npm run lint           # ESLint
npm run test:unit      # Vitest unit tests
npm run test:e2e       # Playwright E2E tests

# Functions
cd functions
npm run build          # TypeScript compilation
npm run typecheck      # Type check without emit
npm run deploy          # Build + deploy + grant invoker
```

### Security Scans
```bash
bash scripts/scan-secrets.sh             # Secret detection
node scripts/audit-console-logs.mjs src  # Console.log audit
npm run audit:security                   # Dependency audit
```

---

## 📞 Support

For issues or questions:
1. Check this index first
2. Consult the relevant document above
3. Check `RELEASE_STATUS.md` (repo root) for current known-open items
4. Review test failures for regression indicators

---

**Document Version**: V57
**Maintained By**: Teronk Core Team
**Next Review**: V55 release
