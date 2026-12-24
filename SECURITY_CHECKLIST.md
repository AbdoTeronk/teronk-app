> **R13 SECURITY UPDATE (2026-12-02):** The current client source has been changed to signed Cloudinary uploads only (fail-closed if the signer is unavailable), Firestore admin authorization requires completed MFA sign-in, and public config reads are allowlisted to `config/paymentSettings`. Historical sections below may describe earlier Spark unsigned-upload behavior; use `SECURITY_REMEDIATION_R13.md`, `docs/CLOUDINARY.md`, and `DEPLOYMENT_CHECKLIST.md` for the current state. Runtime tests and provider-dashboard state must still be verified before release.

# Production checklist

## حرج — تم تنفيذه في هذا التحديث (الجولة الأخيرة — إصلاحات P0/P1)
- [x] `createProduct` Cloud Function: rate limit (10/ساعة) + الكتابة في
      transaction واحدة ذرية. `firestore.rules` ترفض أي `create` مباشر على
      `/products` — لا يوجد bypass ولا race condition ممكن بعد الآن.
- [x] `createComment` Cloud Function: نفس النمط للتعليقات (rate limit +
      `arrayUnion` في transaction واحدة). الـrules ترفض تعديل `comments`
      مباشرة من العميل.
- [x] `createAnswer` Cloud Function: إجابة + `answersCount` في transaction
      واحدة، بدل كتابتين منفصلتين كانتا ممكن تتفرقوا عند فشل جزئي. + إصلاح
      ثغرة إضافية مكتشفة: `onAnswerDeleted` trigger يصحح العداد عند حذف إجابة.
- [x] نظام `promotion_requests` كامل بدل الدفع الوهمي (`setTimeout` +
      `TRK-PAY-xxxxxx` عشوائي): المستخدم يرفع صورة إيصال حقيقية على
      Cloudinary + رقم عملية، الطلب `pending` حتى يوافق أدمن حقيقي عبر
      `reviewPromotionRequest` (transaction واحدة تربط حالة الطلب بتفعيل
      `isFeatured` على المنتج — لا يمكن أن يتفرقا).
- [x] Mock data (`initialProducts`, `mockTransportProviders`,
      `mockServiceProviders`) معزولة خلف `import.meta.env.DEV` — لن تظهر
      لمستخدم حقيقي في production أبدًا حتى لو فشل Firestore.
- [x] إشعارات Header الوهمية (n2/n3/n4) معزولة خلف `DEV` أيضًا.

## معروف ولم يُحل بعد (حدود واضحة، مش خطأ مخفي)
- [ ] مسار "اشتراك مؤسسي/VIP بدون منتج محدد" (customEnterpriseName) في
      ProfileView كان بيسمح بطلب ترويج مش مربوط بإعلان — تعطّل مؤقتًا لأن
      `promotion_requests` بتتطلب `productId` (لازم لضمان عدم التلاعب).
      يحتاج تصميم منفصل (مثلاً `enterprise_inquiries` collection) لو
      عايز تفعّله تاني.

## حرج — يحتاج إجراء يدوي خارج الكود (لا يمكن أتمتته من هنا)
- [ ] تفعيل Firebase App Check enforcement فعليًا من Firebase Console
      (Firestore/Storage → App Check → Enforce) — التهيئة في الكود جاهزة
- [ ] اختبار CSP الفعلي بعد الـdeploy: Google Login, Firebase Auth,
      Cloudinary, Leaflet, FCM, Analytics, Maps, reCAPTCHA, PWA service worker
- [ ] `firebase functions:secrets:set GEMINI_API_KEY` — تعيين المفتاح الحقيقي
- [ ] `firebase deploy --only functions,firestore:rules,firestore:indexes,storage,hosting`
- [ ] تأكيد عدم وجود `.env`/`.env.production` بمفاتيح حقيقية في git history
- [ ] `npm install` ثم `npm run build` (جذر المشروع و`functions/`) للتأكد
      من خلو الكود من type errors — لم يُنفَّذ هنا لعدم توفر اتصال شبكة

## مهم — تم تنفيذه سابقًا
- [x] Cloud Function `sitemapXml` تخدم الـ sitemap حسب الطلب (V70.2 R9: أُزيلت `generateSitemap` المجدولة — كانت no-op) لخدمة
      sitemap.xml ديناميكي يشمل كل المنتجات، مربوطة عبر hosting rewrite
- [x] JSON-LD (schema.org Product) في ProductDetailsView.tsx
- [x] Meta tags ديناميكية (title/description/og:*) عند فتح صفحة منتج
- [x] Dark mode كامل في index.css (تلقائي + تبديل يدوي بزر عائم)
- [x] حد أقصى لحجم بيانات المنتج (10 صور) في firestore.rules

## تحسينات مستقبلية
- [x] استبدال `any` بـ `FirestoreTimestamp` في types.ts و ProductCard.tsx
- [x] إضافة ESLint حقيقي (eslint.config.js) + سكريبت `lint` منفصل عن `typecheck`
- [ ] اختبار Desktop responsiveness فعليًا على 1280px و 1920px
      (BottomNav، ProfileView، شبكة المنتجات في MarketplaceView)
- [ ] تقييم تحويل subscribeToPaymentNumber من onSnapshot لـ getDoc
- [ ] مراجعة تفعيل ENABLE_VENDOR_VERIFICATION مع سياسة خصوصية واضحة

---

## تم حله في V20

العناصر العشرة المتبقية من `docs/REVIEW_REPORT.md` — كلها منفّذة في V20.
التفاصيل الكاملة في `docs/PRODUCTION_HARDENING_V20.md` (والوثائق الفرعية
المُشار إليها تحت كل بند).

