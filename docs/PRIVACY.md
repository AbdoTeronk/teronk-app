# Privacy

> Privacy compliance for the Teronk Firebase marketplace, current as of
> V21. Covers GDPR Articles 17 + 20, retention windows, cookie consent,
> data processors, user rights, and contact information. References the
> user-facing `PrivacyPolicyView` component (`src/components/PrivacyPolicyView.tsx`).

## Privacy principles

Teronk collects the minimum data needed to operate an agricultural
marketplace:

- **Account data:** email, display name, phone number, profile photo.
  Used for authentication + buyer-seller contact.
- **Listing data:** product title, description, images, video, price,
  location, contact phone. Publicly visible in the marketplace.
- **Verification data:** national-ID image + selfie, for vendors who
  opt into verification. Sensitive PII; never publicly visible.
- **Usage data:** Firebase Analytics events (only after cookie consent),
  Firestore audit logs (admin actions), AI Gateway usage logs (per-call
  cost + redacted prompt).
- **Device data:** FCM push-notification tokens, platform (web/iOS/
  Android), last-seen timestamp.

We do NOT collect:
- Precise location (only city/region, user-entered).
- Browsing history outside the app.
- Contact list / address book.
- Biometric data (other than the vendor-verification selfie, which is
  used only for ID matching and deleted after 90 days).

## GDPR compliance

### Article 17 — Right to erasure ("right to be forgotten")

Implemented by the `deleteMyAccount` callable
(`functions/src/index.ts:3520-3748`).

- **Trigger:** the user opens Profile → "Delete account", types "DELETE"
  in the confirmation field, and clicks submit. The client calls
  `deleteMyAccount` with `{ confirm: 'DELETE' }` (Zod:
  `DeleteMyAccountSchema`).
- **What it does:**
  1. Anonymizes the user's profile: sets `displayName: null`,
     `phone: null`, `photoURL: null`, `vendorVerified: false`,
     `mfaEnrolledAt: null`, `role: null`, `adminRole: null`,
     `vendorBusinessName: null`, `vendorLocation: null`,
     `deletedAt: <server timestamp>`.
  2. Disables the Firebase Auth user (the user can no longer sign in;
     their uid stays in the system so reviews/comments keep their
     author reference but display "Deleted user").
  3. Hides the user's products (sets `hidden: true` on each — the
     products stay in the database for the audit trail but are no
     longer visible in the marketplace).
  4. Anonymizes the user's comments + reviews (sets `name: "Deleted
     user"`, `avatar: null`).
- **What it does NOT do:**
  - Does NOT delete the user's products, comments, reviews, verified
    transactions, or audit log entries. These are kept for fraud
    investigation + regulatory compliance (financial transaction
    records are retained for 7 years).
  - Does NOT delete the user's Cloudinary assets (product images).
    These are owned by the products, which are hidden (not deleted);
    the assets are reaped by `cleanupOrphanAssets` only after the
    product is hard-deleted.
- **Rate limit:** 3/day per user (idempotent — re-runs skip already-
  anonymized fields; 3 retries cover a transient Auth failure).
- **firestore.rules support:** `isSelfDelete()` (firestore.rules:295-311)
  permits a user to anonymize their OWN profile by setting exactly the
  anonymization fields. The Admin SDK bypasses rules anyway; the rule
  is defense-in-depth for a future client-side path.
- **User-facing UI:** `src/components/ProfileView.tsx` renders the
  "Delete account" button + the "DELETE" confirmation input.

### Article 20 — Right to data portability

Implemented by the `exportMyData` callable
(`functions/src/index.ts:3375-3519`).

- **Trigger:** the user opens Profile → "Export my data", clicks
  "Export". The client calls `exportMyData` with `{}` (Zod:
  `ExportMyDataSchema`).
- **What it does:**
  1. Queries every collection that contains user-authored data:
     `users/{uid}`, `products.where('ownerId','==',uid)`,
     `comments.where('uid','==',uid)`, `reviews.where('reviewerId','==',uid)`,
     `vendor_reviews.where('reviewerId','==',uid)`,
     `vendor_verifications.where('userId','==',uid)`,
     `promotion_requests.where('uid','==',uid)`,
     `reports.where('reporterId','==',uid)`,
     `notifications.where('uid','==',uid)`,
     `verified_transactions.where('buyerId','==',uid)`.
  2. Assembles a single JSON document with all the data.
  3. Uploads the JSON to a Cloud Storage bucket with a 1-hour signed
     URL.
  4. Returns `{ url }`. The client opens the URL in a new tab; the
     browser downloads the JSON.
- **Format:** JSON (machine-readable, structured). A future enhancement
  could also offer CSV for spreadsheet import.
- **Rate limit:** 1/day per user (each export is a full Firestore scan;
  the user has no legitimate reason to pull their full dataset more
  than once a day).
- **User-facing UI:** `src/components/ProfileView.tsx` renders the
  "Export my data" button. The download starts automatically once the
  URL is returned.

### Article 7(2) — Consent withdrawal

