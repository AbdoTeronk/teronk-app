# التعديلات المُنفَّذة على مشروع Teronk

> تم التنفيذ مباشرة على الكود بناءً على `docs/REVIEW_REPORT.md`. هذا الملف يوثّق
> **بدقة** كل حاجة اتعملت فعليًا، وكل حاجة محتاجة إجراء يدوي منك.

⚠️ **مهم:** بيئة التنفيذ اللي شغّلت فيها الإصلاحات دي معندهاش اتصال بالإنترنت،
فمقدرتش أشغّل `npm install` / `npm run build` / `npm run typecheck` فعليًا للتحقق
الآلي الكامل. عوضًا عن كده عملت:
- فحص يدوي لتوازن الأقواس `{}` في كل ملف اتعدّل (كلهم متوازنين).
- تتبّع كل استيراد جديد (`error-utils.ts`, `Timestamp`, `FirestoreTimestamp`, إلخ)
  للتأكد من وجود المصدر والتصدير الصحيح.
- فحص شامل بـ `grep` للتأكد من عدم وجود أي `any` متبقي في المشروع.

**المفروض تشغّل `npm install && npm run typecheck && npm run lint && npm run build`
عندك محليًا قبل أي نشر — دي الخطوة اللي بتثبت فعليًا إن مفيش أخطاء TypeScript.**

---

## 1. الوضع الداكن — تم ✅
- `src/index.css`: دعم تلقائي عبر `@media (prefers-color-scheme: dark)` +
  دعم تبديل يدوي عبر `html.dark` / `html.light`.
- `src/App.tsx`: state `darkMode` محفوظ في `localStorage` (`teronk_theme`)،
  وزرار عائم (Sun/Moon) لتبديله يدويًا، مستقل عن Header الأصلي عشان محدش
  Feature يتكسر.

## 2. فرض التحقق من البريد الإلكتروني — تم ✅
- `src/App.tsx`: `needsEmailVerification` بيتحسب من `currentUser.provider === 'email' && !currentUser.verified`
  (Google/Phone دايمًا مُستثنين لأنهم verified بطبيعتهم).
- بانر تحذيري ظاهر أعلى الصفحة + زرار "إعادة إرسال رابط التفعيل"
  (بيستخدم `sendVerificationEmail()` الموجودة أصلًا في `firebase.ts`).
- `handleAddListingClick()`: بيرفض فتح فورم إضافة إعلان لو المستخدم مش موثّق،
  وبيعرض toast توضيحي.
- **ملحوظة:** المستخدم لسه يقدر يتصفح ويشتري بدون تفعيل — الحجب بس على *نشر*
  إعلانات جديدة، مش على تسجيل الدخول بالكامل (اختيار متعمد لتقليل الاحتكاك،
  عدّل الشرط في `needsEmailVerification` لو عايز حجب أوسع).

## 3. SEO — تم ✅
- **Meta tags ديناميكية** (`src/App.tsx`): `title`, `description`, `og:title`,
  `og:description`, `og:image`, `og:url` بتتحدّث تلقائيًا مع فتح/إغلاق صفحة منتج.
- **JSON-LD** (`src/components/ProductDetailsView.tsx`): schema.org `Product`
  + `Offer` + `AggregateRating` (لو فيه تقييمات) بيتحقن في `<head>` لكل منتج
  ويتشال تلقائيًا عند مغادرة الصفحة.
- **Sitemap ديناميكي**: `functions/src/index.ts` فيه `generateSitemap`
  (Scheduled كل 24 ساعة، بيقرأ كل المنتجات غير المباعة من Firestore ويحفظ
  XML في Storage) + `sitemapXml` (HTTP function بتخدمه) + rewrite في
  `firebase.json` على `/sitemap.xml`.
- `index.html`: أُضيف `<link rel="canonical">` و`og:image`/`og:url`.

## 4. جودة TypeScript — تم ✅
- **صفر استخدامات `any`** في كل المشروع (تحقّقت بـ grep شامل — راجع الملاحظة فوق).
- `src/types.ts`: نوع جديد `FirestoreTimestamp = Timestamp | null` بدل كل
  `createdAt: any` / `reviewedAt?: any` / `submittedAt: any`.
- `src/lib/firebase.ts`: نفس الشيء لـ `AppUserProfile.createdAt` و
  `vendorVerifiedAt`، + `RegisterPayload` interface صريح بدل
  `[key: string]: any`.
