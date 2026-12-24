# Teronk v18 — Production Hardening

## Implemented in this build

### Security / trust boundary
- Product creation remains server-only and now has stricter field validation.
- Product reputation defaults are server-owned; `farmerRating` starts at `0`.
- User reputation/verification fields are protected from owner-side writes.
- Vendor review creation is server-only and uses deterministic `${vendorId}_${reviewerId}` IDs.
- Vendor review writes are rate-limited and reviewer identity is derived server-side.
- Vendor verification submission/re-submission is server-only and supports rejected → pending lifecycle.
- Report creation is server-only; product title/owner and reporter identity are derived server-side.
- Reports use deterministic IDs to prevent duplicate reports and are rate-limited.
- Q&A questions and answers are App Check protected and rate-limited.
- Promotion requests are App Check protected, server-priced, rate-limited, and duplicate transaction IDs are idempotent.
- Gemini is App Check protected with both rolling-window and daily quotas.
- Notification updates are restricted to the `read` field and require a boolean value.
- Admin report updates are restricted to moderation/audit fields.

### Media security
- Product, verification, and promotion-proof uploads now use signed Cloudinary uploads.
- The Cloudinary API secret is server-only.
- Upload-signature issuance is App Check protected and rate-limited.
- Upload folders are user-scoped.
- Firebase Storage product writes require an existing product owned by the caller.

### Validation / integrity
- Product URLs, category, price, quantity, latitude and longitude are validated server-side.
- Promotion cannot be submitted for a sold listing.
- Promotion approval remains an atomic server-side state transition.
- Firestore indexes include the promotion transaction-id deduplication query.

### CI
- CI no longer assumes a lockfile that is not present in the repository; it uses `npm install` until lockfiles are committed.

## Required deployment configuration

Set the Cloudinary values as Firebase Functions parameters/secrets:

```bash
firebase functions:secrets:set GEMINI_API_KEY
firebase functions:secrets:set CLOUDINARY_API_SECRET
```

The non-secret Cloudinary parameters are requested on deploy:

- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`

The browser must have Firebase App Check configured with the production reCAPTCHA v3 site key:

```env
VITE_RECAPTCHA_SITE_KEY=...
```

## Firebase Console actions required

1. Enable App Check for the production web app.
2. Monitor App Check metrics.
3. Enable enforcement for the callable backend/Firestore/Storage services used by the application.
4. Register production domains in reCAPTCHA.
5. Ensure the Cloudinary account restricts the signed-upload API secret and does not rely on an unsigned production preset.
6. Configure admin MFA.
7. Configure scheduled Firestore backups and perform a restore drill before launch.

## Validation before production

Run locally/CI:

```bash
npm install
npm run typecheck
npm run lint
npm run build
npm run test:rules
cd functions && npm install && npm run build
```

Then perform a real-device QA pass for Chrome/Edge/Firefox/Safari, Android Chrome, iOS Safari, Arabic RTL, English LTR, offline/PWA update behavior, uploads, verification, promotion, reports, Q&A, and notifications.
