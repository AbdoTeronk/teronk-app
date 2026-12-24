# Teronk V57 — Pre-Deployment Checklist

⚠️ **Read this end-to-end before shipping to production.**

## Security (🔴 Critical)
- [ ] **Firestore rules deployed** — run: `firebase deploy --only firestore:rules`
  - Verify: `db.collection('products').doc(...).update()` fails for non-owners (permission denied)
  - Verify: Promotion (`isFeatured`/`isPromoted`) only works for admin role
- [ ] **Firebase App Check enabled** (Firebase Console → Project settings → App Check)
  - Protects against bot abuse on Cloudinary uploads and Firestore writes
  - Add an app and get provider keys (reCAPTCHA Enterprise recommended for web)
- [ ] **.env secrets injected at build time, not committed to git**
  - Remove Firebase API keys from `.env` before pushing to GitHub
  - Use CI/CD secrets (GitHub Secrets, GitLab Variables, etc.) or environment variables from your hosting
  - Run: `git rm --cached .env` (if accidentally added) then update `.gitignore`
- [ ] **CORS properly configured** if you add a backend API later
  - Test that Firestore/Cloudinary requests work from your domain, fail from others
- [ ] **API key restrictions set in Google Cloud Console**
  - Firebase API key: Restrict to Web applications only
  - Cloudinary: Use limited-scope upload presets (no unsigned uploads)
- [ ] **Email verification enabled in Firebase Auth**
  - Firebase Console → Authentication → Providers → Email/Password → Email verification
  - Mark as "Required" so unverified users can't immediately post listings

## Performance
- [ ] **Analytics running** (Google Analytics 4 or similar)
  - Add `VITE_GA_MEASUREMENT_ID` in production `.env`
  - Monitor: page load times, listing load times, upload success rates
- [ ] **Firestore backups enabled**
  - Console → Firestore → Backups → Schedule daily backups
  - Critical if you go viral and data becomes valuable
- [ ] **CDN cache headers set** (if using Netlify/Vercel)
  - Cache static assets (JS, CSS, images) for 1 month
  - Revalidate HTML on every deploy (no cache)
  - Add `Cache-Control: public, max-age=2592000` headers to built assets

## Functionality
- [ ] **Ownership check working** — seller can only see/edit/delete own listings
  - Test: Create product as user A, try to delete as user B → should fail
- [ ] **Role check working** — only admin can flip promotion flags
  - Test: Create product as regular user, promote = fails (permission denied)
  - Test: As admin, promote = succeeds
- [ ] **Payment number updates in real-time**
  - Admin updates Vodafone number in Settings Panel
  - Within 5 seconds, other open tabs show new number
  - Test across 2+ browser tabs or devices
- [ ] **Firestore queries paginate** (limit 30 products per load)
  - Don't load 10,000 products on page load
  - Implement "Load more" or infinite scroll if needed
- [ ] **Image uploads compress before send**
  - Test: Upload 5MB JPG → gets compressed to ~200KB WebP
  - Check Network tab in DevTools
- [ ] **Error messages shown to user**
  - Delete product when offline → "Could not delete — try again" (not silent fail)
  - Promote product without permission → "Promotion needs admin approval" (not generic error)

## UI/UX
- [ ] **RTL/LTR toggle works**
  - Switch language in settings → document direction changes immediately
  - No text stuck on wrong side
- [ ] **Mobile responsive tested**
  - iPad (768px), iPhone 14 (390px), desktop (1920px)
  - No horizontal scrolling on mobile
  - Tap targets ≥ 44px
- [ ] **Dark mode (future feature) — CSS tokens ready**
  - Semantic token colors defined: `@theme` block exists in `index.css`
  - Easy to add `[data-theme="dark"]` or `.dark` class later

## Operational
- [ ] **Monitoring set up**
  - Sentry (or similar) for error tracking
  - Set API key in `.env.production`
- [ ] **Uptime monitoring**
  - pingdom.com or similar checks /index.html every 5 min
  - Alert on failures
- [ ] **Database quotas reviewed**
  - Firestore free tier: 50k reads/day (probably fine for launch)
  - Expect ~2-3 reads per user session
  - If you hit limits, upgrade to pay-as-you-go
- [ ] **Cloudinary account ready for production**
  - Upload preset set to: max 10MB, JPEG/PNG/WebP only
  - Transformation: auto-compress, crop to 16:9
- [ ] **Analytics goals defined**
  - KPI: new products listed/day
  - KPI: package subscriptions sold
  - KPI: user retention (return in 30 days)

## Deployment
- [ ] **Build locally verified**
  - Run: `npm run build` → no errors
  - Run: `npm run preview` → app loads correctly
- [ ] **Staging environment tested**
  - Deploy to staging URL (e.g., staging.teronk.com)
  - Full user flow tested: signup → add product → promote → chat
