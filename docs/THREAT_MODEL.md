# Teronk V57 — Formal Threat Model

**Version:** 50.0  
**Date:** 2026-08-19  
**Classification:** Internal Security Document  
**Status:** Production-Ready  

---

## Executive Summary

This Threat Model documents all identified threats to the Teronk platform, their attack surfaces, and the mitigations implemented across 9 actor types. This model follows **STRIDE methodology** combined with **OWASP API Security Top 10** guidelines.

---

## Actor Definitions

### 1. User (Regular)
**Description:** Authenticated end-user with basic account privileges.

| Attribute | Value |
|-----------|-------|
| Trust Level | Low-Medium |
| Access Scope | Own profile, public content |
| Data Exposure | PII, order history, messages |
| Motivation | Personal gain, curiosity |

**Potential Threats:**
- Accessing other users' data (IDOR)
- Elevating privileges
- Abusing features (spam, scraping)

---

### 2. Vendor (Verified Seller)
**Description:** User with verified vendor status, can list products.

| Attribute | Value |
|-----------|-------|
| Trust Level | Medium |
| Access Scope | User + own products, orders |
| Data Exposure | Business data, customer info |
| Motivation | Competitive advantage, revenue manipulation |

**Potential Threats:**
- Fake reviews/ratings manipulation
- Competitor product sabotage
- Payment fraud

---

### 3. Moderator
**Description:** Community moderator with content moderation powers.

| Attribute | Value |
|-----------|-------|
| Trust Level | Medium-High |
| Access Scope | User + moderation tools |
| Data Exposure | Reported content, user reports |
| Motivation | Power abuse, bias, coercion |

**Potential Threats:**
- Unfair moderation
- Information leakage
- Privilege escalation attempts

---

### 4. Administrator
**Description:** Platform administrator with broad system access.

| Attribute | Value |
|-----------|-------|
| Trust Level | High |
| Access Scope | Most admin functions |
| Data Exposure | User data, system config |
| Motivation | Misuse of power, insider threat |

**Potential Threats:**
- Unauthorized access to super-admin functions
- Data exfiltration
- Configuration tampering

---

### 5. Super Administrator
**Description:** Highest privilege level with full system control.

| Attribute | Value |
|-----------|-------|
| Trust Level | Critical |
| Access Scope | ALL system functions |
| Data Exposure | Everything |
| Motivation | (Trusted actor by definition) |

**Mitigations:**
- MFA required for ALL actions
- Audit logging mandatory
- No self-targeted role changes possible
- At least 2 super-admins required

---

### 6. Attacker (External/Anonymous)
**Description:** Unauthenticated malicious actor.

| Attribute | Value |
|-----------|-------|
| Trust Level | None |
| Access Scope | Public endpoints only |
| Data Exposure | Public information only |
| Motivation | Financial gain, disruption, data theft |

**Attack Surface:**
- Authentication endpoints (brute force, credential stuffing)
- Public API (abuse, scraping)
- Webhook endpoints (injection, replay)
- Client-side code (reverse engineering)

---

### 7. Payment Provider (Paymob/Stripe)
**Description:** External payment processing service.

| Attribute | Value |
|-----------|-------|
| Trust Level | High (contractual) |
| Access Scope | Payment operations only |
| Data Exposure | Transaction details |
| Motivation | N/A (trusted partner) |

**Trust Boundaries:**
- Webhook signatures MUST be verified
- Idempotency keys prevent duplicate processing
- Amounts verified server-side

---

### 8. Cloudinary (CDN/Media)
**Description:** Media storage and transformation service.

| Attribute | Value |
|-----------|-------|
| Trust Level | High (contractual) |
| Access Scope | Media assets only |
| Data Exposure | Uploaded images/videos |
| Motivation | N/A (trusted partner) |

**Trust Boundaries:**
- Signed uploads only in production
- Transformation limits enforced
- Ownership validation on all requests

---

### 9. Firebase (Google Infrastructure)
**Description**: Underlying cloud infrastructure provider.

