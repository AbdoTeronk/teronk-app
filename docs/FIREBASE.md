# Firebase Services — V57

> **Last Updated: V57**
>
> Complete reference for all Firebase services used in Teronk V57,
> including configuration, integration points, and deployment procedures.

---

## Services Overview

| Service | Usage | Region | Status | Key Feature |
|---------|-------|--------|--------|-------------|
| **Authentication** | User identity, MFA, custom claims | Global | ✅ Active | TOTP + Google OAuth |
| **Firestore** | Primary database (NoSQL) | europe-west1 | ✅ Active | 17+ collections |
| **Cloud Functions** | Backend logic (serverless) | europe-west1 | ✅ Active | 27+ callables |
| **Hosting** | Static assets + CDN + SSR | Global | ✅ Active | CSP headers |
| **Storage** | SSR HTML output only | europe-west1 | ✅ Active | Minimal usage |
| **Messaging** | Push notifications (FCM) | — | ✅ Active | VAPID keys |
| **Remote Config** | Feature flags, % rollouts | — | ✅ Active | Client overrides |
| **App Check** | Abuse protection (reCAPTCHA Enterprise) | — | ✅ Active | Enforced on all |
| **Analytics** | Event tracking | — | ✅ Active | Consent-gated |
| **Performance** | App performance monitoring | — | ✅ Active | 10% trace sample |
| **Crashlytics** | Crash reporting | — | ✅ Active | PII redaction |

---

## Authentication

See [AUTH.md](./AUTH.md) for comprehensive details.

### Quick Reference

```typescript
// src/lib/firebase/auth.ts
import { getAuth, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  setPersistence,
  browserLocalPersistence 
} from 'firebase/auth';

const auth = getAuth(app);
auth.languageCode = 'ar'; // Default locale

// Persistence - survives browser restarts
await setPersistence(auth, browserLocalPersistence);

// Providers configured in Firebase Console:
// ✅ Email/Password
// ✅ Google OAuth
// ⚠️ Phone (feature-gated off)
```

### Custom Claims

| Claim | Type | Set By | Used For |
|-------|------|--------|----------|
| `role` | string | `syncAdminClaim` trigger | RBAC permissions |
| `mfaEnabled` | boolean | `markMfaEnrolled` callable | MFA cache (fast path) |
| `vendorVerified` | boolean | Verification review | Vendor badge display |

---

## Firestore

### Database Structure

```
firestore (europe-west1)
│
├── users/{uid}                          # User profiles & auth metadata
│   ├── displayName, email, phone        # Contact info (phone is PII)
│   ├── role: user|vendor|moderator|admin|super_admin
│   ├── mfaEnabled: bool                 # Cached MFA status
│   ├── vendorVerified: bool             # Verification badge
│   ├── riskScore: number                # Fraud scoring (0-100)
│   ├── createdAt, updatedAt            # Server timestamps
│   │
│   ├── devices/{deviceId}               # FCM tokens + session info
│   └── settings/{key}                   # User preferences
│
├── products/{productId}                 # Marketplace listings
│   ├── title, description, price, currency
│   ├── category, condition              # Classification
│   ├── ownerId → users/{uid}
│   ├── moderationStatus: approved|pending|rejected
│   ├── views, rating, reviewsCount      # Aggregated engagement
│   ├── geoLocation                      # Geohash for geo-search
│   ├── images[]                         # Cloudinary URLs
│   │
│   ├── view_shards/{shardId}            # Sharded view counters
│   ├── reviews/{reviewId}               # Product reviews
│   └── comments/{commentId}             # Product comments
│
├── promotions/{promoId}                 # Promotion purchases
│   ├── packageId, amount, currency
│   ├── status: CREATED|PENDING|PAID|COMPLETED|REFUNDED
│   ├── provider: stripe|paymob
│   ├── startDate, endDate
│   └── transactionId, receiptUrl
│
├── verifications/{verifId}              # Vendor ID verification
├── payment_transactions/{txId}          # Financial ledger (immutable)
├── assets/{assetId}                     # Media registry
├── admin_audit_logs/{logId}            # Audit trail (immutable!)
├── consent_records/{recordId}          # GDPR consent tracking
├── rate_limits/{counterId}              # Rate limiting counters
├── idempotency/{key}                   # Payment deduplication
├── reports/{reportId}                  # User reports
├── questions/{questionId}              # Community Q&A
│   └── answers/{answerId}
├── feature_flags/{flagName}            # Remote config mirror
└── legal_config/{key}                  # Legal text versions
```

