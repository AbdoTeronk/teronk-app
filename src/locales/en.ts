// ============================================================
//  V21 Phase 20 — English locale dictionary (fallback for `t()`)
// ============================================================
//
//  Every key in ar.ts/fr.ts/tr.ts must exist here too — `t()` falls
//  back to this dict when a key is missing in the active locale.
// ============================================================

export const en: Record<string, string> = {
  // App / brand
  'app.name': 'Teronk',
  'app.tagline': 'Global Agricultural Trading Platform',

  // Top-level nav (BottomNav tabs)
  'nav.market': 'Market',
  'nav.transport': 'Transport',
  'nav.add': 'Add',
  'nav.lands': 'Lands',
  'nav.services': 'Services',

  // Auth
  'auth.login': 'Sign in',
  'auth.signup': 'Sign up',
  'auth.logout': 'Sign out',
  'auth.google': 'Continue with Google',
  'auth.email': 'Email',
  'auth.welcome': 'Welcome',

  // Product / listing actions
  'product.search': 'Search crops, farmers, regions...',
  'product.addToFavorites': 'Add to favorites',
  'product.removeFromFavorites': 'Remove from favorites',
  'product.report': 'Report listing',
  'product.rateSeller': 'Rate Seller',
  'product.views': 'Views',
  'product.likes': 'Likes',
  'product.contactSeller': 'Contact seller',
  'product.underReview': 'Your product is under review',
  'product.pendingModeration': 'This product is pending admin review',
  'product.featured': 'Featured',
  'product.new': 'New',
  'product.soldOut': 'Sold Out',
  'product.verifiedSeller': 'Verified',

  // Generic form labels
  'form.title': 'Title',
  'form.description': 'Description',
  'form.price': 'Price',
  'form.quantity': 'Quantity',
  'form.location': 'Location',
  'form.farmerName': 'Farmer / seller name',
  'form.phone': 'Contact phone',
  'form.submit': 'Submit',
  'form.cancel': 'Cancel',
  'form.required': 'This field is required',

  // Error messages
  'errors.network': 'Network error — check your connection',
  'errors.unauthorized': 'Please sign in first',
  'errors.forbidden': 'You do not have permission to do this',
  'errors.notFound': 'Item not found',
  'errors.rateLimit': 'Rate limit exceeded — try again shortly',
  'errors.unknown': 'An unexpected error occurred, please retry',

  // Cookie consent
  'consent.title': 'We use cookies',
  'consent.acceptAll': 'Accept all',
  'consent.essentialOnly': 'Essential only',
  'consent.manage': 'Manage',
  'consent.analytics': 'Analytics',
  'consent.marketing': 'Marketing',
  'consent.necessary': 'Necessary',

  // Legal pages
  'privacy.title': 'Privacy Policy',
  'terms.title': 'Terms of Service',

  // Profile / account actions
  'profile.exportData': 'Export my data',
  'profile.deleteAccount': 'Delete account',
  'profile.deleteConfirm': 'Permanently delete your account?',
  'profile.deleteWarning': 'This action cannot be undone.',

  // Admin panel tabs + widgets
  'admin.dashboard': 'Dashboard',
  'admin.users': 'Users',
  'admin.products': 'Products',
  'admin.reports': 'Reports',
  'admin.reviews': 'Reviews',
  'admin.comments': 'Comments',
  'admin.verifications': 'Verification Requests',
  'admin.promotions': 'Featured Ads',
  'admin.auditLogs': 'Audit Logs',
  'admin.systemHealth': 'System Health',
  'admin.moderationQueue': 'Moderation Queue',
  'admin.riskScore': 'Risk Score',
  'admin.approve': 'Approve',
  'admin.reject': 'Reject',
  'admin.healthNotConfigured': 'Health check URL not configured',
  'admin.healthConfigureHint': 'Set the HEALTH_CHECK_URL env variable to enable the probe.',
  'admin.healthApi': 'API status',
  'admin.healthRegion': 'Region',
  'admin.healthVersion': 'Version',

  // A11y-friendly icon labels
  'a11y.close': 'Close',
  'a11y.back': 'Back',
  'a11y.toggleDarkMode': 'Toggle dark mode',
  'a11y.skipToContent': 'Skip to main content',
  'a11y.openNotifications': 'Notifications',
  'a11y.openProfile': 'Profile',
  'a11y.shareProduct': 'Share Product',
  'a11y.downloadMedia': 'Download Media',
  'a11y.communityQa': 'Ask Colleagues',

  // Marketplace strings
  'market.latestListings': 'Latest Listings',
  'market.adsCount': '{count} ads',
  'market.noMatch': 'No matching listings',
  'market.clearFilters': 'Clear search & filters',
  'market.loadMore': 'Load more',
  'market.loading': 'Loading...',

  // V23-FRONTEND-SEARCH-GEO — server-side search + geo toggle strings.
  // Used by MarketplaceView's debounced server search + the "Use my
  // location" geo button. The `search.locationDenied` key is also used
  // by the useUserLocation hook in src/lib/geo.ts as the localized
  // permission-denial / unavailable / timeout error message.
  'search.searching': 'Searching\u2026',
  'search.useLocation': 'Use my location',
  'search.locationDenied': 'Location permission denied',
  'search.radius': 'Radius',
  'search.noResults': 'No results found',
  'search.serverResults': 'Showing server results',

  // V23-PAYMENTS-PAYMOB — payment method chooser (Stripe vs Paymob).
  // Used by PromotionPackages' "Choose payment method" section + the
  // opening-window spinner + the cancelled toast.
  'payment.chooseMethod': 'Choose payment method',
  'payment.payWithCard': 'Pay with card',
  'payment.payWithPaymob': 'Pay with Paymob (local methods)',
  'payment.openingWindow': 'Opening payment window…',
  'payment.cancelled': 'Payment cancelled',

  // VIP Corporate Package Banner
  'vip.title': 'Enterprise Package',
  'vip.features': 'Large in-app promo banner \u00b7 Permanent homepage ad \u00b7 Sponsor a full section',
  'vip.price': '10,000',
  'vip.perMonth': 'EGP / month',
  'vip.cta': 'Get Started',
  'vip.badge': 'Most popular for companies',
  'app.loading': 'Loading Teronk Agricultural Market...',
  'app.standaloneActive': 'Teronk App Standalone Active',
  'app.browserView': 'Browser View',
  'app.installReady': 'Teronk Smart Agritech App is ready for standalone simulation installation!',
  'app.installApp': 'Install App 📱',
  'app.installed': 'Installed ✓',
  'app.phoneView': 'Phone View',
  'install.title': 'Teronk App Installer Wizard',
  'install.desc': 'Installing standalone packages & offline service workers...',
  'install.completed': 'Completed!',
  'install.installing': 'Installing...',
  'install.launch': 'Launch App Now 🚀',
  'install.wait': 'Installing... Please Wait',
  'status.offline': 'You\'re offline — some features may not work',
  'verify.needEmail': 'Please verify your email to post listings — check your inbox',
  'verify.resendLink': 'Resend verification',
  'verify.sending': 'Sending...',
  'auth.needLogin': 'Please log in to post a listing 🌾',
  'auth.needVerify': 'Please verify your email before posting a listing 📧',
  'auth.verifySent': 'Verification link sent — check your inbox 📧',
  'auth.verifyFailed': 'Could not send the link, please try again',
  'auth.welcomeBack': 'Welcome, {name}! 🌾',
  'product.published': 'Your listing is live! 🎉',
  'product.deleted': 'Listing deleted 🗑️',
  'product.deleteFailed': 'Could not delete listing — try again',
  'product.rateLimit': 'You have reached the limit (10 listings/hour) — try again later',
  'product.publishFailed': 'Failed to publish listing, please retry',
  'product.loadMoreFailed': 'Could not load more listings',
  'product.promoteHint': 'To finish promoting this listing: open your profile, select it, and complete the payment steps ⭐',
  'comment.rateLimit': 'You are commenting too fast, please slow down',
  'comment.failed': 'Could not post comment, please try again',
  'profile.updated': 'Profile updated ✅',
  'service.contactSupport': 'Contact Teronk support to list your enterprise!',
  'shortcuts.title': 'Keyboard Shortcuts',
  'shortcuts.market': 'Market',
  'shortcuts.transport': 'Transport',
  'shortcuts.services': 'Services',
  'shortcuts.add': 'Add Listing',
  'shortcuts.profile': 'Profile',
  'shortcuts.lands': 'Lands',
  'shortcuts.theme': 'Toggle theme',
  'shortcuts.language': 'Toggle language',
  'shortcuts.search': 'Focus search',
  'shortcuts.help': 'This help',
  'shortcuts.close': 'Close',
  'consent.accepted': 'Your consent was recorded ✓',
  'consent.declined': 'Policy declined — you will be logged out',
  'seo.defaultTitle': 'Teronk Agricultural Hub',
  'seo.defaultDesc': 'Smart agricultural marketplace for trading crops and equipment',
};
export default en;
