# TERONK Environment Configuration (V57)

> **Last Updated: V57**
>
> Complete reference for environment variables, secrets management,
> per-environment configuration, VITE_ prefix conventions,
> and local development setup for Teronk V57.

---

## Current Setup (V57)

### Production
- **Firebase Project**: `teronkabdo-org`
- **Region**: europe-west1
- **Status**: Active

### Development
- **Local**: Firebase Emulator Suite
- **Status**: Available for local development

### Staging
- **Status**: Not Currently Configured**
- **Note**: Staging environment is planned but not yet provisioned.
          All testing currently uses emulators or production (with care).

---

## Overview

Teronk uses a **single-project** configuration with local emulator-based development:

1. **Client-side variables** (`VITE_*` prefix) — Exposed to browser at build time
2. **Server-side secrets** (Firebase Secret Manager) — Never exposed to clients

**Security Posture:** Security controls implemented and subject to formal assessment.

---

## Environments

| Environment | Firebase Project | Domain | Purpose |
|-------------|------------------|--------|---------|
| **Development** | *Local Emulators* | localhost:5173 | Local development with emulators |
| **Production** | teronkabdo-org | teronk.com | Live user-facing system |

> **Note:** Staging environment (`teronk-staging`) is planned but not yet provisioned.
> See [STAGING_DEPLOYMENT_GUIDE.md](../STAGING_DEPLOYMENT_GUIDE.md) for future state.

---

## Client-Side Variables (VITE_ Prefix)

### What is the VITE_ prefix?

Vite exposes environment variables prefixed with `VITE_` to the client bundle via `import.meta.env.*`. This is intentional for values that must be available in browser code.

> ⚠️ **Important:** All VITE_ variables are PUBLIC. They are baked into the JavaScript bundle and visible to anyone who inspects network traffic or source code.

### Variables Reference

| Variable | Description | Dev (Emulator) | Production |
|----------|-------------|----------------|------------|
| **Firebase Config** |||||
| `VITE_FIREBASE_API_KEY` | Firebase Web API key (safe to expose) | ✅ (emulator) | ✅ |
| `VITE_FIREBASE_AUTH_DOMAIN` | Auth domain | localhost | teronkabdo-org.firebaseapp.com |
| `VITE_FIREBASE_PROJECT_ID` | Project ID | teronkabdo-org | teronkabdo-org |
| `VITE_FIREBASE_STORAGE_BUCKET` | Storage bucket name | - | - |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | FCM sender ID | - | - |
| `VITE_FIREBASE_APP_ID` | Firebase App ID | - | - |
| **Third-Party Services** |||||
| `VITE_CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name | test / dev | production |
| `VITE_STRIPE_PUBLISHABLE_KEY` | Stripe publishable key | pk_test_... | pk_live_... |
| `VITE_RECAPTCHA_SITE_KEY` | reCAPTCHA Enterprise site key | test key | prod key |
| **Observability** |||||
| `VITE_SENTRY_DSN` | Sentry client DSN | dev DSN | prod DSN |
| `VITE_SENTRY_ORG` | Sentry organization slug | - | - |
| `VITE_SENTRY_PROJECT` | Sentry project name | teronk-frontend | same |
| `VITE_SENTRY_RELEASE` | Release identifier | dev-local | v54-YYYYMMDD |
| **Application** |||||
| `VITE_APP_ENV` | Environment identifier | development | production |
| `VITE_HEALTH_CHECK_URL` | Health endpoint path | /api/health | same |

### Firebase Functions Params (server-side, NOT `VITE_`)

These are Firebase Functions deploy-time params (`defineString`/`defineSecret`
in `functions/src/`). They are provided via `functions/.env` (copy from
`functions/.env.example`) or `firebase functions:secrets:set`. The Firebase
Web API key param was **renamed to `FB_WEB_API_KEY` in V70** — the `FIREBASE_`
prefix is reserved by firebase-tools `.env` loaders, so the old
`FIREBASE_WEB_API_KEY` name could never be supplied from a file.

| Param | Description | How to set |
|-------|-------------|------------|
| `FB_WEB_API_KEY` | Firebase Web API key for server-side Identity Toolkit calls (emailAuth, MFA) | `functions/.env` (public value, not a secret) |
| `RECAPTCHA_SITE_KEY` | reCAPTCHA Enterprise site key passed in assessments (same value as `VITE_RECAPTCHA_SITE_KEY`) | `functions/.env` (public value, not a secret) |
| `AUTH_CHALLENGE_ENCRYPTION_KEY` | AES-256 key for auth challenge encryption | `firebase functions:secrets:set AUTH_CHALLENGE_ENCRYPTION_KEY` |
| `RECAPTCHA_ENTERPRISE_API_KEY` | reCAPTCHA Enterprise API key (server credential) | `firebase functions:secrets:set RECAPTCHA_ENTERPRISE_API_KEY` |

### Usage in Code

```typescript
// src/lib/firebase/app.ts
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// Type-safe access (recommended)
function getEnvVar(key: string): string {
  const value = import.meta.env[key];
  if (!value) {
    throw new Error(`Missing environment variable: ${key}`);
  }
  return value;
}
```

### TypeScript Declarations

```typescript
// vite-env.d.ts or env.d.ts
interface ImportMetaEnv {
  // Firebase
  readonly VITE_FIREBASE_API_KEY: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN: string;
  readonly VITE_FIREBASE_PROJECT_ID: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID: string;
  readonly VITE_FIREBASE_APP_ID: string;
  
