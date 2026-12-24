# تقرير إصلاحات R28

## ما ثبت بالتشغيل الفعلي (في هذه الجلسة)
- `tsc` (واجهة + functions): نظيف. `npm run lint`: نظيف.
- اختبارات الوحدة: 70 ملفًا / 1720 اختبارًا ناجحة (كانت 68 / 1666).
- `test:guards` (8 حراس أمان) + `test:migration-guards` (6/6): ناجحة.
- `vite build` + `build-guard`: ناجح. أكبر chunk: `vendor-firebase-firestore` 491KB (تحت حد 500KB؛ لا يمكن تقسيم Firestore SDK).

## الإصلاحات
1. **src/lib/url-safety.ts (حرجة)** — أُعيدت كتابته حول `createMediaUrlValidator(policy)`:
   - يقبل `res.cloudinary.com/<cloud-name-الخاص-بك>/...` فقط (تطابق كامل للمقطع الأول، لا بادئة).
   - يرفض: سحابات Cloudinary لعملاء آخرين، `cloud-evil`، اختلاف حالة الأحرف، `..` و`%2e%2e`، `res.cloudinary.com.evil.io`، `evilres.cloudinary.com`، `user@host`، المنافذ غير الافتراضية، `http`/`javascript:`/`data:`، الشرطة المائلة العكسية، أحرف التحكم.
   - الـpin يُطبَّق الآن على كل نطاقات Cloudinary (لا `res.cloudinary.com` فقط) وعلى bucket الخاص بـ Firebase Storage عند ضبطه.
   - لم يُوسَّع أي نطاق. الإصلاح ليس توسيع قائمة بل تحديد دقيق.
2. **عزل الاختبارات (عالية)** — `vitest.config.ts` يصفّر `VITE_CLOUDINARY_CLOUD_NAME` و`VITE_FIREBASE_STORAGE_BUCKET`؛ اختبارات الأمان الجديدة (39) تستخدم policy صريحة فلا تتأثر بـ `.env.local`.
3. **vite.config.ts** — تحذير صريح عند بناء إنتاج بدون `VITE_CLOUDINARY_CLOUD_NAME` (كان الـpin يتعطل بصمت).
4. **npm (عالية)** — overrides محددة لـ `glob`/`minimatch`: 15 → 8 ثغرات (كلها متوسطة، كلها داخل أدوات تطوير `firebase-tools`/`google-gax`، **0 في dependencies الإنتاج**). المتبقي يتطلب ترقية من upstream.
5. **اختبارات الوظائف الأساسية (عالية)** — `tests/unit/core-features.dataservice.test.ts` (15): إضافة منتج (لا يمكن للعميل ترقية/اعتماد نفسه أو تزوير العدادات، تحقق البريد، مهلة دقيقتين)، الخدمات والنقل (لا بيانات وهمية في الإنتاج)، التقييمات (نطاق 1–5، حد 1000 بايت UTF-8، منع تقييم إعلانك/التكرار/بدون تواصل)، البلاغات، الإعلانات (عبر callable الخادم فقط).

## لم يُنفَّذ / غير مؤكد — يتطلب Firebase الحقيقي
- **اختبار Firebase الفعلي (Rules/Firestore):** غير ممكن هنا؛ تنزيل Firestore Emulator محجوب (storage.googleapis.com). شغّل محليًا: `npm run test:rules` ثم `firebase deploy --only firestore:rules,firestore:indexes`.
- **رفع الصور بدون unsigned:** الكود يعتمد على `createCloudinaryUploadSignature` (Cloud Function). على **Spark لا توجد Functions** → الرفع سيفشل حتى ترقية Blaze (أو مُوقِّع خارجي). هذا قيد معماري، لم أُعدّل الحماية لتجاوزه. بعد Blaze: `tests/e2e/cloudinary-integration.spec.ts`.
- **كذلك على Spark:** `submitPromotionRequest` (الإعلانات المدفوعة) يمر عبر Function فقط؛ والمنتجات تُنشأ بحالة `pending` (R22) فتحتاج اعتمادًا إداريًا عبر Function.
- **ثغرات npm الـ8 المتبقية** وبقية الـ738 نصًا غير المترجمة (مشروع i18n مرحلي) لم تُعالج.
- مراجعة `functions/src` و`firestore.rules` سطرًا بسطر لم تُنجز (طلب المراجعة العميقة السابق).

---
# إضافة: رفع الصور إلى Firebase Storage (نسخة Spark المجانية)

## ما تغيّر
- `storage.rules`: كتابة للمالك فقط (uid في المسار) + بريد مفعّل + صور JPEG/PNG/WebP/GIF ≤ 5MB وفيديو ≤ 50MB (مجلد المنتجات فقط) + **إنشاء فقط (لا استبدال)** + منع SVG/HTML + رفض كل مسار آخر.
  - المنتجات والصور الشخصية: قراءة عامة. الإيصالات ومستندات التوثيق: قراءة للمالك أو الأدمن فقط (GIF مرفوض لها).
- `src/lib/storage-upload.ts` (جديد): تحقق + مسار `teronk/<نوع>/<uid>/<uuid>.<امتداد من MIME>` + رفع مع نسبة التقدم.
- `src/lib/cloudinary.ts`: `uploadToCloudinary` (الاسم محفوظ حتى لا تتغير الشاشات) يرفع الآن إلى Storage. حُذف مسار Cloudinary الموقّع، ولا يوجد unsigned/preset.
- `url-safety.ts` + `product.schema.ts` + تحقق الصورة الشخصية: يقبلون رابط Storage لـ bucket مشروعك فقط.
- CSP: أُضيف `firebasestorage.googleapis.com` إلى `img-src` (firebase.json، firebase.spark.json، ssr.ts).
- الحارس `grep-cloudinary-signer-hardening.sh` حُدّث ليتحقق من قواعد Storage بدل بروكسي Cloudinary.

## التحقق المنفّذ
tsc / lint / guards / 1743 اختبار وحدة (71 ملفًا) / build + build-guard: ناجحة. جديد: `storage-upload.test.ts` (23) + `tests/rules/storage-deny-all.test.ts` أُعيدت كتابته (15 حالة) **لم تُشغَّل** (يلزم Emulator).

## النشر (من مجلدك، شغّلها أنت)
```
npm run test:storage-rules            # اختبار القواعد على Emulator
firebase deploy --only storage,hosting
```
أول نشر لقواعد Storage التي تقرأ Firestore: قد يطلب Firebase CLI الموافقة على منح دور IAM — وافق.

## تنبيهات
- رابط التنزيل في Storage يحتوي token؛ الإيصالات والمستندات تُحمَّل بالرابط لمن يملكه. لا تعرضه لغير المالك/الأدمن. القواعد تحمي القراءة المباشرة بالمسار فقط.
- طلبات الترويج والتوثيق التي تمر عبر Cloud Functions (Spark) ما زالت لا تعمل؛ الرفع نفسه صار يعمل.
- احذف `VITE_CLOUDINARY_UNSIGNED_PRESET` من `.env` وعطّل preset `teronk_unsigned` في لوحة Cloudinary. الصور القديمة على Cloudinary ما زالت تُعرض.
- غير مؤكد: عمل الرفع فعليًا على مشروعك (يعتمد على تفعيل Storage، وقد ذكرت أنه مفعّل).
