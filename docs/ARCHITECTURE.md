# Architecture — V57

> **Last Updated: V57**
>
> System architecture for the Teronk V57 production-grade Firebase marketplace.
> Comprehensive overview of frontend, backend, data flow, and deployment topology.

## Overview

Teronk is a production-hardened agricultural marketplace platform built on the Firebase ecosystem. The system enables farmers and traders to list products, facilitates buyer-seller communication through in-app chat, and provides verified-transaction reviews, vendor verification, promotion payments with multi-provider support (Stripe + Paymob), AI-assisted content generation, and comprehensive moderation/fraud scoring.

**Security Posture:** Security controls implemented and subject to formal assessment.

---

## System Architecture Diagram

```
                                    ┌─────────────────────────────────────────────────────────────┐
                                    │                    BROWSER (SPA)                           │
                                    │  ┌─────────────────────────────────────────────────────┐   │
                                    │  │  Vite + React 19 + TypeScript 5.4                 │   │
                                    │  │  Tailwind CSS 4 + react-hook-form + Zod           │   │
                                    │  │  i18n (ar/en/fr/tr/de/es/pt/zh/hi) · a11y (WCAG)  │   │
                                    │  │  Sentry React SDK · Firebase JS SDK (modular)      │   │
                                    │  │  PWA (Service Worker) · App Check (reCAPTCHA Enterprise)  │   │
                                    │  └─────────────────────────────────────────────────────┘   │
                                    └──────────────────┬────────────────────────┬────────────────┘
                                                       │                        │
                                          httpsCallable                   Firestore listen
                                          (App Check token)               (real-time)
                                                       ▼                        ▼
┌──────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                      FIREBASE (europe-west1)                                         │
│  ┌──────────────┐  ┌────────────────┐  ┌─────────────────────┐  ┌─────────────────────────────────┐│
│  │    AUTH      │  │   FIRESTORE    │  │   CLOUD FUNCTIONS   │  │          HOSTING                ││
│  │  Email/Pwd   │  │  Native Mode   │  │  27+ onCall         │  │  Global CDN                     ││
│  │  Google OAuth│  │  17 collections│  │  8 triggers/schedules│  │  SSR rewrites                   ││
│  │  MFA (TOTP)  │  │  Rules (508ln) │  │  Region: europe-w1  │  │  CSP/HSTS/X-Frame-Options       ││
│  │  App Check   │  │  Indexes       │  │  Secrets Manager    │  │  Cache-Control headers           ││
│  └──────┬───────┘  └───────┬────────┘  └──────────┬──────────┘  └──────────────┬──────────────────┘│
│         │                  │                      │                             │            │
│         │     ┌────────────┴──────────────────────┴─────────────────────────────┘            │            │
│         │     │              Admin SDK (server-side) + Sentry Node SDK                          │            │
│         │     └────────────────────────────────────────────────────────────────────────────────┘            │
│  ┌──────┴───────┐  ┌────────────────┐  ┌─────────────────────┐  ┌─────────────────────────────────┐│
│  │   STORAGE    │  │  MESSAGING     │  │  REMOTE CONFIG      │  │        ANALYTICS                 ││
│  │  SSR output  │  │  FCM Push      │  │  Feature Flags      │  │  Event Tracking                 ││
│  │  Only!       │  │  VAPID keys    │  │  % Rollouts         │  │  Crashlytics                    ││
│  └──────────────┘  └────────────────┘  └─────────────────────┘  └─────────────────────────────────┘│
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
                                        │                              │
                         ┌──────────────┤                              ├──────────────┐
                         ▼              ▼                              ▼              ▼
              ┌──────────────────┐ ┌──────────────────┐    ┌──────────────────┐ ┌──────────────────┐
              │    CLOUDINARY    │ │     STRIPE       │    │      PAYMOB      │ │      SENTRY      │
              │  Media CDN       │ │  Payments        │    │  MEA Payments    │ │  Error Tracking  │
              │  Signed uploads  │ │  Webhooks         │    │  Manual verify   │ │  Performance     │
              │  Transformations │ │  Radar fraud      │    │  Fawry/Wallet    │ │  Source maps     │
              └──────────────────┘ └──────────────────┘    └──────────────────┘ └──────────────────┘
```