### Security Rules Summary

**File:** `firestore.rules` (~508 lines)

Key patterns:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    
    // Version check - rules expire for safety
    allow read, write: if request.time < timestamp('2026-01-01T00:00:00Z');
    
    // Helper functions
    function isAuthenticated() {
      return request.auth != null;
    }
    
    function isOwner(uid) {
      return isAuthenticated() && request.auth.uid == uid;
    }
    
    function isAdmin(request) {
      return request.auth != null 
        && request.auth.token.mfaEnabled == true
        && request.auth.token.role in ['super_admin', 'admin', 'moderator'];
    }
    
    // No client creates on sensitive collections
    match /products/{productId} {
      allow create: if false;  // Must use createProduct callable
      allow read: if isAuthenticated() && (
        resource.data.moderationStatus == 'approved' ||
        isOwner(resource.data.ownerId) ||
        isAdmin(request)
      );
      // ... more rules
    }
    
    // Immutable audit logs
    match /admin_audit_logs/{logId} {
      allow create, update, delete: if false;  // Only server can write
      allow read: if isAdmin(request) && 
        request.auth.token.role == 'super_admin';
    }
  }
}
```

### Indexes

**File:** `firestore.indexes.json`

Composite indexes required for complex queries:

| Collection | Fields | Query Type |
|------------|--------|------------|
| `products` | `moderationStatus` ASC, `createdAt` DESC | Marketplace listing |
| `products` | `ownerId` ASC, `createdAt` DESC | User's products |
| `products` | `geoHash`, `category` | Geo search |
| `promotions` | `uid` ASC, `status` ASC, `createdAt` DESC | User promotions |
| `reviews` | `productId` ASC, `createdAt` DESC | Product reviews |
| `comments` | `productId` ASC, `createdAt` DESC | Product comments |
| `rate_limits` | `identity` ASC, `windowStart` DESC | Rate limit lookup |

**Deploy indexes:**
```bash
firebase deploy --only firestore:indexes
# Indexes take 5-10 min to build for new composites
```

---

## Cloud Functions

### Function Categories

| Category | Count | Trigger Type | Examples |
|----------|-------|--------------|----------|
| **Auth triggers** | 2 | `onCreate`, `onUpdate` (Auth) | MFA enrollment, claim sync |
| **Firestore triggers** | 4+ | `onWrite`, `onUpdate` | Role sync, cleanup |
| **Pub/Sub schedules** | 6+ | Cron schedules | View aggregation, MFA sweep |
| **HTTP callables** | 27+ | Direct client calls | All business logic |

### Standard Callable Pattern

All callables follow this pattern:

```typescript
export const myFunction = functions
  .region('europe-west1')                    // Consistent region
  .runWith({ 
    secrets: ['MY_SECRET'],                   // Secret Manager refs
    timeoutSeconds: 60,                       // Max execution time
    memory: '256MB',                          // Memory allocation
  })
  .https.onCall(async (data, context) => {
    // 1. Authenticate
    if (!context.auth) {
      throw new HttpsError('unauthenticated', 'Authentication required');
    }
    
    // 2. Authorize (RBAC + MFA)
    await requireAdminRole(context, 'my:permission');
    
    // 3. Validate input (Zod schema)
    const validated = MySchema.parse(data);
    
    // 4. Rate limit check
    await checkRateLimit(context.auth.uid, 'myFunction', 10, 60);
    
    // 5. Execute business logic
    const result = await doWork(validated);
    
    // 6. Audit log (for admin actions)
    await writeAuditLog({
      actorId: context.auth.uid,
      action: 'myFunction',
      targetType: '...',
      targetId: '...',
    });
    
    return result;
  });
