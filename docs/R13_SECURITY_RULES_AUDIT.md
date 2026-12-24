# TERONK R13 — Firestore / Storage Security Audit

## Changes in this hardening pass

1. Admin Firestore access now requires BOTH the server-maintained `mfaEnabled` enrollment claim AND Firebase's `firebase.sign_in_second_factor` claim proving that the current sign-in completed a second factor. This matches `functions/src/auth/require-mfa.ts`; an enrollment-only claim is insufficient.
2. User-profile creation is restricted to the client profile fields emitted by `saveUserProfile`, requires `uid` to match the document ID, applies bounded field validation, and rejects arbitrary extra keys.
3. Ordinary owner profile updates are restricted to the supported profile fields and the two server-timestamp throttle fields. Protected/admin/server-managed paths remain separate.
4. The display `verified` flag can only be true when the Auth token carries an email-verified or phone-number claim.
5. Vendor-review creation is restricted to the actual client payload, bounded reviewer metadata, and a non-future timestamp.
6. Verified-transaction creation is restricted to its exact schema and server timestamp, preventing arbitrary metadata injection.
7. Regression tests cover enrollment-only admin tokens, user-profile UID/field injection, and forged verified badges.

## Firebase Storage

`storage.rules` remains deny-all. This is correct for the current architecture because the app uploads media to Cloudinary and must not expose an unused Firebase Storage bucket as a second upload surface. Do not loosen these rules unless Firebase Storage is deliberately reintroduced with path ownership, size, MIME, and content constraints.

## Important residual risks (not solved by Firestore rules)

- Spark-mode Cloudinary uploads still use unsigned upload presets. Anyone who discovers a preset can call Cloudinary outside the app. Client-side checks and Firestore rules do not secure that endpoint. Restrict presets in Cloudinary Console (formats, max size, folder policy, no client public_id), monitor usage, and migrate to signed uploads through a deployed callable before production-scale launch.
- Client-created product listings are approved immediately in Spark mode; Firestore rules cannot reproduce server-side moderation, duplicate detection, fraud scoring, and robust rate limiting. This is a deliberate availability/security trade-off and should be replaced with server-side create/moderation functions on Blaze.
- Firestore rules cannot verify ownership of Cloudinary assets from the URL alone. The verification-image and payment-proof URL host checks are not proof that the uploader owns the asset.
- Any privileged admin account must complete an MFA sign-in. Password-only admin sessions will now be denied by Firestore, as intended. The current Spark login path may not complete the admin MFA challenge; test the actual admin login flow before deployment.

## Required validation before deployment

1. Run `npm run test:rules` against the Firestore Emulator.
2. Run `npm run typecheck`, `npm run lint`, `npm run test:guards`, `npx vitest run`, and `npm run build`.
3. Confirm real admin MFA sign-in produces `firebase.sign_in_second_factor` in the ID token and that password-only admin sessions are denied.
4. Deploy only after staging tests pass: `firebase deploy --only firestore:rules,firestore:indexes`.
5. Keep Storage deny-all unless a separate approved Storage design is introduced.
