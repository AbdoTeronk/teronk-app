// Teronk i18n — Hindi (हिन्दी) locale. Mirrors en.ts key-for-key.

export const hi: Record<string, string> = {
  // App / brand
  'app.name': 'Teronk',
  'app.tagline': 'वैश्विक कृषि व्यापार मंच',

  // Top-level nav (BottomNav tabs)
  'nav.market': 'बाज़ार',
  'nav.transport': 'परिवहन',
  'nav.add': 'जोड़ें',
  'nav.lands': 'भूमि',
  'nav.services': 'सेवाएँ',

  // Auth
  'auth.login': 'साइन इन करें',
  'auth.signup': 'साइन अप करें',
  'auth.logout': 'साइन आउट',
  'auth.google': 'Google से जारी रखें',
  'auth.email': 'ईमेल',
  'auth.welcome': 'स्वागत है',

  // Product / listing actions
  'product.search': 'फसल, किसान, क्षेत्र खोजें...',
  'product.addToFavorites': 'पसंदीदा में जोड़ें',
  'product.removeFromFavorites': 'पसंदीदा से हटाएँ',
  'product.report': 'विज्ञापन की रिपोर्ट करें',
  'product.rateSeller': 'विक्रेता को रेट करें',
  'product.views': 'व्यूज',
  'product.likes': 'पसंद',
  'product.contactSeller': 'विक्रेता से संपर्क करें',
  'product.underReview': 'आपका उत्पाद समीक्षा में है',
  'product.pendingModeration': 'यह उत्पाद व्यवस्थापक समीक्षा की प्रतीक्षा में है',
  'product.featured': 'विशेष रुप से प्रदर्शित',
  'product.new': 'नया',
  'product.soldOut': 'समाप्त',
  'product.verifiedSeller': 'सत्यापित',

  // Generic form labels
  'form.title': 'शीर्षक',
  'form.description': 'विवरण',
  'form.price': 'मूल्य',
  'form.quantity': 'मात्रा',
  'form.location': 'स्थान',
  'form.farmerName': 'किसान / विक्रेता का नाम',
  'form.phone': 'संपर्क फ़ोन',
  'form.submit': 'सबमिट करें',
  'form.cancel': 'रद्द करें',
  'form.required': 'यह फ़ील्ड आवश्यक है',

  // Error messages
  'errors.network': 'नेटवर्क त्रुटि — अपना कनेक्शन जाँचें',
  'errors.unauthorized': 'कृपया पहले साइन इन करें',
  'errors.forbidden': 'आपको यह करने की अनुमति नहीं है',
  'errors.notFound': 'आइटम नहीं मिला',
  'errors.rateLimit': 'रेट सीमा पार हो गई — थोड़ी देर में पुनः प्रयास करें',
  'errors.unknown': 'एक अप्रत्याशित त्रुटि हुई, कृपया पुनः प्रयास करें',

  // Cookie consent
  'consent.title': 'हम कुकीज़ का उपयोग करते हैं',
  'consent.acceptAll': 'सभी स्वीकारें',
  'consent.essentialOnly': 'केवल आवश्यक',
  'consent.manage': 'प्रबंधित करें',
  'consent.analytics': 'एनालिटिक्स',
  'consent.marketing': 'मार्केटिंग',
  'consent.necessary': 'आवश्यक',

  // Legal pages
  'privacy.title': 'गोपनीयता नीति',
  'terms.title': 'सेवा की शर्तें',

  // Profile / account actions
  'profile.exportData': 'मेरा डेटा निर्यात करें',
  'profile.deleteAccount': 'खाता हटाएँ',
  'profile.deleteConfirm': 'अपना खाता स्थायी रूप से हटाएँ?',
  'profile.deleteWarning': 'यह क्रिया पूर्ववत नहीं की जा सकती।',

  // Admin panel tabs + widgets
  'admin.dashboard': 'डैशबोर्ड',
  'admin.users': 'उपयोगकर्ता',
  'admin.products': 'उत्पाद',
  'admin.reports': 'रिपोर्ट',
  'admin.reviews': 'समीक्षाएँ',
  'admin.comments': 'टिप्पणियाँ',
  'admin.verifications': 'सत्यापन अनुरोध',
  'admin.promotions': 'विशेष विज्ञापन',
  'admin.auditLogs': 'ऑडिट लॉग',
  'admin.systemHealth': 'सिस्टम स्थिति',
  'admin.moderationQueue': 'मॉडरेशन कतार',
  'admin.riskScore': 'जोखिम स्कोर',
  'admin.approve': 'स्वीकृत करें',
  'admin.reject': 'अस्वीकृत करें',
  'admin.healthNotConfigured': 'हेल्थ चेक URL कॉन्फ़िगर नहीं है',
  'admin.healthConfigureHint': 'प्रोब सक्रिय करने के लिए HEALTH_CHECK_URL पर्यावरण चर सेट करें।',
  'admin.healthApi': 'API स्थिति',
  'admin.healthRegion': 'क्षेत्र',
  'admin.healthVersion': 'संस्करण',

  // A11y-friendly icon labels
  'a11y.close': 'बंद करें',
  'a11y.back': 'वापस',
  'a11y.toggleDarkMode': 'डार्क मोड टॉगल करें',
  'a11y.skipToContent': 'मुख्य सामग्री पर जाएँ',
  'a11y.openNotifications': 'सूचनाएँ',
  'a11y.openProfile': 'प्रोफ़ाइल',
  'a11y.shareProduct': 'उत्पाद साझा करें',
  'a11y.downloadMedia': 'मीडिया डाउनलोड करें',
  'a11y.communityQa': 'सहयोगियों से पूछें',

  // Marketplace strings
  'market.latestListings': 'नवीनतम विज्ञापन',
  'market.adsCount': '{count} विज्ञापन',
  'market.noMatch': 'कोई मेल खाता विज्ञापन नहीं',
  'market.clearFilters': 'खोज और फ़िल्टर साफ़ करें',
  'market.loadMore': 'और लोड करें',
  'market.loading': 'लोड हो रहा है...',

  // V23-FRONTEND-SEARCH-GEO — server-side search + geo toggle strings.
  // Used by MarketplaceView's debounced server search + the "Use my
  // location" geo button. The `search.locationDenied` key is also used
  // by the useUserLocation hook in src/lib/geo.ts as the localized
  // permission-denial / unavailable / timeout error message.
  'search.searching': 'खोज रहे हैं\u2026',
  'search.useLocation': 'मेरा स्थान उपयोग करें',
  'search.locationDenied': 'स्थान अनुमति अस्वीकृत',
  'search.radius': 'त्रिज्या',
  'search.noResults': 'कोई परिणाम नहीं',
  'search.serverResults': 'सर्वर परिणाम दिखाए जा रहे हैं',

  // V23-PAYMENTS-PAYMOB — payment method chooser (Stripe vs Paymob).
  // Used by PromotionPackages' "Choose payment method" section + the
  // opening-window spinner + the cancelled toast.
  'payment.chooseMethod': 'भुगतान विधि चुनें',
  'payment.payWithCard': 'कार्ड से भुगतान करें',
  'payment.payWithPaymob': 'Paymob से भुगतान करें (स्थानीय विधियाँ)',
  'payment.openingWindow': 'भुगतान विंडो खोली जा रही है…',
  'payment.cancelled': 'भुगतान रद्द',

  // VIP Corporate Package Banner
  'vip.title': 'एंटरप्राइज पैकेज',
  'vip.features': 'एप में बड़ा प्रोमो बैनर · होमपेज पर स्थायी विज्ञापन · एक सेक्शन को स्पॉंसर करें',
  'vip.price': '10,000',
  'vip.perMonth': 'EGP / महीना',
  'vip.cta': 'शुरू करें',
  'vip.badge': 'कंपनियों के लिए सबसे लोकप्रिय',
  'app.loading': 'टेरोंक लोड हो रहा है...',
  'app.standaloneActive': 'टेरोंक ऐप सक्रिय',
  'app.browserView': 'ब्राउज़र व्यू',
  'app.installReady': 'ऐप इंस्टॉल के लिए तैयार!',
  'app.installApp': 'इंस्टॉल करें 📱',
  'app.installed': 'इंस्टॉल ✓',
  'app.phoneView': 'फ़ोन',
  'install.title': 'इंस्टॉलेशन विज़ार्ड',
  'install.desc': 'पैकेज इंस्टॉल हो रहे हैं...',
  'install.completed': 'पूर्ण!',
  'install.installing': 'इंस्टॉल हो रहा है...',
  'install.launch': 'लॉन्च करें 🚀',
  'install.wait': 'कृपया प्रतीक्षा करें',
  'status.offline': 'ऑफ़लाइन',
  'verify.needEmail': 'ईमेल सत्यापित करें',
  'verify.resendLink': 'पुनः भेजें',
  'verify.sending': 'भेज रहे हैं...',
  'auth.needLogin': 'लॉगिन करें 🌾',
  'auth.needVerify': 'ईमेल सत्यापित करें 📧',
  'auth.verifySent': 'भेजा गया 📧',
  'auth.verifyFailed': 'पुनः प्रयास करें',
  'auth.welcomeBack': 'स्वागत है, {name}! 🌾',
  'product.published': 'प्रकाशित! 🎉',
  'product.deleted': 'हटा दिया 🗑️',
  'product.deleteFailed': 'हटा नहीं सका',
  'product.rateLimit': 'सीमा पार',
  'product.publishFailed': 'विफल',
  'product.loadMoreFailed': 'और नहीं लोड हो सका',
  'product.promoteHint': 'प्रमोट करने के लिए प्रोफ़ाइल खोलें ⭐',
  'comment.rateLimit': 'बहुत तेज़',
  'comment.failed': 'नहीं भेजा जा सका',
  'profile.updated': 'अपडेट ✓',
  'service.contactSupport': 'टेरोंक सपोर्ट से संपर्क करें!',
  'shortcuts.title': 'कीबोर्ड शॉर्टकट',
  'shortcuts.market': 'बाजार',
  'shortcuts.transport': 'परिवहन',
  'shortcuts.services': 'सेवाएँ',
  'shortcuts.add': 'जोड़ें',
  'shortcuts.profile': 'प्रोफ़ाइल',
  'shortcuts.lands': 'भूमि',
  'shortcuts.theme': 'थीम',
  'shortcuts.language': 'भाषा',
  'shortcuts.search': 'खोज',
  'shortcuts.help': 'सहायता',
  'shortcuts.close': 'बंद करें',
  'consent.accepted': 'सहमति दर्ज ✓',
  'consent.declined': 'अस्वीकृत — लॉगआउट',
  'seo.defaultTitle': 'टेरोंक — कृषि हब',
  'seo.defaultDesc': 'स्मार्ट कृषि बाजार',
};
export default hi;