Cookie consent is withdrawable at any time. The user opens the cookie
banner (via the "Manage cookies" link in the footer) + unchecks
"Analytics" + saves. The consent record is updated in localStorage;
all subsequent Firebase Analytics events are blocked.

- **Implementation:** `src/lib/cookie-consent.ts`
  (`getCookieConsent` / `setCookieConsent` / `hasAnalyticsConsent`).
- **Schema validation:** every read of the consent record re-validates
  the schema. A corrupt or hand-edited record fails CLOSED (returns
  `null` → banner re-prompts → analytics stays off).
- **User-facing UI:** `src/components/CookieConsent.tsx` renders the
  banner + the management modal.

## Retention windows

| Data type | Retention | Mechanism |
|---|---|---|
| User profile | Indefinite (until self-delete or admin ban) | `deleteMyAccount` anonymizes; admin `ban_user` flips `deletedAt`. |
| Product listings | Indefinite (until owner deletes or admin hard-deletes) | Owner can delete via the UI; admin via `delete_product`. |
| Comments | Indefinite (with the parent product) | Deleted when the parent product is hard-deleted (cascade). |
| Reviews (product + vendor) | Indefinite | Deleted by admin via `hide_product_review` / `delete_vendor_review` (soft-hide, audit-trail preserved). |
| **Vendor verifications (national-ID images)** | **90 days after `reviewedAt`** | `purgeExpiredSensitiveDocs` scheduled function (every 24h) deletes the Firestore doc + the Cloudinary asset. |
| **Promotion payment receipts** | **180 days after `createdAt`** | `purgeExpiredSensitiveDocs` redacts `transactionId` + `receiptUrl` (sets `sensitiveRedacted: true`); the doc itself is kept for the audit trail. |
| **Verified transactions** | **7 years** | Financial transaction record (regulatory + fraud investigation). |
| Admin audit logs | 7 years | Regulatory + investigation trail. |
| Notifications | 90 days | Future auto-delete sweep (today they accumulate). |
| AI usage logs | 90 days | Cost-analytics window. |
| Cloudinary assets (orphaned) | Deleted by `cleanupOrphanAssets` once `status == 'orphaned'` (max 6 hours after the linked doc was deleted). |
| Device push tokens | Indefinite (future: pruned after 90 days of inactivity) | Today they accumulate. |
| Firebase Auth user records | Indefinite (until `deleteMyAccount` disables them) | Disabled, not deleted — keeps the uid reference for reviews/comments. |

The retention windows are enforced by the `purgeExpiredSensitiveDocs`
scheduled function (every 24 hours). The function:

1. Queries `vendor_verifications` for docs with `reviewedAt` older than
   90 days. For each: deletes the Cloudinary asset (via the
   `deleteCloudinaryAsset` helper) + deletes the Firestore doc.
2. Queries `promotion_requests` for docs with `createdAt` older than
   180 days AND `sensitiveRedacted != true`. For each: redacts the
   `transactionId` (sets to `'[REDACTED]'`) + `receiptUrl` (sets to
   `null`) + sets `sensitiveRedacted: true`. The doc itself is kept
   (the audit trail needs the request metadata).

The function writes an `admin_audit_logs` entry summarizing the purge
(count of docs processed + asset IDs deleted).

## Data processors

Teronk uses three third-party data processors. Each is covered by a
Data Processing Agreement (DPA) on file with the legal team.

### Firebase (Google)

- **Services used:** Auth, Firestore, Storage, Cloud Functions, Hosting,
  App Check, Remote Config, Analytics (only after cookie consent).
- **Data processed:** all user data (Firebase is the primary data store).
- **Region:** `europe-west1` (Firestore + Functions + Hosting).
- **DPA:** Google Cloud Platform Data Processing Agreement (standard
  Google offer).
- **Sub-processors:** Google's sub-processor list is published at
  https://cloud.google.com/terms/subprocessors.

### Cloudinary

- **Services used:** image + video hosting, transformation, manual
  moderation.
- **Data processed:** product images, verification ID images, promotion
  payment receipts.
- **Region:** primary bucket in Europe; replicated globally via CDN.
- **DPA:** Cloudinary's DPA (https://cloudinary.com/documentation/dpa).
- **Retention:** assets are deleted by `cleanupOrphanAssets` (orphaned)
  + `purgeExpiredSensitiveDocs` (expired verifications). The
  Cloudinary account itself has a 30-day recycle bin (deleted assets
  can be restored within 30 days — useful for accidental deletes).

### Sentry (Functional Software, Inc.)

- **Services used:** error tracking + performance monitoring.
- **Data processed:** error stack traces, breadcrumbs, release
  metadata. PII is stripped before send (via `beforeSend` in
  `src/main.tsx` + `functions/src/index.ts`).
- **Region:** Sentry's EU data center (configured in the Sentry org
  settings).
