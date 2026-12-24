# تقرير إصلاح TERONK R22 — وضع Firebase Spark

## الملفات التي عُدّلت

1. `src/lib/data-service.ts`
   - إنشاء الإعلانات الجديدة بحالة `pending` بدل اعتمادها تلقائيًا.
   - لا يمنح العميل موافقة ذاتية على الإعلان.

2. `firestore.rules`
   - قاعدة إنشاء المنتج تشترط `moderationStatus == 'pending'`.
   - تظل الموافقة محصورة في مسار صلاحيات الإدارة الموثوقة واشتراطات MFA الموجودة.

3. `src/lib/search.ts` و`src/components/MarketplaceView.tsx`
   - تمييز فشل خدمة البحث عن نتيجة البحث الصحيحة الفارغة.
   - عند غياب Cloud Function على Spark، يعود السوق إلى نتائج الصفحة المحلية بدل عرض قائمة فارغة مضللة.

4. `src/components/ServicesView.tsx` و`src/components/TransportView.tsx`
   - إزالة التقييم الافتراضي الوهمي 5 نجوم.
   - عرض «لا توجد تقييمات» عند عدم وجود تقييم فعلي.

5. `src/lib/price-service.ts` و`src/components/MarketplaceView.tsx`
   - البيانات الاحتياطية الثابتة تظل استرشادية وقديمة، ولا تُعرض كتحديث حدث الآن.
   - إخفاء وقت التحديث إذا لم يوجد توقيت موثوق من المصدر.
   - إظهار حالة واضحة للبيانات القديمة.

6. `tests/rules/product-throttle.test.ts`
   - تحديث بيانات الاختبار لتتفق مع حالة الإعلان المبدئية الجديدة `pending` ووجود `hidden: false`.

## نتائج التحقق المنفذة

- فحص سلامة ZIP الأصلي: ناجح.
- حراس الأمان الثابتة: ناجحة، بما فيها منع الرفع غير الموقّع، App Check على 57 callable، تقوية Cloudinary، وحماية ترحيل الملفات الحساسة.
- اختبارات أدوات ترحيل Cloudinary: 6/6 ناجحة.
- تحقق JSON لملفات `firebase.json` و`firebase.spark.json` و`firestore.indexes.json`: ناجح.

## قيود لم يُدّعَ تجاوزها

- لم يُنفذ `npm ci` أو TypeScript/Lint/Production Build أو اختبارات Firestore Emulator؛ مجلد `node_modules` غير موجود في بيئة الفحص، وإصدار Node المتاح 22.16.0 بينما المشروع يتطلب إصدارًا أحدث حسب قفل الاعتماديات.
- لم يتم الاتصال بمشروع Firebase أو نشر Rules/Indexes أو تعديل إعدادات Cloudinary.
- البحث الجغرافي، إنشاء روابط رفع Cloudinary الموقعة، طلبات الترويج، وإجراءات الإدارة الحساسة تعتمد على Cloud Functions/صلاحيات موثوقة غير متاحة في Spark. لم يتم تجاوزها بفتح صلاحيات العميل.
- أسعار سوق العبور لن تتحدث تلقائيًا على Spark من دون مصدر تحديث يعمل؛ تم تحسين عرض التقادم فقط، وليس إنشاء مصدر أسعار حي بديل.
- يجب نشر فهارس Firestore الموجودة في `firestore.indexes.json` إلى المشروع الصحيح؛ وجودها داخل ZIP لا يعني أنها منشورة بالفعل.

## إجراء النشر الخاص بـ Spark

استخدم إعداد Spark للـ Hosting:

```bash
firebase deploy --only hosting --config firebase.spark.json
```

ونشر الفهارس/القواعد يكون بعد مراجعتها واستهداف المشروع الصحيح صراحةً؛ لا تنشر `firebase.json` على Spark لأنه يتضمن إعادة توجيه إلى Functions.