---

## Frontend Architecture

### Technology Stack

| Layer | Technology | Version | Purpose |
|-------|-----------|---------|---------|
| **Build** | Vite | 6.x | Fast HMR, optimized production builds |
| **Framework** | React | 19 | UI components, hooks-based state |
| **Language** | TypeScript | 5.4 | Type safety across client/server |
| **Styling** | Tailwind CSS | 4.x | Utility-first CSS, RTL support |
| **Forms** | react-hook-form + Zod | Latest | Form validation with schema inference |
| **Routing** | Client-side | — | SPA with Firebase Hosting rewrites |
| **State** | React Context | — | Auth, locale, feature flags |
| **i18n** | Custom (Intl.*) | — | 9 locales, Arabic RTL |

### Code Splitting Strategy

```
dist/assets/
├── vendor-react-[hash].js      # React core (~45KB gzipped)
├── vendor-firebase-auth-[hash].js  # Firebase Auth module
├── vendor-firebase-firestore-[hash].js # Firestore module
├── vendor-firebase-messaging-[hash].js # FCM module
├── vendor-leaflet-[hash].js     # Maps (lazy loaded)
├── vendor-motion-[hash].js     # Animations
├── vendor-forms-[hash].js      # Form libraries
├── vendor-sentry-[hash].js     # Error tracking
├── main-[hash].js              # Application entry
└── [route]-[hash].js           # Route-level chunks (lazy)
```

### Key Frontend Patterns

```typescript
// 1. Feature Flags with Remote Config override
async function getFeatureFlags(uid?: string): Promise<FeatureFlags> {
  const localDefaults = { ENABLE_PHONE_LOGIN: false, /* ... */ };
  const remote = await fetchRemoteConfig();
  return { ...localDefaults, ...remote };
}

// 2. Percentage rollout via deterministic hash
function isFeatureEnabled(flag: string, uid: string, percentage: number): boolean {
  const hash = djb2(`${uid}:${flag}`);
  return (hash % 100) < percentage;
}

// 3. Error Boundary with Sentry integration
class ErrorBoundary extends React.Component {
  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    Sentry.captureException(error, { extra: errorInfo });
    // Show localized fallback UI
  }
}
```

---

## Backend Architecture (Cloud Functions)

### Function Categories

| Category | Count | Trigger Type | Key Functions |
|----------|-------|--------------|---------------|
| **Auth** | 3 | Callable + Triggers | `markMfaEnrolled`, `emailAuth`, `requireMfa` |
| **Products** | 5 | Callable | `createProduct`, `searchProducts`, `geoSearchProducts` |
| **Payments** | 6 | Callable + HTTP | Stripe/Paymob handlers, webhooks, reconciliation |
| **Reviews** | 4 | Callable | Product/vendor reviews, transactions |
| **Comments** | 2 | Callable | Create, hide comments |
| **Reports** | 2 | Callable | Create, triage reports |
| **Promotions** | 3 | Callable | Submit, review, manage packages |
| **Verification** | 2 | Callable | Submit, review vendor verification |
| **Community Q&A** | 2 | Callable | Questions, answers |
| **Media** | 4 | Callable | Cloudinary signatures, view counters |
| **AI** | 1 | Callable | `askGemini` via gateway |
| **Compliance** | 3 | Callable | GDPR export/delete, consent |
| **Admin** | 5 | Callable | Role management, risk scores, cleanup |
| **System** | 6 | Scheduled | View aggregation, MFA enforcement, cleanup |
| **SEO** | 2 | HTTP + Scheduled | SSR, sitemap generation |

### Standard Callable Pattern

