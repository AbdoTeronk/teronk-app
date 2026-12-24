# تقرير إصلاحات TERONK V70 — R18

**المصدر:** `TERONK_V70_HARDENED_v19_R17_FIXED.zip`  
**الناتج:** R18 Security Remediation  
**الحالة:** تحسينات الكود منفذة؛ النسخة غير معتمدة إنتاجيًا حتى اكتمال اختبارات التشغيل والنشر الخارجي.

## الإصلاحات المنفذة

1. **Cloudinary URL validation:** فرض HTTPS، والمضيف الرسمي، واسم السحابة المحدد في إعدادات الخادم، ونوع المورد، ومجلد المالك، والامتدادات المسموحة. رُفضت الروابط ذات query/hash أو بيانات اعتماد أو مسارات غير قانونية.
2. **Asset IDs:** استبدال تحويل `/` إلى `_` بمعرّف SHA-256 مشتق من `resourceType:publicId` لتجنب تصادمات المعرّفات.
3. **Atomic asset registry:** إنشاء سجلات وسائط صور/فيديو المنتج داخل معاملة Firestore نفسها التي تنشئ المنتج؛ لا يوجد الآن مسار post-commit best-effort لتسجيل وسائط المنتج.
4. **Orphan lifecycle:** إضافة triggers لحذف المنتجات وطلبات التوثيق وطلبات الترويج، مع retry. تبقى سجلات الوسائط موجودة إذا فشل حذفها من Cloudinary، وتُعاد المحاولة في دورة التنظيف التالية.
5. **Cloudinary secret binding:** ربط مفاتيح Cloudinary السرية بوظائف التنظيف والاحتفاظ المجدولة التي تستعملها.
6. **GDPR/retention:** إضافة مسح `idImageUrl` ضمن إخفاء بيانات التوثيق، ووضع أصول التوثيق في قائمة التنظيف. إصلاح نطاق تنظيف الملفات حتى لا يحذف صور المنتجات أو الصورة الشخصية للمستخدم أثناء تنظيف مستندات الهوية.
7. **Moderation fail-closed:** إزالة مسار الموافقة غير المشروطة. أي إشارة مخالفة أو تكرار أو خطورة عالية تنقل الإعلان إلى `pending` بدل نشره تلقائيًا.
8. **توصيف دقيق لفحص الصور:** أزيل ادعاء أن التطبيق يملك فحصًا آليًا لمحتوى الصور؛ لا يوجد حاليًا مصنّف صور أو Webhook يثبت نتيجة هذا الفحص.
9. **Sensitive media fail-closed:** إيقاف رفع/تقديم مستندات الهوية وإثباتات الدفع مؤقتًا، ورفض الروابط العامة القديمة عند إرسال طلب توثيق أو إثبات دفع. السبب أن توقيع الرفع لا يجعل رابط Cloudinary خاصًا، وأن تسليم `upload` الافتراضي عام. لا يُعاد تفعيل هذه الوظائف إلا بعد authenticated delivery وروابط قراءة مؤقتة مصرح بها.
10. **Dependency pinning:** تثبيت الإصدارات المباشرة الحرجة في `package.json` وملفات lock، وإصلاح سكربت فحص التثبيت الذي كان يتعطل بسبب تحليل JSON عبر `grep`.
11. **Documentation and guards:** تحديث سياسة Cloudinary، وقاعدة البيانات، والتوثيق، وإضافة `tests/grep-cloudinary-asset-lifecycle.sh` إلى `test:guards`.

## الاختبارات المنفذة

| الاختبار | النتيجة |
|---|---|
| No legacy admin guards | ناجح |
| منع unsigned Cloudinary client upload | ناجح |
| App Check على 55 callable | ناجح |
| Direct email/password auth guard | ناجح؛ 4 نقاط مسموح بها ضمن وضع Spark |
| Function invoker parity | ناجح؛ 55 callable |
| Cloudinary signer hardening guard | ناجح |
| Cloudinary asset lifecycle guard | ناجح |
| Shell syntax (`bash -n`) | ناجح |
| JSON validation | ناجح |
| Secret scan | 0 نتائج |
| Console log audit | 0 console statements |
| Dependency pinning | ناجح مع تحذيرات npm audit وnpm ls |
| TypeScript/TSX syntax transpilation | 326 ملفًا؛ صفر أخطاء صياغة |

## اختبارات لم تكتمل

تعذر إكمال `npm ci` لأن بيئة التنفيذ لم تستطع الوصول إلى npm registry (`EAI_AGAIN`) بعد محاولة التثبيت؛ كما أن المحاولة الأولى اصطدمت بشرط Node `>=22.19.0` الخاص ببعض أدوات Lighthouse. لذلك لم يتم إثبات:

- TypeScript semantic typecheck.
- ESLint.
- Production build.
- Firebase Emulator rules tests.
- Functions integration tests.
- Staging E2E.
- Dependency audit موثوق بعد اكتمال تثبيت الحزم.

اختبار transpilation المذكور أعلاه يفحص الصياغة فقط، ولا يحل محل TypeScript typecheck.

## بوابات خارجية إلزامية قبل النشر

1. نشر Cloud Functions على خطة Firebase تدعمها، وضبط أسرار Cloudinary في Secret Manager.
2. نشر Firestore rules وindexes.
3. حصر ملفات الهوية وإثباتات الدفع التي رُفعت قبل R18؛ هذا التعديل لا يغير خصوصية الملفات القديمة. يجب جعلها private/authenticated أو حذفها من Cloudinary ومراجعة الروابط المخزنة في Firestore.
4. بناء مسار authenticated delivery مع endpoint يصدر روابط قراءة قصيرة الأجل بعد تحقق صلاحيات المالك/المراجع. بعدها فقط يمكن إعادة تفعيل التوثيق وإثباتات الدفع.
5. وضع حد فعلي لحجم الرفع عبر proxy موثوق أو ضوابط حساب/مزود مناسبة؛ فحص المتصفح وحده قابل للتجاوز.
6. تشغيل الاختبارات الكاملة على جهاز مجهز بـ Node متوافق، والحزم، وJava/Firebase Emulator.

**القرار:** R18 أكثر صرامة من R17 في نقاط ملكية الوسائط، الذرّية، التنظيف، ومراجعة الإعلانات. لكنها ليست Production Certified بعد، وبعض وظائف المستندات الحساسة معطلة عمدًا حتى لا تستمر في استخدام روابط عامة.