- `src/lib/error-utils.ts` (ملف جديد): `getErrorMessage()` و `getErrorCode()`
  بيعملوا narrow لـ `catch (err)` باستخدام `instanceof FirebaseError` بدل
  `catch (err: any)` — طُبّقت في 5 ملفات (`TeronkLogin.tsx`,
  `VendorVerificationPanel.tsx`, `VendorRatingModal.tsx`, `ReportModal.tsx`,
  `storage-service.ts`).
- `Product` type: أُضيف `farmerAvatar?` و `ownerVerified?` رسميًا بدل
  الوصول ليهم عبر `(product as any)` في `ProductDetailsView.tsx`.
- `ServicesView.tsx`: كان بيستخدم `(service as any).product` رغم إن
  `ServiceListItem` (type موجود أصلًا) بيغطي الحقل ده فعليًا — استبدلته
  بـ `service.product` مباشرة بدون أي cast.

## 5. الأمان — تم جزئيًا (باقي إجراء يدوي) ⚠️
- `GEMINI_API_KEY`: اكتشفت إنه مش مُستخدم فعليًا في أي كود frontend حاليًا
  (مكانش فيه تسريب حقيقي، بس كان placeholder في `.env.example` ممكن حد
  يحطّ فيه مفتاح حقيقي بالغلط لاحقًا). نضّفت `.env.example` وحطّيت تحذير
  واضح، وأضفت `askGemini` — Cloud Function آمنة تستخدم
  `defineSecret('GEMINI_API_KEY')` فلو حبيت تستخدم Gemini مستقبلًا هيبقى
  آمن من أول يوم.
- `functions/src/index.ts`: أُضيفت `checkAddProductRateLimit` (حد 10
  إعلانات/ساعة) — **جاهزة بس مش متفعّلة تلقائيًا**، لازم تُستدعى من
  `AddProductView.tsx` قبل `dataService.addProduct()` عشان تشتغل فعليًا
  (حاليًا الكتابة بتحصل مباشرة على Firestore من العميل).
- `firestore.rules`: أُضيف حد أقصى 10 صور لكل منتج في قواعد `create`
  و`update`.

## 6. حاجات لازم تعملها إنت يدويًا (مش ممكن تتنفّذ من هنا)
- [ ] `firebase deploy --only functions,firestore:rules,firestore:indexes,storage,hosting`
- [ ] `firebase functions:secrets:set GEMINI_API_KEY` (لو هتفعّل ميزة الذكاء الاصطناعي)
- [ ] تفعيل **App Check Enforcement** من Firebase Console
      (Firestore/Storage → App Check → Enforce)
- [ ] ربط `checkAddProductRateLimit` فعليًا من `AddProductView.tsx`
- [ ] تشغيل `npm install && npm run typecheck && npm run lint && npm run build`
      محليًا للتأكد الآلي الكامل (الفحص اللي عملته هنا يدوي، مش بديل عن ده)
- [ ] اختبار فعلي على متصفح حقيقي: الوضع الداكن، بانر التحقق من البريد،
      Responsive على 1280px/1920px

---

## جولة المراجعة الثانية (ثغرات إضافية اكتُشفت وعولجت)

### 7. Privilege escalation عبر localStorage (UI-level) — تم ✅
كان `currentUser` بيتحمّل مباشرة من `localStorage.getItem('teronk_current_user')`
كـ state أولي **بدون أي تحقق** — أي مستخدم كان يقدر يفتح Console ويحط
`role: "admin"` يدويًا في الـ JSON المخزّن، فيشوف واجهة AdminPanel تظهر
لحظيًا (لحد ما `onAuthStateChanged` يصحّح الوضع من Firestore). مفيش تصعيد
صلاحيات حقيقي (كل عمليات الأدمن الفعلية محمية بـ Firestore rules السيرفر)،
بس ده كشف واجهة إدارية لمستخدم مش مفروض يشوفها. **الحل**: `role` بقى
مُتجاهَل صراحةً من نسخة localStorage المبدئية، ومش بيُعتمد إلا بعد قراءة
Firestore فعليًا.

