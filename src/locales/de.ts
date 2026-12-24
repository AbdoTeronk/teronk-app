// Teronk i18n — German (Deutsch) locale. Mirrors en.ts key-for-key.

export const de: Record<string, string> = {
  // App / brand
  'app.name': 'Teronk',
  'app.tagline': 'Globale Handelsplattform für Landwirtschaft',

  // Top-level nav (BottomNav tabs)
  'nav.market': 'Markt',
  'nav.transport': 'Transport',
  'nav.add': 'Anlegen',
  'nav.lands': 'Flächen',
  'nav.services': 'Dienste',

  // Auth
  'auth.login': 'Anmelden',
  'auth.signup': 'Registrieren',
  'auth.logout': 'Abmelden',
  'auth.google': 'Mit Google fortfahren',
  'auth.email': 'E-Mail',
  'auth.welcome': 'Willkommen',

  // Product / listing actions
  'product.search': 'Kulturen, Landwirte, Regionen suchen...',
  'product.addToFavorites': 'Zu Favoriten hinzufügen',
  'product.removeFromFavorites': 'Aus Favoriten entfernen',
  'product.report': 'Anzeige melden',
  'product.rateSeller': 'Verkäufer bewerten',
  'product.views': 'Aufrufe',
  'product.likes': 'Gefällt mir',
  'product.contactSeller': 'Verkäufer kontaktieren',
  'product.underReview': 'Dein Produkt wird geprüft',
  'product.pendingModeration': 'Dieses Produkt wartet auf die Freigabe durch den Administrator',
  'product.featured': 'Hervorgehoben',
  'product.new': 'Neu',
  'product.soldOut': 'Ausverkauft',
  'product.verifiedSeller': 'Verifiziert',

  // Generic form labels
  'form.title': 'Titel',
  'form.description': 'Beschreibung',
  'form.price': 'Preis',
  'form.quantity': 'Menge',
  'form.location': 'Standort',
  'form.farmerName': 'Name des Landwirts / Verkäufers',
  'form.phone': 'Kontakttelefon',
  'form.submit': 'Absenden',
  'form.cancel': 'Abbrechen',
  'form.required': 'Dieses Feld ist erforderlich',

  // Error messages
  'errors.network': 'Netzwerkfehler — überprüfe deine Verbindung',
  'errors.unauthorized': 'Bitte melde dich zuerst an',
  'errors.forbidden': 'Du hast keine Berechtigung dafür',
  'errors.notFound': 'Element nicht gefunden',
  'errors.rateLimit': 'Rate-Limit überschritten — versuche es gleich erneut',
  'errors.unknown': 'Ein unerwarteter Fehler ist aufgetreten, bitte erneut versuchen',

  // Cookie consent
  'consent.title': 'Wir verwenden Cookies',
  'consent.acceptAll': 'Alle akzeptieren',
  'consent.essentialOnly': 'Nur notwendige',
  'consent.manage': 'Verwalten',
  'consent.analytics': 'Analytik',
  'consent.marketing': 'Marketing',
  'consent.necessary': 'Notwendig',

  // Legal pages
  'privacy.title': 'Datenschutzerklärung',
  'terms.title': 'Nutzungsbedingungen',

  // Profile / account actions
  'profile.exportData': 'Meine Daten exportieren',
  'profile.deleteAccount': 'Konto löschen',
  'profile.deleteConfirm': 'Konto dauerhaft löschen?',
  'profile.deleteWarning': 'Diese Aktion kann nicht rückgängig gemacht werden.',

  // Admin panel tabs + widgets
  'admin.dashboard': 'Übersicht',
  'admin.users': 'Benutzer',
  'admin.products': 'Produkte',
  'admin.reports': 'Meldungen',
  'admin.reviews': 'Bewertungen',
  'admin.comments': 'Kommentare',
  'admin.verifications': 'Verifizierungsanfragen',
  'admin.promotions': 'Hervorgehobene Anzeigen',
  'admin.auditLogs': 'Audit-Protokolle',
  'admin.systemHealth': 'Systemstatus',
  'admin.moderationQueue': 'Moderationswarteschlange',
  'admin.riskScore': 'Risikowert',
  'admin.approve': 'Genehmigen',
  'admin.reject': 'Ablehnen',
  'admin.healthNotConfigured': 'Health-Check-URL nicht konfiguriert',
  'admin.healthConfigureHint': 'Setze die Umgebungsvariable HEALTH_CHECK_URL, um den Test zu aktivieren.',
  'admin.healthApi': 'API-Status',
  'admin.healthRegion': 'Region',
  'admin.healthVersion': 'Version',

  // A11y-friendly icon labels
  'a11y.close': 'Schließen',
  'a11y.back': 'Zurück',
  'a11y.toggleDarkMode': 'Dunkelmodus umschalten',
  'a11y.skipToContent': 'Zum Hauptinhalt springen',
  'a11y.openNotifications': 'Benachrichtigungen',
  'a11y.openProfile': 'Profil',
  'a11y.shareProduct': 'Produkt teilen',
  'a11y.downloadMedia': 'Medien herunterladen',
  'a11y.communityQa': 'Kollegen fragen',

  // Marketplace strings
  'market.latestListings': 'Neueste Anzeigen',
  'market.adsCount': '{count} Anzeigen',
  'market.noMatch': 'Keine passenden Anzeigen',
  'market.clearFilters': 'Suche und Filter zurücksetzen',
  'market.loadMore': 'Mehr laden',
  'market.loading': 'Wird geladen...',

  // V23-FRONTEND-SEARCH-GEO — server-side search + geo toggle strings.
  // Used by MarketplaceView's debounced server search + the "Use my
  // location" geo button. The `search.locationDenied` key is also used
  // by the useUserLocation hook in src/lib/geo.ts as the localized
  // permission-denial / unavailable / timeout error message.
  'search.searching': 'Suche\u2026',
  'search.useLocation': 'Meinen Standort verwenden',
  'search.locationDenied': 'Standortberechtigung verweigert',
  'search.radius': 'Radius',
  'search.noResults': 'Keine Ergebnisse',
  'search.serverResults': 'Serverergebnisse werden angezeigt',

  // V23-PAYMENTS-PAYMOB — payment method chooser (Stripe vs Paymob).
  // Used by PromotionPackages' "Choose payment method" section + the
  // opening-window spinner + the cancelled toast.
  'payment.chooseMethod': 'Zahlungsmethode wählen',
  'payment.payWithCard': 'Mit Karte bezahlen',
  'payment.payWithPaymob': 'Mit Paymob bezahlen (lokale Methoden)',
  'payment.openingWindow': 'Zahlungsfenster wird geöffnet…',
  'payment.cancelled': 'Zahlung abgebrochen',

  // VIP Corporate Package Banner
  'vip.title': 'Unternehmenspaket',
  'vip.features': 'Großeres In-App-Promo-Banner · Permanente Startseiten-Anzeige · Sektion sponsoren',
  'vip.price': '10,000',
  'vip.perMonth': 'EGP / Monat',
  'vip.cta': 'Loslegen',
  'vip.badge': 'Am beliebtesten bei Unternehmen',
  'app.loading': 'Teronk wird geladen...',
  'app.standaloneActive': 'Teronk App Aktiv',
  'app.browserView': 'Browser-Ansicht',
  'app.installReady': 'App bereit zur Installation!',
  'app.installApp': 'Installieren 📱',
  'app.installed': 'Installiert ✓',
  'app.phoneView': 'Telefon',
  'install.title': 'Installationsassistent',
  'install.desc': 'Pakete werden installiert...',
  'install.completed': 'Abgeschlossen!',
  'install.installing': 'Installiere...',
  'install.launch': 'Starten 🚀',
  'install.wait': 'Warten',
  'status.offline': 'Offline',
  'verify.needEmail': 'E-Mail bestätigen',
  'verify.resendLink': 'Erneut senden',
  'verify.sending': 'Wird gesendet...',
  'auth.needLogin': 'Anmelden 🌾',
  'auth.needVerify': 'E-Mail bestätigen 📧',
  'auth.verifySent': 'Gesendet 📧',
  'auth.verifyFailed': 'Erneut versuchen',
  'auth.welcomeBack': 'Willkommen, {name}! 🌾',
  'product.published': 'Live! 🎉',
  'product.deleted': 'Gelöscht 🗑️',
  'product.deleteFailed': 'Löschen fehlgeschlagen',
  'product.rateLimit': 'Limit erreicht',
  'product.publishFailed': 'Veröffentlichung fehlgeschlagen',
  'product.loadMoreFailed': 'Keine weiteren Daten',
  'product.promoteHint': 'Zur Förderung: Profil öffnen ⭐',
  'comment.rateLimit': 'Zu schnell',
  'comment.failed': 'Gesendet fehlgeschlagen',
  'profile.updated': 'Aktualisiert ✅',
  'service.contactSupport': 'Teronk-Support kontaktieren!',
  'shortcuts.title': 'Tastenkürzel',
  'shortcuts.market': 'Markt',
  'shortcuts.transport': 'Transport',
  'shortcuts.services': 'Dienste',
  'shortcuts.add': 'Hinzufügen',
  'shortcuts.profile': 'Profil',
  'shortcuts.lands': 'Flächen',
  'shortcuts.theme': 'Design',
  'shortcuts.language': 'Sprache',
  'shortcuts.search': 'Suche',
  'shortcuts.help': 'Hilfe',
  'shortcuts.close': 'Schließen',
  'consent.accepted': 'Zustimmung aufgezeichnet ✓',
  'consent.declined': 'Abgelehnt — Abmeldung',
  'seo.defaultTitle': 'Teronk — Agrar-Hub',
  'seo.defaultDesc': 'Intelligenter Agrarmarkt',
};
export default de;