- [ ] **Custom domain DNS updated**
  - If using Netlify/Vercel: add CNAME record
  - Wait 24h for propagation, test in incognito window
- [ ] **HTTPS enforced** (all platforms default to this now, but verify)
- [ ] **robots.txt accessible**
  - curl https://teronk.com/robots.txt
  - Should return 200 OK
- [ ] **manifest.json accessible**
  - curl https://teronk.com/manifest.json
  - Should return JSON with app metadata (testing PWA install)
- [ ] **Service Worker ready (future feature)**
  - Not included in V54 — add before offline support launches
  - Will cache assets and allow some functionality without internet

## Post-Launch
- [ ] **Monitor Firestore costs** (Firebase Console → Billing)
  - First week may have spikes due to cold starts
  - Adjust indexes if queries slow down
- [ ] **Firestore compound indexes auto-created**
  - First time you run a query with multiple `where` + `orderBy` clauses,
    Firestore prompts you to create an index. Do it immediately.
- [ ] **Monitor user feedback**
  - Chat errors, payment issues, listing visibility problems
  - Prioritize bugs that block revenue

## Regulatory (if applicable outside Egypt/UAE)
- [ ] **Privacy policy page** (add to footer or separate route)
  - Required by GDPR (EU), CCPA (US), etc.
  - Link to `/privacy` or inline modal
- [ ] **Terms of service page**
  - User obligations, seller verification, dispute resolution
- [ ] **Cookie consent banner**
  - Show on first visit if GA/analytics enabled
  - Allow users to opt out

---

## V70.2 R9 — إصلاحات جولة مراجعة المالك (بنود المالك يدويًا)
- [ ] **تشغيل سكربت الـ backfill مرة واحدة** على أي بيانات قائمة (حتى بيانات التطوير):
  - `cd functions && GOOGLE_APPLICATION_CREDENTIALS=/path/sa.json node scripts/backfill-product-visibility.mjs --dry-run` ثم بدون `--dry-run`
  - السبب: استعلام الفيد العام الآن يتطلب `moderationStatus=='approved'` و`hidden==false`، وفلتر المساواة لا يشمل المستندات الناقصة الحقول
  - `VITE_APP_URL` جديد في `.env` (أصل الإنتاج للـ canonical/og:url) و`SITE_URL` في `functions/.env` لدوال الـ SEO — غيّرهما لو الدومين مختلف
- [ ] **قرار منتج صريح: رقم هاتف البائع على مستند المنتج** — القرار المعتمد: البقاء (التواصل الهاتفي هو جوهر تجربة السوق الزراعي). المخاطر موثقة: أي scraper يستطيع سحب الأرقام من المنتجات المعتمدة العامة. البديل (نقل الرقم لمستند منفصل للمسجلين فقط) متاح لو تغيّر القرار. التخفيف المطبق: حذف الحساب يمحو الرقم من كل المنتجات (بما فيها المباعة)
- [ ] **CSP report-uri أُزيلت** (كانت تشير لـ endpoint جاهز بدون مفتاح مشروع — تقارير ميتة). لو أردت تقارير خرق CSP: أعد إضافتها بمفتاح Sentry الحقيقي بعد إنشاء المشروع، في `firebase.json` و`firebase.spark.json` معًا
- [ ] **CSP connect-src مُضيَّق** إلى `https://europe-west1-teronkabdo-org.cloudfunctions.net` — لو غيّرت الـ project id أو الـ region حدّثه في الملفين، ولا تنشر staging بنفس الملف
- [ ] **نشر Spark يستخدم `firebase.spark.json`**: `firebase deploy --only hosting --config firebase.spark.json` (بدون functions أصلاً). أيقونات الخريطة أصبحت محلية (بدل unpkg.com) — أُزيلت من img-src
- [ ] **App Check Enforcement من الـ Console** (Firestore + Identity Toolkit) بعد التأكد من صحة الـ tokens — البنود السابقة ما زالت قائمة
- [ ] **Cloudinary preset الموقّع مسبقًا**: قيود الفعلي (مجلد/صيغ/حجم/إشراف) من لوحة Cloudinary أو `npm run cloudinary:disable-unsigned-presets`

## Notes
- **This checklist assumes deployment to Netlify, Vercel, or Firebase Hosting.**
- **If self-hosting, add: reverse proxy config, SSL cert, auto-restart on crash.**
- **Admin role currently in Firestore doc only; for true security at scale, migrate to Firebase custom claims + Cloud Functions.**
- **Price nullable; render "تواصل للسعر / Contact for price" when null — tested ✅**
- **ownerId on every product now ✅ — ownership check enforced in Firestore rules**
- **Error Boundary in place ✅ — app won't go blank on JS errors**

---

## ✅ v8 — New features checklist

