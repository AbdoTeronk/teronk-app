# Teronk — Local Setup (V57)

The local `.env` contains the Firebase Web configuration supplied for the `teronkabdo-org` project.

## Current Environment (V57)

| Environment | Project | Status |
|-------------|---------|--------|
| Production | `teronkabdo-org` | Active |
| Development | Firebase Emulators | Available |
| Staging | *Not Provisioned* | Planned |

See [`docs/ENVIRONMENT.md`](./docs/ENVIRONMENT.md) for full details.

## Run the frontend

```bash
npm ci
npm run dev
```

Open `http://localhost:5173`.

> **Note:** The dev server runs on port 5173 (Vite default), not 3000.

## Start Firebase Emulators (for local development)

```bash
# Terminal 1: Start emulators
firebase emulators:start

# Terminal 2: Start frontend (connects to emulators)
npm run dev
```

Emulators start on:
- Firestore: port 8080
- Auth: port 9099
- Functions: port 5001
- Hosting: port 5000
- Storage: port 9199
- PubSub: port 8085

## Required production-only configuration

Do **not** commit or ship server secrets. Configure these through Firebase Functions secrets/params:

- `AUTH_CHALLENGE_ENCRYPTION_KEY` — base64-encoded 32-byte AES-256 key.
- `FB_WEB_API_KEY` — Firebase Web API key for Identity Toolkit calls. (Renamed from `FIREBASE_WEB_API_KEY` in V70: the `FIREBASE_` prefix is reserved by firebase-tools `.env` loaders and could never be provided from a file.)
- Cloudinary API secret and Sentry server DSN as applicable.
- `VITE_RECAPTCHA_SITE_KEY` — Firebase App Check reCAPTCHA Enterprise site key for `teronk.com`.
- `VITE_FIREBASE_VAPID_KEY` — Web Push VAPID public key if push is enabled.

## Pre-deploy verification (CI)

Run all of the following before deployment:

```bash
npm run typecheck
npm run lint
npm run test:guards
npm run test:rules
npm run build
npm run test:e2e  # Requires deployed URL or emulator
```

See [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) for full deployment procedures.

---

The frontend Firebase Web API key is intentionally public client configuration. It must still be restricted and protected by Firebase Rules/App Check where supported.