```typescript
export const myFunction = functions
  .region('europe-west1')
  .runWith({
    secrets: ['MY_SECRET'],
    timeoutSeconds: 60,
    memory: '256MB',
  })
  .https.onCall(async (data, context) => {
    // 1. Authenticate
    if (!context.auth) throw new HttpsError('unauthenticated', '...');
    
    // 2. Authorize (RBAC + MFA)
    await requireAdminRole(context, 'my:permission');
    
    // 3. Validate input (Zod schema)
    const validated = MySchema.parse(data);
    
    // 4. Rate limit check
    await checkRateLimit(context.auth.uid, 'myFunction', 10, 60);
    
    // 5. Execute business logic
    const result = await doWork(validated);
    
    // 6. Audit log
    await writeAuditLog({ actor: context.auth.uid, action: 'myFunction' });
    
    return result;
  });
```

---

## Database Schema Overview

### Main Collections

```
firestore (europe-west1)
│
├── users/{uid}                          # User profiles & auth metadata
│   ├── displayName, email, phone        # Contact info (phone PII protected)
│   ├── role: user|vendor|moderator|admin|super_admin
│   ├── mfaEnabled: bool                 # Cached MFA status
│   ├── vendorVerified: bool             # Verification badge
│   ├── riskScore: number                # Fraud scoring (0-100)
│   ├── createdAt, updatedAt            # Timestamps
│   │
│   ├── devices/{deviceId}               # FCM tokens + session info
│   └── settings/{key}                   # User preferences
│
├── products/{productId}                 # Marketplace listings
│   ├── title, description, price        # Core product data
│   ├── category, condition              # Classification
│   ├── ownerId → users/{uid}            # Owner reference
│   ├── moderationStatus                 # approved|pending|rejected
│   ├── views, rating, reviewsCount      # Aggregated engagement
│   ├── geoLocation                      # Geohash for search
│   ├── images[]                         # Cloudinary URLs
│   │
│   ├── view_shards/{shardId}            # Sharded view counters
│   ├── reviews/{reviewId}               # Product reviews
│   └── comments/{commentId}             # Product comments
│
├── promotions/{promoId}                 # Promotion purchases
│   ├── packageId, amount, currency      # Payment details
│   ├── status: CREATED|PENDING|PAID|COMPLETED|REFUNDED
│   ├── provider: stripe|paymob          # Payment provider
│   ├── startDate, endDate               # Active period
│   └── transactionId, receiptUrl        # Provider references
│
├── verifications/{verifId}              # Vendor ID verification
│   ├── userId, idType, idNumber         # Identity details
│   ├── documents[]                      # Cloudinary URLs (PII!)
│   ├── status: pending|approved|rejected
│   └── reviewedBy, reviewedAt           # Admin review
│
├── payment_transactions/{txId}          # Financial ledger
│   ├── type: payment|refund|dispute
│   ├── amount, currency, provider
│   ├── status: settled|pending|failed
│   └── promotionId → promotions/{id}
│
├── assets/{assetId}                     # Media registry
│   ├── publicId, url, type
│   ├── ownerId, linkedResourceId
│   └── status: active|deleted|rejected
│
├── admin_audit_logs/{logId}            # Immutable audit trail
│   ├── actorId, action, targetType, targetId
│   ├── before, after                    # Snapshots (PII-stripped)
│   └── reason, createdAt
│
├── rate_limits/{counterId}              # Rate limiting counters
├── idempotency/{key}                   # Payment deduplication
├── reports/{reportId}                  # Abuse reports
├── questions/{questionId}              # Community Q&A
│   └── answers/{answerId}
├── consent_records/{recordId}          # GDPR consent tracking
├── legal_config/{key}                  # Legal text versions
└── feature_flags/{flagName}            # Remote config mirror
```

---

## Data Flow Diagrams

### Product Creation Flow (Canonical Write Path)

