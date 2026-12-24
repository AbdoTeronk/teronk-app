# Deploying on the Spark (free) plan

`firebase.json` rewrites `/products/{id}`, `/privacy`, `/terms`, `/stripe-webhook`
to Cloud Functions that are NOT deployed on Spark (see FREE_TIER_MODE.md), so
deploying it as-is would break shared product links and the privacy/terms URLs.

`firebase.spark.json` is the same config (same headers/CSP) minus those
function rewrites. The SPA already handles those routes client-side.

    npm ci && npm run build
    firebase deploy --config firebase.spark.json --only hosting,firestore:rules,firestore:indexes

After upgrading to Blaze and deploying functions, switch back to `firebase.json`.


## Pre-deploy checks (required)

1. Confirm `firebase use` reports `teronkabdo-org` before deploying.
2. Confirm the Cloudinary unsigned preset is constrained in the Cloudinary Dashboard; repository-side validation is not a security boundary.
3. Confirm App Check is registered for the exact production web app and enforcement metrics show valid traffic before enforcing it.
4. reCAPTCHA server assessment is unavailable on Spark. The default `VITE_ALLOW_UNVERIFIED_RECAPTCHA=false` blocks email/password login and signup when the assessment Function is absent. Set it to `true` only if you explicitly accept operating without server-side bot verification; this is a security downgrade, not a fix.
5. This project uploads media through Cloudinary, not Firebase Storage. Do not deploy `storage.rules` unless a Firebase Storage bucket is actively used and the project plan supports it.
6. Do not claim server-side reCAPTCHA assessment, admin Custom Claims/MFA synchronization, push delivery, account deletion/export, or payment webhooks are operational on Spark unless the corresponding trusted backend is deployed and tested.
7. Run the deploy first against a staging Firebase project and verify `/`, `/privacy`, `/terms`, `/sitemap.xml`, `/robots.txt`, and a direct `/products/{id}` refresh.
