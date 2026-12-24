# 🚀 دليل النشر الكامل — Google Chrome + Google Play (Teronk V70)

> دليل عملي خطوة-بخطوة لنشر التطبيق على **Chrome Web Store** (كـ PWA) و**Google Play** (كـ TWA/Android).
> اقرأ أولاً: `V70_COMPREHENSIVE_AUDIT_REPORT_AR.md` (ما تم إصلاحه ولماذا).

---

## المرحلة صفر — تجهيز الإعدادات (مرة واحدة)

### 0.1 متغيرات البيئة الإنتاجية
انسخ القالب واملأه:
```bash
cp env.production.template .env.local
```
| المتغير | المصدر |
|---------|--------|
| `VITE_FIREBASE_*` (7 قيم) | Firebase Console → Project Settings → Your apps → Web app |
| `VITE_RECAPTCHA_SITE_KEY` | Firebase Console → App Check → Apps → reCAPTCHA Enterprise |
| `VITE_FIREBASE_VAPID_KEY` | Firebase Console → Cloud Messaging → Web Push certificates |
| `VITE_SENTRY_DSN` / `VITE_SENTRY_RELEASE` | Sentry → project DSN (الrelease = git SHA عبر CI) |
| `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` | Cloudinary Dashboard (المفتاح السري عبر functions:secrets) |

> ⚠️ أي شيء يبدأ بـ `VITE_` **يسافر إلى كل متصفح** — لا تضع أسراراً حقيقية فيه أبداً.
> الأسرار الخادمية تُضبط عبر: `firebase functions:secrets:set NAME`

### 0.2 خطة Firebase
- الخطة المجانية (Spark) تكفي **للإطلاق الأساسي** — كل الوظائف الحرجة تعمل عبر مسارات FREE_TIER.
- **بعد الإطلاق** يُنصح بالترقية لـ Blaze (الدفع حسب الاستخدام — بحدود مجانية سخية) لتفعيل:
  - كل الـ 55 Cloud Function (مدفوعات بطاقات، بحث جغرافي متقدم، تصدير بيانات كامل، حذف خادمي).
  - reCAPTCHA Enterprise الخادمي + حدود sitemap.
- عند الترقية: غيّر `FREE_TIER_MODE` إلى `false` في `src/lib/free-tier-flags.ts` — كل المسارات الخادمية تتفعل تلقائياً.

### 0.3 بناء ونشر Firebase
```bash
npm ci                      # تثبيت نظيف
npm run build:prod          # typecheck + lint + guards + tests + build
firebase deploy --only hosting,firestore:rules,firestore:indexes,storage
firebase deploy --only functions   # فقط عند توفر Blaze
```
بعد النشر تحقق: `npm run health:probe` + افتح الموقع وتأكد من Headers (F12 → Network → Response Headers يجب أن ترى CSP/HSTS).

---

## المرحلة أ — النشر على Google Chrome (Chrome Web Store)

Teronk **PWA مُستضاف** — النشر على CWS يتم عبر **رابط الموقع** لا ملف مضغوط:

### أ.1 شروط التثبيت (مكتملة ✅)
- [x] Manifest كامل (اسم/أيقونات 192+512/standalone/start_url)
- [x] Service Worker بصفحة offline
- [x] لقطات PNG حقيقية (narrow + wide) — أُضيفت في هذه النسخة
- [x] HTTPS إلزامي (Firebase Hosting افتراضي)

### أ.2 خطوات الرفع
1. **جهّز الأصول** (مجلد `store-assets/` — أنشئه):
   - أيقونة المتجر: **128×128 PNG** (قلّص `public/icons/icon-512.png`).
   - لقطات متجر: **1280×800** أو **640×400** (صوّر شاشات حقيقية من الموقع المنشور).
   - لقطة صغيرة اختيارية 440×280.
