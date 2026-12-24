// ============================================================
//  V21 Phase 20 — Turkish locale dictionary
// ============================================================
//
//  Translations for the marketplace's UI strings. Where a precise
//  agricultural-commerce term was ambiguous, the English equivalent
//  is reused as a fallback (per spec: better than a wrong term).
// ============================================================

export const tr: Record<string, string> = {
  // App / brand
  'app.name': 'Teronk',
  'app.tagline': 'Küresel Tarım Ticaret Platformu',

  // Top-level nav
  'nav.market': 'Pazar',
  'nav.transport': 'Taşıma',
  'nav.add': 'Ekle',
  'nav.lands': 'Araaziler',
  'nav.services': 'Hizmetler',

  // Auth
  'auth.login': 'Giriş yap',
  'auth.signup': 'Hesap oluştur',
  'auth.logout': 'Çıkış yap',
  'auth.google': 'Google ile devam et',
  'auth.email': 'E-posta',
  'auth.welcome': 'Hoş geldiniz',

  // Product / listing actions
  'product.search': 'Mahsul, çiftçi, bölge ara...',
  'product.addToFavorites': 'Favorilere ekle',
  'product.removeFromFavorites': 'Favorilerden çıkar',
  'product.report': 'İlanı şikayet et',
  'product.rateSeller': 'Satıcıyı değerlendir',
  'product.views': 'Görüntülenme',
  'product.likes': 'Beğeni',
  'product.contactSeller': 'Satıcıyla iletişim',
  'product.underReview': 'Ürününüz inceleme altında',
  'product.pendingModeration': 'Bu ürün yönetim incelemesinde bekliyor',
  'product.featured': 'Öne çıkan',
  'product.new': 'Yeni',
  'product.soldOut': 'Tükendi',
  'product.verifiedSeller': 'Doğrulanmış',

  // Generic form labels
  'form.title': 'Başlık',
  'form.description': 'Açıklama',
  'form.price': 'Fiyat',
  'form.quantity': 'Miktar',
  'form.location': 'Konum',
  'form.farmerName': 'Çiftçi / satıcı adı',
  'form.phone': 'İletişim telefonu',
  'form.submit': 'Gönder',
  'form.cancel': 'İptal',
  'form.required': 'Bu alan zorunludur',

  // Error messages
  'errors.network': 'Ağ hatası — bağlantınızı kontrol edin',
  'errors.unauthorized': 'Lütfen önce giriş yapın',
  'errors.forbidden': 'Bu işlem için izniniz yok',
  'errors.notFound': 'Öge bulunamadı',
  'errors.rateLimit': 'Hız sınırı aşıldı — kısa süre sonra tekrar deneyin',
  'errors.unknown': 'Beklenmeyen bir hata oluştu, lütfen tekrar deneyin',

  // Cookie consent
  'consent.title': 'Çerez kullanıyoruz',
  'consent.acceptAll': 'Tümünü kabul et',
  'consent.essentialOnly': 'Yalnızca zorunlular',
  'consent.manage': 'Yönet',
  'consent.analytics': 'Analitik',
  'consent.marketing': 'Pazarlama',
  'consent.necessary': 'Zorunlu',

  // Legal pages
  'privacy.title': 'Gizlilik Politikası',
  'terms.title': 'Kullanım Şartları',

  // Profile / account actions
  'profile.exportData': 'Verilerimi dışa aktar',
  'profile.deleteAccount': 'Hesabı sil',
  'profile.deleteConfirm': 'Hesabınızı kalıcı olarak silmek istiyor musunuz?',
  'profile.deleteWarning': 'Bu işlem geri alınamaz.',

  // Admin panel tabs + widgets
  'admin.dashboard': 'Kontrol Paneli',
  'admin.users': 'Kullanıcılar',
  'admin.products': 'Ürünler',
  'admin.reports': 'Şikayetler',
  'admin.reviews': 'Değerlendirmeler',
  'admin.comments': 'Yorumlar',
  'admin.verifications': 'Doğrulama Talepleri',
  'admin.promotions': 'Öne Çıkan İlanlar',
  'admin.auditLogs': 'Denetim Günlükleri',
  'admin.systemHealth': 'Sistem Sağlığı',
  'admin.moderationQueue': 'Moderasyon Kuyruğu',
  'admin.riskScore': 'Risk Skoru',
  'admin.approve': 'Onayla',
  'admin.reject': 'Reddet',
  'admin.healthNotConfigured': 'Sağlık kontrolü URL\'si yapılandırılmamış',
  'admin.healthConfigureHint': 'Sondajı etkinleştirmek için HEALTH_CHECK_URL ortam değişkenini ayarlayın.',
  'admin.healthApi': 'API durumu',
  'admin.healthRegion': 'Bölge',
  'admin.healthVersion': 'Sürüm',

  // A11y-friendly icon labels
  'a11y.close': 'Kapat',
  'a11y.back': 'Geri',
  'a11y.toggleDarkMode': 'Koyu modu aç/kapat',
  'a11y.skipToContent': 'Ana içeriğe atla',
  'a11y.openNotifications': 'Bildirimler',
  'a11y.openProfile': 'Profil',
  'a11y.shareProduct': 'Ürünü paylaş',
  'a11y.downloadMedia': 'Medyayı indir',
  'a11y.communityQa': 'Meslektaşlara sor',

  // Marketplace strings
  'market.latestListings': 'En son ilanlar',
  'market.adsCount': '{count} ilan',
  'market.noMatch': 'Eşleşen ilan yok',
  'market.clearFilters': 'Arama ve filtreleri temizle',
  'market.loadMore': 'Daha fazla yükle',
  'market.loading': 'Yükleniyor...',

  // V23-FRONTEND-SEARCH-GEO — server-side search + geo toggle strings.
  // Used by MarketplaceView's debounced server search + the "Use my
  // location" geo button. The `search.locationDenied` key is also used
  // by the useUserLocation hook in src/lib/geo.ts as the localized
  // permission-denial / unavailable / timeout error message.
  'search.searching': 'Arama\u2026',
  'search.useLocation': 'Konumumu kullan',
  'search.locationDenied': 'Konum izni reddedildi',
  'search.radius': 'Yarıçap',
  'search.noResults': 'Sonuç bulunamadı',
  'search.serverResults': 'Sunucu sonuçları gösteriliyor',

  // V23-PAYMENTS-PAYMOB — payment method chooser (Stripe vs Paymob).
  // Used by PromotionPackages' "Choose payment method" section + the
  // opening-window spinner + the cancelled toast.
  'payment.chooseMethod': 'Ödeme yöntemini seçin',
  'payment.payWithCard': 'Kartla öde',
  'payment.payWithPaymob': 'Paymob ile öde (yerel yöntemler)',
  'payment.openingWindow': 'Ödeme penceresi açılıyor…',
  'payment.cancelled': 'Ödeme iptal edildi',

  // VIP Corporate Package Banner
  'vip.title': 'Kurumsal Paket',
  'vip.features': 'Uygulama içinde büyük promo banner · Kalıcı ana sayfa reklamı · Bir bölümü sponsorlama',
  'vip.price': '10,000',
  'vip.perMonth': 'EGP / ay',
  'vip.cta': 'Başla',
  'vip.badge': 'Şirketler için en popüler',
  'app.loading': 'Teronk Tarım Pazarı yükleniyor...',
  'app.standaloneActive': 'Teronk Uygulaması Aktif',
  'app.browserView': 'Tarayıcı Görünümü',
  'app.installReady': 'Teronk uygulaması kurulum için hazır!',
  'app.installApp': 'Yükle 📱',
  'app.installed': 'Yüklü ✓',
  'app.phoneView': 'Telefon',
  'install.title': 'Teronk Kurulum Sihirbazı',
  'install.desc': 'Bağımsız paketler yükleniyor...',
  'install.completed': 'Tamamlandı!',
  'install.installing': 'Yükleniyor...',
  'install.launch': 'Başlat 🚀',
  'install.wait': 'Lütfen bekleyin',
  'status.offline': 'Çevrimdışısınız',
  'verify.needEmail': 'İlan yayınlamak için e-postanızı doğrulayın',
  'verify.resendLink': 'Yeniden gönder',
  'verify.sending': 'Gönderiliyor...',
  'auth.needLogin': 'Giriş yapın 🌾',
  'auth.needVerify': 'E-posta doğrulayın 📧',
  'auth.verifySent': 'Doğrulama gönderildi 📧',
  'auth.verifyFailed': 'Tekrar deneyin',
  'auth.welcomeBack': 'Hoş geldiniz, {name}! 🌾',
  'product.published': 'Yayında! 🎉',
  'product.deleted': 'Silindi 🗑️',
  'product.deleteFailed': 'Silinemedi',
  'product.rateLimit': 'Limit aşıldı',
  'product.publishFailed': 'Yayımlanamadı',
  'product.loadMoreFailed': 'Yüklenemedi',
  'product.promoteHint': 'Promosyon için profilinizi açın ⭐',
  'comment.rateLimit': 'Çok hızlı yorum yapıyorsunuz',
  'comment.failed': 'Yorum gönderilemedi',
  'profile.updated': 'Profil güncellendi ✅',
  'service.contactSupport': 'Teronk desteğine başvurun!',
  'shortcuts.title': 'Klavye Kısayolları',
  'shortcuts.market': 'Pazar',
  'shortcuts.transport': 'Taşıma',
  'shortcuts.services': 'Hizmetler',
  'shortcuts.add': 'Ekle',
  'shortcuts.profile': 'Profil',
  'shortcuts.lands': 'Araaziler',
  'shortcuts.theme': 'Tema',
  'shortcuts.language': 'Dil',
  'shortcuts.search': 'Arama',
  'shortcuts.help': 'Yardım',
  'shortcuts.close': 'Kapat',
  'consent.accepted': 'Onay kaydedildi ✓',
  'consent.declined': 'Reddedildi — çıkış yapılacak',
  'seo.defaultTitle': 'Teronk — Tarım Hub',
  'seo.defaultDesc': 'Akıllı tarım pazarı',
};
export default tr;
