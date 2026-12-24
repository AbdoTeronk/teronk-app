// ============================================================
//  V21 Phase 20 — French locale dictionary
// ============================================================
//
//  Translations for the marketplace's UI strings. Where a precise
//  agricultural-commerce term was ambiguous, the English equivalent
//  is reused as a fallback (per spec: better than a wrong term).
// ============================================================

export const fr: Record<string, string> = {
  // App / brand
  'app.name': 'Teronk',
  'app.tagline': 'Plateforme mondiale de commerce agricole',

  // Top-level nav
  'nav.market': 'Marché',
  'nav.transport': 'Transport',
  'nav.add': 'Ajouter',
  'nav.lands': 'Terrains',
  'nav.services': 'Services',

  // Auth
  'auth.login': 'Connexion',
  'auth.signup': 'Créer un compte',
  'auth.logout': 'Déconnexion',
  'auth.google': 'Continuer avec Google',
  'auth.email': 'E-mail',
  'auth.welcome': 'Bienvenue',

  // Product / listing actions
  'product.search': 'Rechercher des cultures, agriculteurs, régions...',
  'product.addToFavorites': 'Ajouter aux favoris',
  'product.removeFromFavorites': 'Retirer des favoris',
  'product.report': 'Signaler l\'annonce',
  'product.rateSeller': 'Évaluer le vendeur',
  'product.views': 'Vues',
  'product.likes': 'J\'aime',
  'product.contactSeller': 'Contacter le vendeur',
  'product.underReview': 'Votre produit est en cours de révision',
  'product.pendingModeration': 'Ce produit est en attente de révision par l\'administration',
  'product.featured': 'En vedette',
  'product.new': 'Nouveau',
  'product.soldOut': 'Épuisé',
  'product.verifiedSeller': 'Vérifié',

  // Generic form labels
  'form.title': 'Titre',
  'form.description': 'Description',
  'form.price': 'Prix',
  'form.quantity': 'Quantité',
  'form.location': 'Emplacement',
  'form.farmerName': 'Nom de l\'agriculteur / vendeur',
  'form.phone': 'Téléphone de contact',
  'form.submit': 'Envoyer',
  'form.cancel': 'Annuler',
  'form.required': 'Ce champ est obligatoire',

  // Error messages
  'errors.network': 'Erreur réseau — vérifiez votre connexion',
  'errors.unauthorized': 'Veuillez vous connecter',
  'errors.forbidden': 'Vous n\'avez pas l\'autorisation d\'effectuer cette action',
  'errors.notFound': 'Élément introuvable',
  'errors.rateLimit': 'Limite atteinte — réessayez dans un instant',
  'errors.unknown': 'Une erreur inattendue est survenue, veuillez réessayer',

  // Cookie consent
  'consent.title': 'Nous utilisons des cookies',
  'consent.acceptAll': 'Tout accepter',
  'consent.essentialOnly': 'Essentiels uniquement',
  'consent.manage': 'Gérer',
  'consent.analytics': 'Analytique',
  'consent.marketing': 'Marketing',
  'consent.necessary': 'Nécessaires',

  // Legal pages
  'privacy.title': 'Politique de confidentialité',
  'terms.title': 'Conditions d\'utilisation',

  // Profile / account actions
  'profile.exportData': 'Exporter mes données',
  'profile.deleteAccount': 'Supprimer le compte',
  'profile.deleteConfirm': 'Supprimer définitivement votre compte ?',
  'profile.deleteWarning': 'Cette action est irréversible.',

  // Admin panel tabs + widgets
  'admin.dashboard': 'Tableau de bord',
  'admin.users': 'Utilisateurs',
  'admin.products': 'Produits',
  'admin.reports': 'Signalements',
  'admin.reviews': 'Avis',
  'admin.comments': 'Commentaires',
  'admin.verifications': 'Demandes de vérification',
  'admin.promotions': 'Annonces en vedette',
  'admin.auditLogs': 'Journaux d\'audit',
  'admin.systemHealth': 'État du système',
  'admin.moderationQueue': 'File de modération',
  'admin.riskScore': 'Score de risque',
  'admin.approve': 'Approuver',
  'admin.reject': 'Rejeter',
  'admin.healthNotConfigured': 'URL de contrôle d\'état non configurée',
  'admin.healthConfigureHint': 'Définissez la variable d\'environnement HEALTH_CHECK_URL pour activer la sonde.',
  'admin.healthApi': 'État de l\'API',
  'admin.healthRegion': 'Région',
  'admin.healthVersion': 'Version',

  // A11y-friendly icon labels
  'a11y.close': 'Fermer',
  'a11y.back': 'Retour',
  'a11y.toggleDarkMode': 'Basculer en mode sombre',
  'a11y.skipToContent': 'Aller au contenu principal',
  'a11y.openNotifications': 'Notifications',
  'a11y.openProfile': 'Profil',
  'a11y.shareProduct': 'Partager le produit',
  'a11y.downloadMedia': 'Télécharger les médias',
  'a11y.communityQa': 'Demander aux collègues',

  // Marketplace strings
  'market.latestListings': 'Dernières annonces',
  'market.adsCount': '{count} annonces',
  'market.noMatch': 'Aucune annonce correspondante',
  'market.clearFilters': 'Effacer la recherche et les filtres',
  'market.loadMore': 'Charger plus',
  'market.loading': 'Chargement...',

  // V23-FRONTEND-SEARCH-GEO — server-side search + geo toggle strings.
  // Used by MarketplaceView's debounced server search + the "Use my
  // location" geo button. The `search.locationDenied` key is also used
  // by the useUserLocation hook in src/lib/geo.ts as the localized
  // permission-denial / unavailable / timeout error message.
  'search.searching': 'Recherche\u2026',
  'search.useLocation': 'Utiliser ma position',
  'search.locationDenied': 'Autorisation de localisation refusée',
  'search.radius': 'Rayon',
  'search.noResults': 'Aucun résultat',
  'search.serverResults': 'Affichage des résultats du serveur',

  // V23-PAYMENTS-PAYMOB — payment method chooser (Stripe vs Paymob).
  // Used by PromotionPackages' "Choose payment method" section + the
  // opening-window spinner + the cancelled toast.
  'payment.chooseMethod': 'Choisissez le mode de paiement',
  'payment.payWithCard': 'Payer par carte',
  'payment.payWithPaymob': 'Payer via Paymob (méthodes locales)',
  'payment.openingWindow': 'Ouverture de la fenêtre de paiement…',
  'payment.cancelled': 'Paiement annulé',

  // VIP Corporate Package Banner
  'vip.title': 'Forfait Entreprise',
  'vip.features': 'Bannière promo in-app · Annonce permanente en page d\'accueil · Sponsoriser une section',
  'vip.price': '10,000',
  'vip.perMonth': 'EGP / mois',
  'vip.cta': 'Commencer',
  'vip.badge': 'Le plus populaire pour les entreprises',
  'app.loading': 'Chargement du marché agricole Teronk...',
  'app.standaloneActive': 'Application Teronk autonome active',
  'app.browserView': 'Vue navigateur',
  'app.installReady': 'L\'application Teronk est prête pour l\'installation autonome !',
  'app.installApp': 'Installer 📱',
  'app.installed': 'Installé ✓',
  'app.phoneView': 'Mode téléphone',
  'install.title': 'Assistant d\'installation Teronk',
  'install.desc': 'Installation des packages autonomes et des service workers...',
  'install.completed': 'Terminé !',
  'install.installing': 'Installation...',
  'install.launch': 'Lancer maintenant 🚀',
  'install.wait': 'Installation... Veuillez patienter',
  'status.offline': 'Hors ligne — certaines fonctionnalités peuvent ne pas fonctionner',
  'verify.needEmail': 'Veuillez vérifier votre e-mail pour publier des annonces',
  'verify.resendLink': 'Renvoyer le lien de vérification',
  'verify.sending': 'Envoi en cours...',
  'auth.needLogin': 'Connectez-vous pour publier une annonce 🌾',
  'auth.needVerify': 'Veuillez vérifier votre e-mail avant de publier 📧',
  'auth.verifySent': 'Lien de vérification envoyé 📧',
  'auth.verifyFailed': 'Impossible d\'envoyer le lien, veuillez réessayer',
  'auth.welcomeBack': 'Bienvenue, {name} ! 🌾',
  'product.published': 'Votre annonce est en ligne ! 🎉',
  'product.deleted': 'Annonce supprimée 🗑️',
  'product.deleteFailed': 'Impossible de supprimer — réessayez',
  'product.rateLimit': 'Limite atteinte — réessayez plus tard',
  'product.publishFailed': 'Échec de la publication',
  'product.loadMoreFailed': 'Impossible de charger plus',
  'product.promoteHint': 'Pour promouvoir : ouvrez votre profil et finalisez le paiement ⭐',
  'comment.rateLimit': 'Vous commentez trop vite',
  'comment.failed': 'Impossible de publier le commentaire',
  'profile.updated': 'Profil mis à jour ✅',
  'service.contactSupport': 'Contactez le support Teronk !',
  'shortcuts.title': 'Raccourcis clavier',
  'shortcuts.market': 'Marché',
  'shortcuts.transport': 'Transport',
  'shortcuts.services': 'Services',
  'shortcuts.add': 'Ajouter',
  'shortcuts.profile': 'Profil',
  'shortcuts.lands': 'Terrains',
  'shortcuts.theme': 'Thème',
  'shortcuts.language': 'Langue',
  'shortcuts.search': 'Recherche',
  'shortcuts.help': 'Aide',
  'shortcuts.close': 'Fermer',
  'consent.accepted': 'Consentement enregistré ✓',
  'consent.declined': 'Politique refusée — déconnexion',
  'seo.defaultTitle': 'Teronk — Hub Agricole',
  'seo.defaultDesc': 'Marché agricole intelligent',
};
export default fr;