2. ادفع **5$ رسوم تسجيل مطور** (مرة واحدة) على [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole).
3. اختر **"New item" → "Hosted PWA"** ثم أدخل رابط موقعك المنشور (`https://teronk.com`).
   - إن لم يظهر خيار Hosted PWA لحسابك بعد، استخدم [PWABuilder Chrome packaging](https://www.pwabuilder.com/) لخيار "Store package → Chrome" الذي يولّد حزمة قابلة للرفع.
4. املأ **Privacy tab**:
   - `Single purpose`: "سوق زراعي لبيع وشراء المحاصيل والمعدات" 
   - `Permission justifications`: لا تصرح بأذونات حساسة (الموقع الجغرافي اختياري-بالموافقة الآن — اذكره كـ "اختياري لعرض طقس المنطقة").
   - أعلن استعلام البيانات: Firebase (مستضيف)، Sentry (أخطاء)، Cloudinary (صور).
5. **Distribution**: نشر عام + ربط موقعك.
6. أرسل للمراجعة (عادة 1–3 أيام لـ PWA).

### أ.3 بعد القبول
- أضف شارة المتجر في موقعك (Footer).
- حدّث الرابط في `docs/` وصفحة الخصوصية.

---

## المرحلة ب — النشر على Google Play (TWA عبر Bubblewrap/PWABuilder)

**TWA (Trusted Web Activity)** = يغلّف موقعك PWA داخل تطبيق Android أصلي — بدون إعادة كتابة الكود، والقياس والتحديثات تبقى من الويب.

### ب.1 الشروط المسبقة (مُرضية في هذه النسخة ✅)
- [x] **حذف الحساب داخل التطبيق يعمل** (كان الحاجز الأكبر — أُصلح بمسار عميل كامل)
- [x] سياسة خصوصية بعمق `/privacy` (مطلوب رابطاً في Play Console)
- [x] أذونات محترمة: الموقع الجغرافي باختيار صريح، الإشعارات بموافقة + كتم 30 يوم
- [x] Service Worker + Manifest + أيقونات maskable

### ب.2 خطوات التغليف — عبر PWABuilder (الأسهل)
1. افتح [pwabuilder.com](https://www.pwabuilder.com) وأدخل رابط موقعك → Analyze.
2. تأكد أن النتيجة تظهر ✅ لكل الفحوصات (Manifest/SW/Security).
3. **Package for stores → Android** مع:
   - `Package ID`: `com.teronk.app`
   - `App name`: تيرونك — Teronk
   - `Signing key`: دع PWABuilder يولّد **upload key** (احتفظ به في مكان آمن جداً — فقدانه = فقدان التحديث).
4. ستحصل على `app-release-signed.aab` + مجلد فيه **`assetlinks.json`**.

### ب.3 ربط الموقع بالتطبيق (Digital Asset Links) — إلزامي
1. من مخرجات PWABuilder، خذ محتوى `assetlinks.json` الخاص بمفتاحك.
2. استبدل محتوى `public/.well-known/assetlinks.json` في المشروع (يوجد قالب جاهز).
3. احسب بصمة SHA-256 بمفردها إن أردت يدوياً:
```bash
keytool -list -v -keystore upload-keystore.jks -alias teronk | grep SHA256
```
4. أعد النشر: `firebase deploy --only hosting`، وتحقق: `https://teronk.com/.well-known/assetlinks.json`

### ب.4 خطوات Play Console
1. أنشئ تطبيقاً جديداً → **App name**: تيرونك (Teronk) / **Type**: Shopping / **Free**.
2. **App content** (نموذج التصريح):
   - Privacy policy: `https://teronk.com/privacy`
   - **Account deletion** (إلزامي): ضع `https://teronk.com` + اذكر أن الحذف متاح داخل التطبيق من الملف الشخصي → خصوصية بياناتك. ✅ يعمل فعلياً.
   - Data Safety: أعلن جمع (الاسم، البريد، الهاتف اختياري، الصور، معرفات الجهاز للإشعارات، بيانات الموقع الاختيارية) — كلها "يمكن للمستخدم حذفها".
   - Content rating، Target audience، Ads: لا إعلانات.
3. **Store listing**: أيقونة 512×512 (`public/icons/icon-512.png`)، لقطة مميزة 1024×500، لقطات هاتف 2–8 (استخدم لقطات المشروع أو صوّر الشاشات الحقيقية)، وصف عربي+إنجليزي.
4. **Production → Create release**: ارفع `app-release-signed.aab`.
5. أرسل للمراجعة (1–7 أيام).

### ب.5 (بديل متقدم) Bubblewrap CLI
```bash
npm i -g @bubblewrap/cli
bubblewrap init --manifest https://teronk.com/manifest.json
bubblewrap build
```

---

## المرحلة ج — قائمة تحقق ما قبل الضغط على "نشر"

### أمان
- [ ] `.env.local` غير مضغوط في أي مكان ولا مرفوع للريبو
- [ ] `firebase functions:secrets:set` لكل من: STRIPE_SECRET_KEY، PAYMOB_AUTH_TOKEN، CLOUDINARY_API_SECRET، SENTRY_DSN، RECAPTCHA_ENTERPRISE_API_KEY، AUTH_CHALLENGE_ENCRYPTION_KEY، PAYMOB_HMAC_SECRET
- [ ] App Check: فعّل **Enforce** في Console بعد أسبوع من التشغيل الراقب
- [ ] فعّل **Firestore backups** اليومية (Console → Disaster recovery)
- [ ] رفع `vite.config.ts` Sentry مع VITE_SENTRY_RELEASE = git SHA

### جودة
- [ ] اختبار يدوي: تسجيل → إضافة منتج → تعليق → تقييم → حذف حساب (المسار الجديد!)
- [ ] اختبار زر الرجوع في كل الشاشات (الإصلاح الجديد)
- [ ] Lighthouse على الموقع المنشور (الأداء/PWA/SEO/إتاحة ≥ 90)

### قانوني
- [ ] تحديث تاريخ "آخر تحديث" في سياسة الخصوصية إن لزم
- [ ] أرقام تواصل دعم حقيقية في Play Console
- [ ] سياسة استرداد المدفوعات واضحة في /terms (Play حساس للمشتريات داخل التطبيق — حالياً الدفع خارجي يدوي؛ إن فعّلت Stripe لاحقاً استخدم Digital Goods وفق سياسة Play)

---

## المرحلة د — بعد النشر (أسبوع المتابعة)

1. **Sentry**: راقب أخطاء أول 100 مستخدم — لا شيء أعلى من warn متوقع.
2. **App Check metrics**: نسبة الطلبات الموثقة — إن كان الإنفورس سيُسكّع مستخدمين حقيقيين أرجئه.
3. **Play vitals**: ANR/Crash أقل من 1.5%/0.3%.
4. **الاحتيال**: راجع Admin → بلاغات أول أسبوع (مسارات FREE_TIER تعتمد على مراجعة بشرية).
5. جدول مهام ما بعد الإطلاق الموصى به:
   - تفعيل Blaze + نشر Functions + FREE_TIER_MODE=false
   - اختبار reCAPTCHA Enterprise حيّاً + إزالة soft-pass
   - تحديث حزمة اختبارات القواعد الـ54 القديمة
   - ربط الوسيط الأمني الميت أو حذفه

---

## استكشاف أخطاء سريع

| المشكلة | السبب المرجح | الحل |
|---------|--------------|------|
| صفحات المنتجات 404 بعد النشر | نسيان deploy functions مع region الجديد | `firebase deploy --only functions` ثم تحقق من region في Console |
| `TERONK-CSP` أخطاء كتلة في Console | تغيّر هاشات style بعد تعديل CSS مباشر | حدّث الهاشات في `firebase.json` + `functions/src/seo/ssr.ts` معاً |
| Play يرفض TWA "site not associated" | assetlinks.json لا يطابق البصمة | أعد الحساب بالمفتاح النهائي المستخدم في التوقيع |
| حذف الحساب يطلب إعادة دخول دائماً | سجل المصادقة قديم >5 دقائق | سلوك مقصود (أمان) — المستخدم يعيد الدخول مرة واحدة ثم يحذف |
| إشعارات لا تصل | Spark بلا Functions → FCM send غير متاح | متوقع — تفعّل مع Blaze تلقائياً |
