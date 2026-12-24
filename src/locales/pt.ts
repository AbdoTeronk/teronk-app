// Teronk i18n — Portuguese (Português) locale. Mirrors en.ts key-for-key.

export const pt: Record<string, string> = {
  // App / brand
  'app.name': 'Teronk',
  'app.tagline': 'Plataforma global de comércio agrícola',

  // Top-level nav (BottomNav tabs)
  'nav.market': 'Mercado',
  'nav.transport': 'Transporte',
  'nav.add': 'Anunciar',
  'nav.lands': 'Terras',
  'nav.services': 'Serviços',

  // Auth
  'auth.login': 'Entrar',
  'auth.signup': 'Cadastrar',
  'auth.logout': 'Sair',
  'auth.google': 'Continuar com Google',
  'auth.email': 'E-mail',
  'auth.welcome': 'Bem-vindo',

  // Product / listing actions
  'product.search': 'Buscar culturas, agricultores, regiões...',
  'product.addToFavorites': 'Adicionar aos favoritos',
  'product.removeFromFavorites': 'Remover dos favoritos',
  'product.report': 'Denunciar anúncio',
  'product.rateSeller': 'Avaliar vendedor',
  'product.views': 'Visualizações',
  'product.likes': 'Curtidas',
  'product.contactSeller': 'Contatar vendedor',
  'product.underReview': 'Seu produto está em análise',
  'product.pendingModeration': 'Este produto está aguardando análise do administrador',
  'product.featured': 'Destacado',
  'product.new': 'Novo',
  'product.soldOut': 'Esgotado',
  'product.verifiedSeller': 'Verificado',

  // Generic form labels
  'form.title': 'Título',
  'form.description': 'Descrição',
  'form.price': 'Preço',
  'form.quantity': 'Quantidade',
  'form.location': 'Localização',
  'form.farmerName': 'Nome do agricultor / vendedor',
  'form.phone': 'Telefone de contato',
  'form.submit': 'Enviar',
  'form.cancel': 'Cancelar',
  'form.required': 'Este campo é obrigatório',

  // Error messages
  'errors.network': 'Erro de rede — verifique sua conexão',
  'errors.unauthorized': 'Entre na sua conta primeiro',
  'errors.forbidden': 'Você não tem permissão para fazer isso',
  'errors.notFound': 'Item não encontrado',
  'errors.rateLimit': 'Limite de tentativas excedido — tente novamente em instantes',
  'errors.unknown': 'Ocorreu um erro inesperado, por favor tente novamente',

  // Cookie consent
  'consent.title': 'Usamos cookies',
  'consent.acceptAll': 'Aceitar todos',
  'consent.essentialOnly': 'Apenas essenciais',
  'consent.manage': 'Gerenciar',
  'consent.analytics': 'Análise',
  'consent.marketing': 'Marketing',
  'consent.necessary': 'Necessários',

  // Legal pages
  'privacy.title': 'Política de privacidade',
  'terms.title': 'Termos de serviço',

  // Profile / account actions
  'profile.exportData': 'Exportar meus dados',
  'profile.deleteAccount': 'Excluir conta',
  'profile.deleteConfirm': 'Excluir sua conta permanentemente?',
  'profile.deleteWarning': 'Esta ação não pode ser desfeita.',

  // Admin panel tabs + widgets
  'admin.dashboard': 'Painel',
  'admin.users': 'Usuários',
  'admin.products': 'Produtos',
  'admin.reports': 'Denúncias',
  'admin.reviews': 'Avaliações',
  'admin.comments': 'Comentários',
  'admin.verifications': 'Solicitações de verificação',
  'admin.promotions': 'Anúncios destacados',
  'admin.auditLogs': 'Registros de auditoria',
  'admin.systemHealth': 'Saúde do sistema',
  'admin.moderationQueue': 'Fila de moderação',
  'admin.riskScore': 'Pontuação de risco',
  'admin.approve': 'Aprovar',
  'admin.reject': 'Rejeitar',
  'admin.healthNotConfigured': 'URL de verificação de saúde não configurada',
  'admin.healthConfigureHint': 'Defina a variável de ambiente HEALTH_CHECK_URL para ativar a sonda.',
  'admin.healthApi': 'Status da API',
  'admin.healthRegion': 'Região',
  'admin.healthVersion': 'Versão',

  // A11y-friendly icon labels
  'a11y.close': 'Fechar',
  'a11y.back': 'Voltar',
  'a11y.toggleDarkMode': 'Alternar modo escuro',
  'a11y.skipToContent': 'Pular para o conteúdo principal',
  'a11y.openNotifications': 'Notificações',
  'a11y.openProfile': 'Perfil',
  'a11y.shareProduct': 'Compartilhar produto',
  'a11y.downloadMedia': 'Baixar mídia',
  'a11y.communityQa': 'Perguntar aos colegas',

  // Marketplace strings
  'market.latestListings': 'Anúncios recentes',
  'market.adsCount': '{count} anúncios',
  'market.noMatch': 'Nenhum anúncio correspondente',
  'market.clearFilters': 'Limpar busca e filtros',
  'market.loadMore': 'Carregar mais',
  'market.loading': 'Carregando...',

  // V23-FRONTEND-SEARCH-GEO — server-side search + geo toggle strings.
  // Used by MarketplaceView's debounced server search + the "Use my
  // location" geo button. The `search.locationDenied` key is also used
  // by the useUserLocation hook in src/lib/geo.ts as the localized
  // permission-denial / unavailable / timeout error message.
  'search.searching': 'Buscando\u2026',
  'search.useLocation': 'Usar minha localização',
  'search.locationDenied': 'Permissão de localização negada',
  'search.radius': 'Raio',
  'search.noResults': 'Nenhum resultado',
  'search.serverResults': 'Exibindo resultados do servidor',

  // V23-PAYMENTS-PAYMOB — payment method chooser (Stripe vs Paymob).
  // Used by PromotionPackages' "Choose payment method" section + the
  // opening-window spinner + the cancelled toast.
  'payment.chooseMethod': 'Escolha o método de pagamento',
  'payment.payWithCard': 'Pagar com cartão',
  'payment.payWithPaymob': 'Pagar com Paymob (métodos locais)',
  'payment.openingWindow': 'Abrindo janela de pagamento…',
  'payment.cancelled': 'Pagamento cancelado',

  // VIP Corporate Package Banner
  'vip.title': 'Pacote Empresarial',
  'vip.features': 'Banner promocional grande no app · Anúncio permanente na página inicial · Patrocinar uma seção',
  'vip.price': '10,000',
  'vip.perMonth': 'EGP / mês',
  'vip.cta': 'Começar',
  'vip.badge': 'Mais popular para empresas',
  'app.loading': 'Carregando Teronk...',
  'app.standaloneActive': 'App Teronk Ativa',
  'app.browserView': 'Visão navegador',
  'app.installReady': 'App pronta para instalar!',
  'app.installApp': 'Instalar 📱',
  'app.installed': 'Instalado ✓',
  'app.phoneView': 'Telefone',
  'install.title': 'Assistente de instalação',
  'install.desc': 'Instalando pacotes...',
  'install.completed': 'Concluído!',
  'install.installing': 'Instalando...',
  'install.launch': 'Iniciar 🚀',
  'install.wait': 'Aguarde',
  'status.offline': 'Offline',
  'verify.needEmail': 'Verifique seu e-mail',
  'verify.resendLink': 'Reenviar',
  'verify.sending': 'Enviando...',
  'auth.needLogin': 'Faça login 🌾',
  'auth.needVerify': 'Verifique e-mail 📧',
  'auth.verifySent': 'Enviado 📧',
  'auth.verifyFailed': 'Tente novamente',
  'auth.welcomeBack': 'Bem-vindo, {name}! 🌾',
  'product.published': 'Publicado! 🎉',
  'product.deleted': 'Excluído 🗑️',
  'product.deleteFailed': 'Não excluído',
  'product.rateLimit': 'Limite atingido',
  'product.publishFailed': 'Falha na publicação',
  'product.loadMoreFailed': 'Não carregado',
  'product.promoteHint': 'Para promover: abra seu perfil ⭐',
  'comment.rateLimit': 'Muito rápido',
  'comment.failed': 'Não enviado',
  'profile.updated': 'Atualizado ✅',
  'service.contactSupport': 'Contato suporte Teronk!',
  'shortcuts.title': 'Atalhos',
  'shortcuts.market': 'Mercado',
  'shortcuts.transport': 'Transporte',
  'shortcuts.services': 'Serviços',
  'shortcuts.add': 'Publicar',
  'shortcuts.profile': 'Perfil',
  'shortcuts.lands': 'Terrenos',
  'shortcuts.theme': 'Tema',
  'shortcuts.language': 'Idioma',
  'shortcuts.search': 'Busca',
  'shortcuts.help': 'Ajuda',
  'shortcuts.close': 'Fechar',
  'consent.accepted': 'Consentimento registrado ✓',
  'consent.declined': 'Recusada — desconectado',
  'seo.defaultTitle': 'Teronk — Hub Agrícola',
  'seo.defaultDesc': 'Mercado agrícola inteligente',
};
export default pt;