### 🔒 Firebase App Check (reCAPTCHA Enterprise)
- [ ] Go to Google Cloud Console → Security → reCAPTCHA Enterprise (console.cloud.google.com/security/recaptcha) → create a new **Enterprise Web key**
  - Allowed domains: `localhost` (dev) + your production domain
- [ ] Copy the **Site Key** → paste into `VITE_RECAPTCHA_SITE_KEY` in `.env` and production secrets
- [ ] Firebase Console → **App Check** → Register your web app → choose reCAPTCHA Enterprise → paste Site Key
- [ ] (Optional) Enable App Check enforcement for Firestore and Auth in the Firebase Console
  - ⚠️ Do NOT enforce before you have verified the site key works — you could lock yourself out
- [ ] For local dev: open browser console BEFORE page load, run `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true`,
      copy the printed token → Firebase Console → App Check → Debug tokens → Add

### ☁️ Cloudinary — signed uploads only
- [ ] Do NOT configure or ship unsigned upload presets. The client intentionally has no unsigned fallback.
- [ ] Cloudinary server credentials must be configured as Firebase Functions secrets: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` (use the exact secret names declared in `functions/src/shared/secrets.ts`).
- [ ] Deploy `createCloudinaryUploadSignature` only from a trusted server runtime with App Check enforcement. Firebase Spark cannot deploy Cloud Functions; uploads therefore remain disabled on Spark rather than falling back to an abusable unsigned preset.
- [ ] Verify per-user folder scoping, image/video size and format limits, upload rate limiting, and sensitive-document moderation in staging.
- [ ] Run `npm run test:guards` and the Cloudinary integration tests before release.
- [ ] Convert or disable every legacy unsigned preset in the Cloudinary dashboard; source-code removal does not change dashboard state.

### 🏪 Vendor Verification
- [ ] Deploy updated `firestore.rules` (`firebase deploy --only firestore:rules`)
- [ ] Create Firestore composite indexes:
  - `vendor_verifications`: `status ASC, submittedAt ASC`
  - `vendor_reviews`: `vendorId ASC, createdAt DESC`
  - Run: `firebase deploy --only firestore:indexes` (add `firestore.indexes.json` if needed)
- [ ] Add `VendorVerificationPanel` to `ProfileView` (see integration notes in component file)
- [ ] Admins approve/reject from Firebase Console → Firestore → `vendor_verifications` collection
      (until an admin dashboard is built)

### ⭐ Vendor Reviews
- [ ] `vendor_reviews` Firestore rules are deployed (see above)
- [ ] Import `VendorRatingModal` in `ProductDetailsView` and wire to the seller name/rating row
- [ ] The denormalized `vendorRating` and `vendorReviewsCount` fields on `users/{uid}` are updated
      automatically after each review submission via `_refreshVendorRating()`

### 🔑 Required Firestore indexes (`firestore.indexes.json`)
```json
{
  "indexes": [
    {
      "collectionGroup": "vendor_reviews",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "vendorId", "order": "ASCENDING" },
        { "fieldPath": "createdAt", "order": "DESCENDING" }
      ]
    },
    {
      "collectionGroup": "vendor_verifications",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "status", "order": "ASCENDING" },
        { "fieldPath": "submittedAt", "order": "ASCENDING" }
      ]
    },
    {
      "collectionGroup": "vendor_reviews",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "vendorId", "order": "ASCENDING" }
      ]
    }
  ],
  "fieldOverrides": []
}
```

## V19 production gate
- [ ] Deploy callable functions to `europe-west1` and verify frontend uses the same region.
- [ ] Configure Cloudinary signed-upload constraints (allowed formats, max sizes, resource types, folders).
- [ ] Enable Firebase App Check enforcement after monitoring metrics.
- [ ] Verify `admin_audit_logs`, `payment_transaction_locks`, `global_quotas`, and `product_views` are client-inaccessible.
- [ ] Verify verification/report moderation can only be performed through callable functions.
- [ ] Verify PWA installation uses the browser's real install prompt; no simulated installation state.
- [ ] Verify `/products/{id}` returns the SPA and canonical metadata is generated.
- [ ] Verify `/sitemap.xml` is a sitemap index and product sitemap parts resolve.
- [ ] Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:rules` in a network-enabled CI environment.
- [ ] Run Functions TypeScript build and deploy from CI.
- [ ] Run E2E/security/load tests before public launch.

