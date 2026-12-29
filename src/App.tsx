import type React from 'react';
import { useState, useEffect, useCallback, Suspense, lazy } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Globe, CheckCircle, AlertCircle, Info } from 'lucide-react';
import Header from './components/Header';
import BottomNav from './components/BottomNav';
const CommunityQAModal = lazy(() => import('./components/CommunityQAModal'));
import TeronkLogo from './components/TeronkLogo';
import { type UserData } from './types';
// V48 PERF: TeronkLogin is 1292 lines (auth forms, MFA, Google redirect, phone auth).
// Lazy-load it — signed-in users (the majority after first visit) never need it.
const TeronkLogin = lazy(() => import('./components/TeronkLogin'));
import type { Product } from './types';
import type { SellerSummary } from './lib/trade-helpers';
import { dataService } from './lib/data-service';
import { getGoogleRedirectResult, onForegroundPush } from './lib/firebase';
import { identifyAnalyticsUser } from './lib/analytics';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useLocale, LOCALE_CONFIGS, type Locale } from './lib/i18n';

// ─── v36: extracted hooks ─────────────────────────────────────────────────
import { useAuth } from './hooks/use-auth';
import { useProducts } from './hooks/use-products';
import { usePWA } from './hooks/use-pwa';
import { useKeyboardShortcuts } from './hooks/use-keyboard-shortcuts';
import { useDarkMode } from './hooks/use-dark-mode';
import { useCountry } from './hooks/use-country';
import { useProviders } from './hooks/use-providers';
import { useChat } from './hooks/use-chat';
import { createLogger } from './lib/logger';
import { ToastProvider, LocaleProvider, NavigationProvider } from './contexts';

// ─── v37→v38: extracted components, lazy-loaded (perf) ──────────────
// V38 perf: these 8 banners + modals are conditionally-rendered (auth
// state, install state, PWA update availability, etc.) — none of them
// need to be in the initial bundle. Lazy-loading them cuts ~30-50 KB
// gzip off the entry chunk.
const InstallModal = lazy(() => import('./components/InstallModal'));
const VerificationBanner = lazy(() => import('./components/VerificationBanner'));
const OfflineBanner = lazy(() => import('./components/OfflineBanner'));
const AppInstallBanner = lazy(() => import('./components/AppInstallBanner'));
const KeyboardShortcutsHelp = lazy(() => import('./components/KeyboardShortcutsHelp'));

// ─── Lazy-loaded views ───────────────────────────────────────────────────
import { useToast } from './hooks/use-toast';
const PwaUpdateBanner = lazy(() => import('./components/PwaUpdateBanner'));
const InstallPromptBanner = lazy(() => import('./components/InstallPromptBanner'));
const PushPermissionPrompt = lazy(() => import('./components/PushPermissionPrompt'));
// V38: useForegroundPush import removed — the duplicate call site that
// used it was dead code (see comment below at the original call site).
import { useConsentCheck } from './lib/consent';
const ReConsentModal = lazy(() => import('./components/ReConsentModal'));

// ─── V48: Resilient lazy-loaded views with error recovery ────────────────
// Instead of plain lazy(), use a wrapper that catches module load failures
// (e.g. Vite dev server disconnect) and returns a fallback component
// instead of propagating a crash to the ErrorBoundary.
// V48 FIX: infer the generic from the *real* module's props (P), not from
// the parameterless Fallback component. The previous signature inferred T
// from both params independently, so T collapsed to ComponentType<unknown>
// and the real component's specific props (e.g. ProductDetailsViewProps)
// no longer matched at the call site.
function lazyWithFallback<P>(
  importFn: () => Promise<{ default: React.ComponentType<P> }>,
  Fallback: React.ComponentType<Partial<P>>,
): React.LazyExoticComponent<React.ComponentType<P>> {
  return lazy(async () => {
    try {
      return await importFn();
    } catch (err) {
      // Log the failure for debugging
      log.warn(
        '[lazyWithFallback] Dynamic import failed, rendering fallback component',
        { error: err instanceof Error ? err.message : String(err) },
      );
      // Return the fallback component as the default export
      return { default: Fallback as unknown as React.ComponentType<P> };
    }
  });
}

