// ============================================================
//  V21 Phase 20 — Arabic locale dictionary (default / RTL)
// ============================================================
//
//  Every key here MUST also exist in en.ts / fr.ts / tr.ts. The `t()`
//  helper falls back to `en` then to the key itself, so a missing key
//  never crashes a render — but it will show as English to an Arabic
//  user, so keep the four files in sync when adding keys.
// ============================================================

export const ar: Record<string, string> = {
  // App / brand
  'app.name': 'تيرونك',
  'app.tagline': 'السوق الزراعي الذكي',

  // Top-level nav (BottomNav tabs)
  'nav.market': 'السوق',
  'nav.transport': 'النقل',
  'nav.add': 'إضافة',
  'nav.lands': 'أراضي',
  'nav.services': 'خدمات',

  // Auth
  'auth.login': 'تسجيل الدخول',
  'auth.signup': 'حساب جديد',
  'auth.logout': 'تسجيل الخروج',
  'auth.google': 'الدخول بحساب Google',
  'auth.email': 'البريد الإلكتروني',
  'auth.welcome': 'مرحباً بك',

  // Product / listing actions
  'product.search': 'ابحث عن محصول، مزارع، منطقة...',
  'product.addToFavorites': 'إضافة للمفضلة',
  'product.removeFromFavorites': 'إزالة من المفضلة',
  'product.report': 'الإبلاغ عن الإعلان',
  'product.rateSeller': 'قيّم البائع',
  'product.views': 'عدد المشاهدات',
  'product.likes': 'إعجابات',
  'product.contactSeller': 'تواصل مع البائع',
  'product.underReview': 'منتجك قيد المراجعة',
  'product.pendingModeration': 'هذا المنتج قيد المراجعة من قبل الإدارة',
  'product.featured': 'مميز',
  'product.new': 'جديد',
  'product.soldOut': 'تم البيع',
  'product.verifiedSeller': 'موثّق',

  // Generic form labels
  'form.title': 'العنوان',
  'form.description': 'الوصف',
  'form.price': 'السعر',
  'form.quantity': 'الكمية',
  'form.location': 'الموقع',
  'form.farmerName': 'اسم المزارع / البائع',
  'form.phone': 'رقم الهاتف للتواصل',
  'form.submit': 'إرسال',
  'form.cancel': 'إلغاء',
  'form.required': 'هذا الحقل مطلوب',

  // Error messages (translated by code if possible)
  'errors.network': 'تعذّر الاتصال بالإنترنت — تحقق من الشبكة',
  'errors.unauthorized': 'يجب تسجيل الدخول أولاً',
  'errors.forbidden': 'ليس لديك صلاحية للقيام بهذا الإجراء',
  'errors.notFound': 'العنصر غير موجود',
  'errors.rateLimit': 'تجاوزت الحد المسموح — حاول مرة أخرى بعد قليل',
  'errors.unknown': 'حدث خطأ غير متوقع، حاول مرة أخرى',

  // Cookie consent
  'consent.title': 'نستخدم ملفات الارتباط',
  'consent.acceptAll': 'قبول الكل',
  'consent.essentialOnly': 'الضرورية فقط',
  'consent.manage': 'إدارة',
  'consent.analytics': 'تحليلات',
  'consent.marketing': 'تسويق',
  'consent.necessary': 'ضرورية',

  // Legal pages
  'privacy.title': 'سياسة الخصوصية',
  'terms.title': 'شروط الخدمة',

  // Profile / account actions
  'profile.exportData': 'تصدير بياناتي',
  'profile.deleteAccount': 'حذف الحساب',
  'profile.deleteConfirm': 'تأكيد حذف الحساب نهائياً؟',
  'profile.deleteWarning': 'لا يمكن التراجع عن هذا الإجراء.',

  // Admin panel tabs + widgets
  'admin.dashboard': 'لوحة التحكم',
  'admin.users': 'المستخدمون',
  'admin.products': 'المنتجات',
  'admin.reports': 'البلاغات',
  'admin.reviews': 'التقييمات',
  'admin.comments': 'التعليقات',
  'admin.verifications': 'طلبات التوثيق',
  'admin.promotions': 'الإعلانات المميزة',
  'admin.auditLogs': 'سجلات التدقيق',
  'admin.systemHealth': 'صحة النظام',
  'admin.moderationQueue': 'قائمة المراجعة',
  'admin.riskScore': 'درجة المخاطر',
  'admin.approve': 'اعتماد',
  'admin.reject': 'رفض',
  'admin.healthNotConfigured': 'عنوان فحص الصحة غير مُعد',
  'admin.healthConfigureHint': 'قم بضبط متغير البيئة HEALTH_CHECK_URL لتشغيل الفحص.',
  'admin.healthApi': 'حالة الـ API',
  'admin.healthRegion': 'المنطقة',
  'admin.healthVersion': 'الإصدار',

  // A11y-friendly icon labels (translated)
  'a11y.close': 'إغلاق',
  'a11y.back': 'رجوع',
  'a11y.toggleDarkMode': 'تبديل الوضع الداكن',
  'a11y.skipToContent': 'تخطَّ إلى المحتوى الرئيسي',
  'a11y.openNotifications': 'التنبيهات والإشعارات',
  'a11y.openProfile': 'حسابي',
  'a11y.shareProduct': 'مشاركة المنتج',
  'a11y.downloadMedia': 'تحميل الوسائط',
  'a11y.communityQa': 'سؤال زملاء',

  // Marketplace strings
  'market.latestListings': 'أحدث الإعلانات',
  'market.adsCount': '{count} إعلان',
  'market.noMatch': 'لا توجد إعلانات مطابقة',
  'market.clearFilters': 'مسح البحث والفلاتر',
  'market.loadMore': 'تحميل المزيد',
  'market.loading': 'جاري التحميل...',

  // V23-FRONTEND-SEARCH-GEO — server-side search + geo toggle strings.
  // Used by MarketplaceView's debounced server search + the "Use my
  // location" geo button. The `search.locationDenied` key is also used
  // by the useUserLocation hook in src/lib/geo.ts as the localized
  // permission-denial / unavailable / timeout error message.
  'search.searching': 'جارٍ البحث\u2026',
  'search.useLocation': 'استخدم موقعي',
  'search.locationDenied': 'تم رفض إذن الموقع',
  'search.radius': 'نطاق البحث',
  'search.noResults': 'لا توجد نتائج',
  'search.serverResults': 'عرض نتائج الخادم',

  // V23-PAYMENTS-PAYMOB — payment method chooser (Stripe vs Paymob).
  // Used by PromotionPackages' "Choose payment method" section + the
  // opening-window spinner + the cancelled toast. Arabic strings UTF-8.
  'payment.chooseMethod': 'اختر طريقة الدفع',
  'payment.payWithCard': 'ادفع بالبطاقة',
  'payment.payWithPaymob': 'ادفع عبر Paymob (طرق محلية)',
  'payment.openingWindow': 'جاري فتح نافذة الدفع…',
  'payment.cancelled': 'تم إلغاء الدفع',

  // VIP Corporate Package Banner
  'vip.title': 'باقة الشركات الكبيرة',
  'vip.features': 'بانر ترويجي كبير داخل التطبيق · إعلان ثابت في الصفحة الرئيسية · رعاية قسم كامل',
  'vip.price': '10,000',
  'vip.perMonth': 'ج.م / شهر',
  'vip.cta': 'اعرض الآن',
  'vip.badge': 'الأعلى طلباً للشركات',
  'app.loading': 'جاري تحميل سوق تيرونك الزراعي...',
  'app.standaloneActive': 'تطبيق تيرونك الذكي نشط',
  'app.browserView': 'العودة لوضع المتصفح',
  'app.installReady': 'تطبيق تيرونك الذكي (Teronk App) جاهز للتثبيت والتشغيل المستقل!',
  'app.installApp': 'تثبيت التطبيق 📱',
  'app.installed': 'مثبّت ✓',
  'app.phoneView': 'تفعيل وضع الهاتف',
  'install.title': 'معالج تثبيت تطبيق تيرونك',
  'install.desc': 'جاري تهيئة الحزمة وتفعيل وضع العمل بلا إنترنت...',
  'install.completed': 'اكتمل التثبيت!',
  'install.installing': 'جاري التثبيت...',
  'install.launch': 'تشغيل التطبيق الآن 🚀',
  'install.wait': 'جاري التثبيت... الرجاء الانتظار',
  'status.offline': 'أنت غير متصل بالإنترنت — بعض الميزات قد لا تعمل',
  'verify.needEmail': 'من فضلك فعّل بريدك الإلكتروني عشان تقدر تنزل إعلانات — تحقق من صندوق الوارد',
  'verify.resendLink': 'إعادة إرسال رابط التفعيل',
  'verify.sending': 'جارٍ الإرسال...',
  'auth.needLogin': 'سجّل دخولك الأول عشان تنزل إعلان 🌾',
  'auth.needVerify': 'فعّل بريدك الإلكتروني الأول عشان تقدر تنزل إعلان 📧',
  'auth.verifySent': 'تم إرسال رابط التفعيل — تحقق من بريدك 📧',
  'auth.verifyFailed': 'تعذّر إرسال الرابط، حاول تاني بعد شوية',
  'auth.welcomeBack': 'أهلاً بك يا {name}! 🌾',
  'product.published': 'تم نشر إعلانك بنجاح! 🎉',
  'product.deleted': 'تم حذف الإعلان 🗑️',
  'product.deleteFailed': 'تعذّر حذف الإعلان — حاول تاني',
  'product.rateLimit': 'تجاوزت الحد المسموح (10 إعلانات/ساعة)، حاول تاني بعد شوية',
  'product.publishFailed': 'فشل نشر الإعلان، حاول مرة أخرى',
  'product.loadMoreFailed': 'تعذّر تحميل المزيد من الإعلانات',
  'product.promoteHint': 'لإكمال ترويج هذا الإعلان: افتح ملفك الشخصي، اختر الإعلان، وأكمل خطوات الدفع ⭐',
  'comment.rateLimit': 'أنت تكتب تعليقات بسرعة كبيرة، حاول تاني بعد شوية',
  'comment.failed': 'تعذّر إرسال التعليق، حاول تاني',
  'profile.updated': 'تم تحديث ملفك الشخصي ✅',
  'service.contactSupport': 'يمكنك تسجيل شركتك بالاتصال بدعم تيرونك الفني!',
  'shortcuts.title': 'اختصارات لوحة المفاتيح',
  'shortcuts.market': 'السوق',
  'shortcuts.transport': 'النقل',
  'shortcuts.services': 'الخدمات',
  'shortcuts.add': 'إضافة إعلان',
  'shortcuts.profile': 'الملف الشخصي',
  'shortcuts.lands': 'الأراضي',
  'shortcuts.theme': 'تبديل المظهر',
  'shortcuts.language': 'تبديل اللغة',
  'shortcuts.search': 'تركيز البحث',
  'shortcuts.help': 'هذه المساعدة',
  'shortcuts.close': 'إغلاق',
  'consent.accepted': 'تم تسجيل موافقتك ✓',
  'consent.declined': 'تم رفض السياسة — سيتم تسجيل خروجك',
  'seo.defaultTitle': 'تيرونك — السوق الزراعي الذكي',
  'seo.defaultDesc': 'سوق زراعي لبيع وشراء المحاصيل والمعدات الزراعية',
};
export default ar;