| Attribute | Value |
|-----------|-------|
| Trust Level | Critical (unavoidable) |
| Access Scope | Infrastructure level |
| Data Exposure | All data (encrypted at rest) |
| Motivation | N/A (infrastructure provider) |

**Trust Boundaries:**
- All security rules enforced client AND server-side
- App Check prevents unauthorized function calls
- Minimal permissions principle applied

---

## Asset Inventory

### Critical Assets

| Asset | Sensitivity | Owner | Impact if Compromised |
|-------|-------------|-------|----------------------|
| User PII (email, phone) | HIGH | Users | Identity theft, phishing |
| Payment data | CRITICAL | Users/Payment providers | Financial fraud |
| Admin credentials | CRITICAL | Team | Full system compromise |
| API keys/secrets | CRITICAL | System | Service abuse, cost escalation |
| User-generated content | MEDIUM | Users | Reputation damage, legal |
| Business intelligence | MEDIUM | Teronk | Competitive disadvantage |
| Audit logs | HIGH | System | Forensics impairment |

### Attack Surfaces

```
┌─────────────────────────────────────────────────────────────┐
│                    EXTERNAL SURFACE                          │
│  ┌───────────┐  ┌───────────┐  ┌───────────┐               │
│  │   Web App │  │   Mobile  │  │    API    │               │
│  │  (React)  │  │   (PWA)   │  │ (Cloud Fn)│              │
│  └─────┬─────┘  └─────┬─────┘  └─────┬─────┘               │
│        │               │               │                     │
│  ┌─────▼───────────────▼───────────────▼─────┐             │
│  │            Firebase / CDN Layer          │             │
│  │  (Auth, Firestore, Storage, Hosting)     │             │
│  └──────────────────────┬───────────────────┘             │
│                         │                                 │
│  ┌──────────────────────▼───────────────────┐             │
│  │         INTERNAL SERVICES                 │             │
│  │  ┌─────────┐ ┌─────────┐ ┌───────────┐  │             │
│  │  │ Paymob  │ │ Stripe  │ │ Cloudinary │  │             │
│  │  └─────────┘ └─────────┘ └───────────┘  │             │
│  │  ┌─────────┐ ┌─────────┐ ┌───────────┐  │             │
│  │  │ Algolia │ │ Gemini  │ │   Sentry  │  │             │
│  │  └─────────┘ └─────────┘ └───────────┘  │             │
│  └─────────────────────────────────────────┘             │
└─────────────────────────────────────────────────────────────┘
```

---

## STRIDE Threat Analysis

### S - Spoofing

| Threat | Actor | Likelihood | Impact | Mitigation |
|--------|-------|------------|--------|------------|
| Fake user identity | Attacker | High | High | Firebase Auth, email verification, MFA |
| Forged payment webhook | Attacker | Medium | Critical | Signature verification, idempotency |
| Spoofed App Check token | Attacker | Medium | High | Token validation, project binding |
| Impersonation via session theft | Attacker | Low | Critical | Secure cookies, HttpOnly, SameSite |

### T - Tampering

| Threat | Actor | Likelihood | Impact | Mitigation |
|--------|-------|------------|--------|------------|
| Request parameter manipulation | Attacker/User | High | High | Zod validation, field allowlisting |
| Price/order amount change | Vendor/Attacker | Medium | Critical | Server-side verification, ledger |
| Role/permission escalation | User | Medium | Critical | Claims verification, Firestore rules |
| Cookie/session tampering | Attacker | Low | High | Signed sessions, server-side state |

### R - Repudiation

| Threat | Actor | Likelihood | Impact | Mitigation |
|--------|-------|------------|--------|------------|
| Denying action performed | Any user | Medium | Medium | Comprehensive audit logging |
| Disputing transaction | User/Buyer | Medium | High | Payment provider records, ledger |
| Denying moderation action | Moderator | Low | High | Action logs with actor ID, timestamp |

### I - Information Disclosure