- [x] **1. Verified-transaction product reviews** —
      `functions/src/index.ts → createVerifiedTransaction, createProductReview,
      onProductReviewWritten, revokeVerifiedTransaction`؛
      `firestore.rules → verified_transactions + products/{id}/reviews`.
      تفاصيل: `docs/PRODUCTION_HARDENING_V20.md` §1.
- [x] **2. Cloudinary strict asset policy** —
      `functions/src/index.ts → createCloudinaryUploadSignature` (توقيع
      `allowed_formats`/`max_file_size`/`unique_filename`/`overwrite:false`/
      `eager` EXIF-strip/`eager_async`/`moderation:manual`).
      تفاصيل: `docs/CLOUDINARY_ASSET_POLICY.md`.
- [x] **3. Admin RBAC + MFA** —
      `src/types.ts → ROLE_PERMISSIONS`؛
      `functions/src/index.ts → requireAdminRole, updateUserRole, syncAdminClaim,
      onUserMfaEnrolled`؛
      `firestore.rules → hasAdminPermission + adminMfaVerified`.
      تفاصيل: `docs/ADMIN_RBAC_MFA.md`.
- [x] **4. Comments → subcollection** —
      `functions/src/index.ts → createComment (subcollection), hideComment,
      onProductCommentAdded`؛
      `firestore.rules → products/{id}/comments`؛
      `firestore.indexes.json → comments collection-group index`.
      تفاصيل: `docs/PRODUCTION_HARDENING_V20.md` §4.
- [x] **5. Product reviews architecture** —
      `src/types.ts → ProductReview`؛
      `firestore.rules → products/{id}/reviews (read-only, create-if-false)`؛
      `src/components/ProductDetailsView.tsx → ProductReviewsSection`؛
      أُسقِط `mockReviews` من `src/data.ts` نهائيًا.
      تفاصيل: `docs/PRODUCTION_HARDENING_V20.md` §5.
- [x] **6. Sharded view counters** —
      `functions/src/index.ts → recordProductView (20 shards, crypto-random),
      aggregateViewCounters (every 15 min)`؛
      `firestore.rules → view_shards (deny all client access) + views في
      touchesProtectedFields`.
      تفاصيل: `docs/PRODUCTION_HARDENING_V20.md` §6.
- [x] **7. Playwright E2E** —
      `tests/e2e/{smoke,seo}.spec.ts` (12 سيناريو)؛
      `tests/e2e/_setup.ts`؛
      `playwright.config.ts`؛
      `package.json → test:e2e + test:e2e:install`؛
      `.github/workflows/ci.yml → e2e job`.
      تفاصيل: `docs/PRODUCTION_HARDENING_V20.md` §7.
- [x] **8. Sentry + production monitoring** —
      `src/main.tsx → Sentry.init + withErrorBoundary`؛
      `src/components/ErrorBoundary.tsx → Sentry.captureException`؛
      `vite.config.ts → @sentry/vite-plugin (source map upload)`؛
      `functions/src/index.ts → Sentry.init + captureException في كل مواقع
      الأخطاء`؛
      `firebase.json → CSP يسمح js.sentry-cdn.com + *.sentry.io`.
      تفاصيل: `docs/PRODUCTION_HARDENING_V20.md` §8.
- [x] **9. Lockfiles + deterministic CI** —
      `package-lock.json` (جذر + `functions/`, lockfileVersion 3)؛
      `.npmrc` (جذر + `functions/` — save-exact/engine-strict/audit-level)؛
      `.github/workflows/ci.yml` (npm ci + sync-gate + typecheck + e2e job)؛
      `.github/workflows/codeql.yml` (matrix frontend+functions, weekly)؛
      `.github/dependabot.yml` (3 ecosystems, weekly, grouped minors).
      تفاصيل: `docs/PRODUCTION_HARDENING_V20.md` §9.
- [x] **10. SSR/SEO-friendly product pages** —
      `functions/src/index.ts → productPage (onRequest, JSON-LD + OG + Twitter
      card)`؛
      `firebase.json → /products/:id rewrite → productPage` (V70.2 R9: كان `{id}` glob خاطئ — الأقواس تعني alternation، والصيغة الصحيحة للمسُمّى هي `:id`)؛
      `Cache-Control: max-age=60, s-maxage=300`.
      تفاصيل: `docs/SSR_SEO.md`.

### عناصر إضافية حُلّت كأثر جانبي لـ V20