const MarketplaceView = lazy(() => import('./components/MarketplaceView'));
const TransportView = lazy(() => import('./components/TransportView'));
const ServicesView = lazy(() => import('./components/ServicesView'));
const AddProductView = lazy(() => import('./components/AddProductView'));
// V48: ProductDetailsView uses resilient lazy loading — if the module
// fails to load, a fallback is shown instead of crashing the app.
const ProductDetailsView = lazyWithFallback(
  () => import('./components/ProductDetailsView'),
  // Fallback: a simple "unable to load" message with a back button
  function ProductDetailsFallback() {
    const { dir } = useLocale();
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4" dir={dir}>
        <p className="text-sm text-on-surface-variant">
          {dir === 'rtl' ? 'تعذّر تحميل تفاصيل المنتج' : 'Unable to load product details'}
        </p>
      </div>
    );
  },
);
const ProfileView = lazy(() => import('./components/ProfileView'));
const LandsView = lazy(() => import('./components/LandsView'));
const PrivacyPolicyView = lazy(() => import('./components/PrivacyPolicyView'));
const TermsOfServiceView = lazy(() => import('./components/TermsOfServiceView'));
const CookieConsent = lazy(() => import('./components/CookieConsent'));
const SellerStoreView = lazy(() => import('./components/SellerStoreView'));

const log = createLogger('App');

// ─── ALL_LOCALES for language cycling ───────────────────────────────────
// V70 AUDIT FIX: cycles only the two locales with a fully localized UI
// (see ProfileEditor AVAILABLE_UI_LOCALES for rationale). The full
// dictionary set remains in LOCALE_CONFIGS for future migration.
const ALL_LOCALES: Locale[] = ['ar', 'en'];

// ============================================================
//  Loading splash + view loader
// ============================================================

function LoadingSplash() {
  const { dir, t } = useLocale();
  return (
    <div className="min-h-screen bg-surface flex flex-col items-center justify-center gap-7 font-sans px-4" dir={dir}>
      <div className="relative">
        <div className="absolute inset-0 bg-primary-container/60 blur-3xl rounded-full scale-150 animate-pulse" />
        <div className="relative w-24 h-24 rounded-xl bg-primary-container flex items-center justify-center shadow-xl">
          <img src="/icons/icon-192.png" alt="تيرونك" width="64" height="64" className="rounded-2xl shadow-md" />
        </div>
      </div>
      <div className="text-center">
        <h1 className="font-sans text-3xl font-extrabold text-primary tracking-tight">
          {dir === 'rtl' ? 'تيرونك' : 'TERONK'}
        </h1>
        <p className="text-primary/80 text-xs font-semibold mt-1">{t('app.tagline')}</p>
        <p className="text-on-surface-variant text-sm mt-2">{t('app.loading')}</p>
      </div>
      <div className="flex items-end gap-1.5 h-8">
        {[0, 1, 2, 3, 4].map(i => (
          <motion.span key={i} className="w-2 rounded-full bg-secondary" animate={{ height: [8, 28, 8] }} transition={{ repeat: Infinity, duration: 1.2, delay: i * 0.15, ease: 'easeInOut' }} />
        ))}
      </div>
    </div>
  );
}

function ViewLoader() {
  return (
    <div className="flex items-center justify-center py-24">
      <motion.div className="w-10 h-10 rounded-full border-4 border-primary-container border-t-primary" animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.8, ease: 'linear' }} />
    </div>
  );
}

// ============================================================
//  App — root component
// ============================================================

