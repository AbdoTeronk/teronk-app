# Security — V57

> **Last Updated: V57**
>
> Security model, controls, and threat mitigation for the Teronk V57
> production-grade Firebase marketplace.
>
> **IMPORTANT DISCLAIMER:** Security controls implemented and subject to
> formal assessment. This document describes implemented controls but does
> NOT constitute a security certification. Terms like "GDPR Compliant" or
> "PCI-DSS Compliant" are NOT used as formal certification has not been completed.

---

## Threat Model

### Assets Protected (by priority)

| Priority | Asset | Location | Sensitivity |
|----------|-------|----------|-------------|
| 1 | **Vendor ID images** | `vendor_verifications/{docId}` | Highest - National ID PII |
| 2 | **User PII** | `users/{uid}.phone`, `.email` | High - Contact data |
| 3 | **Payment IDs** | `promotion_requests/*.transactionId` | High - Financial evidence |
| 4 | **Admin audit logs** | `admin_audit_logs/*` | Medium - Operational security |
| 5 | **Product content** | `products/*`, `comments/*` | Lower - Public data integrity |

### Threat Actors

| Actor | Motivation | Primary Defense |
|-------|-----------|-----------------|
| **Casual abuser** | Self-promote, bypass limits | Firestore rules |
| **Stolen-credential attacker** | Admin account compromise | MFA enforcement (3 layers) |
| **API abuse** | Enumerate callables, probe inputs | App Check + rate limiting |
| **Cost abuser** | Exhaust Gemini/Cloudinary quota | Per-user rate limits |
| **Path traversal** | Inject `../` in doc IDs | `assertDocId` regex validation |

---

## Authentication Flow

```
┌──────────┐     ┌──────────────┐     ┌─────────────┐     ┌──────────────────┐
│  User     │────▶│  Firebase    │────▶│  App Check  │────▶│  Cloud Function  │
│  Browser  │     │  Auth        │     │  (reCAPTCHA)│     │  (authenticated) │
└──────────┘     └──────────────┘     └─────────────┘     └──────────────────┘
                       │                      │                      │
                       ▼                      ▼                      ▼
                 • Email/Password         • Token minted        • Verify token
                 • Google OAuth          • Per-request         • Check claims:
                 • MFA (TOTP)             • Auto-refresh         • role, mfaEnabled
```

### Multi-Factor Authentication (MFA)

MFA is enforced at **three layers** (defense-in-depth):

#### Layer 1: Enrollment (Firebase Auth)
- Admin enrolls TOTP/SMS factor via `multiFactor` API
- `onUserMfaEnrolled` trigger sets `mfaEnabled: true` custom claim
- `enforceAdminMfa` scheduled function (every 6h) sweeps for gaps

#### Layer 2: Cached Check (Firestore Rules)
```javascript
// Fast path - no DB read
function adminMfaVerified() {
  return request.auth.token.mfaEnabled == true;
}
```
⚠️ This is a CACHE - can be stale if user un-enrolled without trigger firing.

#### Layer 3: Authoritative Check (Server-Side)
```typescript
// functions/src/auth/require-mfa.ts
export async function requireMFA(uid: string): Promise<void> {
  const user = await admin.auth().getUser(uid);
  const factors = user.multiFactor?.enrolledFactors ?? [];
  
  if (factors.length === 0) {
    // Clear stale claim if exists
    await admin.auth().setCustomUserClaims(uid, { mfaEnabled: false });
    throw new HttpsError('failed-precondition', 'MFA required');
  }
}
```

---

## Authorization (RBAC)

### Role Hierarchy

```
         super_admin (Full system access)
              │
           admin (Most management functions)
              │
         moderator (Content moderation only)
              │
    ┌───────┴───────┐
    │               │
 vendor           user
(Verified seller) (Standard user)
```

### Permission Matrix (Key Permissions)

| Permission | super_admin | admin | moderator | vendor | user |
|------------|:-----------:|:-----:|:---------:|:------:|:----:|
| `manage_admins` | ✅ | ❌ | ❌ | ❌ | ❌ |
| `manage_payment_config` | ✅ | ❌ | ❌ | ❌ | ❌ |
| `read_audit_logs` | ✅ | ❌ | ❌ | ❌ | ❌ |
| `ban_user` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `review_verification` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `delete_product` | ✅ | ✅ | ✅ | ❌ | ❌ |
| `hide_comment` | ✅ | ✅ | ✅ | ❌ | ❌ |