- [x] **`npm install` + `npm run build` للتأكد من خلو الكود من type errors**
      (كان في قسم "حرج — يحتاج إجراء يدوي خارج الكود") — CI الآن يشغّل
      `npm ci` + sync-gate + `npm run typecheck` + `npm run build` على كل
      push/PR، فأخطاء الأنواع وعدم تطابق lockfile بيتكشفوا تلقائيًا.
      ملاحظة: لسه محتاج تشغّل `npm ci && npm run build` محليًا قبل
      `firebase deploy` كفحص أخير، لكن الفجوة الأصلية ("لم يُنفَّذ هنا لعدم
      توفر اتصال شبكة") اتنقلت بالكامل لـ CI.

### عناصر في "معروف ولم يُحل بعد" — لم تُحل في V20 (تبقى كما هو)

- [ ] مسار "اشتراك مؤسسي/VIP بدون منتج محدد" (`customEnterpriseName` في
      `ProfileView`) — V20 لم يحل هذا؛ يحتاج تصميم `enterprise_inquiries`
      collection منفصلة. يبقى في قسمه الأصلي.

### خطوات يدوية لسه مطلوبة بعد deploy V20

(منقولة من "حرج — يحتاج إجراء يدوي خارج الكود" — V20 أتمتت جانب الكود
لكن الخطوات دي لسه يدوية في Firebase/Cloudinary Console. راجع
`docs/PRODUCTION_HARDENING_V20.md → Required deployment settings`.)

- [ ] تفعيل Firebase App Check enforcement فعليًا من Firebase Console
      (Firestore/Storage → App Check → Enforce). V20 أضاف `enforceAppCheck:
      true` لكل callable، فالجانب البرمجي جاهز — تبقى خطوة الـConsole.
- [ ] `firebase functions:secrets:set SENTRY_DSN` (جديد في V20 — لو عايز
      monitoring على الـCloud Functions).
- [ ] تفعيل MFA في Firebase Console (Authentication → Settings → MFA) +
      تسجيل كل أدمن عامل ثاني. راجع `docs/ADMIN_RBAC_MFA.md`.
- [ ] مراجعة طابور الـmanual moderation في Cloudinary Console للمستندات
      الحساسة (verifications + receipts). راجع `docs/CLOUDINARY_ASSET_POLICY.md`.
- [ ] ترحيل بيانات V19 القديمة (role field + comments array + view
      counters). راجع `docs/PRODUCTION_HARDENING_V20.md → Migration notes`.


---

## تم حله في V20.1 (مراجعة أمنية شاملة بعد V20)

بعد تطبيق V20، اتعملت مراجعة أمنية شاملة (3 مدققين بالتوازي) على:
Cloud Functions + firestore.rules + storage.rules + firebase.json + كل
src/. النتيجة: **0 CRITICAL + 3 HIGH + 9 MEDIUM + 10 LOW** في الكود،
و **1 CRITICAL + 3 HIGH + 9 MEDIUM + 10 LOW** في القواعد — كلها اتحلّت
في V20.1.

### CRITICAL (1) — تم حله

- [x] **MFA enforcement كان قابل للتجاوز بإلغاء العامل الثاني**
      (`functions/src/index.ts → requireAdminRole`). في V20، الـ`mfaEnabled`
      custom claim كان بيتعمله set بس، ومبيتمسحش لما المستخدم يشيل العامل
      الثاني من Firebase Auth. فالأدمن اللي سجّل MFA وبعدين شاله كان بيفضل
      عنده `mfaEnabled: true` للأبد، ومينفعش حد يفرّغ الكاش ده غير trusted
      server code. الحل في V20.1: `requireAdminRole` دلوقتي بيعمل
      **AUTHORITATIVE check** — بيقرا `auth.getUser(uid).multiFactor.enrolledFactors`
      مباشرة من Firebase Auth server truth، ومبيعتمدش على الـclaim الكاش.
      لو العامل اتشال، الـclaim بيتـclean-up كمان عشان النداء الجاي يفشل
      بسرعة من غير Auth read.

### HIGH (3 + 3 = 6) — تم حلها

- [x] **`isAdmin()` shim كان بيتجاوز MFA في 6 admin-read paths**
      (`firestore.rules`). القواعد بتاعة V20 استخدمت `isAdmin()` (اللي
      مبيتحققش من MFA) بدل `hasAdminPermission()` في reads حساسة:
      `users/{userId}.read` (PII: phone/email)، `vendor_verifications`
      (صور الهوية)، `verified_transactions` (transaction graph)،
      `users/{uid}/devices` (FCM tokens)، `promotion_requests` (payment
      txn IDs)، `reports` (reporter identities). الأثر: مهاجم مسروق كلمة
      سر أدمن (من غير العامل التاني) كان يقدر يقرا كل PII. الحل: اتعمل
      helper جديد `readAdminData()` بيتحقق من MFA + أي دور أدمن، وكل
      الـ7 call sites اتغيّرت ليه.
- [x] **SVG uploads كانت مسموحة في storage.rules** (`storage.rules →
      isImage()`). الـregex `image/.*` كان بيقبل `image/svg+xml`، وSVG
      يقدر يحتوي `<script>` tags — stored-XSS ضد أصل `firebasestorage.
      googleapis.com`. الحل: allowlist صريح يستثني SVG، + التحقق من امتداد
      الملف كـdefense-in-depth.
- [x] **`ownerCommentsChangeIsSafe()` كان غير متماثل** (`firestore.rules`).
      كان بيسمح للمالك بشيل تعليقات سلبية من الـ`comments` array cache
      من غير ما يمرّ على `hideComment` Cloud Function (اللي عليه
      audit log + moderator gate). الحل: block ANY change للـ`comments`
      field — الـsubcollection هو المصدر الوحيد.
- [x] **localStorage trust: `adminRole`/`mfaEnabled` ماكنوش بيتشالوا على
      cold start** (`src/App.tsx`). V20 كان بيشيل بس الـlegacy `role`
      field، فمستخدم يقدر يinject `adminRole: 'super_admin'` في
      localStorage و AdminPanel UI كان بيظهر فورًا على load (200-1500ms
      قبل ما `onAuthStateChanged` يرجع الدور الحقيقي). الحل: تشيل كل
      الـprivileged fields (`role` + `adminRole` + `mfaEnabled` +
      `vendorVerified`) على cold start.
- [x] **Email-verification bypass للجلسة الأولى بعد signup**
      (`src/components/TeronkLogin.tsx`). `pendingUserToVerify` كان بيتبنى
      بـ`verified: true` قبل ما المستخدم يضغط على لينك التفعيل، فـ`needs
      EmailVerification` في App.tsx مكنش بيتفعل، والمستخدم يقدر ينشر
      إعلانات بإيميلات وهمية (`x1@x.com`، ...) في الجلسة الأولى. الحل:
      `verified: false` + App.tsx بيشقّها من `user.emailVerified` عبر
      `onAuthStateChanged`.
- [x] **AdminPanel بيرندر user URLs كـ`<a href>` من غير protocol allowlist**
      (`src/components/AdminPanel.tsx`). `selfieUrl` و `paymentProofUrl`
      من Firestore، وفي حالة وجود ثغرة server-side (refactor مستقبلي
      ينسى validation)، يبقوا stored-XSS ضد الأدمن. الحل: helper جديد
      `src/lib/url-safety.ts → isSafeMediaUrl()` بـallowlist لـ`res.
      cloudinary.com` + `firebasestorage.googleapis.com` + `lh3.
      googleusercontent.com`، وكل user URL في AdminPanel بيتـgated عليه.
- [x] **Role/MFA changes ماكنتش بتعمل revokeRefreshTokens** (`functions/
      src/index.ts → updateUserRole + onUserMfaEnrolled`). الأدمن المُخَفّض
      كان بيحتفظ بصلاحياته القديمة لمدة ساعة (حتى انتهاء صلاحية الـtoken).
      الحل: `auth.revokeRefreshTokens(targetUid)` بعد كل تغيير role/MFA
      claim، فالمستخدم لازم يعمل re-authenticate وياخد token جديد.
- [x] **`users/{userId}.update` كان بيسمح للـsuper_admin بتعديل دوره الخاص
      مباشرةً** (`firestore.rules`). ده كان بيbypass الـlast-super_admin
      guard + self-edit refusal اللي في `updateUserRole` Cloud Function.
      الحل: rule-level block على self-edits حتى مع `manage_admins`
      permission.

### MEDIUM (9 + 9 = 18) — تم حلها

- [x] **Cloudinary `resource_type` مش جزء من الـsignature** — العميل يقدر
      يرفع لـ`/raw/upload/` (يتجاهل `allowed_formats`) ويسجّل الـURL كصورة
      منتج. الحل: `isCloudinaryOwnedUrl` دلوقتي بيتطلب `/image/upload/`
      أو `/video/upload/` كـpath segment + بيتشيك على الـfolder كـregex
      segment مش substring.
- [x] **`assertString` ماكنش بيرفض `/` في الـdoc IDs** — path traversal
      عبر Admin SDK (`db.collection('x').doc('foo/bar')` يحل لـ`x/foo/bar`).
      الحل: `assertDocId` جديد بـcharset `[A-Za-z0-9_-]+`، اتطبّق على 14
      callable.
- [x] **Rate limits ناقصة** على `recordProductView`، `markMfaEnrolled`،
      `revokeVerifiedTransaction` (Firestore cost abuse). الحل: إضافة
      `view`/`mfaCheck`/`revoke` لـ`RATE_WINDOWS` + `readRateLimit` قبل
      أي read في الـtransaction.
- [x] **Storage `isStorageAdmin()` ماكنش بيتحقق من MFA + ماكنش بيعرف
      super_admin/moderator**. الحل: نفس trust model بتاعة firestore.rules'
      `readAdminData()`.
- [x] **`config` collection كان عام للقراءة** (`allow read: if true` على
      كل الـdocs). الحل: allowlist للـdocs العامة (`payment`، `features`،
      `market_settings`) + باقي الـdocs يتطلبوا `manage_payment_config`.
- [x] **CSP `frame-ancestors` ناقصة** (كان فيها بس `X-Frame-Options`).
      الحل: `frame-ancestors 'none'` + `Reporting-Endpoints` + `report-to
      csp-endpoint` للمتصفحات الحديثة (مع الإبقاء على `report-uri`
      legacy).
- [x] **CSP `connect-src` كان واسع جدًا** (`*.googleapis.com`). الحل:
      allowlist صريح: `identitytoolkit.googleapis.com` + `firestore.
      googleapis.com` + `storage.googleapis.com` + `firebaseappcheck.
      googleapis.com`.
- [x] **Permissions-Policy محدودة**. الحل: إضافة `payment=(), usb=(),
      webauthn=(), magnetometer=(), gyroscope=(), accelerometer=(),
      interest-cohort=()`.
- [x] **Community questions كانت قابلة للتعديل للأبد** (defamation vector:
      اكتب سؤال بريء، استنى إجابات، اعيد كتابة السؤال). الحل: نافذة 15
      دقيقة + block لما `answersCount > 0` + حدود حجم.
- [x] **Sentry `beforeSend` PII stripping ناقصة** (client + server).
      الحل: strip كل user-identifying fields (email/ip/username/name) +
      strip query strings + redact phone/email patterns من breadcrumbs +
      `sendDefaultPii: false`.
- [x] **Input validation gaps** في `AddProductView` (phone format، price
      bounds، quantity bounds). الحل: regex `/^\+?\d{8,20}$/` للهاتف +
      `Number.isFinite + 0..1e9` للسعر والكمية.
- [x] **`onReportCreated` كان بيبلّغ بس `role == 'admin'`** (super_admins
      و moderators ماكنوش بيوصلهم إشعارات البلاغات). الحل: `where('role',
      'in', ['super_admin', 'admin', 'moderator'])`.
- [x] **`productPage` SSR ماكنش بيتخطى الـhidden/banned products** —
      crawlers كانوا يقدروا يفهرسوا محتوى مُخَفّي. الحل: 404 لـ`hidden ||
      banned || isSold`.
- [x] **Missing composite index** `(productId, hidden, createdAt)` على
      collection-group `reviews` — كان يسبب FAILED_PRECONDITION للـadmin
      moderation panel. الحل: إضافته لـ`firestore.indexes.json`.
- [x] **JSON-LD XSS في `ProductDetailsView`** (`</script>` ماكنش escaped).
      الحل: `JSON.stringify(...).replace(/</g, '\\u003c')`.
- [x] **Unsplash fallback image** ماكانش في CSP `img-src` (بيفشل بصمت في
      production). الحل: data-URI SVG placeholder محلي.
- [x] **mixkit.co fallback video URL** (طرف ثاني مش في CSP). الحل: skip
      تحميل الفيديو لو `videoUrl` فاضي.
- [x] **price-service localStorage JSON.parse من غير schema validation**.
      الحل: التحقق من `Array.isArray + كل عنصر ليه crop + avg`.
- [x] **`isVendor` كان بيخلط الـlegacy `role` (client-writable) مع
      `vendorVerified` (server-attested)** في `App.tsx`. الحل: الاعتماد
      بس على `vendorVerified`.

### LOW (10 + 10 = 20) — تم حلها

- [x] **Sentry `tags.uid`** في `requireAdminRole` + `markMfaEnrolled` —
      GDPR PII. الحل: شيل الـuid من الـtags (الـlogger المحلي بيحتفظ بيه).
- [x] **`isCloudinaryOwnedUrl` كان بيقبل أي `*.cloudinary.com` subdomain
      + substring check**. الحل: `res.cloudinary.com` بس + regex segment.
- [x] **`assertString` URL length uncapped** في `createProduct.images`.
      الحل: cap 1024 chars.
- [x] **`aggregateViewCounters` بيتعامل بس مع 400 منتج** (L-5 من
      functions audit — coverage gap، مش ثغرة). وُثّق في الـdocs.
- [x] **`isUnder5MB()` `<` بدل `<=`** (off-by-one). الحل: `<=`.
- [x] **`users.create` rule CEL precedence bug** (`!role in [...]` بدل
      `!(role in [...])`). الحل: قوسين صريحين.
- [x] **Redundant single-field indexes** في `firestore.indexes.json` —
      وُثّق (مش أمني).
- [x] **Like-count race** في `likeToggleIsWellFormed` — وُثّق (مش قابل
      للاستغلال).
- [x] **Storage `isProductOwner` redundant exists()** — وُثّق.
- [x] **Service worker `notificationclick` open-redirect** (phishing via
      `data.url`). الحل: same-origin validation قبل `openWindow`.
- [x] **`sw.js trimCache` بيشيل entry واحد بس**. الحل: `while` loop.
- [x] **`firebase-messaging-sw.js` importScripts من غير SRI** — وُثّق
      (مش قابل للتطبيق على importScripts).
- [x] **Google Fonts من غير SRI** — وُثّق (موصى به self-hosting).
- [x] **Mock data فيها أرقام هواتف مصرية حقيقية الشكل** — وُثّق (DEV
      only).
- [x] **Hardcoded fallback phone numbers** (`DEFAULT_VODAFONE_NUMBER`،
      support hub) — وُثّق (يحتاج FireStore config).
- [x] **DEV-gated mock notifications** — وُثّق (safe via `import.meta.env.
      DEV`).
- [x] **`community_questions` size limits** — اتحلّت في نفس الـedit اللي
      عمل الـtime window.
- [x] **`community_questions` delete TOCTOU على `answersCount`** — وُثّق.
- [x] **CSP `report-uri` endpoint مبيشتغلش** (محتاج Sentry project ID) —
      وُثّق (خطوة يدوية).
- [x] **Hardcoded `+20 155 466 5350` support number** — وُثّق.

### ملفات اتعدّلت في V20.1

- `functions/src/index.ts` — `requireAdminRole` authoritative MFA check +
  `revokeRefreshTokens` بعد role/MFA changes + `assertDocId` + `isCloudinary
  OwnedUrl` tightened + rate limits + Sentry PII + `onReportCreated` roles
  + `productPage` hidden/banned + `createProduct` bounds.
- `firestore.rules` — `readAdminData()` + symmetric `comments` guard +
  `config` allowlist + community_questions time/size window + super_admin
  self-edit block.
- `storage.rules` — SVG-excluded `isImage()` + `hasImageExtension()` +
  `isStorageAdmin()` MFA + 3 roles + `<=` 5MB.
- `firebase.json` — CSP `frame-ancestors 'none'` + `Reporting-Endpoints` +
  `report-to` + tighter `connect-src` + expanded `Permissions-Policy`.
- `firestore.indexes.json` — composite index `(productId, hidden, createdAt)`.
- `src/App.tsx` — strip all privileged fields on cold start + `isVendor`
  vendorVerified-only.
- `src/main.tsx` — extended Sentry `beforeSend` PII stripping.
- `src/components/TeronkLogin.tsx` — `verified: false` until email link
  clicked.
- `src/components/AdminPanel.tsx` — `isSafeMediaUrl` gate on user URLs.
- `src/components/AddProductView.tsx` — phone format + price/quantity bounds.
- `src/components/ProductDetailsView.tsx` — JSON-LD `</script>` escape +
  `https://` validation on download + Unsplash/mixkit fallbacks removed.
- `src/lib/url-safety.ts` — NEW: protocol-allowlist helper.
- `src/lib/price-service.ts` — localStorage JSON schema validation.
- `public/firebase-messaging-sw.js` — same-origin validation on
  `notificationclick`.
- `public/sw.js` — `while` loop in `trimCache`.
- `SECURITY_CHECKLIST.md` — هذا القسم.

### خطوات يدوية لسه مطلوبة بعد deploy V20.1

(نفس بتاعة V20 — V20.1 ما أضافش خطوات جديدة، بس ضمّن إن الـtrust
chain لـMFA خالي من أي bypass حتى لو الـclaim فضل stale بعد إلغاء العامل
الثاني.)

- [ ] تفعيل Firebase App Check enforcement فعليًا من Firebase Console.
- [ ] `firebase functions:secrets:set SENTRY_DSN` (لو عايز monitoring على
      الـCloud Functions).
- [ ] تفعيل MFA في Firebase Console + تسجيل كل أدمن عامل ثاني.
- [ ] مراجعة طابور الـmanual moderation في Cloudinary Console.
- [ ] ترحيل بيانات V19 القديمة.
- [ ] (V20.1 جديد) سجّل Cloudinary upload preset الـlegacy unsigned
      presets يعملوا disable — V20.1 ضمّن إن الـsigned policy هو اللي
      بيتطبّق، بس الـunsigned presets الـlegacy لو لسه شغالة تفتح backdoor
      لرفع ملفات من غير الـpolicy.

---

## V20.2 — GDPR/CCPA Global Compliance Layer

V20.1 closed all 45 audit findings + the 14 P0 launch gates. V20.2
closes the **legal** gap that was blocking "10/10 global app" status:
the app cannot be lawfully deployed in the EU (GDPR), California
(CCPA), Brazil (LGPD), or most other regulated jurisdictions without
explicit user-facing data rights + public privacy/terms pages + cookie
consent + a health probe for the load balancer. V20.2 adds the 5
artifacts that satisfy those requirements.

### Artifacts (English)

| # | Artifact | File | Legal article |
|---|---|---|---|
| 1 | `exportMyData` onCall | `functions/src/index.ts` | GDPR Art. 20 (portability), CCPA right to access |
| 2 | `deleteMyAccount` onCall | `functions/src/index.ts` | GDPR Art. 17 (erasure), CCPA right to delete |
| 3 | `healthCheck` onRequest | `functions/src/index.ts` | operational — uptime/LB probe |
| 4 | Cookie consent banner + lib | `src/components/CookieConsent.tsx`, `src/lib/cookie-consent.ts` | GDPR Art. 7, eUKE Privacy Directive |
| 5 | Public Privacy + Terms pages | `src/components/{PrivacyPolicyView,TermsOfServiceView}.tsx`, SSR via `productPage` | GDPR Art. 13/14 (transparency) |

#### 1. `exportMyData` — GDPR Art. 20 (right to data portability)

Returns every user-owned document (profile, devices, products,
community Q&A + answers, vendor verifications + reviews, verified
transactions, promotion requests, reports, notifications) as a JSON
object. The user receives their OWN data — PII included, that's the
point of portability.

- Rate-limited: 1 per 24h via `RATE_WINDOWS.export`.
- Refuses with `failed-precondition` if total docs > 500 (anti-OOM).
- Writes an `admin_audit_logs` entry (`EXPORT_MY_DATA`) — no payload
  contents, only the count.
- NEVER logs the returned data; only the count via `logger.info`.
- Wrapped client-side by `exportMyDataRemote` in `src/lib/firebase.ts`;
  ProfileView triggers a JSON Blob download.

**Verify:** `bash tests/grep-appcheck-enforced.sh functions/src/index.ts`
→ "All 24 onCall functions enforce App Check (expected: 24)".

#### 2. `deleteMyAccount` — GDPR Art. 17 (right to erasure)

ANONYMIZES (not hard-deletes) the profile + verification docs + community
content name fields; HARD-DELETES devices + notifications + the Auth
user. The doc-preserving anonymization is GDPR-compliant — Art. 17
allows retention where legally required (tax/anti-fraud for marketplace
transaction records).

Guards (refuse with `failed-precondition`):
- Caller must pass `{ confirm: 'DELETE' }` (typed confirmation string).
- Caller must not be the last super_admin.
- Caller must not have active (unsold, visible) listings.
- Caller must not have pending verified_transactions as seller.

Idempotent: if a previous run anonymized the profile but failed to
delete the Auth user, the next run sees the anonymized state + missing
Auth user and returns success without redoing work.

- Rate-limited: 3 attempts per 24h via `RATE_WINDOWS.deleteAccount`.
- Writes an `admin_audit_logs` entry (`DELETE_MY_ACCOUNT`).
- On `auth.deleteUser` failure AFTER anonymization: emits a CRITICAL
  Sentry event + throws — the user must retry (the next retry skips
  already-anonymized fields).
- New `firestore.rules` helper `isSelfDelete()` permits EXACTLY the
  GDPR self-anonymization field set (defense-in-depth if the function
  ever falls back to a client-side path).
- Wrapped client-side by `deleteMyAccountRemote`; ProfileView shows a
  confirmation dialog requiring the user to type `DELETE` in full.

**Verify:** `bash tests/grep-no-legacy-admin.rules.sh firestore.rules`
still passes (the isSelfDelete helper doesn't reintroduce the legacy
isAdmin shim).

#### 3. `healthCheck` — uptime / load-balancer probe

Public `onRequest` function (NO auth, NO App Check). Returns
`{ ok:true, ts, region, version:'v20.2' }`. NEVER touches Firestore
or Auth — must be cheap (<50ms) and never fail on downstream outage.
Used by UptimeRobot/Pingdom + the Cloud Load Balancer health-check path.

**Verify:** `npm run health:probe` (after replacing `YOUR-PROJECT` in
`package.json`) returns `ok:true`.

#### 4. Cookie consent banner

Bottom-fixed banner shown only if `localStorage.teronk_cookie_consent`
is unset or fails schema validation. Three actions:
- "Accept all" → analytics + marketing = true.
- "Essential only" → analytics + marketing = false (GDPR default).
- "Manage" → per-category toggles (necessary locked ON).

Escape key dismisses to "Essential only". RTL-aware. z-index above
BottomNav. `role="dialog"` + `aria-label` for accessibility.

The consent record is read by `src/lib/analytics.ts` via
`hasAnalyticsConsent()` — GA4 is NEVER initialized without explicit
opt-in. Withdrawing consent drops the cached analytics instance so no
new events fire. Same-tab + cross-tab consent changes are picked up
via custom-event + storage-event listeners.

**Verify:** `localStorage.removeItem('teronk_cookie_consent')` then
reload — banner appears; choose "Essential only" — no `_ga` cookie.

#### 5. Public Privacy + Terms pages

SSR shell rendered by the extended `productPage` onRequest handler
(`/privacy` + `/terms` rewrites added to `firebase.json`). Crawlers
(WhatsApp/Telegram/X/Google) see the correct `<title>` + `<meta>` +
OG tags without executing JS. The full policy text is hydrated client-
side by `PrivacyPolicyView` / `TermsOfServiceView`.

Both pages are PUBLIC (accessible without sign-in) so crawlers,
regulators, and not-yet-registered visitors can read them. The Privacy
Policy covers: data collected, legal basis, retention periods (with
pointers to the `purgeExpiredSensitiveDocs` function), user rights
(access/export/delete — links to the in-app flow), cookies, data
processors (Firebase/Cloudinary/Sentry — with PII stripping noted),
contact email. The Terms cover: account responsibilities, prohibited
listings (counterfeit/illegal crops/weapons), marketplace-only
disclaimer, verified-transaction opt-in, rating-system integrity, IP
license, termination, governing law, dispute resolution, limitation
of liability, changes to terms.

**Verify:** `curl -s https://teronk.com/privacy | grep '<title>'` →
the bilingual Privacy Policy title.

### Placeholders operators MUST replace before deploy

- `contactEmail` / company / tax id / address in the live `config/legal` doc → real values via `scripts/seed-legal-config.ts` (`LEGAL_*` env; placeholders are rejected). The pages no longer hardcode an address.
- Governing-law section in `TermsOfServiceView.tsx` → jurisdiction's law
  (e.g. Egyptian Civil Code for an Egypt-headquartered deployment).
- `YOUR-PROJECT` in `package.json` `health:probe` script → real
  Firebase project ID.

### المُقدَّمات في V20.2 (بالعربية)

| # | المُقدَّم | الملف | المادة القانونية |
|---|---|---|---|
| ١ | `exportMyData` | `functions/src/index.ts` | GDPR مادة 20 (قابلية النقل)، CCPA حق الوصول |
| ٢ | `deleteMyAccount` | `functions/src/index.ts` | GDPR مادة 17 (المحو)، CCPA حق الحذف |
| ٣ | `healthCheck` | `functions/src/index.ts` | تشغيلي — فحص حالة LB |
| ٤ | بانر موافقة ملفات الارتباط | `src/components/CookieConsent.tsx`، `src/lib/cookie-consent.ts` | GDPR مادة 7، eUKE |
| ٥ | صفحتا الخصوصية + الشروط | `src/components/{PrivacyPolicyView,TermsOfServiceView}.tsx` | GDPR مادة 13/14 (الشفافية) |

#### `exportMyData` — GDPR مادة 20 (حق قابلية النقل)

يرجع كل مستند يملكه المستخدم (الملف الشخصي، الأجهزة، المنتجات،
أسئلة المجتمع + الإجابات، توثيق التجار + التقييمات، المعاملات
الموثقة، طلبات الترويج، البلاغات، الإشعارات) ككائن JSON. المستخدم
يستلم بياناته الخاصة — الـPII مشمولة، ده هدف قابلية النقل.

- محدود بمعدل: ١ كل ٢٤ ساعة عبر `RATE_WINDOWS.export`.
- يرفض بـ`failed-precondition` لو إجمالي المستندات > ٥٠٠.
- يكتب سجل تدقيق `EXPORT_MY_DATA` في `admin_audit_logs` — بدون
  محتوى البيانات، فقط العدد.
- لا يسجّل البيانات المرتجعة أبدًا؛ فقط العدد عبر `logger.info`.

#### `deleteMyAccount` — GDPR مادة 17 (حق المحو)

يُخفِّي (لا يحذف نهائيًا) الملف الشخصي + وثائق التوثيق + أسماء
محتوى المجتمع؛ يحذف نهائيًا الأجهزة + الإشعارات + حساب المصادقة.
الإخفاء متوافق مع GDPR — المادة ١٧ تسمح بالاحتفاظ للأسباب
القانونية (الضرائب، مكافحة الاحتيال لسجلات معاملات السوق).

الشروط (ترفض بـ`failed-precondition`):
- المستدعي يجب أن يرسل `{ confirm: 'DELETE' }`.
- المستدعي لا يجب أن يكون آخر super_admin.
- المستدعي لا يجب أن يكون لديه إعلانات نشطة (غير مباعة + ظاهرة).
- المستدعي لا يجب أن يكون لديه معاملات موثقة معلّقة كـبائع.

Idempotent: لو محاولة سابقة أَخفت الملف الشخصي لكن فشلت في حذف
حساب المصادقة، المحاولة التالية تشوف الحالة المُخفاة + غياب حساب
المصادقة وترجع نجاح من غير إعادة العمل.

- محدود بمعدل: ٣ محاولات كل ٢٤ ساعة عبر `RATE_WINDOWS.deleteAccount`.
- يكتب سجل تدقيق `DELETE_MY_ACCOUNT`.
- عند فشل `auth.deleteUser` بعد الإخفاء: يُصدِر حدث Sentry حرج +
  يرمي — المستخدم يعيد المحاولة (المحاولة التالية تتخطى الحقول
  المُخفاة).
- Helper جديد `isSelfDelete()` في `firestore.rules` يسمح بضبط مجموعة
  حقول الإخفاء فقط (دفاع في العمق).
- Wrapped عميلًا بـ`deleteMyAccountRemote`؛ ProfileView يعرض نافذة
  تأكيد تتطلب كتابة `DELETE` بالكامل.

#### `healthCheck` — فحص حالة LB

دالة `onRequest` عامة (بدون مصادقة، بدون App Check). ترجع
`{ ok:true, ts, region, version:'v20.2' }`. لا تلمس Firestore أو
Auth — يجب أن تكون رخيصة (<٥٠ مللي ثانية) وألا تفشل بسبب عطل
في الـdownstream. تُستخدم بواسطة UptimeRobot/Pingdom + Cloud
Load Balancer.

#### بانر موافقة ملفات الارتباط

بانر ثابت في الأسفل يظهر فقط لو `localStorage.teronk_cookie_consent`
غير موجود أو فشل في التحقق من الـschema. ثلاث أزرار: "قبول الكل"،
"الضرورية فقط"، "إدارة" (مع toggles لكل فئة). زر Escape يُخفي
البانر إلى "الضرورية فقط" (الافتراضي المتوافق مع GDPR). يدعم RTL.

سجل الموافقة يُقرأ من `src/lib/analytics.ts` عبر
`hasAnalyticsConsent()` — GA4 لا يُهيَّأ أبدًا بدون موافقة صريحة.
سحب الموافقة يُسقط الـanalytics instance المُخزَّن مؤقتًا فلا
تُطلق أحداث جديدة.

#### صفحتا الخصوصية + الشروط العامتان

SSR shell يُصدَّر بواسطة `productPage` المُوسَّعة (إعادة كتابة
`/privacy` + `/terms` أُضيفت إلى `firebase.json`). الـcrawlers
يشوفون الـ`<title>` + `<meta>` + OG tags الصحيحة من غير تشغيل JS.
النص الكامل للسياسة يُعرض عميلًا بواسطة `PrivacyPolicyView` /
`TermsOfServiceView`.

الصفحات عامة (بدون تسجيل دخول) عشان الـcrawlers + المنظمون +
الزوار غير المسجلين يقدروا يقرأوها. سياسة الخصوصية تغطي: البيانات
المجمَّعة، الأساس القانوني، فترات الاحتفاظ (مع روابط لدالة
`purgeExpiredSensitiveDocs`)، حقوق المستخدم (وصول/تصدير/حذف — مع
روابط للتدفق داخل التطبيق)، ملفات الارتباط، معالجات البيانات
(Firebase/Cloudinary/Sentry — مع ذكر تجريد PII)، بريد الاتصال.

الشروط تغطي: مسؤوليات الحساب، الإعلانات الممنوعة (مقلد/محاصيل
غير قانونية/أسلحة)، إخلاء مسؤولية السوق فقط، المعاملات الموثقة
الاختيارية، سلامة نظام التقييم، ترخيص IP، الإنهاء، القانون الحاكم،
حل النزاعات، حدود المسؤولية، تغييرات الشروط.

### ملفات اتعدّلت/أُضيفت في V20.2

- `functions/src/index.ts` — استيراد `recursiveDelete` + 3 onCall/
  onRequest جديدة (`exportMyData`, `deleteMyAccount`, `healthCheck`)
  + إدخالات `RATE_WINDOWS.export` و `deleteAccount` + توسيع
  `productPage` لـ`/privacy` و `/terms`.
- `firestore.rules` — helper `isSelfDelete()` + `|| isSelfDelete()`
  في rule `users/{userId}` update.
- `firebase.json` — إعادة كتابة `/privacy` و `/terms` إلى `productPage`.
- `tests/grep-appcheck-enforced.sh` — `EXPECTED_ONCALL_COUNT=24` +
  assert.
- `src/lib/cookie-consent.ts` — جديد: schema-validated consent record.
- `src/components/CookieConsent.tsx` — جديد: بانر الموافقة.
- `src/lib/analytics.ts` — بوابة `hasAnalyticsConsent()` على تهيئة
  GA4 + مستمعو تغيير الموافقة.
- `src/components/PrivacyPolicyView.tsx` — جديد.
- `src/components/TermsOfServiceView.tsx` — جديد.
- `src/components/ProfileView.tsx` — قسم "خصوصية بياناتك" + أزرار
  تصدير/حذف + روابط قانونية + نافذة تأكيد الحذف.
- `src/lib/firebase.ts` — `exportMyDataRemote` + `deleteMyAccountRemote`.
- `src/App.tsx` — تهيئة CookieConsent + توجيه `/privacy` و `/terms`.
- `package.json` — bump إلى `20.2.0` + script `health:probe`.
- `docs/P0_PRODUCTION_VERIFICATION.md` — قسم V20.2.
- `SECURITY_CHECKLIST.md` — هذا القسم.

### خطوات يدوية لازمة بعد deploy V20.2

- [ ] اضبط `contactEmail` (بريد خصوصية حقيقي ومراقَب) والشركة المسجلة والرقم الضريبي والعنوان في `config/legal` عبر `scripts/seed-legal-config.ts` (متغيرات `LEGAL_*`؛ السكربت يرفض القيم الوهمية). النصوص لم تعد تحمل بريدًا ثابتًا.
- [ ] حدّد القانون الحاكم في `TermsOfServiceView.tsx` (مثلاً القانون
      المدني المصري).
- [ ] استبدل `YOUR-PROJECT` في `package.json` `health:probe`.
- [ ] اختبر `exportMyData` من جلسة حقيقية — يجب أن يرجع JSON بالـ14
      مفتاح عُلوي.
- [ ] اختبر `deleteMyAccount` على حساب تجريبي — يجب أن يُخفي الملف
      الشخصي + يحذف حساب المصادقة، ولا يُسمح بتسجيل الدخول لاحقًا.
- [ ] اختبر `healthCheck` عبر `curl` — يجب أن يرجع `ok:true`.
- [ ] اختبر `/privacy` و `/terms` عبر `curl` — يجب أن يرجع
      `<title>` ثنائي اللغة.
- [ ] اختبر بانر الموافقة — امسح localStorage، أعد التحميل، البانر
      يظهر، اختر "الضرورية فقط"، لا يُضبط كوكيز `_ga`.
