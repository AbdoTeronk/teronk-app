# Teronk v47 — Security Hardening

## Implemented

- Server-enforced hCaptcha for email/password login and signup.
- CAPTCHA proofs are bound to the normalized email, action, expire after 5 minutes, and are one-time.
- Authentication consumes the proof in a Firestore transaction before credential verification/creation.
- Signup creates the Auth user server-side; login verifies the password through Firebase Identity Toolkit.
- The server mints a Firebase custom token; the browser exchanges it with `signInWithCustomToken`.
- CAPTCHA configuration fails closed outside the Firebase emulator; it no longer depends on `NODE_ENV=production`.
- CAPTCHA rate limiting uses the framework-provided request IP instead of trusting a caller-supplied `x-forwarded-for`.
- CAPTCHA audit persistence fails closed so an auth proof is never issued without a server-verifiable record.
- A CI guard prevents re-introduction of direct email/password Firebase Auth SDK calls.

## Deployment requirements

Configure `FB_WEB_API_KEY` for Functions (renamed from `FIREBASE_WEB_API_KEY` in V70 — the `FIREBASE_` prefix is reserved by firebase-tools `.env` loaders) and configure `HCAPTCHA_SECRET_KEY` + `HCAPTCHA_SITE_KEY`.
Never ship the real `.env` in source archives.

## Remaining strict private-media hardening

Verification/selfie/payment files still need a private delivery model (authenticated Cloudinary or private object storage + short-lived authorized URLs). The existing EXIF-stripping eager transformation protects derived delivery assets but does not erase the original upload.

## V47.1 final hardening
- Email/password auth remains server-enforced; direct client email/password auth is not used.
- Added server-side Firebase Auth MFA challenge/finalize flow for email/password login.
- MFA pending credentials/sessionInfo are AES-256-GCM encrypted at rest using `AUTH_CHALLENGE_ENCRYPTION_KEY`.
- Removed spoofable client timestamp as proof of recent MFA; sensitive operations now trust only live Auth enrollment + server claim.
- Canonical new-password policy is 12+ chars with upper/lower/digit/symbol.
- CAPTCHA rate-limit reads are transactionally consistent.
- Added server-side auth rate limits by IP and normalized subject.
- Added server-only `auth_mfa_challenges` Firestore rule.


## Required production configuration for V47.1
1. Create a 32-byte random key: `openssl rand -base64 32`.
2. Store it as the Firebase Functions secret `AUTH_CHALLENGE_ENCRYPTION_KEY`.
3. Set `FB_WEB_API_KEY` to the Firebase Web API key for the same project (V70 rename of `FIREBASE_WEB_API_KEY`).
4. Configure Firebase Auth password policy to match the server signup policy (12+ chars, upper/lowercase, number, symbol).
5. Enable MFA for administrative accounts and verify the email/password MFA flow on staging before production.
6. Make the staging E2E workflow a required branch/environment protection check.