| Threat | Actor | Likelihood | Impact | Mitigation |
|--------|-------|------------|--------|---------------------|
| Accessing other users' data | User/Attacker | High | Critical | IDOR protection, ownership checks |
| PII exposure in logs/errors | Attacker | Medium | High | PII redaction, no stack traces to client |
| Source code analysis | Attacker | High | Low | Client code is public; secrets server-side |
| Query pattern inference | Attacker | Medium | Medium | Rate limiting, query complexity limits |

### D - Denial of Service

| Threat | Actor | Likelihood | Impact | Mitigation |
|--------|-------|------------|--------|------------|
| API rate limit exhaustion | Attacker | High | High | Per-user/per-IP rate limiting |
| Resource-heavy queries | User/Attacker | Medium | High | Query depth/cost limits |
| Storage quota abuse | User | Medium | Medium | Per-user upload limits |
| AI gateway cost abuse | User | Medium | High | Daily/monthly quotas, cost limits |
| Webhook flood | Attacker | Low | Critical | Signature check before processing |

### E - Elevation of Privilege

| Threat | Actor | Likelihood | Impact | Mitigation |
|--------|-------|------------|--------|--------------------------|
| User → Vendor (without approval) | User | Medium | Medium | Application process, admin approval |
| Vendor → Moderator | Vendor | Low | High | RBAC enforcement, claims verification |
| Moderator → Admin | Moderator | Low | Critical | Role hierarchy, super-admin only |
| Admin → Super-Admin | Admin | Low | Critical | Separate role, MFA required |
| Regular user → Admin (direct) | Attacker | Low | Critical | Multiple layers: functions, rules, MFA |

---

## Abuse Cases & Specific Mitigations

### AC-01: Brute Force Login Attack
**Scenario:** Attacker attempts multiple password guesses

**Mitigations:**
- ✅ 10 login attempts per minute per IP
- ✅ 8 signup attempts per hour per IP
- ✅ Account lockout notification after failures
- ✅ MFA requirement for admin accounts
- ✅ Email notification on new logins

**Test Coverage:** `v50-rate-limit-abuse.spec.ts`

---

### AC-02: Payment Fraud
**Scenario:** Manipulating payment amounts or replaying webhooks

**Mitigations:**
- ✅ Webhook signature verification (Paymob HMAC, Stripe signature)
- ✅ Idempotency keys for all payment operations
- ✅ Server-side amount verification against order total
- ✅ Ledger reconciliation job
- ✅ Duplicate detection (transactionId uniqueness)

**Test Coverage:** `v50-payments-staging-complete.spec.ts`

---

### AC-03: Content Spam
**Scenario:** Automated spam of reviews, comments, products

**Mitigations:**
- ✅ Per-day limits on content creation
- ✅ reCAPTCHA Enterprise on sensitive actions
- ✅ Verified-transaction requirement for reviews
- ✅ AI-based spam detection (moderation/spam-detect.ts)
- ✅ Moderator review queue

**Test Coverage:** `v50-critical-journeys-complete.spec.ts`, `v50-rate-limit-abuse.spec.ts`

---

### AC-04: Data Scraping
**Scenario:** Automated harvesting of product/user data

**Mitigations:**
- ✅ Search rate limiting (60/min)
- ✅ Pagination limits (max page size)
- ✅ Query complexity limits
- ✅ No wildcard attributesToRetrieve (Algolia)
- ✅ Bot detection via App Check

**Test Coverage:** `v50-rate-limit-abuse.spec.ts`

---

### AC-05: Account Takeover
**Scenario:** Gaining unauthorized access to user account

**Mitigations:**
- ✅ Secure password reset flow (3/hour, token expiry)
- ✅ MFA enforcement for sensitive accounts
- ✅ Session invalidation on password change
- ✅ Device binding for admin accounts
- ✅ Login anomaly detection

**Test Coverage:** `v50-critical-journeys-complete.spec.ts` (Journey 5, 6)

---

### AC-06: IDOR (Insecure Direct Object Reference)
**Scenario:** Accessing/modifying other users' resources by guessing IDs

