import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Bell, CheckCheck, TrendingUp, Sparkles, Truck, Tag, X, ExternalLink, User, BellRing, MessageCircle, Flag, MessageCircleQuestion, Crown, Shield, Star, Settings } from 'lucide-react';
import TeronkLogo from './TeronkLogo';
import { fetchMarketPricesCached } from '../lib/price-service';
import { timeAgo } from '../lib/time-ago';
import { subscribeToNotifications, markNotificationRead, markAllNotificationsRead, enablePushNotifications } from '../lib/notifications';
import { dataService } from '../lib/data-service';
import type { AppNotification, Product } from '../types';
import type { UserData } from '../types';
// V21 Phase 20 — locale switcher + translated a11y labels.
import { useLocale } from '../lib/i18n';
import { clickableProps } from '../lib/a11y';
import { safeMediaUrl, SAFE_MEDIA_FALLBACK_SVG } from '../lib/url-safety';

interface HeaderProps {
  activeTab: string;
  // BUG FIX: was `(tab: string) => void`, but the function actually
  // passed in from App.tsx (`navigateTo`) also accepts a product to
  // populate — narrowing it here silently dropped that second argument
  // at every call site in this file, which is the root cause of the
  // "notification click -> blank white page" bug below.
  setActiveTab: (tab: string, product?: Product | null) => void;
  onProfileClick: () => void;
  currentUser?: UserData | null;
  onCommunityClick?: () => void;
  /** V54 — Show VIP badge and effects for premium users */
  isVipUser?: boolean;
  /** V54 — VIP membership expiry date for display */
  vipExpiryDate?: Date | null;
  /** V54 — Callback when user clicks "Manage Membership" */
  onManageVip?: () => void;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

interface NotificationItem {
  id: string;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  timeAr: string;
  timeEn: string;
  type: 'price' | 'ad' | 'transport' | 'offer';
  read: boolean;
  targetTab?: string;
  ts?: number; // لو موجودة، بيتحسب منها "منذ..." وقت العرض بدل نص ثابت
}

function Header({ 
  activeTab, 
  setActiveTab, 
  onProfileClick, 
  currentUser, 
  onCommunityClick,
  isVipUser = false,
  vipExpiryDate = null,
  onManageVip,
  showToast,
}: HeaderProps) {
  // V21 Phase 20 — locale hook subscribes to locale-change events so the
  // switcher re-renders with the right highlighted locale.
  const { t, dir } = useLocale();
  const isRtl = dir === 'rtl';
  const [showNotifications, setShowNotifications] = useState(false);
  const [showVipMenu, setShowVipMenu] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const vipMenuRef = useRef<HTMLDivElement>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>(
    // TRUST FIX (P0/#6): this used to always ship 3 fake marketing/ad
    // notifications to every user in production — including one literally
    // titled "Your promoted ad was activated successfully" for users who
    // never promoted anything. Mixed into the same bell as real backend
    // notifications, a user had no way to tell which alerts were genuine.
    // Now gated behind DEV so it only ever appears while developing.
    import.meta.env.DEV ? [
    {
      id: 'n2',
      titleAr: '🎉 تم تفعيل إعلانك المميز بنجاح',
      titleEn: '🎉 Promoted Ad activated successfully',
      bodyAr: 'إعلانك الآن في صدارة نتائج البحث بالسوق الزراعي لزيادة المبيعات.',
      bodyEn: 'Your ad is now pinned at the top of the agricultural market.',
      timeAr: 'منذ ساعة',
      timeEn: '1 hour ago',
      type: 'ad',
      read: false,
      targetTab: 'market'
    },
    {
      id: 'n3',
      titleAr: '🚛 شاحنة نقل جاهزة بالقرب منك',
      titleEn: '🚛 Transport truck ready near your location',
      bodyAr: 'يتوفر سائق نقل ثقيل مبرد متوجه من البحيرة إلى الجيزة اليوم.',
      bodyEn: 'Refrigerated truck available for crop shipment today.',
      timeAr: 'منذ ساعتين',
      timeEn: '2 hours ago',
      type: 'transport',
      read: false,
      targetTab: 'transport'
    },
    {
      id: 'n4',
      titleAr: '⚡ خصم 15% على الأسمدة المركبة',
      titleEn: '⚡ 15% Discount on NPK Fertilizers',
      bodyAr: 'عروض حصرية لمزارعي تيرونك على أسمدة اليوريا والفوسفات.',
      bodyEn: 'Exclusive discounts for Teronk farmers on high-grade fertilizers.',
      timeAr: 'منذ يوم',
      timeEn: 'Yesterday',
      type: 'offer',
      read: true,
      targetTab: 'services'
    }
  ] : []);

  // ── Real backend notifications (comments, report updates, etc.) ───────
  // Written server-side by Cloud Functions — see /functions and
  // src/lib/notifications.ts. Kept separate from the local mock feed
  // above so a failed subscription never breaks the existing UI.
  const [liveNotifications, setLiveNotifications] = useState<AppNotification[]>([]);
  const [pushEnabled, setPushEnabled] = useState<boolean | null>(null); // null = unknown/not asked
  const [enablingPush, setEnablingPush] = useState(false);

  const unreadCount = notifications.filter(n => !n.read).length + liveNotifications.filter(n => !n.read).length;

  useEffect(() => {
    if (!currentUser?.uid) { setLiveNotifications([]); return; }
    return subscribeToNotifications(currentUser.uid, setLiveNotifications);
  }, [currentUser?.uid]);

  const handleEnablePush = async () => {
    if (!currentUser?.uid || enablingPush) return;
    setEnablingPush(true);
    const ok = await enablePushNotifications(currentUser.uid);
    setPushEnabled(ok);
    setEnablingPush(false);
  };

  // BUG FIX (root cause): this only ever called setActiveTab(n.targetTab)
  // — e.g. 'product_details' — and completely ignored n.targetProductId,
  // which is the ONLY thing AppNotification carries that identifies WHICH
  // product. Switching to the product_details tab with no product loaded
  // rendered a blank page: nothing to show, and the comment the user
  // was notified about was never reachable. Now: when the notification
  // targets a product, fetch it first and navigate WITH it — same
  // pattern already used for direct /products/:id deep links (see
  // use-products.ts). If the product was deleted/unpublished since the
  // notification fired, tell the user instead of silently going blank.
  const [openingNotificationProductId, setOpeningNotificationProductId] = useState<string | null>(null);
  const handleLiveNotificationClick = async (n: AppNotification) => {
    if (n.id && !n.read) void markNotificationRead(n.id, currentUser?.uid);
    setLiveNotifications((prev) => prev.map((item) => item.id === n.id ? { ...item, read: true } : item));

    if (n.targetProductId) {
      setOpeningNotificationProductId(n.targetProductId);
      try {
        const product = await dataService.getProductById(n.targetProductId);
        if (product) {
          if (n.type === 'comment') window.location.hash = 'comments';
          setActiveTab('product_details', product);
          setShowNotifications(false);
        } else {
          showToast?.(isRtl ? 'هذا المنتج لم يعد متاحًا' : 'This listing is no longer available', 'info');
        }
      } catch {
        showToast?.(isRtl ? 'تعذّر فتح المنتج، حاول مرة أخرى' : 'Could not open the listing, please try again', 'error');
      } finally {
        setOpeningNotificationProductId(null);
      }
      return;
    }

    if (n.targetTab) setActiveTab(n.targetTab);
    setShowNotifications(false);
  };

  const liveNotificationIcon = (type: AppNotification['type']) => {
    if (type === 'comment') return <MessageCircle className="w-4 h-4 text-accent" />;
    if (type === 'report_update') return <Flag className="w-4 h-4 text-error" />;
    if (type === 'vendor_verification') return <Sparkles className="w-4 h-4 text-primary" />;
    if (type === 'promotion') return <Tag className="w-4 h-4 text-secondary" />;
    return <BellRing className="w-4 h-4 text-primary" />;
  };

  useEffect(() => {
    void fetchMarketPricesCached().then(({ prices, time, live, stale }) => {
      if (!prices.length) return;
      const p = prices[0];
      if (!p) return;
      // Determine price change indicator
      const change = p.change;
      const isUp = typeof change === 'number' && change > 0;
      const isDown = typeof change === 'number' && change < 0;
      const changeIcon = isUp ? '📈' : (isDown ? '📉' : (change === 0 ? '➡️' : 'ℹ️'));
      const changeText = typeof change === 'number' && change !== 0 ? ` (${isUp ? '+' : ''}${change.toFixed(1)}%)` : '';
      const priceFreshnessAr = stale ? 'بيانات سعر قديمة أو استرشادية؛ لا تعتمد عليها كسعر لحظي.' : 'سعر من آخر نشرة سوق متاحة.';
      const priceFreshnessEn = stale ? 'Stale or indicative price data; do not treat it as real-time.' : 'Price from the latest available market bulletin.';
      const priceNotif: NotificationItem = {
        id: 'price-live',
        titleAr: stale
          ? `${changeIcon} سعر استرشادي لـ${p.crop}: ${p.avg} ج.م/كجم`
          : `${changeIcon} سعر ${p.crop} في سوق العبور: ${p.avg} ج.م/كجم${changeText}`,
        titleEn: stale
          ? `${changeIcon} Indicative ${p.crop} price: ${p.avg} EGP/kg`
          : `${changeIcon} ${p.crop} price in Abour Market: ${p.avg} EGP/kg${changeText}`,
        bodyAr: live
          ? `سعر من نشرة السوق (${p.min}–${p.max} ج.م/كجم).${typeof change === 'number' ? (isUp ? ' 🟢 السعر ارتفع' : (isDown ? ' 🔴 السعر انخفض' : ' → السعر مستقر')) : ' لا تتوفر بيانات اتجاه السعر'}`
          : `${priceFreshnessAr} (${p.min}–${p.max} ج.م/كجم) — البيانات المباشرة غير متاحة حاليًا.`,
        bodyEn: live
          ? `Price from the market bulletin (${p.min}–${p.max} EGP/kg).${typeof change === 'number' ? (isUp ? ' 🟢 Price up' : (isDown ? ' 🔴 Price down' : ' → Price stable')) : ' Price direction unavailable'}`
          : `${priceFreshnessEn} (${p.min}–${p.max} EGP/kg) — live feed currently unavailable.`,
        timeAr: '', timeEn: '',
        type: 'price',
        read: false,
        targetTab: 'market',
        ts: time,
      };
      setNotifications(prev => [priceNotif, ...prev.filter(n => n.id !== 'price-live')]);
    });
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
        setShowNotifications(false);
      }
      if (vipMenuRef.current && !vipMenuRef.current.contains(event.target as Node)) {
        setShowVipMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const markAllAsRead = () => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    if (currentUser?.uid && liveNotifications.some(n => !n.read)) {
      void markAllNotificationsRead(currentUser.uid);
      setLiveNotifications(prev => prev.map(n => ({ ...n, read: true })));
    }
  };

  const handleNotificationClick = (n: NotificationItem) => {
    setNotifications(prev => prev.map(item => item.id === n.id ? { ...item, read: true } : item));
    if (n.targetTab) {
      setActiveTab(n.targetTab);
    }
    setShowNotifications(false);
  };

  return (
    <header className="sticky top-0 z-50 bg-[var(--color-surface-container-lowest)] border-b border-outline-variant shadow-sm h-14 sm:h-16 w-full flex items-center justify-between px-3 sm:px-4 md:px-8">
      {/* Brand Logo and Name */}
      <div
        className="flex items-center gap-2 cursor-pointer group"
        {...clickableProps(() => setActiveTab('market'))}
        id="header-brand"
      >
        <div className="w-9 h-9 rounded-xl bg-[#0f5c2e] p-0.5 overflow-hidden shadow-xs shrink-0 transition-transform duration-300 group-hover:scale-105">
          <img src="/icons/icon-192.png" alt="تيرونك" width="36" height="36" className="w-full h-full object-contain rounded-[10px]" />
        </div>
        <div className="flex flex-col justify-center">
          <h1 className="font-sans font-extrabold text-lg md:text-xl text-primary tracking-tight leading-none">
            {isRtl ? 'تيرونك' : 'TERONK'}
          </h1>
          <span className="hidden sm:block text-3xs font-semibold text-on-surface-variant leading-tight mt-0.5">
            {t('app.tagline')}
          </span>
        </div>
      </div>

      {/* Actions: Community Q&A + Locale + Notifications + Profile */}
      <div className="flex items-center gap-2">
        {/* Community Q&A ("سؤال زملاء") */}
        {onCommunityClick && (
          <button
            onClick={onCommunityClick}
            // V21 Phase 21 — icon-only button. Existing title/aria-label
            // are kept; the label is now sourced from the locale dict so
            // it's translated for FR/TR users too.
            className="relative w-10 h-10 flex items-center justify-center rounded-full hover:bg-surface-container-low text-on-surface-variant transition-all duration-200"
            id="community-qa-btn"
            title={t('a11y.communityQa')}
            aria-label={t('a11y.communityQa')}
          >
            <MessageCircleQuestion className="w-5 h-5" aria-hidden="true" />
          </button>
        )}

        {/* V21 Phase 20 — locale switcher moved to Edit Profile
            ("تعديل اللغة"); removed from the header per request. */}
        <div className="relative" ref={notificationsRef}>
          <button
            onClick={() => setShowNotifications(!showNotifications)}
            className={`relative w-10 h-10 flex items-center justify-center rounded-full transition-all duration-200 ${
              showNotifications ? 'bg-primary/15 text-primary scale-105' : 'hover:bg-surface-container-low text-on-surface-variant'
            }`}
            id="notifications-btn"
            title={isRtl ? "التنبيهات والإشعارات" : "Notifications"}
            aria-label={isRtl ? "التنبيهات والإشعارات" : "Notifications"}
          >
            <Bell className="w-5 h-5" aria-hidden="true" />
            {unreadCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 bg-error text-white font-mono text-3xs font-semibold w-5 h-5 rounded-full flex items-center justify-center shadow-md animate-pulse">
                {unreadCount}
              </span>
            )}
          </button>

          <AnimatePresence>
            {showNotifications && (
              <motion.div
                initial={{ opacity: 0, y: -10, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.97 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className={`fixed inset-x-3 top-[4.1rem] sm:absolute sm:inset-x-auto sm:top-12 ${isRtl ? 'sm:left-0' : 'sm:right-0'} sm:w-[380px] bg-[var(--color-surface-container-lowest)] border border-outline-variant rounded-2xl sm:rounded-xl shadow-2xl z-50 overflow-hidden`}
                dir={isRtl ? 'rtl' : 'ltr'}
              >
                <div className="bg-primary text-on-primary px-3.5 py-2.5 sm:p-4 flex items-center justify-between border-b border-primary-dark/40">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-primary-light" />
                    <h3 className="font-sans font-semibold text-sm text-white">
                      {isRtl ? "التنبيهات والإشعارات الحية" : "Live Notifications"}
                    </h3>
                    {unreadCount > 0 && (
                      <span className="bg-primary/20 text-primary-light text-3xs font-semibold px-2 py-0.5 rounded-full border border-primary/30">
                        {unreadCount} {isRtl ? "جديد" : "new"}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && (
                      <button
                        onClick={markAllAsRead}
                        className="text-3xs font-medium text-outline-variant hover:text-primary-light flex items-center gap-1 transition-colors"
                        title={isRtl ? "تحديد الكل كمقروء" : "Mark all read"}
                      >
                        <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isRtl ? "قراءة الكل" : "Read all"}</span>
                      </button>
                    )}
                    <button
                      onClick={() => setShowNotifications(false)}
                      className="p-1 hover:bg-white/15 text-on-primary/80 rounded-full transition-colors"
                      title={isRtl ? "إغلاق" : "Close"}
                      aria-label={isRtl ? "إغلاق" : "Close"}
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="max-h-[42dvh] sm:max-h-[380px] overflow-y-auto divide-y divide-slate-100 overscroll-contain" role="listbox">
                  {liveNotifications.map((n) => (
                    <div
                      key={n.id}
                      role="option"
                      tabIndex={0}
                      onClick={() => void handleLiveNotificationClick(n)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void handleLiveNotificationClick(n); } }}
                      className={`p-3.5 transition-colors cursor-pointer flex items-start gap-3 relative hover:bg-surface-container-low/80 ${
                        !n.read ? 'bg-primary-container/40' : 'bg-[var(--color-surface-container-lowest)]'
                      } ${openingNotificationProductId === n.targetProductId ? 'opacity-60 pointer-events-none' : ''}`}
                    >
                      {!n.read && <span className="absolute top-4 start-3 w-2 h-2 rounded-full bg-primary" />}
                      <div className="w-9 h-9 rounded-2xl flex items-center justify-center flex-shrink-0 mt-0.5 bg-surface-container">
                        {liveNotificationIcon(n.type)}
                      </div>
                      <div className="flex-1 min-w-0 text-right">
                        <h4 className={`text-xs font-medium leading-tight truncate ${!n.read ? 'text-on-surface font-semibold' : 'text-on-surface-variant'}`}>
                          {isRtl ? n.titleAr : n.titleEn}
                        </h4>
                        <p className="text-xs text-outline leading-normal line-clamp-2 mb-1">
                          {isRtl ? n.bodyAr : n.bodyEn}
                        </p>
                        <span className="text-3xs font-medium text-outline block">
                          {n.createdAt?.toDate ? timeAgo(n.createdAt.toDate().getTime(), isRtl) : ''}
                        </span>
                      </div>
                    </div>
                  ))}
                  {notifications.length === 0 && liveNotifications.length === 0 ? (
                    <div className="p-8 text-center text-outline text-xs">
                      {isRtl ? "لا توجد إشعارات حالياً" : "No notifications yet"}
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        role="option"
                        tabIndex={0}
                        onClick={() => handleNotificationClick(n)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleNotificationClick(n); } }}
                        className={`p-3.5 transition-colors cursor-pointer flex items-start gap-3 relative hover:bg-surface-container-low/80 ${
                          !n.read ? 'bg-primary-container/40' : 'bg-[var(--color-surface-container-lowest)]'
                        }`}
                      >
                        {!n.read && (
                          <span className="absolute top-4 start-3 w-2 h-2 rounded-full bg-primary" />
                        )}
                        <div className={`w-9 h-9 rounded-2xl flex items-center justify-center flex-shrink-0 mt-0.5 ${
                          n.type === 'price' ? 'bg-secondary-container text-on-secondary-container' :
                          n.type === 'ad' ? 'bg-primary-container text-on-primary-container' :
                          n.type === 'transport' ? 'bg-tertiary-container text-on-tertiary-container' :
                          'bg-secondary-container text-on-secondary-container'
                        }`}>
                          {n.type === 'price' && <TrendingUp className="w-4 h-4" aria-hidden="true" />}
                          {n.type === 'ad' && <Sparkles className="w-4 h-4" aria-hidden="true" />}
                          {n.type === 'transport' && <Truck className="w-4 h-4" aria-hidden="true" />}
                          {n.type === 'offer' && <Tag className="w-4 h-4" aria-hidden="true" />}
                        </div>
                        <div className="flex-1 min-w-0 text-right">
                          <div className="flex items-center justify-between gap-1 mb-0.5">
                            <h4 className={`text-xs font-medium leading-tight truncate ${!n.read ? 'text-on-surface font-semibold' : 'text-on-surface-variant'}`}>
                              {isRtl ? n.titleAr : n.titleEn}
                            </h4>
                          </div>
                          <p className="text-xs text-outline leading-normal line-clamp-2 mb-1">
                            {isRtl ? n.bodyAr : n.bodyEn}
                          </p>
                          <span className="text-3xs font-medium text-outline block">
                            {n.ts ? timeAgo(n.ts, isRtl) : (isRtl ? n.timeAr : n.timeEn)}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-2.5 bg-surface-container-low border-t border-outline-variant/50 flex items-center justify-between gap-2">
                  {pushEnabled !== true && currentUser?.uid && (
                    <button
                      onClick={handleEnablePush}
                      disabled={enablingPush}
                      className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <BellRing className="w-3.5 h-3.5" />
                      <span>
                        {enablingPush
                          ? (isRtl ? "جارٍ التفعيل..." : "Enabling...")
                          : (isRtl ? "تفعيل إشعارات الجوال" : "Enable push notifications")}
                      </span>
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setActiveTab('market');
                      setShowNotifications(false);
                    }}
                    className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1 ms-auto"
                  >
                    <span>{isRtl ? "متابعة جميع تحديثات السوق" : "View Market Activity"}</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Profile (حسابي) — جمب الإشعارات */}
        <div className="relative flex items-center gap-2">
          {/* VIP Badge & Menu */}
          {isVipUser && (
            <div className="relative" ref={vipMenuRef}>
              <button
                onClick={() => setShowVipMenu(v => !v)}
                className="relative w-9 h-9 flex items-center justify-center rounded-full crown-float"
                style={{
                  background: 'var(--color-gold-gradient)',
                  boxShadow: '0 2px 12px rgba(var(--color-gold-rgb), 0.4)',
                }}
                title={isRtl ? 'VIP عضو مميز' : 'VIP Member'}
                aria-label={isRtl ? 'VIP عضو مميز' : 'VIP Member'}
                aria-expanded={showVipMenu}
              >
                <Crown className="w-4 h-4 text-[var(--color-gold-text)]" />
              </button>
              
              <AnimatePresence>
                {showVipMenu && (
                  <motion.div
                    initial={{ opacity: 0, y: -8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -8, scale: 0.97 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                    className={`fixed inset-x-4 top-[4.1rem] sm:absolute sm:inset-x-auto sm:top-12 ${isRtl ? 'sm:left-0' : 'sm:right-0'} sm:w-72 bg-[var(--color-surface-container-lowest)] border-2 rounded-2xl shadow-2xl z-50 overflow-hidden`}
                    style={{ borderColor: 'var(--color-gold-light)' }}
                    dir={isRtl ? 'rtl' : 'ltr'}
                  >
                    {/* VIP Header */}
                    <div className="p-4 text-white relative overflow-hidden" style={{ background: 'var(--color-vip-gradient)' }}>
                      <div className="absolute inset-0 shimmer-gold pointer-events-none" />
                      <div className="relative flex items-center gap-3">
                        <div className="w-12 h-12 rounded-full flex items-center justify-center vip-glow" style={{ background: 'var(--color-gold-gradient)' }}>
                          <Crown className="w-6 h-6 text-[var(--color-gold-text)]" />
                        </div>
                        <div>
                          <h3 className="font-display font-bold text-base">{isRtl ? 'VIP عضو' : 'VIP Member'}</h3>
                          {vipExpiryDate && (
                            <p className="text-white/70 text-xs mt-0.5">
                              {isRtl ? 'ينتهي: ' : 'Expires: '}
                              {vipExpiryDate.toLocaleDateString(isRtl ? 'ar-EG' : 'en-US', { 
                                year: 'numeric', 
                                month: 'short', 
                                day: 'numeric' 
                              })}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                    
                    {/* VIP Benefits List */}
                    <div className="p-3 space-y-2">
                      <p className={`text-3xs font-semibold uppercase tracking-wider px-2 ${isRtl ? 'text-right' : 'text-left'}`} style={{ color: 'var(--color-secondary)' }}>
                        {isRtl ? 'مزايا العضوية' : 'Membership Benefits'}
                      </p>
                      {[
                        { icon: Star, textAr: 'إعلانات مميزة بشارة ذهبية', textEn: 'Featured ads with gold badge' },
                        { icon: TrendingUp, textAr: 'ظهور أول في نتائج البحث', textEn: 'Appear first in search results' },
                        { icon: Shield, textAr: 'شارة توثيق VIP على ملفك', textEn: 'VIP verification badge on profile' },
                      ].map((benefit, idx) => (
                        <div key={idx} className={`flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-surface-container-low transition-colors`}>
                          <div className="w-6 h-6 rounded-full flex items-center justify-center shrink-0" style={{ background: 'var(--color-secondary-container)' }}>
                            <benefit.icon className="w-3 h-3" style={{ color: 'var(--color-secondary)' }} />
                          </div>
                          <span className="text-xs font-semibold text-on-surface-variant">
                            {isRtl ? benefit.textAr : benefit.textEn}
                          </span>
                        </div>
                      ))}
                    </div>
                    
                    {/* Manage Button */}
                    <div className="p-3 pt-0">
                      <button
                        onClick={() => {
                          setShowVipMenu(false);
                          onManageVip?.();
                        }}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-[var(--color-gold-text)] transition-all hover:scale-[1.02] active:scale-[0.98]"
                        style={{ 
                          background: 'var(--color-gold-gradient)',
                          boxShadow: '0 2px 8px rgba(var(--color-gold-rgb), 0.3)',
                        }}
                      >
                        <Settings className="w-4 h-4" />
                        {isRtl ? 'إدارة عضويتك' : 'Manage Membership'}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
          
          {/* Profile Button with VIP glow effect */}
          <button
            onClick={onProfileClick}
            className={`flex items-center gap-2 p-1 rounded-full border transition-all duration-200 ${
              activeTab === 'profile' ? 'border-primary bg-primary-container/10' : 'border-outline-variant/50 hover:bg-surface-container-low'
            } ${isVipUser ? 'vip-profile-glow' : ''}`}
            id="profile-avatar-btn"
            title={isRtl ? "حسابي" : "Profile"}
            aria-label={isRtl ? "حسابي" : "Profile"}
          >
            <div className={`w-8 h-8 rounded-full flex items-center justify-center overflow-hidden ${
              isVipUser ? 'ring-2 ring-[var(--color-gold-light)]' : 'bg-secondary-container text-on-secondary-container'
            }`} style={isVipUser ? { background: 'var(--color-secondary-container)' } : undefined}>
              {currentUser?.avatar ? (
                <img src={safeMediaUrl(currentUser.avatar) || SAFE_MEDIA_FALLBACK_SVG} alt={currentUser.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" loading="lazy" decoding="async" />
              ) : (
                <User className="w-5 h-5 text-primary" />
              )}
            </div>
            <span className="hidden md:inline text-xs font-semibold px-1 max-w-[90px] truncate">
              {currentUser?.name || (isRtl ? 'حسابي' : 'Profile')}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
// === END ===

// React.memo: Header doesn't depend on the product list, so it shouldn't
// re-render when products change. Props are all stable callbacks.
const HeaderMemo = React.memo(Header, (prev, next) =>
  prev.activeTab === next.activeTab &&
  prev.setActiveTab === next.setActiveTab &&
  prev.onProfileClick === next.onProfileClick &&
  prev.currentUser === next.currentUser &&
  prev.onCommunityClick === next.onCommunityClick &&
  prev.isVipUser === next.isVipUser &&
  prev.vipExpiryDate === next.vipExpiryDate &&
  prev.onManageVip === next.onManageVip
);

export default HeaderMemo;