// Teronk i18n — Spanish (Español) locale. Mirrors en.ts key-for-key.

export const es: Record<string, string> = {
  // App / brand
  'app.name': 'Teronk',
  'app.tagline': 'Plataforma global de comercio agrícola',

  // Top-level nav (BottomNav tabs)
  'nav.market': 'Mercado',
  'nav.transport': 'Transporte',
  'nav.add': 'Publicar',
  'nav.lands': 'Terrenos',
  'nav.services': 'Servicios',

  // Auth
  'auth.login': 'Iniciar sesión',
  'auth.signup': 'Registrarse',
  'auth.logout': 'Cerrar sesión',
  'auth.google': 'Continuar con Google',
  'auth.email': 'Correo electrónico',
  'auth.welcome': 'Bienvenido',

  // Product / listing actions
  'product.search': 'Buscar cultivos, agricultores, regiones...',
  'product.addToFavorites': 'Añadir a favoritos',
  'product.removeFromFavorites': 'Quitar de favoritos',
  'product.report': 'Reportar anuncio',
  'product.rateSeller': 'Valorar vendedor',
  'product.views': 'Vistas',
  'product.likes': 'Me gusta',
  'product.contactSeller': 'Contactar vendedor',
  'product.underReview': 'Tu producto está en revisión',
  'product.pendingModeration': 'Este producto está pendiente de revisión',
  'product.featured': 'Destacado',
  'product.new': 'Nuevo',
  'product.soldOut': 'Agotado',
  'product.verifiedSeller': 'Verificado',

  // Generic form labels
  'form.title': 'Título',
  'form.description': 'Descripción',
  'form.price': 'Precio',
  'form.quantity': 'Cantidad',
  'form.location': 'Ubicación',
  'form.farmerName': 'Nombre del agricultor / vendedor',
  'form.phone': 'Teléfono de contacto',
  'form.submit': 'Enviar',
  'form.cancel': 'Cancelar',
  'form.required': 'Este campo es obligatorio',

  // Error messages
  'errors.network': 'Error de red — revisa tu conexión',
  'errors.unauthorized': 'Inicia sesión primero',
  'errors.forbidden': 'No tienes permiso para hacer esto',
  'errors.notFound': 'Elemento no encontrado',
  'errors.rateLimit': 'Límite de intentos superado — inténtalo de nuevo en unos momentos',
  'errors.unknown': 'Ocurrió un error inesperado, por favor reintenta',

  // Cookie consent
  'consent.title': 'Usamos cookies',
  'consent.acceptAll': 'Aceptar todo',
  'consent.essentialOnly': 'Solo esenciales',
  'consent.manage': 'Gestionar',
  'consent.analytics': 'Analíticas',
  'consent.marketing': 'Marketing',
  'consent.necessary': 'Necesarias',

  // Legal pages
  'privacy.title': 'Política de privacidad',
  'terms.title': 'Términos del servicio',

  // Profile / account actions
  'profile.exportData': 'Exportar mis datos',
  'profile.deleteAccount': 'Eliminar cuenta',
  'profile.deleteConfirm': '¿Eliminar permanentemente tu cuenta?',
  'profile.deleteWarning': 'Esta acción no se puede deshacer.',

  // Admin panel tabs + widgets
  'admin.dashboard': 'Panel',
  'admin.users': 'Usuarios',
  'admin.products': 'Productos',
  'admin.reports': 'Reportes',
  'admin.reviews': 'Reseñas',
  'admin.comments': 'Comentarios',
  'admin.verifications': 'Solicitudes de verificación',
  'admin.promotions': 'Anuncios destacados',
  'admin.auditLogs': 'Registros de auditoría',
  'admin.systemHealth': 'Estado del sistema',
  'admin.moderationQueue': 'Cola de moderación',
  'admin.riskScore': 'Puntuación de riesgo',
  'admin.approve': 'Aprobar',
  'admin.reject': 'Rechazar',
  'admin.healthNotConfigured': 'URL de comprobación de estado no configurada',
  'admin.healthConfigureHint': 'Define la variable de entorno HEALTH_CHECK_URL para activar la sonda.',
  'admin.healthApi': 'Estado de la API',
  'admin.healthRegion': 'Región',
  'admin.healthVersion': 'Versión',

  // A11y-friendly icon labels
  'a11y.close': 'Cerrar',
  'a11y.back': 'Atrás',
  'a11y.toggleDarkMode': 'Cambiar a modo oscuro',
  'a11y.skipToContent': 'Ir al contenido principal',
  'a11y.openNotifications': 'Notificaciones',
  'a11y.openProfile': 'Perfil',
  'a11y.shareProduct': 'Compartir producto',
  'a11y.downloadMedia': 'Descargar multimedia',
  'a11y.communityQa': 'Preguntar a colegas',

  // Marketplace strings
  'market.latestListings': 'Anuncios recientes',
  'market.adsCount': '{count} anuncios',
  'market.noMatch': 'Sin anuncios coincidentes',
  'market.clearFilters': 'Borrar búsqueda y filtros',
  'market.loadMore': 'Cargar más',
  'market.loading': 'Cargando...',

  // V23-FRONTEND-SEARCH-GEO — server-side search + geo toggle strings.
  // Used by MarketplaceView's debounced server search + the "Use my
  // location" geo button. The `search.locationDenied` key is also used
  // by the useUserLocation hook in src/lib/geo.ts as the localized
  // permission-denial / unavailable / timeout error message.
  'search.searching': 'Buscando\u2026',
  'search.useLocation': 'Usar mi ubicación',
  'search.locationDenied': 'Permiso de ubicación denegado',
  'search.radius': 'Radio',
  'search.noResults': 'Sin resultados',
  'search.serverResults': 'Mostrando resultados del servidor',

  // V23-PAYMENTS-PAYMOB — payment method chooser (Stripe vs Paymob).
  // Used by PromotionPackages' "Choose payment method" section + the
  // opening-window spinner + the cancelled toast.
  'payment.chooseMethod': 'Elige el método de pago',
  'payment.payWithCard': 'Pagar con tarjeta',
  'payment.payWithPaymob': 'Pagar con Paymob (métodos locales)',
  'payment.openingWindow': 'Abriendo ventana de pago…',
  'payment.cancelled': 'Pago cancelado',

  // VIP Corporate Package Banner
  'vip.title': 'Paquete Empresarial',
  'vip.features': 'Banner promocional grande en la app · Anuncio permanente en la página principal · Patrocinar una sección',
  'vip.price': '10,000',
  'vip.perMonth': 'EGP / mes',
  'vip.cta': 'Comenzar',
  'vip.badge': 'Más popular para empresas',
  'app.loading': 'Cargando Teronk...',
  'app.standaloneActive': 'App Teronk Activa',
  'app.browserView': 'Vista navegador',
  'app.installReady': 'App lista para instalar!',
  'app.installApp': 'Instalar 📱',
  'app.installed': 'Instalado ✓',
  'app.phoneView': 'Teléfono',
  'install.title': 'Asistente de instalación',
  'install.desc': 'Instalando paquetes...',
  'install.completed': '¡Completado!',
  'install.installing': 'Instalando...',
  'install.launch': 'Iniciar 🚀',
  'install.wait': 'Espere',
  'status.offline': 'Sin conexión',
  'verify.needEmail': 'Verifica tu correo',
  'verify.resendLink': 'Reenviar',
  'verify.sending': 'Enviando...',
  'auth.needLogin': 'Inicia sesión 🌾',
  'auth.needVerify': 'Verifica tu correo 📧',
  'auth.verifySent': 'Enviado 📧',
  'auth.verifyFailed': 'Inténtalo de nuevo',
  'auth.welcomeBack': '¡Bienvenido, {name}! 🌾',
  'product.published': '¡Publicado! 🎉',
  'product.deleted': 'Eliminado 🗑️',
  'product.deleteFailed': 'No se pudo eliminar',
  'product.rateLimit': 'Límite alcanzado',
  'product.publishFailed': 'Error al publicar',
  'product.loadMoreFailed': 'No se pudo cargar',
  'product.promoteHint': 'Para promocionar: abre tu perfil ⭐',
  'comment.rateLimit': 'Muy rápido',
  'comment.failed': 'No se pudo enviar',
  'profile.updated': 'Actualizado ✅',
  'service.contactSupport': 'Contacta soporte Teronk!',
  'shortcuts.title': 'Atajos',
  'shortcuts.market': 'Mercado',
  'shortcuts.transport': 'Transporte',
  'shortcuts.services': 'Servicios',
  'shortcuts.add': 'Publicar',
  'shortcuts.profile': 'Perfil',
  'shortcuts.lands': 'Terrenos',
  'shortcuts.theme': 'Tema',
  'shortcuts.language': 'Idioma',
  'shortcuts.search': 'Búsqueda',
  'shortcuts.help': 'Ayuda',
  'shortcuts.close': 'Cerrar',
  'consent.accepted': 'Consentimiento registrado ✓',
  'consent.declined': 'Rechazada — se cerrará sesión',
  'seo.defaultTitle': 'Teronk — Hub Agrícola',
  'seo.defaultDesc': 'Mercado agrícola inteligente',
};
export default es;