- **DPA:** Sentry's DPA (https://sentry.io/legal/dpa/).
- **Retention:** 90 days (Sentry's default; configurable per project).

## User rights

Users have the following rights under GDPR / Egyptian PDPL / CCPA. The
"Action" column shows how to exercise each right in Teronk.

| Right | Action |
|---|---|
| Access (Art. 15) | Profile → "Export my data" (calls `exportMyData`). |
| Rectification (Art. 16) | Profile → "Edit profile" (inline edit of displayName, phone, photoURL). |
| Erasure (Art. 17) | Profile → "Delete account" → type "DELETE" → submit (calls `deleteMyAccount`). |
| Portability (Art. 20) | Profile → "Export my data" (same as Access; JSON format). |
| Object (Art. 21) | Profile → "Delete account" (the only way to stop processing; we don't have a partial-object mechanism today). |
| Withdraw consent (Art. 7(3)) | Cookie banner → "Manage cookies" → uncheck Analytics → save. |
| Restriction (Art. 18) | Not implemented today — contact the DPO (below) for a manual restriction. |
| Automated decision-making (Art. 22) | The moderation pipeline + risk-score pipeline are NOT solely automated — a human moderator reviews every flagged product. The risk score is informational (it routes to manual review, never to an automatic rejection). |

## Cookie consent

### Categories

- **Necessary (always on):** Firebase Auth session cookie, Firestore
  SDK connection. Required for the app to function; exempt from
  consent under GDPR Art. 7(2).
- **Analytics (opt-in):** Firebase Analytics (GA4). Tracks page views,
  feature usage, performance metrics. Used for product improvement.
- **Marketing (opt-in, future):** Reserved for future ad pixels. None
  set today; the gate exists so a future integration can't fire
  without re-prompting.

### Implementation

- **Banner:** `src/components/CookieConsent.tsx` shows on first visit.
  The user picks "Accept all" or "Essential only". The choice is
  persisted to `localStorage.teronk_cookie_consent` with a timestamp.
- **Schema validation:** every read of the consent record re-validates
  the schema (`src/lib/cookie-consent.ts:getCookieConsent`). A corrupt
  or hand-edited record fails CLOSED (returns `null` → banner re-prompts
  → analytics stays off).
- **Analytics gate:** `hasAnalyticsConsent()` is checked before any
  Firebase Analytics event is sent. The check is per-event, not per-
  session — a user who withdraws consent mid-session stops the NEXT
  event from firing (in-flight events are not retroactively blocked).
- **Unit-tested:** `tests/unit/cookie-consent.test.ts` (V21 Phase 8)
  covers 17 cases including corrupt input, missing fields, and
  mid-session withdrawal.

## Children's data

Teronk is not directed at children under 16. The Firebase Auth sign-up
flow requires an email + password; users under 16 cannot meaningfully
consent to the terms of service. We do not knowingly collect data from
children under 16. If you believe a child under 16 has provided us with
personal data, contact the DPO (below) and we will delete it.

## International data transfers

- **Firestore + Cloud Functions:** data is stored in `europe-west1`
  (Belgium). Access from outside the EU is via Firebase's global CDN
  (read-only, no PII in the CDN cache).
- **Cloudinary:** primary bucket in Europe; replicated globally via CDN.
  The CDN serves image bytes (not the Firestore metadata); a CDN node
  in a non-EU region serving an image is not a "transfer" of personal
  data under GDPR (images are not personal data unless they contain
  identifying information, which is why vendor-verification images are
  access-controlled at the Firestore layer, not the Cloudinary layer).
- **Sentry:** EU data center. Error events are processed in the EU;
  no transfer to non-EU regions.

## Security measures

See `docs/SECURITY.md` for the full security model. The privacy-
relevant highlights:

- **MFA enforced for every admin role.** A stolen admin password is not
  enough to read user PII; the attacker also needs the admin's second
  factor.
- **Firestore rules** restrict reads of `users/{uid}`,
  `users/{uid}/devices/*`, `vendor_verifications/*`,
  `promotion_requests/*` to owner-or-admin-with-MFA. A non-admin user
  can only read their own data + public marketplace data.
- **Audit logs** record every admin action with before/after snapshots
  (PII-stripped). Super_admin-only read.
- **PII redaction** in Sentry (client + server) strips uid, email,
  phone, displayName from error events before send.
- **AI Gateway** redacts PII from prompts before sending to Gemini.
  The redacted prompt is logged to `ai_usage` for abuse debugging; the
  unredacted prompt is never persisted.

## Contact

- **Privacy inquiries / data-subject requests:** the `contactEmail` stored
  in the live `config/legal` document (shown on `/privacy`). It MUST be a
  real mailbox that is monitored — requests are answered within 30 days
  (GDPR Art. 12(3)). Set it with `scripts/seed-legal-config.ts`
  (`LEGAL_CONTACT_EMAIL`, required; placeholder domains are rejected).
- **Data Protection Officer (DPO):** name one in `config/legal` only if the
  business is legally required to appoint one; otherwise omit this line.

For the user-facing privacy policy, see the in-app Privacy Policy page
(`src/components/PrivacyPolicyView.tsx`, routed at `/privacy`). The
in-app policy mirrors this document but in plain language (no GDPR
article numbers) and translated into all four supported locales.