```

### Deployment

```bash
# Deploy all functions
firebase deploy --only functions

# Deploy specific function
firebase deploy --only functions:myFunction

# View recent logs
firebase functions:log --limit 50

# View logs for specific function
firebase functions:log --filter 'myFunction'
```

---

## Firebase Hosting

### Configuration (`firebase.json`)

```json
{
  "hosting": {
    "public": "dist",
    "ignore": [
      "firebase.json",
      "**/.*",
      "**/node_modules/**"
    ],
    "rewrites": [
      {
        "source": "/products/**",
        "function": "ssr"
      },
      {
        "source": "/sitemap.xml",
        "function": "sitemap"
      },
      {
        "source": "**",
        "destination": "/index.html"
      }
    ],
    "headers": [
      {
        "source": "**/*.@(js|css)",
        "headers": [{
          "key": "Cache-Control",
          "value": "public, max-age=31536000, immutable"
        }]
      },
      {
        "source": "/sw.js",
        "headers": [
          { "key": "Cache-Control", "value": "no-cache" },
          { "key": "Service-Worker-Allowed", "value": "/" }
        ]
      }
    ]
  }
}
```

### Security Headers

See [SECURITY_HEADERS_V50.md](./SECURITY_HEADERS_V50.md) for complete configuration.

Summary:
- **CSP:** Strict policy with reporting to Sentry
- **HSTS:** 1 year, includeSubDomains, preload
- **X-Frame-Options:** DENY
- **X-Content-Type-Options:** nosniff
- **Referrer-Policy:** strict-origin-when-cross-origin
- **Permissions-Policy:** Camera/microphone/geolocation blocked

---

## Cloud Storage

### Usage Policy

Firebase Storage is used **ONLY** for:
- SSR Cloud Function HTML output (temporary)
- **NO user-uploaded content** → All media goes to Cloudinary

### Storage Rules

```javascript
// storage.rules
service firebase.storage {
  match /b/{bucket}/o {
    match /ssr-output/{allPaths=**} {
      allow read: if true;           // Public read for SSR output
      allow write: if request.auth != null;  // Auth'd functions only
    }
  }
}
```

---

## Cloud Messaging (FCM)

### Setup

```typescript
// src/lib/firebase/messaging.ts
import { getMessaging, getToken, onMessage } from 'firebase/messaging';

const messaging = getMessaging(app);

export async function requestNotificationPermission(): Promise<boolean> {
  try {
    const permission = await Notification.requestPermission();
    
    if (permission === 'granted') {
      const token = await getToken(messaging, {
        vapidKey: import.meta.env.VITE_VAPID_KEY,
      });
      
      // Save token to backend
      await savePushToken(token);
      return true;
    }
    return false;
  } catch (error) {
    console.error('Notification permission denied:', error);
    return false;
  }
}

// Handle foreground messages
onMessage(messaging, (payload) => {
  console.log('Foreground message:', payload);
  // Show custom notification
});
```

### Message Types

| Type | Trigger | Payload Structure |
|------|--------|-------------------|
| New message | Chat event | `{ type: 'chat', from, preview }` |
| Order update | Status change | `{ type: 'order', orderId, status }` |
| Promotion expiring | Scheduled job | `{ type: 'promotion', daysLeft }` |
| New review | Review created | `{ type: 'review', productId, rating }` |

---

## Remote Config (Feature Flags)

### Flag Definitions

```typescript
// src/lib/feature-flags.ts
interface FeatureFlags {
  ENABLE_PHONE_LOGIN: boolean;          // Phone auth provider (cost!)
  ENABLE_AI_DESCRIPTIONS: boolean;      // Gemini AI integration
  PROMOTION_AUTO_APPROVE: boolean;      // Skip manual payment review
  NEW_ONBOARDING_FLOW: boolean;         // Updated UX flow
  BETA_FEATURES: boolean;               // Experimental features
  DEBUG_MODE: boolean;                 // Extra logging (dev only)
}
```

### Resolution Order

```
Remote Config value (if set)
        ↓ (fallback)