See [RBAC.md](./RBAC.md) for complete matrix.

---

## Data Protection

### Encryption

| State | Implementation | Provider |
|-------|---------------|----------|
| **At Rest** | AES-256 encryption | Google-managed keys |
| **In Transit** | TLS 1.3 required | Automatic (Firebase SDK) |
| **Field-Level** | Not implemented | N/A (Firestore limitation) |

> ⚠️ **Limitation:** Vendor ID images stored as Cloudinary URLs (public CDN).
> Access control is at the Firestore rules layer, not image-level encryption.

### PII Redaction

```typescript
// Sentry beforeSend - client & server
Sentry.init({
  beforeSend(event) {
    // Strip PII from all events
    const piiPatterns = ['uid', 'email', 'phoneNumber', 'displayName'];
    piiPatterns.forEach(p => delete event.user?.[p]);
    
    // Redact authorization headers
    event.request?.headers && delete event.request.headers['Authorization'];
    
    return event;
  }
});
```

**Redacted fields:**
- User identity (uid, email, phone, display name)
- Authorization headers
- Full IP addresses (truncated hashes used)

---

## Security Headers

### Content Security Policy (CSP)

Configured in `firebase.json` hosting headers:

```json
{
  "headers": [
    {
      "source": "**",
      "headers": [
        { "key": "Content-Security-Policy", 
          "value": "default-src 'self'; "
                  + "script-src 'self' https://www.gstatic.com https://www.google.com "
                  + "https://apis.google.com https://js.sentry-cdn.com; "
                  + "style-src 'self' 'unsafe-inline'; "
                  + "img-src 'self' data: blob: https://res.cloudinary.com "
                  + "https://*.googleusercontent.com https://firebasestorage.googleapis.com; "
                  + "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com "
                  + "https://res.cloudinary.com https://stripe.com; "
                  + "frame-ancestors 'none'; "
                  + "base-uri 'self'; "
                  + "form-action 'self'" },
        { "key": "X-Frame-Options", "value": "DENY" },
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" },
        { "key": "Permissions-Policy", 
          "value": "camera=(), microphone=(), geolocation=(self)" },
        { "key": "Strict-Transport-Security", 
          "value": "max-age=31536000; includeSubDomains; preload" }
      ]
    }
  ]
}
```

### CSP Reporting

```javascript
// Violations sent to Sentry for analysis
"report-to": "csp-endpoint",
"report-uri": "https://o123456.ingest.sentry.io/api/123/csp-report/"
```

---

## Rate Limiting Strategy

### Implementation

Rate limiting uses **Firestore transaction-backed counters**:

```typescript
// functions/src/rate-limit.ts
async function checkRateLimit(
  uid: string, 
  action: string, 
  maxCount: number, 
  windowSeconds: number
): Promise<void> {
  const counterRef = db.collection('rate_limits').doc(`${uid}:${action}`);
  
  await db.runTransaction(async (tx) => {
    const doc = await tx.get(counterRef);
    const now = Date.now();
    const windowStart = now - (windowSeconds * 1000);
    
    let count = 1;
    if (doc.exists && doc.data()?.windowStart > windowStart) {
      count = doc.data().count + 1;
    }
    
    if (count > maxCount) {
      throw new HttpsError('resource-exhausted', `Rate limit exceeded for ${action}`);
    }
    
    tx.set(counterRef, { count, windowStart: now }, { merge: true });
  });
}
```

### Rate Limits by Action

| Action | Limit | Window | Identity |
|--------|-------|--------|----------|
| Product creation | 10/day | 24h | uid |
| Comment creation | 30/hour | 1h | uid |
| Review creation | 5/day | 24h | uid |
| Search queries | 60/min | 1min | uid or IP |
| Auth login attempts | 10 | 15min | email |
| Payment creation | 5/hour | 1h | uid |
| AI requests | 20/day | 24h | uid |

---

## App Check Enforcement

Every callable enforces App Check:

```typescript
export const MUTATION_CALL_OPTIONS = {
  enforceAppCheck: true,
  region: 'europe-west1',
} as const;
```

**CI Guard:** `tests/grep-appcheck-enforced.sh` ensures ALL onCall functions have this option.