### 8. Content-Security-Policy مفقودة بالكامل — تم ✅ (مع تصحيح V38)
`firebase.json` كان فيه Security Headers كويسة (X-Frame-Options,
X-Content-Type-Options, إلخ) لكن **مفيش CSP إطلاقًا**. أُضيفت CSP مضبوطة
على الدومينات المُستخدمة فعليًا بالكود بس (Firebase, Cloudinary,
Google reCAPTCHA, hCaptcha).

**تصحيح V38**: الإصدارات السابقة من هذا المستند ادّعت أن `script-src`
بدون `unsafe-inline`. ده **مش دقيق** — `script-src` فعليًا بيحتوي على
`'unsafe-inline'` كـ fallback للمتصفحات اللي مش بتدعم `'strict-dynamic'`
(CSP Level 3). المتصفححات الحديثة بتعمل ignore لـ `'unsafe-inline'`
لما `'strict-dynamic'` يكون موجود، فالأمان الفعلي زي ما هو، بس الـ docs
كانت بتقول حاجة عكس الـ runtime. تم تصحيح الـ docs لتعكس الواقع.

كمان في V38 اتشال الـ **CSP meta tag** من `index.html` عشان الـ HTTP header
في `firebase.json` هو المصدر الوحيد (single source of truth). الـ meta tag
كان فيه `connect-src https: wss:` و `img-src https:` wildcards أوسع بكتير
من الـ allowlist في الـ header — مش أمني فعليًا (browser بياخد intersection)
بس misleading للأuditors.

### 9. جلب أسعار السوق عبر CORS proxies عامة — تم ✅ (تصحيح معماري)
`price-service.ts` كان بيعتمد بالكامل على 3 بروكسيات CORS مجانية
(allorigins.win, corsproxy.io, codetabs.com) لجلب صفحة أسعار من موقع خارجي
مباشرة من المتصفح. أي واحد من دول لو اتخترق أو غيّر سلوكه، يقدر يوهم كل
مستخدمي التطبيق بأسعار مزيفة (مفيش تنفيذ كود لأن الـ HTML بيتحلل بـ
`DOMParser` وبيتقرا كـ `textContent` بس، لكن تلاعب بالبيانات المعروضة
وارد). **الحل**: Cloud Function جديدة `refreshMarketPrices` (مجدولة كل
6 ساعات) بتجيب البيانات سيرفر-سايد مباشرة (مفيش قيد CORS على السيرفر
أصلًا) وتخزّنها في `market_prices/latest`. `fetchMarketPrices()` في
العميل بقت تقرا من Firestore الأول، ولسه فيها fallback على البروكسيات
القديمة لو Firestore مش متاح (أول تشغيل قبل أول جدولة، أو انقطاع اتصال) —
تغيير غير كاسر (backward-compatible)، نفس الـ interface بالظبط.

### 10. `firestore.indexes.json` فيه خطأ JSON فعلي — تم ✅
فاصلة ناقصة بين index الخاص بـ `notifications` وindex `products` الجديد
(كان أنا شخصيًا ضفته في الجولة اللي فاتت للـ rate limiting) كانت هتمنع
`firebase deploy --only firestore:indexes` **بالكامل** — الملف مكانش
حتى JSON صالح. اتصلح وتأكدت منه بـ `JSON.parse`.

### 11. `.gitignore` مش موجود إطلاقًا — تم ✅
مفيش `.gitignore` في المشروع نهائيًا. القيم الفعلية في `.env`/`.env.production`
كلها آمنة للنشر العام فعليًا (مفاتيح Firebase وreCAPTCHA وVAPID العامة —
مصممة تكون client-visible حسب توثيق Firebase الرسمي، والحماية الحقيقية
جايه من Security Rules مش من إخفاء المفتاح)، و`GEMINI_API_KEY` فاضي غير
معبّى. لكن بدون `.gitignore` أي `git init && git add .` هيرفع
`node_modules/`, `dist/`, `.env*`, `functions/lib/` كلهم. أُضيف
`.gitignore` أساسي.

⚠️ **قرار محتاج منك**: الملف الجديد بيستثني `.env.production` من git.
لو إنت فعليًا بتعتمد على إن الملف ده يكون committed (نمط شائع لمشاريع
Firebase لأن قيمه عامة أصلًا) وده جزء من الـ CI/CD pipeline بتاعك، شيل
سطر `.env.production` من `.gitignore` بعد ما تتأكد إن مفيش سر حقيقي جواه.