  // Third-party
  readonly VITE_CLOUDINARY_CLOUD_NAME: string;
  readonly VITE_STRIPE_PUBLISHABLE_KEY: string;
  readonly VITE_RECAPTCHA_SITE_KEY: string;
  
  // Observability
  readonly VITE_SENTRY_DSN: string;
  readonly VITE_SENTRY_ORG: string;
  readonly VITE_SENTRY_PROJECT: string;
  readonly VITE_SENTRY_RELEASE: string;
  
  // Application
  readonly VITE_APP_ENV: 'development' | 'production';
  readonly VITE_HEALTH_CHECK_URL: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
```

---

## Server-Side Secrets (Firebase Secret Manager)

These secrets are stored encrypted in Google Cloud Secret Manager and mounted into Cloud Functions runtime. They are NEVER exposed to clients.

### Secrets Reference

| Secret Name | Description | Used By | Rotation Frequency |
|-------------|-------------|---------|-------------------|
| `CLOUDINARY_API_SECRET` | Cloudinary API signing secret | Functions (media) | Quarterly |
| `CLOUDINARY_API_KEY` | Cloudinary API key | Functions (media) | As needed |
| `GEMINI_API_KEY` | Google Gemini AI API key | Functions (AI) | As needed |
| `STRIPE_SECRET_KEY` | Stripe secret key | Functions (payments) | On compromise |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret | Functions (webhooks) | On rotation |
| `PAYMOB_API_KEY` | Paymob API key | Functions (payments) | As needed |
| `SENTRY_AUTH_TOKEN` | Sentry auth token (source maps) | Build + Functions | Annually |

### Accessing Secrets in Code

```typescript
// functions/src/config.ts
import { defineSecret } from 'firebase-functions/params';

// Declare secrets (enables mounting at runtime)
export const cloudinaryApiSecret = defineSecret('CLOUDINARY_API_SECRET');
export const geminiApiKey = defineSecret('GEMINI_API_KEY');
export const stripeSecretKey = defineSecret('STRIPE_SECRET_KEY');
export const stripeWebhookSecret = defineSecret('STRIPE_WEBHOOK_SECRET');

// Usage in function:
export const myFunction = functions
  .runWith({ 
    secrets: [cloudinaryApiSecret, stripeSecretKey]  // Mount these secrets
  })
  .https.onCall(async (data, context) => {
    // Access via process.env (mounted by Firebase)
    const apiSecret = process.env.CLOUDINARY_API_SECRET!;
    
    // Use the secret...
  });
```

### Managing Secrets via CLI

```bash
# Set a new secret
firebase functions:secrets:set CLOUDINARY_API_SECRET
# → Enter value when prompted (hidden input)

# List all configured secrets
firebase functions:secrets:list

# Access a specific secret (verify it's set)
firebase functions:secrets:access CLOUDINARY_API_SECRET

# Destroy a secret (use with extreme caution!)
firebase functions:secrets:destroy CLOUDINARY_API_SECRET
# → This will break any function using this secret!
```

---

## .env.example Reference

Create `.env.local` from this template:

```bash
# ===========================================
# Teronk V57 - Environment Configuration
# ===========================================
# Copy this file to .env.local and fill in your values
# NEVER commit .env.local to version control!
# ===========================================

# ---------- Firebase Configuration ----------
VITE_FIREBASE_API_KEY=your-api-key-here
VITE_FIREBASE_AUTH_DOMAIN=teronkabdo-org.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=teronkabdo-org
VITE_FIREBASE_STORAGE_BUCKET=teronkabdo-org.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=your-sender-id
VITE_FIREBASE_APP_ID=your-app-id

# ---------- Third-Party Services ----------
VITE_CLOUDINARY_CLOUD_NAME=your-cloud-name
VITE_STRIPE_PUBLISHABLE_KEY=pk_test_your-key-here
VITE_RECAPTCHA_SITE_KEY=6Le_your-site-key-here

# ---------- Sentry (Client) ----------
VITE_SENTRY_DSN=https://o123456.ingest.sentry.io/123456
VITE_SENTRY_ORG=your-org-slug
VITE_SENTRY_PROJECT=your-project
VITE_SENTRY_RELEASE=v54-dev-local

# ---------- Application ----------
VITE_APP_ENV=development
VITE_HEALTH_CHECK_URL=/api/health
```

---

## Secrets Safety Principles

### 1. Never Commit Secrets

```gitignore
# .gitignore entries for secrets
.env
.env.local
.env.development.local
.env.test.local
.env.production.local
*.secret
*.pem
*.key
secrets.yaml
secrets.json
```

### 2. CI Secret Scanning

```bash
# scripts/scan-secrets.sh — Run in CI pipeline
#!/bin/bash
echo "Scanning for potential secrets in code..."

PATTERNS=(
  "AIza[0-9A-Za-z_-]{35}"                    # Google API keys
  "sk_live_[0-9a-zA-Z]{24}"                  # Stripe live keys
  "sk_test_[0-9a-zA-Z]{24}"                  # Stripe test keys (warn)
  "[a-zA-Z0-9]{32,}:[a-zA-Z0-9]{32,}@.*cloudinary"  # Cloudinary creds
  "-----BEGIN (RSA |EC )?PRIVATE KEY-----"   # Private keys
  "password\s*=\s*['\"][^'\"]{8,}['\"]"      # Password assignments
)

FOUND=false
for pattern in "${PATTERNS[@]}"; do
  if grep -rE "$pattern" --include="*.ts" --include="*.js" \
     --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.git .; then
    FOUND=true
  fi
done

if [ "$FOUND" = true ]; then
  echo "❌ ERROR: Potential secrets found in code!"
  exit 1
fi

echo "✅ No secrets detected"
exit 0
```

### 3. Rotation Schedule

| Secret | Rotation Trigger | Process |
|--------|------------------|---------|
| `CLOUDINARY_API_SECRET` | Quarterly / on leak | Set new secret, deploy functions |
| `STRIPE_SECRET_KEY` | On suspicion of compromise | Rotate in Stripe Dashboard first |
| `STRIPE_WEBHOOK_SECRET` | When rotating Stripe key | Update webhook endpoint config |
| `SENTRY_AUTH_TOKEN` | Annually / on team change | Revoke old, create new in Sentry |
| `GEMINI_API_KEY` | On quota abuse | Disable old, generate new in GCP Console |

---

## Per-Environment Configuration

### Development (Local Emulators)

```bash
# Features enabled for dev
ENABLE_PHONE_LOGIN=true
ENABLE_AI_DESCRIPTIONS=true
PROMOTION_AUTO_APPROVE=true
NEW_ONBOARDING_FLOW=true
BETA_FEATURES=true
DEBUG_MODE=true

# Emulators used (not real services)
Firestore: emulator (port 8080)
Auth: emulator (port 9099)
Functions: emulator (port 5001)
Storage: emulator (port 9199)
```

### Production (`teronkabdo-org`)

```bash
# Minimal feature flags (most off by default)
ENABLE_PHONE_LOGIN=false
ENABLE_AI_DESCRIPTIONS=false  # Until ready
PROMOTION_AUTO_APPROVE=false
NEW_ONBOARDING_FLOW=false
BETA_FEATURES=false
DEBUG_MODE=false

# All services in production mode
Stripe: Live keys
Paymob: Production integration
Cloudinary: Production account
Sentry: Production project with alerts
```

> **Staging:** Not yet configured. When provisioned, it will mirror production
> with test credentials. See [STAGING_DEPLOYMENT_GUIDE.md](../STAGING_DEPLOYMENT_GUIDE.md).

---

## Feature Flag Configuration

Feature flags are managed via Firebase Remote Config:

| Flag | Dev (Emulator) | Production | Purpose |
|------|----------------|------------|---------|
| `ENABLE_PHONE_LOGIN` | true | false | Phone auth provider (cost!) |
| `ENABLE_AI_DESCRIPTIONS` | true | false | Gemini AI content |
| `PROMOTION_AUTO_APPROVE` | true | false | Skip payment review |
| `NEW_ONBOARDING_FLOW` | true | false | Updated UX flow |
| `BETA_FEATURES` | true | false | Experimental features |
| `DEBUG_MODE` | true | false | Extra logging |

---

## Local Development Setup

### Prerequisites

```bash
# 1. Clone repository
git clone https://github.com/your-org/teronk.git
cd teronk

# 2. Install dependencies
npm install
cd functions && npm install && cd ..

# 3. Copy environment template
cp .env.example .env.local
# Edit .env.local with your values

# 4. Start Firebase emulators (Terminal 1)
firebase emulators:start
# Starts: Firestore(8080), Auth(9099), Functions(5001),
#          Hosting(5000), Storage(9199), PubSub(8085)

# 5. Start frontend dev server (Terminal 2)
npm run dev
# Runs on http://localhost:5173

# 6. Start functions watch mode (Terminal 3, optional)
cd functions && npm run watch
```

### Connecting to Production (Optional - With Care)

For testing against real Firebase (not emulators):

```bash
# Current project is already set to teronkabdo-org
firebase use default

# ⚠️ BE CAREFUL: Changes affect production data!
# Use emulator for most development work

# Deploy functions to production for testing
firebase deploy --only functions --project teronkabdo-org
```

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Deployment procedures |
| [SECURITY.md](./SECURITY.md) | Security model and secrets |
| [DISASTER_RECOVERY.md](./DISASTER_RECOVERY.md) | Backup and recovery |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System architecture |
| [RELEASE_STATUS.md](../RELEASE_STATUS.md) | Current release status |
