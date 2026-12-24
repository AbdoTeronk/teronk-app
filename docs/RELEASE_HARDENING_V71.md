# TERONK V71 Release Hardening Notes

## Repository changes

- Updated the app-shell service-worker cache namespace from `v50` to `v71` so deployed clients discard stale V50 caches.
- Reworked the Firebase Messaging worker so it does not initialize Firebase with empty configuration.
- Moved the FCM worker to the dedicated `/firebase-messaging/` scope; the app-shell worker retains `/`, avoiding competing registrations for the same scope. It now accepts a validated same-origin configuration handshake and acknowledges initialization.
- Aligned the Messaging compat worker SDK with the app's Firebase SDK version (`12.16.0`).
- Corrected notification artwork to use the shipped `/icons/icon-192.png` asset.
- Notification clicks now navigate an existing same-origin app window to the validated destination before focusing it.
- The Messaging registration flow waits for an active service worker and a successful initialization acknowledgement before requesting an FCM token.
- Both token acquisition paths now pass the initialized FCM registration explicitly to Firebase Messaging.
- Logout now retrieves an already-authorized FCM token without requesting notification permission. Logging out must never trigger a new browser permission prompt.
- Added `.gitignore` protections for environment files, build output, dependency directories, Firebase local state, and service-account files.
- Added the reCAPTCHA Enterprise assessment endpoints to the Hosting CSP `connect-src` allowlist.
- Corrected the Firestore Rules documentation: authorization uses Auth custom claims only; the Firestore `role` field is not an authorization fallback.
- Updated the Spark deployment guide to include Firestore indexes and Storage rules.

## Security boundaries that cannot be solved in a static client repository

- Client upload limits now match the server-signed policy (5 MB images / 50 MB videos), and the upload gateway checks that each context maps to the authenticated user’s allowed folder.
- Cloudinary unsigned presets remain callable by anyone who knows the preset name. Client-side validation and folder checks are not authoritative. Restrict the preset in Cloudinary Dashboard (formats, size, fixed folder, overwrite disabled, moderation where appropriate) or move to signed uploads through a trusted backend.
- reCAPTCHA Enterprise action tokens are not verified unless `assessRecaptchaEnterprise` is deployed and its server-side assessment succeeds. A client-generated token alone is not server-side bot protection. Production now fails closed by default; `VITE_ALLOW_UNVERIFIED_RECAPTCHA=true` is an explicit Spark risk exception that permits login/signup without server-side CAPTCHA validation. Use it only after consciously accepting the abuse risk.
- Admin Custom Claims and MFA synchronization require trusted Admin SDK code (Cloud Functions or another trusted server). Writing `users/{uid}.role` manually does not mint Auth custom claims. Do not weaken Firestore rules to compensate.
- FCM delivery, secure account deletion/export, fraud scoring, server-side rate limiting, and payment webhooks require trusted backend execution.
- Firebase Spark does not support deploying Cloud Functions. These features must remain explicitly unavailable or be implemented by a separate trusted backend; never fake their success in the client.

## Required manual verification

- Configure and test the Cloudinary unsigned preset in the Cloudinary Dashboard.
- Verify Firebase App Check metrics and enforcement for the production app.
- If admin operations are required, migrate to Blaze or deploy an equivalent trusted backend, then provision role claims and MFA through that backend.
- Test messaging on HTTPS in Chrome/Android and Safari/iOS where supported. Push delivery remains unavailable until the FCM sender backend is deployed.
- Run `npm run typecheck`, `npm run lint`, `npm run test:guards`, `npm run test:rules`, and `npm run build`.
- Perform a staging deploy and end-to-end smoke test before production.
