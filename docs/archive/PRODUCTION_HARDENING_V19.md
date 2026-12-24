# Teronk Production Hardening V19

## Implemented
- Verification lifecycle is server-authoritative: pending/approved cannot be re-submitted; rejected can be re-submitted.
- Verification and payment-proof Cloudinary URLs must belong to the authenticated user folder.
- Product media URLs must belong to the authenticated user's product-media folder.
- Promotion transaction IDs are globally locked by payment method + normalized transaction ID.
- Promotion, verification, and report moderation actions create immutable server-side audit records.
- Report and verification status changes are callable-only.
- FCM devices use `users/{uid}/devices/{deviceId}` instead of an unbounded token array, with legacy fallback.
- Product views use an authenticated server-side idempotent event, preventing repeated increments by the same user.
- Gemini has per-user and global daily budgets plus bounded output and a safety/system instruction.
- PWA installation uses the real `beforeinstallprompt`/`appinstalled` lifecycle instead of simulated progress.
- Country detection no longer sends the visitor IP to third-party geolocation services; it uses browser locale as the initial hint.
- Public product URLs use `/products/{id}` and sitemap is split into protocol-compliant index/part files.
- Firebase callable clients target `europe-west1`; deploy functions to the same region.

## Required deployment settings
1. Deploy functions to `europe-west1`.
2. Configure Cloudinary upload presets to enforce file types, size, and resource type; client validation is UX only.
3. Enable Firebase App Check enforcement after monitoring metrics.
4. Set production secrets/params for Gemini and Cloudinary.
5. Run rules tests, functions build, frontend typecheck/lint/build, and E2E tests in CI.
6. Add a real `package-lock.json` from a trusted network/CI environment and use `npm ci`.
7. Confirm `https://teronk.com` is the canonical production domain before indexing.
