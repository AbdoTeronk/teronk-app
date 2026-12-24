# TERONK R21 — استكمال بوابات التحقق وتجهيز CI

## ما أُنجز في المصدر

1. إضافة `.github/workflows/ci.yml` لتشغيل بوابات التحقق تلقائيًا على Node 22.19 وJava 21:
   - TypeScript للتطبيق والوظائف.
   - ESLint.
   - Security guards وApp Check parity.
   - Console/secret scans وAdmin MFA audit وnpm audit.
   - اختبارات Cloudinary migration regression.
   - Unit tests.
   - Firestore/Storage Emulator rules tests.
   - Production build.
2. إضافة اختبارات Node مستقلة لأدوات ترحيل Cloudinary:
   - لا يُقبل نجاح Rename إلا إذا أكد Cloudinary `authenticated` ونوع المورد ومعرّف الأصل ورابط التسليم الصحيح.
   - اكتشاف روابط Cloudinary الحساسة التي لا تظهر في تقرير الترحيل.
   - منع ربط الأصل نفسه بمستندين مختلفين.
3. إصلاح أداة تحديث Firestore بحيث لا تكتب رابطًا لمستند ثانٍ إذا كان الأصل مرتبطًا بمستند آخر، وتُظهر الروابط الحساسة التي لم تظهر في تقرير الترحيل.
4. تصحيح دليل Staging: ملف CI يختبر المصدر فقط ولا ينشر إلى Firebase. وجود alias في `.firebaserc` لا يثبت وجود مشروع staging.

## اختبارات أُعيد تنفيذها في هذه البيئة

- جميع Security guard scripts: ناجحة.
- `bash -n scripts/*.sh tests/*.sh`: ناجح.
- `node --check` لسكريبتَي Cloudinary وFirestore migration: ناجح.
- `node --test tests/scripts/cloudinary-migration-validation.test.mjs`: 6/6 ناجحة.
- سلامة ملف ZIP الأصلي: ناجحة.

## ما بقي غير معتمد — ولم أزعم نجاحه

- `npm ci` تعذر إكماله: سجل npm أظهر `EAI_AGAIN` عند الاتصال بـ `registry.npmjs.org`، كما أن البيئة المحلية Node 22.16 أقل من شرط بعض أدوات Lighthouse (22.19+).
- لذلك لم تكتمل TypeScript semantic check أو ESLint أو Production Build أو Vitest أو Firebase Emulator tests.
- CI workflow أُضيف لكنه لم يُشغّل على GitHub؛ يتطلب رفع المشروع إلى مستودع GitHub وتشغيل Actions.
- لا توجد بيانات دخول أو صلاحية لحساب Firebase/Cloudinary الحقيقي، لذلك لم أنشر Functions ولم أغير إعدادات الحسابات أو Firestore ولم أجرِ جردًا/ترحيلًا فعليًا.
- مشروع Spark لا يشغّل Cloud Functions؛ يلزم مشروع staging بخطة تدعم الوظائف قبل اختبارات التكامل.

## بوابة التفعيل

`SENSITIVE_MEDIA_ENABLED=false` تظل كما هي. لا ترفعها إلى `true` قبل اكتمال CI، ونشر staging، واختبارات صلاحيات العرض، وجرد Cloudinary، وتحويل كل أصل حساس، وتحديث Firestore، والتحقق من أن الروابط العامة القديمة لم تعد تعمل.

## الحالة

**R21 يضيف بوابات تحقق واختبارات regression ويقوي أدوات الترحيل. ليس شهادة Production ولا يعني أن أي ملف حساس حُوّل فعليًا.**
