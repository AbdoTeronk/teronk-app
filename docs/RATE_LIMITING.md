# Multi-Layer Rate Limiting Architecture — V57 P1-4

## Executive Summary

This document defines Teronk V57's **5-layer defense-in-depth rate limiting architecture**. Each layer provides independent protection against abuse vectors, with **fail-CLOSE** behavior at every layer (if a check fails, the request is blocked).

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Layer 1: Client-Side Rate Limiting](#layer-1-client-side-rate-limiting)
3. [Layer 2: Firebase App Check](#layer-2-firebase-app-check)
4. [Layer 3: Cloud Function (IP + User)](#layer-3-cloud-function-ip--user)
5. [Layer 4: Firestore (Current Implementation)](#layer-4-firestore-current-implementation)
6. [Layer 5: Edge/WAF (Future)](#layer-5-edgewaf-future)
7. [Endpoint Tier Classification](#endpoint-tier-classification)
8. [Monitoring & Alerting](#monitoring--alerting)
9. [Security Principles](#security-principles)

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              REQUEST FLOW                                   │
│                                                                             │
│  Client ──► Layer 1 (UI) ──► Layer 2 (App Check) ──► Layer 3 (Function)   │
│       (debounce)    (token verify)        (IP + user limits)                │
│                                              │                             │
│                                              ▼                             │
│                                    Layer 4 (Firestore)                     │
│                                  (atomic counters)                         │
│                                              │                             │
│                                              ▼                             │
│                                    Layer 5 (Edge/WAF)                      │
│                                (future: Cloudflare/GCP)                    │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Key Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Fail mode | **FAIL-CLOSE** | Security over availability; transient errors are retryable |
| Window algorithm | Sliding window log | More accurate than fixed window; prevents burst attacks |
| Counter storage | Firestore with sharding | Prevents hotspots on high-traffic endpoints |
| IP handling | SHA-256 hash | Privacy-preserving; no raw IPs in Firestore |

---

## Layer 1: Client-Side Rate Limiting

### Purpose
Reduce unnecessary server load and provide immediate UX feedback before the request leaves the browser.

### Implementation Requirements

#### 1.1 Debounce/Throttle UI Actions

```typescript
// Example: Search input debounce (300ms)
import { debounce } from 'lodash-es';

const debouncedSearch = debounce((query: string) => {
  callSearchProducts({ q: query });
}, 300);
```

**Actions to debounce:**
- Search queries: 300ms
- Form field validation: 500ms
- Autocomplete requests: 200ms

#### 1.2 Disable Buttons After Click

```typescript
// Prevent double-submission
const [isSubmitting, setIsSubmitting] = useState(false);

const handleSubmit = async () => {
  if (isSubmitting) return;
  setIsSubmitting(true);
  try {
    await submitForm();
  } finally {
    setIsSubmitting(false);
  }
};

<button disabled={isSubmitting} onClick={handleSubmit}>
  {isSubmitting ? 'جاري الإرسال...' : 'إرسال'}
</button>
```

**Buttons to guard:**
- Login / Signup buttons
- Password reset request
- Payment submission
- Review submission
- Report creation

#### 1.3 Local Storage Action Counting

```typescript
interface LocalRateLimit {
  action: string;
  count: number;
  windowStart: number;
}

function checkLocalLimit(action: string, windowMs: number, max: number): boolean {
  const key = `rl_${action}`;
  const raw = localStorage.getItem(key);
  const now = Date.now();
  
  let limit: LocalRateLimit;
  if (!raw) {
    limit = { action, count: 0, windowStart: now };
  } else {
    limit = JSON.parse(raw);
  }
  
  if (now - limit.windowStart > windowMs) {
    limit = { action, count: 0, windowStart: now };
  }
  
  if (limit.count >= max) return false; // Blocked locally
  
  limit.count++;
  localStorage.setItem(key, JSON.stringify(limit));
  return true; // Allowed
}
```

**Local limits (easily bypassed but help honest users):**

| Action | Window | Max | Purpose |
|--------|--------|-----|---------|
| `search` | 60s | 50 | Prevent accidental search floods |
| `login` | 300s | 5 | Show "try again later" early |
| `signup` | 3600s | 3 | Discourage rapid retries |
| `form_submit` | 60s | 10 | General form throttle |

### Security Note
Layer 1 is **advisory only** — it can be bypassed by disabling JavaScript or modifying client code. It exists to improve UX and reduce server load, not as a security control.

---

## Layer 2: Firebase App Check

### Purpose
Verify that requests originate from genuine app instances (not scripts or bots using stolen API keys).

### Current Enforcement Status

**Functions WITH `enforceAppCheck: true`:**

| Function | Domain | Since |
|----------|--------|-------|
| `emailAuth` | Auth | V48 |
| `startMfaLogin` | Auth | V48 |
| `finishMfaLogin` | Auth | V48 |
| `assessRecaptchaEnterprise` | Auth | V24 |
| `createCloudinaryUploadSignature` | Media | V22 |
| `askGemini` | AI | V21 |
| `createStripePaymentIntent` | Payments | V22 |
| `refundStripePayment` | Payments | V22 |
| `createPaymobPaymentKey` | Payments | V53 |
| `refundPaymobPayment` | Payments | V53 |
| All functions using `MUTATION_CALL_OPTIONS` | Various | V20+ |

**Total: ~40 of 49 onCall functions enforce App Check ✅**

### Functions Requiring App Check Review

The following public functions should explicitly enforce App Check:

| Function | Current Status | Recommendation |
|----------|----------------|----------------|
| `searchProducts` | Uses MUTATION_CALL_OPTIONS ✅ | Already enforced |
| `getCurrentConsentVersion` | Verify enforcement | Add explicit check |
| `getLegalConfig` | Public by design | Keep public + add IP limits |
| `healthCheck` | Public by design | No auth needed (infra only) |

### App Check Token Rate Limiting

App Check tokens can be rate-limited per-app-instance:

```typescript
// In Cloud Function handler:
const appCheckToken = req.app?.token;

// Optional: Track requests per App Check token
// This limits abuse even from legitimate app instances
async function checkAppCheckRateLimit(
  appCheckToken: string,
  windowMs: number = 60_000,
  maxRequests: number = 100
): Promise<void> {
  // Hash the token for privacy
  const tokenHash = createHash('sha256')
    .update(appCheckToken)
    .digest('hex')
    .slice(0, 32);
  
  await checkIpRateLimit(tokenHash, 'appcheck', windowMs, maxRequests);
}
```

---

## Layer 3: Cloud Function (IP + User)

### Purpose
Server-enforced rate limits based on caller identity (IP for anonymous, UID for authenticated).

### New Module: `functions/src/rate-limit.ts`

This module implements **IP-based rate limiting** for public endpoints using a **sliding window log algorithm** with **Firestore sharding**.

See [`functions/src/rate-limit.ts`](../functions/src/rate-limit.ts) for implementation.

### API Design

```typescript
/**
 * Check IP-based rate limit for public endpoints.
 * 
 * @param ip - Client IP address (hashed before storage)
 * @param action - Action identifier (e.g., 'login', 'signup', 'search')
 * @param windowMs - Time window in milliseconds
 * @param maxRequests - Maximum allowed requests in window
 * @throws HttpsError('resource-exhausted') if limit exceeded or check fails
 */
export async function checkIpRateLimit(
  ip: string,
  action: string,
  windowMs: number,
  maxRequests: number
): Promise<void>;

/**
 * Check combined IP + user rate limit for authenticated endpoints.
 * Both limits must pass for the request to proceed.
 */
export async function checkCombinedRateLimit(
  ip: string,
  uid: string,
  action: string,
  ipWindowMs: number,
  ipMaxRequests: number,
  userWindowMs: number,
  userMaxRequests: number
): Promise<void>;

/**
 * Extract and hash client IP from request.
 * Handles various proxy headers (X-Forwarded-For, X-Real-IP).
 */
export function extractIpHash(req: { rawRequest: any }): string;
```

### Sliding Window Log Algorithm

Unlike fixed windows (which allow bursts at boundaries), the sliding window log tracks individual request timestamps:

```
Fixed Window Problem:
  Window 1: [##########] 10 requests at 59s
  Window 2: [##########] 10 more requests at 1s → 20 req/s burst!

Sliding Window Log Solution:
  Requests: [59.0, 59.1, 59.2, ..., 59.9, 60.0, 60.1]
  At t=60.1: Only count requests after t=0.1 → smooth rate limit
```

### Firestore Sharding Strategy

To prevent hotspots on high-traffic endpoints, counters are sharded:

```
ip_rate_limits/
  ├── {ip_hash}_shard_0  (requests 0-19)
  ├── {ip_hash}_shard_1  (requests 20-39)
  ├── {ip_hash}_shard_2  (requests 40-59)
  └── ...
```

Each shard stores up to `SHARD_SIZE` (default: 20) request timestamps. The sliding window check reads only relevant shards.

### IP-Based Limits for Public Endpoints

| Endpoint | Action Key | Window | Max | Rationale |
|----------|------------|--------|-----|-----------|
| `emailAuth` (login) | `login_ip` | 15 min | 20 | Brute-force protection |
| `emailAuth` (signup) | `signup_ip` | 60 min | 8 | Account creation spam |
| `passwordReset` (future) | `password_reset_ip` | 60 min | 3 | Email flood prevention |
| `searchProducts` | `search_ip` | 60 min | 500 | Cost-abuse prevention |
| `geoSearchProducts` | `geo_search_ip` | 60 min | 300 | Geo query cost control |
| `assessRecaptchaEnterprise` | `captcha_ip` | 60 min | 100 | CAPTCHA service protection |
| `getCurrentConsentVersion` | `consent_read_ip` | 60 min | 120 | Lightweight polling cap |
| `getLegalConfig` | `legal_read_ip` | 60 min | 60 | Legal page read cap |

---

## Layer 4: Firestore (Current Implementation)

### Purpose
Atomic, transactional rate limit counters that cannot be bypassed.

### Current Implementation Location

**File:** [`functions/src/config.ts`](../functions/src/config.ts) (lines 149-247)

### RATE_WINDOWS Configuration

```typescript
export const RATE_WINDOWS = {
  // Community features
  question:      { windowMs: 60 * 60 * 1000, max: 5 },     // 5/hour
  answer:        { windowMs: 60 * 60 * 1000, max: 20 },    // 20/hour
  report:        { windowMs: 60 * 60 * 1000, max: 5 },     // 5/hour
  
  // Reviews
  vendorReview:  { windowMs: 24 * 60 * 60 * 1000, max: 5 },  // 5/day
  productReview: { windowMs: 24 * 60 * 60 * 1000, max: 10 }, // 10/day
  
  // Transactions & Promotions
  verifiedTransaction: { windowMs: 24 * 60 * 60 * 1000, max: 30 }, // 30/day
  promotion:           { windowMs: 24 * 60 * 60 * 1000, max: 3 },   // 3/day
  
  // Verification & Media
  verification:  { windowMs: 24 * 60 * 60 * 1000, max: 2 },   // 2/day
  mediaUpload:   { windowMs: 24 * 60 * 60 * 1000, max: 40 },  // 40/day
  
  // High-frequency operations (per-minute)
  view:          { windowMs: 60 * 1000, max: 60 },           // 60/min
  mfaCheck:      { windowMs: 60 * 1000, max: 5 },            // 5/min
  revoke:        { windowMs: 60 * 1000, max: 10 },           // 10/min
  login:         { windowMs: 60 * 1000, max: 10 },           // 10/min
  passwordReset: { windowMs: 60 * 60 * 1000, max: 3 },       // 3/hour
  upload:        { windowMs: 60 * 1000, max: 20 },           // 20/min
  message:       { windowMs: 60 * 1000, max: 30 },           // 30/min
  
  // GDPR/Privacy
  export:        { windowMs: 24 * 60 * 60 * 1000, max: 1 },   // 1 completed export/day
  exportPage:    { windowMs: 24 * 60 * 60 * 1000, max: 400 }, // page calls of the paged export
  deleteAccount: { windowMs: 24 * 60 * 60 * 1000, max: 3 },   // 3/day
  
  // AI Gateway
  aiGateway:     { windowMs: 24 * 60 * 60 * 1000, max: 20 },  // 20/day
  
  // IP-based (auth-specific, stored in same collection)
  emailLoginIp:      { windowMs: 15 * 60 * 1000, max: 20 },   // 20/15min
  emailLoginSubject: { windowMs: 15 * 60 * 1000, max: 8 },    // 8/15min
  emailSignupIp:     { windowMs: 60 * 60 * 1000, max: 8 },    // 8/hour
  emailSignupSubject:{ windowMs: 60 * 60 * 1000, max: 3 },    // 3/hour
} as const;
```

### Core Functions

#### `readRateLimit(tx, uid, key)`
Reads the current counter inside a Firestore transaction.
- Returns state object for `writeRateLimit()`
- Throws `resource-exhausted` if limit exceeded
- Resets counter if window has expired

#### `writeRateLimit(tx, state)`
Writes incremented counter back atomically.
- Must be called in same transaction as mutation
- Merges update (preserves other action counters)

### Storage Schema

```
rate_limits/{uid}
{
  loginWindowStart: 1704067200000,   // Timestamp of window start
  loginCount: 3,                      // Current count
  commentWindowStart: 1704067200000,
  commentCount: 1,
  updatedAt: <server_timestamp>,      // Last update time
}

ip_rate_limits/{ip_hash}_{action}
{
  shards: 3,                          // Number of active shards
  shardSize: 20,                      // Requests per shard
  // Individual shard docs contain timestamps
}
```

### FAIL-CLOSE Behavior Verification

**Current status: VERIFIED ✅**

The following functions implement fail-CLOSED behavior:

| Function | Behavior | Evidence |
|----------|----------|----------|
| `searchProducts` | Fail-CLOSED | Explicit catch block throws `resource-exhausted` |
| `emailAuth` | Fail-CLOSED | Transaction failure propagates as error |
| `createComment` | Fail-CLOSED | Transaction atomicity ensures consistency |

**Recommendation:** Audit all 17 files using `readRateLimit`/`writeRateLimit` to ensure consistent fail-CLOSED behavior.

---

## Layer 5: Edge/WAF (Future)

### Purpose
Network-level protection before requests reach Cloud Functions. Provides DDoS mitigation and geographic blocking.

### Recommended Implementations

#### Option A: Firebase Hosting + Cloud CDN Rules

```json
// firebase.json (future)
{
  "hosting": {
    "headers": [
      {
        "source": "/**",
        "headers": [{
          "key": "X-RateLimit-Limit",
          "value": "1000"
        }]
      },
      {
        "source": "/api/**",
        "headers": [{
          "key": "X-RateLimit-Window",
          "value": "60"
        }]
      }
    ]
  }
}
```

#### Option B: Cloud Armor (GCP)

```yaml
# cloud-armor-policy.yaml (future)
name: teronk-rate-limit
description: "Teronk V53 edge rate limiting"
defaultAction: deny(403)

rules:
  # Global: 1000 req/sec per IP
  - match:
      expr: "true"
    action: allow
    rateLimitOptions:
      rateLimitThreshold:
        count: 1000
        intervalSec: 1
      conformAction: allow
      exceedAction: deny(429)
      enforceOnKey: IP
  
  # Auth endpoints: stricter
  - match:
      expr: "request.path.startsWith('/api/emailAuth')"
    action: allow
    rateLimitOptions:
      rateLimitThreshold:
        count: 10
        intervalSec: 60
      conformAction: allow
      exceedAction: deny(429)
      enforceOnKey: IP
```

#### Option C: Cloudflare (CDN Proxy)

```javascript
// Cloudflare Worker (future)
addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  
  // Rate limit by IP
  const ip = event.request.headers.get('CF-Connecting-IP');
  const key = `rl:${ip}:${url.pathname}`;
  
  const count = await RATE_LIMITER.increment(key, {
    window: 60, // seconds
    limit: url.pathname.includes('/api/auth') ? 10 : 100
  });
  
  if (count.exceeded) {
    return new Response('Too Many Requests', { status: 429 });
  }
  
  return fetch(event.request);
});
```

### DDoS Protection Thresholds

| Attack Vector | Threshold | Action |
|---------------|-----------|--------|
| SYN flood | >10K conn/sec | Auto-scale + challenge |
| HTTP flood | >1K req/sec/IP | Rate limit + block |
| Slowloris | >30s conn duration | Timeout + block |
| Bot scraping | Pattern match | CAPTCHA challenge |
| Geographic | Blocked regions | Block (configurable) |

### Implementation Priority

1. **Phase 1 (V53):** Cloud Armor basic rules (per-IP global limit)
2. **Phase 2 (V53):** Endpoint-specific rules (auth stricter than search)
3. **Phase 3 (V53):** Bot detection integration (reCAPTCHA Enterprise)

---

## Endpoint Tier Classification

### Tier Definitions

| Tier | Access | Rate Limit Strategy | Example Endpoints |
|------|--------|---------------------|-------------------|
| **PUBLIC** | No auth required | IP-based + App Check token | searchProducts, getLegalConfig |
| **AUTH_OPTIONAL** | Works without auth | IP-based (anonymous) OR user-based (signed-in) | getCurrentConsentVersion |
| **AUTH_REQUIRED** | Valid UID required | User-based + IP backup | createComment, askGemini |
| **SENSITIVE** | Auth + role required | User-based + audit logging | admin functions |
| **CRITICAL** | Auth + MFA required | User-based + strict limits + alerting | manage_admins, deleteMyAccount |

### Complete Endpoint Classification

#### PUBLIC (Tier 1)

| Function | IP Limit | User Limit | App Check |
|----------|----------|------------|-----------|
| `searchProducts` | 500/hr | N/A | ✅ |
| `geoSearchProducts` | 300/hr | N/A | ✅ |
| `getCurrentConsentVersion` | 120/hr | N/A | ✅ |
| `getLegalConfig` | 60/hr | N/A | ❌ (public page) |
| `healthCheck` | 30/min | N/A | ❌ (infra) |
| `assessRecaptchaEnterprise` | 100/hr | N/A | ✅ |
| `productPage` (SSR) | 200/hr | N/A | N/A (onRequest) |
| `sitemapXml` | 10/min | N/A | N/A (onRequest) |

#### AUTH_OPTIONAL (Tier 2)

| Function | IP Limit | User Limit | Notes |
|----------|----------|------------|-------|
| `recordProductView` | 60/min | 60/min | Uses UID if available |

#### AUTH_REQUIRED (Tier 3)

| Function | User Limit | Window | Notes |
|----------|------------|--------|-------|
| `createComment` | 5/hr | 1hr | Community |
| `hideComment` | 10/min | 1min | Moderator+ |
| `createQuestion` | 5/hr | 1hr | Q&A |
| `createAnswer` | 20/hr | 1hr | Q&A |
| `createReport` | 5/hr | 1hr | Moderation |
| `createProductReview` | 10/day | 1day | Requires transaction |
| `createVendorReview` | 5/day | 1day | Verified buyer |
| `submitPromotionRequest` | 3/day | 1day | Paid feature |
| `askGemini` | 20/day | 1day | AI gateway |
| `sendPushNotification` | 30/min | 1min | Real-time |
| `registerPushToken` | 5/min | 1min | Device binding |
| `createVerifiedTransaction` | 30/day | 1day | Marketplace |
| `revokeVerifiedTransaction` | 10/min | 1min | Buyer protection |
| `recordConsent` | 5/min | 1min | GDPR |
| `getLatestConsent` | 10/min | 1min | GDPR |
| `refreshRiskScore` | 1/min | 1min | Fraud detection |

#### SENSITIVE (Tier 4)

| Function | User Limit | Role Required | Notes |
|----------|------------|---------------|-------|
| `reviewReport` | 20/min | moderator+ | Admin panel |
| `reviewPromotionRequest` | 20/min | admin+ | Revenue |
| `reviewVerificationRequest` | 20/min | admin+ | Trust |
| `reviewProductModeration` | 20/min | moderator+ | Content |
| `hideProductReview` | 10/min | moderator+ | Content |
| `hideVendorReview` | 10/min | moderator+ | Content |
| `updateUserRole` | 5/min | super_admin | RBAC |
| `markMfaEnrolled` | 5/min | admin | Security |
| `cleanupTestDataRemote` | 3/min | super_admin | Testing |
| `resetRateLimitsRemote` | 1/min | super_admin | Emergency |
| `seedLegalConfig` | 3/min | super_admin | Legal |
| `syncProductToSearchIndex` | 10/min | admin | Search |

#### CRITICAL (Tier 5)

| Function | User Limit | Extra Requirements | Notes |
|----------|------------|-------------------|-------|
| `emailAuth` (login) | 10/min IP + 8/subject | CAPTCHA | Brute-force target |
| `emailAuth` (signup) | 8/hr IP + 3/subject | CAPTCHA | Spam target |
| `startMfaLogin` | 5/min | Valid challenge | MFA flow |
| `finishMfaLogin` | 5/min | Valid challenge | MFA completion |
| `deleteMyAccount` | 3/day | Confirmation | Irreversible |
| `exportMyData` | 1/day | Confirmation | Data portability |
| `createStripePaymentIntent` | 10/min | Payment intent | Financial |
| `refundStripePayment` | 3/min | Admin auth | Financial |
| `createPaymobPaymentKey` | 10/min | Payment intent | Financial |
| `refundPaymobPayment` | 3/min | Admin auth | Financial |
| `createCloudinaryUploadSignature` | 20/min | File metadata | Media |
| `verifySentryProduction` | 1/min | super_admin | Infra config |

---

## Monitoring & Alerting

### Metrics to Track

#### Core Metrics

```promql
# Total rate limit violations by endpoint
rate_limit_exceeded_total{endpoint, reason, tier}

# Current utilization per endpoint
rate_limit_utilization{endpoint} = 
  current_rate_limit_count{endpoint} / rate_limit_max{endpoint}

# IP-based blocks
ip_rate_limit_blocked_total{action, ip_prefix}

# Fail-close events (Firestore errors causing blocks)
rate_limit_failclose_total{endpoint, error_type}
```

#### Recommended Dashboard Widgets

| Widget | Query | Visualization |
|--------|-------|---------------|
| **Top Abused Endpoints** | Top 10 by `rate_limit_exceeded_total` | Bar chart (1h window) |
| **IP Block Rate** | `ip_rate_limit_blocked_total` over time | Line chart (1m resolution) |
| **Tier Distribution** | Pie chart of violations by tier | Pie chart |
| **Fail-Close Events** | `rate_limit_failclose_total` | Alert badge + trend |
| **Geographic Hotspots** | Blocks by IP prefix (first octet) | Heatmap |

### Alerting Thresholds

| Alert Name | Condition | Severity | Notification |
|------------|-----------|----------|--------------|
| **Rate Limit Storm** | >100 violations/min across all endpoints | P1 | PagerDuty + Slack |
| **Endpoint Under Attack** | >50 violations/min for single endpoint | P1 | PagerDuty + Slack |
| **Elevated IP Blocks** | >500 IP blocks in 5 min | P2 | Slack |
| **Fail-Close Spike** | >10 fail-close events in 1 min | P2 | Slack + Sentry |
| **Unusual Pattern** | Violation rate 3x baseline for endpoint | P3 | Email digest |

### Logging Format

```json
{
  "event": "rate_limit_exceeded",
  "timestamp": "2024-01-15T10:30:00Z",
  "endpoint": "emailAuth",
  "tier": "critical",
  "reason": "ip_limit",
  "identity": {
    "uid": null,
    "ip_hash": "a1b2c3d4...",
    "app_check_token_hash": "e5f6g7h8..."
  },
  "limits": {
    "window_ms": 900000,
    "max_requests": 20,
    "current_count": 21
  },
  "metadata": {
    "user_agent": "...",
    "country": "EG",
    "fail_close": true
  }
}
```

### Integration Points

1. **Sentry:** Capture exceptions from rate limit checks
2. **Cloud Monitoring:** Custom metrics via `@google-cloud/monitoring`
3. **Slack Webhook:** Real-time alerts for P1/P2
4. **PagerDuty:** Escalation for critical alerts

---

## Security Principles

### 1. FAIL-CLOSE Philosophy

```
IF rate_limit_check_fails THEN
  BLOCK request
  LOG security event
  RETURN 429 Too Many Requests
END IF
```

**Rationale:** A transient Firestore error should NOT open an abuse vector. Legitimate users can retry; attackers cannot.

### 2. Defense in Depth

No single layer is sufficient:
- Client-side can be bypassed
- App Check tokens can be replayed (within TTL)
- IP addresses can be spoofed (in some networks) or rotated
- Firestore can experience contention

Each layer independently reduces risk.

### 3. Privacy Preservation

- Raw IPs are NEVER stored in Firestore
- IP hashes use SHA-256 truncated to 32 chars
- Salted hashing recommended for additional privacy
- App Check tokens are hashed before storage

### 4. Graceful Degradation

When under extreme load:
1. Stricter rate limits auto-activate
2. Non-essential features may be throttled first
3. Critical paths (auth, payments) maintain higher limits
4. Clear error messages guide legitimate users

### 5. Audit Trail

All rate limit violations are logged with:
- Endpoint identity
- Caller identity (anonymized)
- Timestamp
- Limit configuration
- Outcome (blocked / allowed / failed)

---

## Implementation Checklist

### Phase 1: Immediate (V53)

- [x] Document current rate limiting architecture
- [x] Create `functions/src/rate-limit.ts` module
- [ ] Integrate IP rate limiting into `emailAuth`
- [ ] Integrate IP rate limiting into `searchProducts` (enhance existing)
- [ ] Add IP rate limiting to `geoSearchProducts`
- [ ] Verify fail-CLOSE behavior in all rate-limited functions

### Phase 2: Short-term (V53)

- [ ] Add client-side debouncing to all forms
- [ ] Implement local storage rate limiting
- [ ] Set up monitoring dashboard
- [ ] Configure alerting thresholds
- [ ] Run load tests to validate limits

### Phase 3: Medium-term (V53-V53)

- [ ] Implement Cloud Armor edge rules
- [ ] Add bot detection (reCAPTCHA Enterprise)
- [ ] Geographic rate limit variations
- [ ] Adaptive rate limits (ML-based)

---

## References

- [Firebase App Check Documentation](https://firebase.google.com/docs/app-check)
- [Cloud Functions v2 Rate Limiting Best Practices](https://firebase.google.com/docs/functions/best-practices)
- [Cloud Armor Rate Limiting](https://cloud.google.com/armor/docs/rate-limiting-overview)
- [OWASP Rate Limiting Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Rate_Limiting_Cheat_Sheet.html)

---

*Document Version: 1.0*
*Last Updated: V57 P1-4*
*Status: IMPLEMENTATION IN PROGRESS*