Local default value
```

### Percentage Rollouts

```typescript
function isFeatureEnabledForUser(
  flag: string, 
  uid: string, 
  percentage: number
): boolean {
  // Deterministic hash ensures consistent experience
  const hash = djb2(`${uid}:${flag}`);
  return (hash % 100) < percentage;
}

// Example: Roll out to 10% of users
const showNewUI = isFeatureEnabledForUser('new_ui_v2', uid, 10);
```

---

## App Check

### Configuration

```typescript
// src/lib/firebase/app-check.ts
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';

const appCheck = initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(
    import.meta.env.VITE_RECAPTCHA_SITE_KEY
  ),
  isTokenAutoRefreshEnabled: true,  // Auto-refresh hourly
});
```

### Enforcement

**CRITICAL:** Every callable MUST enforce App Check:

```typescript
export const CALL_OPTIONS = {
  enforceAppCheck: true,  // REQUIRED
  region: 'europe-west1',
} as const;
```

**CI Guard:** `tests/grep-appcheck-enforced.sh` fails build if any callable is missing enforcement.

---

## Analytics & Monitoring

### Event Tracking

```typescript
// src/lib/firebase/analytics.ts
import { getAnalytics, logEvent } from 'firebase/analytics';

const analytics = getAnalytics(app);

// Custom events (consent-gated)
export function trackEvent(name: string, params?: Record<string, unknown>) {
  if (hasAnalyticsConsent()) {
    logEvent(analytics, name, params);
  }
}

// Usage examples:
trackEvent('product_viewed', { product_id, category });
trackEvent('search_performed', { query, result_count });
trackEvent('contact_initiated', { vendor_id, method });
trackEvent('promotion_purchase_started', { package_id, provider });
```

### Crashlytics Integration

```typescript
// src/main.tsx
import * as Sentry from '@sentry/react';

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.VITE_APP_ENV,
  release: import.meta.env.VITE_SENTRY_RELEASE,
  
  integrations: [new BrowserTracing()],
  tracesSampleRate: 0.1,  // 10% for performance
  
  // PII redaction
  beforeSend(event) {
    delete event.user?.email;
    delete event.user?.phoneNumber;
    return event;
  }
});
```

---

## Costs & Quotas (Reference)

| Service | Free Tier | Current Est. Usage | Cost Driver |
|---------|-----------|---------------------|-------------|
| Firestore reads | 50K/day | ~100K/day | $0.06/100K over |
| Firestore writes | 20K/day | ~30K/day | $0.18/100K over |
| Firestore storage | 1 GB | ~500 MB | $0.18/GB/month |
| Function invocations | 2M/month | ~500K/month | $0.40/M over |
| Function compute | 200K GB-sec | ~150K GB-sec | $0.00001/GB-sec |
| Hosting bandwidth | 10 GB/month | ~50 GB/month | $0.15/GB over |
| Storage download | 1 GB/month | ~100 MB/month | $0.12/GB over |

---

## Emulator Setup

### Local Development

```bash
# Start all emulators
firebase emulators:start

# This starts:
# - Firestore emulator (port 8080)
# - Auth emulator (port 9099)
# - Functions emulator (port 5001)
# - Hosting emulator (port 5000)
# - Storage emulator (port 9199)
# - Pub/Sub emulator (port 8085)
```

### Testing with Emulators

```bash
# Run rules tests against emulator
npm run test:rules

# Run E2E tests against emulator
npm run test:e2e
```

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System overview and data flows |
| [DATABASE.md](./DATABASE.md) | Detailed schema documentation |
| [AUTH.md](./AUTH.md) | Authentication details |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Deploy procedures |
| [SECURITY.md](./SECURITY.md) | Security controls |