```
┌──────────┐    ┌──────────────┐    ┌─────────────┐    ┌────────────────┐
│  User     │    │  Validate    │    │  Get Upload │    │  Upload to     │
│  fills    │───▶│  Input (Zod) │───▶│  Signature  │───▶│  Cloudinary   │
│  form     │    │              │    │  (callable) │    │  (direct)     │
└──────────┘    └──────────────┘    └─────────────┘    └───────┬────────┘
                                                           │
                                                           ▼
┌──────────┐    ┌──────────────┐    ┌─────────────┐    ┌────────────────┐
│  Show     │◀───│  Return      │◀───│  Register   │◀───│  Store URL    │
│  success  │    │  {id}        │    │  Asset      │    │  in Firestore  │
│  toast    │    │              │    │  (callable) │    │               │
└──────────┘    └──────────────┘    └─────────────┘    └────────────────┘

Server-side processing in createProduct callable:
┌─────────────────────────────────────────────────────────────────┐
│  1. Validate input (assertString, assertDocId, assertUrl)       │
│  2. Check rate limit (transaction-backed counter)               │
│  3. Calculate risk score (6-factor model)                       │
│  4. Run moderation pipeline (keywords, duplicate, image check)  │
│  5. Write product doc + register assets                        │
│  6. Return { id }                                               │
└─────────────────────────────────────────────────────────────────┘
```

### Admin Action Flow (RBAC + MFA)

```
┌──────────┐    ┌──────────────┐    ┌──────────────────────────────────┐
│  Admin    │    │  Sign in     │    │  Triggers set custom claims:     │
│  logs in  │───▶│  + MFA       │───▶│  • role (from users/{uid})      │
│          │    │              │    │  • mfaEnabled (from Auth)        │
└──────────┘    └──────┬───────┘    └──────────────┬───────────────────┘
                        │                            │
                        ▼                            ▼
┌──────────┐    ┌──────────────┐    ┌──────────────────────────────────┐
│  Action   │◀───│  Permission  │◀───│  requireAdminRole():             │
│  executed │    │  check       │    │  1. Read role from claim/user doc │
│  result   │    │  (server)    │    │  2. AUTHORITATIVE MFA check      │
└──────────┘    └──────────────┘    │  3. Matrix lookup ROLE_PERMISSIONS│
                                     └──────────────────────────────────┘
                                                  │
                                                  ▼
                                     ┌──────────────────────────────────┐
                                     │  writeAuditLog()                 │
                                     │  → admin_audit_logs (immutable)   │
                                     └──────────────────────────────────┘
```

### Payment Flow (Stripe)

```
┌──────────┐    ┌──────────────┐    ┌─────────────┐    ┌──────────────┐
│  User     │    │  Select      │    │  Create     │    │  Initialize  │
│  selects  │───▶│  Package     │───▶│  Payment    │───▶│  Stripe.js   │
│  promo    │    │              │    │  Intent     │    │              │
└──────────┘    └──────────────┘    └──────┬──────┘    └──────┬───────┘
                                              │                   │
                                              ▼                   ▼
                                   ┌──────────────────┐    ┌──────────────┐
                                   │  Store in        │    │  Confirm     │
                                   │  promotions/     │    │  Card Pay    │
                                   │  (PENDING)        │    │              │
                                   └────────┬─────────┘    └──────┬───────┘
                                            │                     │
                                            ▼                     ▼
                                   ┌──────────────────────────────────────┐
                                   │         WEBHOOK (async)               │
                                   │  payment_intent.succeeded             │
                                   │  → Update status to PAID             │
                                   │  → Activate promotion                │
                                   │  → Record in ledger                  │
                                   └──────────────────────────────────────┘
```

---

## Technology Stack Summary

| Component | Technology | Purpose |
|-----------|-----------|---------|
| **Frontend Framework** | React 19 + TypeScript 5.4 | UI & type safety |
| **Build Tool** | Vite 6 | Development & bundling |
| **Styling** | Tailwind CSS 4 | Utility-first CSS |
| **Backend** | Firebase Cloud Functions (2nd gen) | Serverless compute |
| **Database** | Cloud Firestore (Native mode) | NoSQL document store |
| **Authentication** | Firebase Auth + MFA | Identity management |
| **File Storage** | Cloudinary (signed uploads) | Media CDN |
| **Payments** | Stripe + Paymob | Multi-provider payments |
| **Error Tracking** | Sentry | APM + error monitoring |
| **Search** | Firestore + Algolia (optional) | Product search |
| **AI** | Google Gemini (via gateway) | Content assistance |
| **Push** | Firebase Cloud Messaging | Notifications |
| **CDN/Hosting** | Firebase Hosting | Global edge delivery |
| **Testing** | Vitest + Playwright + k6 | Multi-layer testing |
| **CI/CD** | GitHub Actions | Automated pipelines |

