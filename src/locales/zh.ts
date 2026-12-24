// Teronk i18n — Chinese (中文) locale. Mirrors en.ts key-for-key.

export const zh: Record<string, string> = {
  // App / brand
  'app.name': 'Teronk',
  'app.tagline': '全球农业贸易平台',

  // Top-level nav (BottomNav tabs)
  'nav.market': '市场',
  'nav.transport': '运输',
  'nav.add': '发布',
  'nav.lands': '土地',
  'nav.services': '服务',

  // Auth
  'auth.login': '登录',
  'auth.signup': '注册',
  'auth.logout': '退出登录',
  'auth.google': '使用 Google 继续',
  'auth.email': '邮箱',
  'auth.welcome': '欢迎',

  // Product / listing actions
  'product.search': '搜索农作物、农户、地区...',
  'product.addToFavorites': '添加到收藏',
  'product.removeFromFavorites': '移出收藏',
  'product.report': '举报此商品',
  'product.rateSeller': '评价卖家',
  'product.views': '浏览量',
  'product.likes': '点赞',
  'product.contactSeller': '联系卖家',
  'product.underReview': '您的商品正在审核中',
  'product.pendingModeration': '此商品正等待管理员审核',
  'product.featured': '精选',
  'product.new': '新品',
  'product.soldOut': '已售罄',
  'product.verifiedSeller': '已认证',

  // Generic form labels
  'form.title': '标题',
  'form.description': '描述',
  'form.price': '价格',
  'form.quantity': '数量',
  'form.location': '位置',
  'form.farmerName': '农户 / 卖家名称',
  'form.phone': '联系电话',
  'form.submit': '提交',
  'form.cancel': '取消',
  'form.required': '此字段为必填项',

  // Error messages
  'errors.network': '网络错误 — 请检查您的连接',
  'errors.unauthorized': '请先登录',
  'errors.forbidden': '您没有权限执行此操作',
  'errors.notFound': '未找到该项目',
  'errors.rateLimit': '请求频率超限 — 请稍后再试',
  'errors.unknown': '发生意外错误,请重试',

  // Cookie consent
  'consent.title': '我们使用 Cookie',
  'consent.acceptAll': '全部接受',
  'consent.essentialOnly': '仅必要',
  'consent.manage': '管理',
  'consent.analytics': '分析',
  'consent.marketing': '营销',
  'consent.necessary': '必要',

  // Legal pages
  'privacy.title': '隐私政策',
  'terms.title': '服务条款',

  // Profile / account actions
  'profile.exportData': '导出我的数据',
  'profile.deleteAccount': '删除账户',
  'profile.deleteConfirm': '永久删除您的账户?',
  'profile.deleteWarning': '此操作无法撤销。',

  // Admin panel tabs + widgets
  'admin.dashboard': '仪表板',
  'admin.users': '用户',
  'admin.products': '商品',
  'admin.reports': '举报',
  'admin.reviews': '评价',
  'admin.comments': '评论',
  'admin.verifications': '认证请求',
  'admin.promotions': '精选广告',
  'admin.auditLogs': '审计日志',
  'admin.systemHealth': '系统健康',
  'admin.moderationQueue': '审核队列',
  'admin.riskScore': '风险评分',
  'admin.approve': '批准',
  'admin.reject': '拒绝',
  'admin.healthNotConfigured': '健康检查 URL 未配置',
  'admin.healthConfigureHint': '设置 HEALTH_CHECK_URL 环境变量以启用探针。',
  'admin.healthApi': 'API 状态',
  'admin.healthRegion': '区域',
  'admin.healthVersion': '版本',

  // A11y-friendly icon labels
  'a11y.close': '关闭',
  'a11y.back': '返回',
  'a11y.toggleDarkMode': '切换深色模式',
  'a11y.skipToContent': '跳到主要内容',
  'a11y.openNotifications': '通知',
  'a11y.openProfile': '个人资料',
  'a11y.shareProduct': '分享商品',
  'a11y.downloadMedia': '下载媒体',
  'a11y.communityQa': '询问同行',

  // Marketplace strings
  'market.latestListings': '最新商品',
  'market.adsCount': '{count} 条广告',
  'market.noMatch': '没有匹配的商品',
  'market.clearFilters': '清除搜索和筛选',
  'market.loadMore': '加载更多',
  'market.loading': '加载中...',

  // V23-FRONTEND-SEARCH-GEO — server-side search + geo toggle strings.
  // Used by MarketplaceView's debounced server search + the "Use my
  // location" geo button. The `search.locationDenied` key is also used
  // by the useUserLocation hook in src/lib/geo.ts as the localized
  // permission-denial / unavailable / timeout error message.
  'search.searching': '搜索中\u2026',
  'search.useLocation': '使用我的位置',
  'search.locationDenied': '位置权限被拒绝',
  'search.radius': '半径',
  'search.noResults': '未找到结果',
  'search.serverResults': '显示服务端结果',

  // V23-PAYMENTS-PAYMOB — payment method chooser (Stripe vs Paymob).
  // Used by PromotionPackages' "Choose payment method" section + the
  // opening-window spinner + the cancelled toast.
  'payment.chooseMethod': '选择支付方式',
  'payment.payWithCard': '使用银行卡支付',
  'payment.payWithPaymob': '使用 Paymob 支付(本地方式)',
  'payment.openingWindow': '正在打开支付窗口…',
  'payment.cancelled': '支付已取消',

  // VIP Corporate Package Banner
  'vip.title': '企业套餐',
  'vip.features': '应用内大型推广横幅 · 首页永久广告 · 赞助整个板块',
  'vip.price': '10,000',
  'vip.perMonth': 'EGP / 月',
  'vip.cta': '立即开始',
  'vip.badge': '企业最爱',
  'app.loading': '正在加载 Teronk...',
  'app.standaloneActive': 'Teronk 应用已激活',
  'app.browserView': '浏览器视图',
  'app.installReady': '应用已准备好独立安装！',
  'app.installApp': '安装 📱',
  'app.installed': '已安装 ✓',
  'app.phoneView': '手机视图',
  'install.title': '安装向导',
  'install.desc': '正在安装独立包...',
  'install.completed': '已完成！',
  'install.installing': '安装中...',
  'install.launch': '立即启动 🚀',
  'install.wait': '请等待',
  'status.offline': '离线状态',
  'verify.needEmail': '请验证电子邮件',
  'verify.resendLink': '重新发送',
  'verify.sending': '发送中...',
  'auth.needLogin': '请登录 🌾',
  'auth.needVerify': '请验证电子邮件 📧',
  'auth.verifySent': '已发送 📧',
  'auth.verifyFailed': '请重试',
  'auth.welcomeBack': '欢迎，{name}！🌾',
  'product.published': '已发布！🎉',
  'product.deleted': '已删除 🗑️',
  'product.deleteFailed': '删除失败',
  'product.rateLimit': '已达限制',
  'product.publishFailed': '发布失败',
  'product.loadMoreFailed': '无法加载更多',
  'product.promoteHint': '要推广请打开个人资料 ⭐',
  'comment.rateLimit': '太快了',
  'comment.failed': '发送失败',
  'profile.updated': '已更新 ✓',
  'service.contactSupport': '请联系 Teronk 支持！',
  'shortcuts.title': '键盘快捷键',
  'shortcuts.market': '市场',
  'shortcuts.transport': '运输',
  'shortcuts.services': '服务',
  'shortcuts.add': '发布',
  'shortcuts.profile': '个人资料',
  'shortcuts.lands': '土地',
  'shortcuts.theme': '主题',
  'shortcuts.language': '语言',
  'shortcuts.search': '搜索',
  'shortcuts.help': '帮助',
  'shortcuts.close': '关闭',
  'consent.accepted': '已记录同意 ✓',
  'consent.declined': '已拒绝 — 将登出',
  'seo.defaultTitle': 'Teronk — 农业中心',
  'seo.defaultDesc': '智慧农业市场',
};
export default zh;
