# TERONK R19 — أدوات جرد وترحيل ملفات Cloudinary الحساسة

## ما تم تنفيذه في هذه المرحلة

1. إضافة `scripts/migrate-sensitive-cloudinary-assets.mjs` لجرد ملفات الهوية وإثباتات الدفع في:
   - `teronk/verifications/`
   - `teronk/promotion-receipts/`
2. الجرد يغطي أنواع الموارد `image`, `raw`, `video` وأنواع التسليم `upload`, `private`, `authenticated` مع pagination.
3. الوضع الافتراضي Read-only. لا يحدث أي تعديل إلا بتمرير `--apply` وتأكيد اسم السحابة حرفيًا عبر `--confirm-cloud`.
4. عند التشغيل الفعلي، يحوّل السكربت نوع التسليم إلى `authenticated` عبر Cloudinary Rename API ويطلب CDN invalidation، ثم يحفظ تقريرًا بخريطة الأصول والروابط القديمة والجديدة.
5. إضافة دليل تشغيل عربي، وأوامر npm، وGuard يمنع إزالة شروط الأمان الأساسية من أداة الترحيل.

## ما لم يتم تنفيذه — لا ندّعي اكتماله

- لم يتم الاتصال بحساب Cloudinary أو جرد الملفات الفعلية؛ لا توجد بيانات اعتماد حساب ضمن بيئة العمل.
- لم يتم تغيير أي ملف في Cloudinary.
- لم يتم تحديث روابط Firestore تلقائيًا.
- لم تتم إعادة تفعيل رفع مستندات الهوية أو إثباتات الدفع.
- لم تكتمل بعد خدمة العرض المصرّح بها قصيرة العمر ولا ربط شاشات التوثيق ولوحة الإدارة بها. لذلك يجب إبقاء المسارات الحساسة مغلقة وعدم تنفيذ `--apply` حاليًا.

## شرط الانتقال للمرحلة التالية

تنفيذ endpoint خلفي يراجع المستخدم وصلاحية المشرف وملكية المستند، ويصدر رابط عرض قصير العمر لملف `authenticated`؛ ثم تعديل `VendorVerificationPanel` و`AdminPanel` وشاشة إثبات الدفع لاستخدام هذا endpoint بدل الروابط العامة المخزنة. بعد ذلك تُختبر صلاحيات المالك/المشرف/المستخدم غير المصرح، ثم ينفذ الجرد الفعلي، وتُراجع خريطة التحويل، وتُحدّث مراجع Firestore، وأخيرًا يتم التحويل على دفعات.

## التحقق المنفذ

- `node --check scripts/migrate-sensitive-cloudinary-assets.mjs` — PASS.
- `bash tests/grep-sensitive-cloudinary-migration.sh` — PASS.
- `bash -n tests/*.sh scripts/*.sh` — PASS.
- JSON parsing لـ `package.json`, `functions/package.json`, `firebase.json`, `firestore.indexes.json` — PASS.

لم يتم تنفيذ TypeScript typecheck أو lint أو build أو Firebase Emulator أو E2E في هذه المرحلة. هذه الإضافة ليست شهادة جاهزية Production.


## R20 — Private delivery implementation
- Added authenticated-only upload policy for verification and payment evidence.
- Added admin/MFA/App Check gated 120-second read URL callable, bound to a Firestore document and an allowlisted field; arbitrary URLs are never accepted.
- Replaced direct client verification submission and promotion-request creation with trusted callable wrappers.
- Added sensitive asset registry writes in the same Firestore transaction as the owning request.
- Admin verification and promotion previews now request temporary URLs instead of rendering stored Cloudinary URLs.
- Cloudinary deletion now addresses the asset's actual delivery type.
- This source change does not migrate existing Cloudinary assets or deploy Functions.