## V70.2 R10 — ordered release steps (Spark now, Blaze later)
Do these IN ORDER; the order matters (a rules deploy before the backfill hides legacy listings).
1. [ ] `npm run test:rules` on a machine that can download the Firestore emulator — all suites incl. `r9-*` and `r10-deleted-owner-hide-and-cg-comments` (the R10 rules suite was written without being executed).
2. [ ] `cd functions && GOOGLE_APPLICATION_CREDENTIALS=/path/sa.json node scripts/backfill-product-visibility.mjs --dry-run` → review → run again without `--dry-run`.
3. [ ] `firebase deploy --only firestore:indexes` and WAIT until the new indexes finish building (feed composite index + COLLECTION_GROUP overrides for `answers.authorId`, `comments.uid`, `reviews.reviewerId`).
4. [ ] `firebase deploy --only firestore:rules`.
5. [ ] Hosting deploy using `firebase.spark.json` while on Spark.
6. [ ] Set `VITE_APP_URL` (client build env) and, on Blaze, `SITE_URL` (functions/.env). `index.html`, `robots.txt` and the static `sitemap.xml` still hard-code `https://teronk.com` — edit them if the domain changes. The CSP `connect-src` hard-codes the Functions host `europe-west1-teronkabdo-org.cloudfunctions.net`.
7. [ ] Privacy policy / terms: state that (a) the seller phone number is shown publicly on listings, and (b) on the free-tier deployment a deleted account's past comments and product reviews keep the author's display name and avatar (they cannot be erased client-side); on Blaze they are anonymized.
8. [ ] After deploying: delete a throw-away account that has a visible listing and confirm the listing disappears from the feed, the product page, and `/sitemap.xml` (Blaze).

### Moving to Blaze later
- [ ] `FREE_TIER_MODE=false`, deploy functions, `cloudinary:disable-unsigned-presets`, `grant-function-invoker.sh`, enable App Check enforcement, mint admin claims (`role` + `mfaEnabled`), re-run the full suite on staging.

## V70.2 R11 — additions
- [ ] **Admin on Spark:** admin claims are minted by Cloud Functions that Spark cannot run. Use `functions/scripts/set-admin-claim.mjs` (`--dry-run` first). It refuses any account with no enrolled second factor — there is NO bypass (the old `--i-accept-admin-without-mfa` flag was removed; enroll MFA first, which needs Identity Platform). The user must sign out/in afterwards.
- [ ] **Privacy policy:** the text now follows `FREE_TIER_MODE` / `FREE_TIER_UNAVAILABLE.exportMyData` (Arabic + English). Have it reviewed by a lawyer, make sure `contactEmail` in the live `legal_config` doc is a mailbox you actually monitor (it is the address users are told to write to for export/erasure requests), and bump `privacyPolicyVersion` there.
- [ ] **Blaze deletion flow:** run `deleteMyAccount` on staging against an account with >450 products and >450 notifications, then kill the function mid-run (or force a failure) and confirm: the Auth user still exists, a second call completes the erasure (resume mode), and only then is the Auth user removed.
- [ ] Content-creating callables now reject accounts mid-deletion (`permission-denied`) — included in the same staging test.

## V70.2 R12 — additions
- [ ] **Admin claims:** `set-admin-claim.mjs` has NO MFA bypass any more and only writes `mfaEnabled` when a real second factor is enrolled. Any admin minted with the old flag must be re-minted (`--revoke`, enroll MFA, grant again) — run `npm run audit:admin-mfa`.
- [ ] **Blaze deletion:** staging test with (a) a normal user with NO MFA (must succeed after a fresh login), (b) a user WITH MFA (must require an MFA sign-in), (c) forced failure of the audit write (Auth user must still exist, retry succeeds) and of the post-delete update (call still returns success).
- [ ] **Blaze export:** staging test with an account >1000 docs incl. comments/reviews on other users' products; deploy `firestore.indexes.json` first (comments.uid / reviews.reviewerId / answers.authorId COLLECTION_GROUP overrides).
- [ ] **Legal identity:** run `scripts/seed-legal-config.ts` with real `LEGAL_CONTACT_EMAIL` (monitored mailbox), `LEGAL_REGISTERED_COMPANY`, `LEGAL_TAX_ID`; have counsel confirm governing law / jurisdiction / address; bump `privacyPolicyVersion` (policy text changed: Spark Q&A disclosure).
- [ ] **reCAPTCHA on Spark:** decide `VITE_ALLOW_UNVERIFIED_RECAPTCHA` consciously (see comment in the env templates). `false` on Spark = login/signup blocked; `true` = no server-side bot protection.
- [ ] **Cloudinary (cannot be proven from the repo):** in the Cloudinary console confirm every unsigned preset has a max file size, allowed formats, a fixed folder, and `overwrite=false`/`unique_filename=true` — or disable them (`npm run cloudinary:disable-unsigned-presets`) and move to signed uploads.
- [ ] **App Check (cannot be proven from the repo):** Firebase Console → App Check → confirm *Enforcement* is ON for Firestore, Storage and Cloud Functions (and Auth where available) for the production project.
- [ ] Service Worker cache version now follows `src/lib/version.ts` automatically (bump it each release so stale caches purge).