### What App Check Prevents

- Direct callable invocation without real app context
- API enumeration/probing at scale
- Replay attacks with stolen tokens
- Cost abuse via unauthenticated calls

---

## Secrets Management

### Server Secrets (Firebase Secret Manager)

| Secret | Purpose | Rotation |
|--------|---------|----------|
| `CLOUDINARY_API_SECRET` | Upload signing | Quarterly |
| `GEMINI_API_KEY` | AI gateway | As needed |
| `STRIPE_SECRET_KEY` | Payment processing | As needed |
| `STRIPE_WEBHOOK_SECRET` | Webhook verification | On rotation |
| `PAYMOB_API_KEY` | MEA payments | As needed |
| `SENTRY_AUTH_TOKEN` | Source map upload | Annually |

### Client Configuration (Vite env vars)

These are **PUBLIC by design** and safe to expose:

```bash
VITE_FIREBASE_API_KEY=...       # Safe - restricted by App Check
VITE_RECAPTCHA_SITE_KEY=...     # Safe - site key only
VITE_SENTRY_DSN=...             # Safe - error reports only
VITE_STRIPE_PUBLISHABLE_KEY=... # Safe - client-side only
```

---

## Audit Logging

All admin actions write to immutable audit log:

```typescript
interface AuditLogEntry {
  actorId: string;           // Admin's uid
  action: string;            // e.g., 'review_verification.approve'
  targetType: string;        // e.g., 'verification'
  targetId: string;          // Document ID
  before?: Record<string, unknown>;  // Pre-change snapshot (PII-stripped)
  after?: Record<string, unknown>;   // Post-change snapshot (PII-stripped)
  reason?: string;           // Optional justification
  createdAt: FieldValue;     // Server timestamp
}
```

**Access:** `super_admin` only (`read_audit_logs` permission).

**Immutability:** Rules set `allow create, update, delete: if false`.

---

## Cloudinary Security

### Signed Uploads Only

✅ **No unsigned presets** - CI guard prevents usage.

### Asset Policy

| Restriction | Value |
|-------------|-------|
| Allowed formats | jpg, png, webp, mp4, webm |
| Max image size | 10 MB |
| Max video size | 50 MB |
| EXIF stripping | Enabled (GPS removal) |
| Folder structure | `teronk/{type}/{uid}/` |

### URL Validation

Server validates ownership before accepting Cloudinary URLs:

```typescript
export function isCloudinaryOwnedUrl(url: string): boolean {
  // Must be exact host (no subdomain wildcards)
  // Must contain /image/upload/ or /video/upload/
  // Must have folder as real path segment
  // Must use HTTPS
}
```

See [CLOUDINARY.md](./CLOUDINARY.md) for full details.

---

## Known Limitations

| Limitation | Impact | Mitigation |
|------------|--------|------------|
| No field-level encryption | Vendor IDs at CDN URL level | Rules restrict access to admins+MFA |
| No client-side rate limiting | Server is only protection | App Check raises abuse cost |
| SMS content not moderated | Chat could be abused | Future: route through moderation |
| Phone auth feature-gated off | SMS cost per login | Keep disabled unless needed |

---

## Verification Procedures

Run before every production deploy:

```bash
# 1. Static guards (~1s)
npm run test:guards

# 2. Firestore rules + MFA matrix (~30s)
npm run test:rules

# 3. Admin MFA compliance audit
npm run audit:admin-mfa

# 4. E2E smoke + CRUD/security (~2min)
npm run test:e2e

# 5. Cloudinary unsigned-preset audit (dry-run)
npm run cloudinary:disable-unsigned-presets:dry
```

See [P0_PRODUCTION_VERIFICATION.md](./P0_PRODUCTION_VERIFICATION.md) for full checklist.

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [AUTH.md](./AUTH.md) | Authentication and MFA details |
| [RBAC.md](./RBAC.md) | Complete permission matrix |
| [SECURITY_HEADERS_V50.md](./SECURITY_HEADERS_V50.md) | Header configuration details |
| [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) | Incident runbooks |
| [CSP_HARDENING_V50.md](./CSP_HARDENING_V50.md) | CSP policy deep-dive |
| [RATE_LIMITING_V50.md](./RATE_LIMITING_V50.md) | Rate limiting implementation |