---

## Deployment Architecture

### Production Topology

```
                    ┌─────────────────────────────────────────┐
                    │         GLOBAL CDN (Firebase)           │
                    │    Edge caches: Americas, Europe, Asia  │
                    └──────────────────┬──────────────────────┘
                                       │
                    ┌──────────────────┴──────────────────────┐
                    │         europe-west1 Region             │
                    │  ┌─────────────────────────────────┐    │
                    │  │     Cloud Functions (Cloud Run)  │    │
                    │  │  • Auto-scaling (0-N instances) │    │
                    │  │  • Min instances: 0 (cold start) │    │
                    │  │  • Max instances: configurable   │    │
                    │  └─────────────────┬───────────────┘    │
                    │                    │                     │
                    │  ┌─────────────────┴───────────────┐    │
                    │  │       Firestore (Multi-region)   │    │
                    │  │  • Strong consistency           │    │
                    │  │  • Automatic scaling            │    │
                    │  │  • Real-time listeners          │    │
                    │  └─────────────────────────────────┇    │
                    │                    │                  │
                    │  ┌─────────────────┴───────────────┐    │
                    │  │   Secret Manager (encrypted)     │    │
                    │  │   • CLOUDINARY_API_SECRET       │    │
                    │  │   • GEMINI_API_KEY              │    │
                    │  │   • STRIPE_SECRET_KEY           │    │
                    │  │   • SENTRY_AUTH_TOKEN           │    │
                    │  └─────────────────────────────────┘    │
                    └─────────────────────────────────────────┘
```

### Environment Separation

| Environment | Project ID | Domain | Data | Purpose |
|-------------|------------|--------|------|---------|
| **Development** | teronk-dev | localhost | Emulators | Local development |
| **Staging** | teronk-staging | staging.teronk.com | Separate | Pre-production testing |
| **Production** | teronk-prod | teronk.com | Live | User-facing system |

---

## Security Architecture Summary

| Control | Implementation | Status |
|---------|---------------|--------|
| **Authentication** | Firebase Auth + MFA (TOTP) | ✅ Active |
| **Authorization** | RBAC (5 tiers) + Firestore rules | ✅ Active |
| **App Check** | reCAPTCHA Enterprise on all callables | ✅ Enforced |
| **Input Validation** | Zod schemas + server-side assertions | ✅ Active |
| **Rate Limiting** | Transaction-backed counters | ✅ Active |
| **Encryption at Rest** | Google-managed encryption keys | ✅ Active |
| **Encryption in Transit** | TLS 1.3 enforced | ✅ Active |
| **CSP Headers** | Strict policy + reporting | ✅ Active |
| **Secret Management** | Firebase Secret Manager | ✅ Active |
| **Audit Logging** | Immutable admin_audit_logs | ✅ Active |
| **PII Redaction** | Sentry beforeSend + server redaction | ✅ Active |

> **Disclaimer:** Security controls implemented and subject to formal assessment.
> This system has NOT undergone independent security certification or audit.
> Terms like "GDPR Compliant" or "PCI-DSS Compliant" are NOT used as we have not completed formal certification processes.

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [SECURITY.md](./SECURITY.md) | Full security model and controls |
| [AUTH.md](./AUTH.md) | Authentication flow and MFA |
| [RBAC.md](./RBAC.md) | Role definitions and permissions |
| [PAYMENTS.md](./PAYMENTS.md) | Payment system architecture |
| [FIREBASE.md](./FIREBASE.md) | Firebase services configuration |
| [CLOUDINARY.md](./CLOUDINARY.md) | Media upload policies |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Deploy procedures and CI/CD |
| [TESTING.md](./TESTING.md) | Test strategy and coverage |
| [MONITORING_V50.md](./MONITORING_V50.md) | Monitoring and alerting |
| [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) | Incident runbooks |
| [ENVIRONMENT.md](./ENVIRONMENT.md) | Configuration and secrets |