export default function App() {
  // ─── i18n ────────────────────────────────────────────────────────────────
  const { locale, dir, t, setLocale } = useLocale();
  const lang = locale === 'ar' ? 'ar' : 'en'; // legacy compat

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  // ─── Toast ─────────────────────────────────────────────────────────────────
  const { toast, showToast } = useToast();

  // ─── Extracted hooks ────────────────────────────────────────────────────
  // `darkMode` (the boolean) no longer has a reader here — the icon that
  // used it moved into ProfileEditor's own useDarkMode() call. Keeping
  // only toggleDarkMode, which the Alt+T keyboard shortcut still needs.
  const { toggleDarkMode } = useDarkMode();
  const { currentCountry } = useCountry();

  // ─── Navigation ────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<string>('market');
  const [selectedSeller, setSelectedSeller] = useState<SellerSummary | null>(null);
  // setSelectedProduct (used below) is a raw useState setter from
  // useProducts() — React guarantees it's referentially stable — and
  // useProducts() itself takes navigateTo as an argument, so navigateTo
  // must be defined first. Listing setSelectedProduct as a dep here would
  // read the binding before its declaration (TDZ), since dependency arrays
  // are evaluated at render time, not deferred like the callback body.
  const navigateTo = useCallback((tab: string, product?: Product | null) => {
    setActiveTab(tab);
    if (tab !== 'product_details') setSelectedProduct(null);
    else if (product) setSelectedProduct(product);
    if (tab !== 'seller_store') setSelectedSeller(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─── Auth ──────────────────────────────────────────────────────────────
  const {
    currentUser, setCurrentUser, authLoading, showLoginModal, setShowLoginModal,
    needsEmailVerification, resendingVerification, handleResendVerification,
    handleLogin, handleLogout,
  } = useAuth(showToast, lang);

  useEffect(() => {
    getGoogleRedirectResult()
      .then(profile => { if (profile) handleLogin(profile as UserData); })
      .catch(err => log.warn('Google redirect result failed', err instanceof Error ? err : undefined));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─── Products ──────────────────────────────────────────────────────────
  const {
    products, setProducts, filteredProducts, initialLoading,
    hasMoreProducts, loadingMoreProducts, selectedProduct, setSelectedProduct,
    handleLoadMoreProducts, handleToggleFavorite, handlePublishProduct,
    handleToggleSold, handleDeleteProduct, handleToggleLike, handleAddComment,
  } = useProducts({ currentCountry, currentUser, showToast, lang, navigateTo, activeTab, authLoading });

  // ─── Providers (lazy-loaded) ───────────────────────────────────────────
  const { filteredTransportByCountry, filteredServicesByCountry } = useProviders({ activeTab, currentCountry });

  // ─── PWA ───────────────────────────────────────────────────────────────
  const {
    isAppMode, isAppInstalled, showInstallModal, installProgress,
    isInstalling, isOnline, setShowInstallModal, handleInstallApp, handleToggleAppMode,
  } = usePWA();

  // ─── Chat ───────────────────────────────────────────────────────────────
  const { handleOpenChat } = useChat({ selectedProduct, currentUser });

  // ─── Community QA ──────────────────────────────────────────────────────
  const [showCommunityQA, setShowCommunityQA] = useState<boolean>(false);
  // V70: package chosen from ProfileView's "اشترك وادفع الآن" buttons —
  // carried into AddProductView so it opens straight on the "إعلان ممول"
  // tab with this package pre-selected instead of the plain listing tab.
  const [pendingPackageId, setPendingPackageId] = useState<string | null>(null);

  // ─── Foreground push ────────────────────────────────────────────────────
  useEffect(() => {
    if (!currentUser?.uid) return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    onForegroundPush(({ title, body }) => {
      const message = [title, body].filter(Boolean).join(' — ');
      if (message) showToast(message, 'info');
    }).then(unsub => { if (cancelled) unsub(); else unsubscribe = unsub; })
      // onForegroundPush() can throw inside the underlying Firebase SDK call
      // (getMessaging()) even after the support check passes — e.g. an
      // unsupported browser edge case. Push is a nice-to-have, not
      // critical, so swallow it here rather than leaving an unhandled
      // promise rejection in the console.
      .catch((err: unknown) => log.warn('onForegroundPush setup failed', err instanceof Error ? err : undefined));
    return () => { cancelled = true; unsubscribe?.(); };
  }, [currentUser?.uid, showToast]);

  // V38: removed the duplicate `useForegroundPush()` call (was at line 168).
  // It registered a second onMessage listener that dispatched a
  // `teronk:foreground-push` CustomEvent with zero listeners anywhere
  // in the codebase — pure dead code that doubled the FCM listener
  // count. The retained subscription above (lines 156-166) is the
  // canonical one and routes push messages to `showToast`.
  const consentCheck = useConsentCheck(currentUser?.uid);

  // ─── Keyboard shortcuts (cycles ALL 9 locales) ────────────────────────
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  useKeyboardShortcuts({
    onNavigate: (tab: string) => navigateTo(tab),
    onToggleTheme: toggleDarkMode,
    onToggleLanguage: () => {
      const idx = ALL_LOCALES.indexOf(locale);
      const next: Locale = ALL_LOCALES[(idx + 1) % ALL_LOCALES.length] ?? 'ar';
      setLocale(next);
      showToast(
        `${LOCALE_CONFIGS[next].label} (${LOCALE_CONFIGS[next].code.toUpperCase()})`,
        'info',
      );
    },
    onFocusSearch: () => {
      document.querySelector<HTMLInputElement>('input[type="search"], input[aria-label="Search"]')?.focus();
    },
    onShowHelp: () => setShowShortcutsHelp(true),
  });

  // ─── Helpers ──────────────────────────────────────────────────────────────
  const scrollToTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const navigateHome = () => { navigateTo('market'); window.history.pushState({}, '', '/'); scrollToTop(); };

  // ─── Analytics identify ─────────────────────────────────────────────────
  useEffect(() => { void identifyAnalyticsUser(currentUser?.uid ?? null); }, [currentUser?.uid]);
  useEffect(() => { scrollToTop(); }, [activeTab]);

  // ─── Product handlers ───────────────────────────────────────────────────
  const handleSellerClick = useCallback((seller: SellerSummary) => {
    setSelectedSeller(seller);
    setActiveTab('seller_store');
    window.history.pushState({}, '', `/?seller=${encodeURIComponent(seller.ownerId)}`);
    scrollToTop();
  }, []);

  const handleProductSelect = useCallback((product: Product) => {
    navigateTo('product_details', product);
    window.history.pushState({ productId: product.id }, '', `/products/${encodeURIComponent(product.id)}`);
    scrollToTop();
  }, [navigateTo]);

  const handleAddListingClick = useCallback((packageId?: string) => {
    if (!currentUser) {
      setShowLoginModal(true);
      showToast(t('auth.needLogin'), 'info');
      return;
    }
    if (needsEmailVerification) {
      showToast(t('auth.needVerify'), 'info');
      return;
    }
    // Only a real package id string selects the sponsored tab. A bare
    // `onClick={handleAddListingClick}` hands us the click EVENT here, which
    // is truthy and used to force every new listing onto the promo tab.
    setPendingPackageId(typeof packageId === 'string' && packageId ? packageId : null);
    navigateTo('add');
    scrollToTop();
  }, [currentUser, needsEmailVerification, showToast, setShowLoginModal, navigateTo, t]);

  const handleUpdateProfile = useCallback((updates: { name?: string; avatar?: string }) => {
    if (!currentUser) return;
    const updated = { ...currentUser, ...updates };
    setCurrentUser(updated);
    localStorage.setItem('teronk_current_user', JSON.stringify(updated));
    if (currentUser.uid) {
      dataService.updateUserProfile(currentUser.uid, updates).catch(err =>
        log.error('Error updating profile', err instanceof Error ? err : undefined)
      );
    }
    showToast(t('profile.updated'), 'success');
  }, [currentUser, setCurrentUser, showToast, t]);

  // ─── Browser Back/Forward (popstate) ──────────────────────────────────
  // V70 AUDIT FIX (HIGH-UX): the app pushes history entries for product
  // details (/products/{id}) and legal pages (/privacy, /terms) but had
  // NO popstate listener — pressing Back/Forward changed the URL while
  // the UI stayed on the previous view until a manual reload. This broke
  // the system Back gesture, which both Chrome Web Store reviewers and
  // Google Play's core-app-quality guidelines actively exercise.
  // Map each history entry back to the equivalent tab/product state.
  useEffect(() => {
    const onPopState = () => {
      const path = window.location.pathname;
      const sellerParam = new URLSearchParams(window.location.search).get('seller');
      if (sellerParam) {
        const match = products.find(p => p.ownerId === sellerParam);
        if (match) {
          setSelectedSeller({
            ownerId: match.ownerId,
            name: match.farmerName,
            avatar: match.farmerAvatar,
            verified: match.ownerVerified,
          });
          setActiveTab('seller_store');
          setSelectedProduct(null);
          window.scrollTo({ top: 0, behavior: 'auto' });
          return;
        }
      }
      if (path.startsWith('/products/')) {
        const productId = decodeURIComponent(path.replace('/products/', ''));
        const found = products.find(p => p.id === productId) ?? null;
        if (found) {
          setActiveTab('product_details');
          setSelectedProduct(found);
          window.scrollTo({ top: 0, behavior: 'auto' });
          return;
        }
        // Product not in the loaded list (filtered out / unloaded) —
        // fall through to the market tab rather than showing a dead view.
        setActiveTab('market');
        setSelectedProduct(null);
      } else if (path === '/privacy') {
        setActiveTab('privacy');
        setSelectedProduct(null);
      } else if (path === '/terms') {
        setActiveTab('terms');
        setSelectedProduct(null);
      } else {
        setActiveTab('market');
        setSelectedProduct(null);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    const initialSeller = new URLSearchParams(window.location.search).get('seller');
    if (initialSeller && products.length > 0 && activeTab !== 'seller_store') {
      const match = products.find(p => p.ownerId === initialSeller);
      if (match) {
        setSelectedSeller({ ownerId: match.ownerId, name: match.farmerName, avatar: match.farmerAvatar, verified: match.ownerVerified });
        setActiveTab('seller_store');
      }
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
    // setSelectedProduct is a stable useState setter (same guarantee as
    // the navigateTo callback above) — safe to omit from deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products]);

  // ============================================================
  //  Views renderer
  // ============================================================

  const viewKey = activeTab === 'product_details'
    ? `product_details_${selectedProduct?.id ?? ''}`
    : activeTab === 'seller_store'
      ? `seller_store_${selectedSeller?.ownerId ?? ''}`
      : activeTab;

  const renderViews = () => (
    <Suspense fallback={<ViewLoader />}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={viewKey}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        >
      {activeTab === 'market' && (
        <MarketplaceView
          products={filteredProducts}
          toggleFavorite={handleToggleFavorite}
          onProductSelect={handleProductSelect}
          onAddProductClick={handleAddListingClick}
          onLoadMore={handleLoadMoreProducts}
          hasMore={hasMoreProducts}
          loadingMore={loadingMoreProducts}
          currentUser={currentUser}
          showToast={showToast}
        />
      )}
      {activeTab === 'transport' && (
        <TransportView lang={lang} providers={filteredTransportByCountry} products={filteredProducts} onAddVehicleClick={handleAddListingClick} onProductSelect={handleProductSelect} />
      )}
      {activeTab === 'lands' && (
        <LandsView lang={lang} currentCountry={currentCountry} products={filteredProducts} onProductSelect={handleProductSelect} toggleFavorite={handleToggleFavorite} />
      )}
      {activeTab === 'services' && (
        <ServicesView
          lang={lang}
          services={filteredServicesByCountry}
          products={filteredProducts}
          onAddServiceClick={() => showToast(t('service.contactSupport'), 'info')}
          onProductSelect={handleProductSelect}
          toggleFavorite={handleToggleFavorite}
        />
      )}
      {activeTab === 'profile' && (
        <ProfileView
          lang={lang}
          products={products}
          onProductSelect={handleProductSelect}
          onAddProductClick={handleAddListingClick}
          onOpenChat={handleOpenChat}
          onToggleSold={handleToggleSold}
          onDeleteProduct={handleDeleteProduct}
          onUpdateProfile={handleUpdateProfile}
          currentUser={currentUser}
          onLogout={handleLogout}
          onLoginClick={() => setShowLoginModal(true)}
          onProductsUpdate={setProducts}
          showToast={showToast}
          onOpenLegal={(path) => {
            navigateTo(path === '/privacy' ? 'privacy' : 'terms');
            window.history.pushState({}, '', path);
            scrollToTop();
          }}
          onVendorVerified={() => {
            // Refresh currentUser so the verified badge appears immediately
            // (avoids a full page reload after submitting verification).
            if (currentUser) {
              setCurrentUser({ ...currentUser, vendorVerified: true });
            }
          }}
        />
      )}
      {activeTab === 'add' && currentUser && (
        <AddProductView lang={lang} onPublish={async (p, pkgId, payInfo) => { await handlePublishProduct(p, pkgId, payInfo); setPendingPackageId(null); }} onCancel={() => { setPendingPackageId(null); navigateTo('market'); }} currentCountry={currentCountry} ownerId={currentUser.uid ?? ''} initialPackageId={pendingPackageId} />
      )}
      {activeTab === 'product_details' && selectedProduct && (
        <ProductDetailsView
          lang={lang} product={selectedProduct}
          toggleFavorite={handleToggleFavorite}
          onBack={navigateHome}
          onOpenChat={handleOpenChat} onToggleSold={handleToggleSold}
          currentUser={currentUser} onToggleLike={handleToggleLike}
          onAddComment={handleAddComment} showToast={showToast}
          onSellerClick={handleSellerClick}
          allProducts={products}
          onProductSelect={handleProductSelect}
        />
      )}
      {activeTab === 'seller_store' && selectedSeller && (
        <SellerStoreView
          lang={lang}
          seller={selectedSeller}
          products={products}
          onBack={navigateHome}
          onProductSelect={handleProductSelect}
          onToggleFavorite={handleToggleFavorite}
        />
      )}
      {activeTab === 'privacy' && (
        <PrivacyPolicyView lang={lang} onBack={navigateHome} />
      )}
      {activeTab === 'terms' && (
        <TermsOfServiceView lang={lang} onBack={navigateHome} />
      )}
        </motion.div>
      </AnimatePresence>
    </Suspense>
  );

  // ─── Loading guard ─────────────────────────────────────────────────────
  if (initialLoading || authLoading) return <LoadingSplash />;

  // ─── Unauthenticated gate (legal pages are public) ───────────────────
  if (!currentUser && activeTab !== 'privacy' && activeTab !== 'terms') {
    return (
      <>
        <Suspense fallback={<LoadingSplash />}><TeronkLogin lang={lang} onLogin={handleLogin} onClose={() => {}} canSkip={false} /></Suspense>
        <Suspense fallback={null}><CookieConsent lang={lang} /></Suspense>
      </>
    );
  }

  // ============================================================
  //  App Mode (simulated phone frame)
  // ============================================================

  if (isAppMode && !isAppInstalled && typeof window !== 'undefined' && window.innerWidth >= 768) {
    return (
      <div className="min-h-screen bg-[var(--color-on-surface)] flex flex-col items-center justify-center p-2 sm:p-4 font-sans selection:bg-primary/30" dir={dir}>
        <div className="mb-3 flex gap-3 items-center justify-between w-full max-w-sm px-2">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--color-success-bg)] animate-pulse"></span>
            <span className="text-xs text-[var(--color-on-surface-variant)] font-medium">{t('app.standaloneActive')}</span>
          </div>
          <button onClick={handleToggleAppMode} className="px-3 py-1 bg-[var(--color-surface-container-high)] hover:bg-[var(--color-surface-container-highest)] text-white rounded-lg text-3xs font-medium transition-all flex items-center gap-1 cursor-pointer border border-[var(--color-outline)]">
            <Globe className="w-3.5 h-3.5 text-primary" />
            <span>{t('app.browserView')}</span>
          </button>
        </div>

        <div className="w-full max-w-sm h-[820px] bg-[var(--color-surface-container-lowest)] rounded-[45px] border-[10px] border-[var(--color-surface-container-high)] shadow-[0_25px_60px_-15px_rgba(0,0,0,0.8)] flex flex-col overflow-hidden relative">
          {/* Phone notch */}
          <div className="absolute top-2 left-1/2 -translate-x-1/2 w-28 h-5 bg-black rounded-full z-50 flex items-center justify-center">
            <div className="w-3 h-3 rounded-full bg-[var(--color-on-surface)] ms-2 border border-[var(--color-surface-container-high)]"></div>
          </div>
          {/* Status bar */}
          <div className="h-9 bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] px-6 pt-2 flex justify-between items-center text-3xs font-medium z-40 select-none border-b border-outline-variant/30">
            <div>{new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}</div>
            <div className="flex items-center gap-1.5">
              <span className="text-3xs">LTE</span>
              <div className="flex items-end gap-0.5 h-2 w-3">
                {[8, 16, 24, 32].map(h => <div key={h} className="bg-[var(--color-on-surface)] w-0.5" style={{ height: `${h}px` }}></div>)}
              </div>
              <div className="w-4 h-2 border border-[var(--color-on-surface)] rounded-xs p-0.2 flex items-center justify-start">
                <div className="bg-[var(--color-on-surface)] h-full w-[85%]"></div>
              </div>
            </div>
          </div>
          {/* Content */}
          <div className="flex-grow flex flex-col overflow-y-auto hide-scroll pb-16">
            <Header activeTab={activeTab} setActiveTab={navigateTo} onProfileClick={() => navigateTo('profile')} currentUser={currentUser} onCommunityClick={() => setShowCommunityQA(true)} showToast={showToast} />
            <div className="flex-grow p-3">{renderViews()}</div>
          </div>
          {/* Bottom nav + home indicator */}
          <div className="absolute bottom-0 left-0 right-0 bg-[var(--color-surface-container-lowest)] border-t border-outline-variant/30 z-50">
            <BottomNav activeTab={activeTab === 'product_details' || activeTab === 'seller_store' ? 'market' : activeTab} setActiveTab={navigateTo} onAddListingClick={handleAddListingClick} />
            <div className="h-5 w-full bg-[var(--color-surface-container-lowest)] flex items-center justify-center pb-1">
              <div className="w-28 h-1 bg-[var(--color-on-surface-variant)] rounded-full"></div>
            </div>
          </div>
        </div>

        <Suspense fallback={null}><CookieConsent lang={lang} /></Suspense>
      </div>
    );
  }

  // ============================================================
  //  Main (browser) layout
  // ============================================================

  return (
    <ErrorBoundary onReset={() => { navigateTo('market'); }}>
    <ToastProvider showToast={showToast}>
      <LocaleProvider lang={lang}>
        <NavigationProvider>
    <div className="min-h-screen bg-background flex flex-col font-sans" dir={dir}>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[200] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-on-primary focus:shadow-lift focus:outline-none">
        {t('a11y.skipToContent')}
      </a>
      {/* AUDIT FIX: the floating dark-mode toggle that used to sit here
          (fixed, always on top of every page) moved into ProfileEditor —
          same move already made for the language switcher (see the
          comment in ProfileEditor.tsx). toggleDarkMode/darkMode from
          useDarkMode() above are still used by the Alt+T keyboard
          shortcut, so that feature is unaffected. */}

      <Suspense fallback={null}>
        <VerificationBanner lang={lang} needsVerification={needsEmailVerification && !!currentUser} resending={resendingVerification} onResend={handleResendVerification} />
        <AppInstallBanner lang={lang} isInstalled={isAppInstalled} onInstall={handleInstallApp} onToggleAppMode={handleToggleAppMode} />
        <OfflineBanner isOnline={isOnline} lang={lang} />
      </Suspense>

      <Header activeTab={activeTab} setActiveTab={navigateTo} onProfileClick={() => navigateTo('profile')} currentUser={currentUser} onCommunityClick={() => setShowCommunityQA(true)} showToast={showToast} />

      <main id="main-content" className="flex-grow max-w-7xl mx-auto px-2.5 sm:px-4 py-3 sm:py-6 md:px-8 pb-24 sm:pb-32 w-full">
        <div key={activeTab} className="animate-tab-in">{renderViews()}</div>
      </main>

      <BottomNav activeTab={activeTab === 'product_details' || activeTab === 'seller_store' ? 'market' : activeTab} setActiveTab={navigateTo} onAddListingClick={handleAddListingClick} />
      <Suspense fallback={null}><CookieConsent lang={lang} /></Suspense>

      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div key={toast.id} initial={{ opacity: 0, y: 40, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20, scale: 0.95 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[120] w-[min(92vw,380px)]">
            <div className="flex items-center gap-3 bg-surface border border-outline-variant rounded-xl shadow-lift px-4 py-3.5">
              <span className="shrink-0">
                {toast.type === 'success' && <CheckCircle className="w-5 h-5 text-primary" />}
                {toast.type === 'error' && <AlertCircle className="w-5 h-5 text-error" />}
                {toast.type === 'info' && <Info className="w-5 h-5 text-secondary" />}
              </span>
              <p className="text-sm font-medium text-on-surface leading-snug flex-1">{toast.message}</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Install modal */}
      <Suspense fallback={null}>
        <InstallModal show={showInstallModal} onClose={() => setShowInstallModal(false)} installProgress={installProgress} lang={lang} isInstalling={isInstalling} />
      </Suspense>

      {/* Login */}
      {showLoginModal && (
        <Suspense fallback={<ViewLoader />}><TeronkLogin lang={lang} onLogin={handleLogin} onClose={() => setShowLoginModal(false)} canSkip={false} /></Suspense>
      )}

      {/* Community QA */}
      <Suspense fallback={null}>
        <CommunityQAModal
          lang={lang} isOpen={showCommunityQA} onClose={() => setShowCommunityQA(false)}
          currentUser={currentUser ? { uid: currentUser.uid || '', name: currentUser.name, avatar: currentUser.avatar, isVendor: !!currentUser.vendorVerified } : null}
          onRequireLogin={() => setShowLoginModal(true)} showToast={showToast}
        />
      </Suspense>

      {/* Re-consent */}
      <Suspense fallback={null}>
        {consentCheck.currentVersions && (consentCheck.needsReconsent.privacy || consentCheck.needsReconsent.terms) && (
          <ReConsentModal lang={lang} currentVersions={consentCheck.currentVersions} needsPrivacy={consentCheck.needsReconsent.privacy} needsTerms={consentCheck.needsReconsent.terms}
            onAccept={() => showToast(t('consent.accepted'), 'success')}
            onDecline={async () => { showToast(t('consent.declined'), 'info'); await handleLogout(); }}
          />
        )}
      </Suspense>

      {/* PWA banners */}
      <Suspense fallback={null}>
        <PwaUpdateBanner />
        <InstallPromptBanner />
        <PushPermissionPrompt isSignedIn={!!currentUser} showToast={showToast} />
      </Suspense>

      {/* Keyboard shortcuts help */}
      <Suspense fallback={null}>
        <KeyboardShortcutsHelp isOpen={showShortcutsHelp} onClose={() => setShowShortcutsHelp(false)} />
      </Suspense>
    </div>
        </NavigationProvider>
      </LocaleProvider>
    </ToastProvider>
    </ErrorBoundary>
  );
}