**Mitigations:**
- ✅ Ownership verification on ALL mutations
- ✅ Server-authoritative resource lookup
- ✅ Field allowlisting (no raw updateDoc)
- ✅ Firestore rules enforcing read/write boundaries
- ✅ UID-based folder isolation (Cloudinary)

**Test Coverage:** `v50-idor-bola.spec.ts`

---

### AC-07: Privilege Escalation
**Scenario:** Gaining higher privileges than assigned

**Mitigations:**
- ✅ Three-tier RBAC (moderator/admin/super_admin)
- ✅ Monotonic role hierarchy enforcement
- ✅ Server-side claims verification (not just client token)
- ✅ MFA check from Auth API (not cached claim)
- ✅ Transaction-based role changes (prevents race conditions)
- ✅ Cannot demote last super-admin

**Test Coverage:** `v50-privilege-escalation.spec.ts`

---

### AC-08: App Check Bypass
**Scenario:** Calling Cloud Functions from unofficial clients

**Mitigations:**
- ✅ enforceAppCheck: true on ALL sensitive functions
- ✅ Token format and validity verification
- ✅ Project binding (rejects other projects' tokens)
- ✅ Freshness/validation window checks
- ✅ Static analysis guard (`grep-appcheck-enforced.sh`)

**Test Coverage:** `v50-appcheck-bypass.spec.ts`

---

## Security Control Matrix

| Control | Implementation | Status | Test Coverage |
|---------|---------------|--------|----------------|
| Authentication | Firebase Auth + MFA | ✅ Complete | E2E Journeys 1-4 |
| Authorization | RBAC + Firestore Rules | ✅ Complete | Privilege Escalation suite |
| Input Validation | Zod schemas | ✅ Complete | Unit tests |
| Rate Limiting | Per-user counters | ✅ Complete | Rate Limit Abuse suite |
| App Check | Token enforcement | ✅ Complete | App Check Bypass suite |
| Audit Logging | writeAuditLog() | ✅ Complete | Admin E2E tests |
| Encryption | TLS + encryption at rest | ✅ Complete | Infrastructure |
| Secret Management | Firebase Secret Manager | ✅ Complete | Scan secrets script |
| PII Redaction | logger.ts redaction | ✅ Complete | Console audit script |
| CSP | Nonce-based, no unsafe-inline | ✅ Complete | Build guard |
| CORS | Origin allowlist | ✅ Complete | Config tests |
| Error Safety | No stack traces to client | ✅ Complete | Error handling tests |

---

## Residual Risks

Despite comprehensive mitigations, some risks remain:

| Risk | Likelihood | Impact | Treatment |
|------|------------|--------|-----------|
| Zero-day in dependency | Very Low | Critical | Dependency monitoring, auto-updates |
| Insider attack (super-admin) | Very Low | Critical | MFA, audit, separation of duties |
| Social engineering | Medium | High | User education, MFA, verification callbacks |
| Provider breach (Firebase/etc.) | Low | Critical | Encryption, minimal data exposure |
| DDoS | Medium | High | Cloudflare/CDN, rate limiting, auto-scaling |

---

## Review & Maintenance

### Schedule
- **Full Review:** Quarterly or after major changes
- **Dependency Scan:** Weekly automated (Dependabot)
- **Secret Scan:** Every commit (CI gate)
- **Rules Tests:** Every PR (CI gate)

### Change Triggers
Any of the following requires Threat Model update:
- New authentication mechanism
- New external integration
- New user role or permission
- Significant architecture change
- Security incident

---

## References

- [OWASP API Security Top 10](https://owasp.org/API-Security/editions/2023/en/)
- [STRIDE Model](https://learn.microsoft.com/en-us/azure/architecture/patterns/threat-modeling)
- [Firebase Security Best Practices](https://firebase.google.com/docs/security)
- [Cloud Functions Security](https://firebase.google.com/docs/functions/security)

---

**Document Status:** ✅ Approved for V54 Production Deployment

**Next Review Date:** Q4 2026 or after any major incident
