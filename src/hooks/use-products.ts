// ============================================================
//  useProducts — Products state + pagination hook
// ============================================================
//
//  Encapsulates all product-list state management:
//    • Initial fetch (with DEV-only mock fallback)
//    • Pagination cursor + hasMore + loadingMore
//    • Country filter (memoized)
//    • Favorites restore from localStorage
//    • Add / delete / toggle-sold / toggle-like / add-comment
//    • SEO meta tag updates on selection change
// ============================================================

import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import type { Product } from '../types';
import { dataService, generatePromotionTransactionRef } from '../lib/data-service';
import { initialProducts } from '../mocks/seed-data';
import { analytics } from '../lib/analytics';
import { createLogger } from '../lib/logger';
import type { QueryDocumentSnapshot, DocumentData } from 'firebase/firestore';

const log = createLogger('useProducts');

export interface UseProductsResult {
  products: Product[];
  setProducts: React.Dispatch<React.SetStateAction<Product[]>>;
  filteredProducts: Product[];
  initialLoading: boolean;
  hasMoreProducts: boolean;
  loadingMoreProducts: boolean;
  selectedProduct: Product | null;
  setSelectedProduct: React.Dispatch<React.SetStateAction<Product | null>>;
  handleLoadMoreProducts: () => Promise<void>;
  handleToggleFavorite: (id: string) => void;
  handlePublishProduct: (newProduct: Product, requestedPackageId?: string | null, paymentInfo?: { senderPhone: string; paymentProofUrl: string } | null) => Promise<void>;
  handleToggleSold: (productId: string, isSold: boolean) => Promise<void>;
  handleDeleteProduct: (productId: string) => Promise<void>;
  handleToggleLike: (productId: string, isLiking: boolean) => Promise<void>;
  handleAddComment: (productId: string, text: string) => Promise<void>;
}

interface UseProductsParams {
  currentCountry: string;
  // BUG FIX: widened from `{ uid: string }` — handleAddComment needs the
  // real profile name/avatar (see the addComment call below) to fix
  // comments showing the wrong/missing avatar; `{uid:string}` was too
  // narrow to carry those.
  currentUser: { uid: string; name?: string; avatar?: string } | null;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  lang: 'ar' | 'en';
  navigateTo: (tab: string, product?: Product | null) => void;
  activeTab: string;
  // BUG FIX: the initial route-product fetch (a direct /products/{id} URL)
  // used to fire on mount with no dependency on auth state. Firebase Auth
  // restores its persisted session asynchronously (a few ms after mount,
  // per firebase:app-check/auth logs), so `getProductById` for a
  // non-'approved' product the caller actually owns would run with
  // `request.auth == null` and firestore.rules would correctly deny it
  // (the owner-only read branch needs signedIn()) — surfacing as
  // "Missing or insufficient permissions" for the OWNER'S OWN pending
  // listing on every direct link/refresh. `authLoading` (from useAuth,
  // already used to gate the app's loading splash) lets this effect wait
  // for the real auth state before reading anything auth-gated.
  authLoading: boolean;
}

export function useProducts(params: UseProductsParams): UseProductsResult {
  const { currentCountry, currentUser, showToast, lang, navigateTo, activeTab, authLoading } = params;
  const CACHE_KEY = 'teronk_products_cache_v1';
  const [products, setProducts] = useState<Product[]>(() => {
    try {
      const raw = localStorage.getItem('teronk_products_cache_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  });
  const [initialLoading, setInitialLoading] = useState(() => {
    try {
      const raw = localStorage.getItem('teronk_products_cache_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return !(Array.isArray(parsed) && parsed.length > 0);
    } catch { return true; }
  });
  const [productsCursor, setProductsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreProducts, setHasMoreProducts] = useState(false);
  const [loadingMoreProducts, setLoadingMoreProducts] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const filteredProducts = useMemo(() => {
    const matched = products.filter(p => p.countryCode === currentCountry);
    return matched.length > 0 ? matched : products;
  }, [products, currentCountry]);

  // ── Initial data fetch ────────────────────────────────────────────────
  // BUG FIX: wait for the real Firebase Auth state (authLoading === false)
  // before reading anything auth-gated — see the `authLoading` doc comment
  // on UseProductsParams. `authLoading` starts `true` and flips to `false`
  // exactly once per session (useAuth's onAuthStateChanged), so this still
  // runs exactly once; it just runs a few ms later than before.
  useEffect(() => {
    if (authLoading) return;
    const fetchData = async () => {
      try {
        const path = window.location.pathname;
        if (path === '/privacy' || path === '/terms') {
          navigateTo(path === '/privacy' ? 'privacy' : 'terms');
          setInitialLoading(false);
          const productsPage = await dataService.getProducts().catch(() => ({
            products: import.meta.env.DEV ? initialProducts : [],
            cursor: null,
            hasMore: false,
          }));
          if (mountedRef.current) setProducts(productsPage.products);
          return;
        }
        const pathMatch = path.match(/^\/products\/([^/]+)$/);
        const routeProductId = pathMatch?.[1] ? decodeURIComponent(pathMatch[1]) : null;
        const [routeProduct, productsPage] = await Promise.all([
          routeProductId ? dataService.getProductById(routeProductId).catch(() => null) : Promise.resolve(null),
          dataService.getProducts(),
        ]);
        if (routeProduct) navigateTo('product_details', routeProduct);
        let savedFavs: string[] = [];
        try { savedFavs = JSON.parse(localStorage.getItem('teronk_favorites') || '[]'); } catch { savedFavs = []; }
        const favSet = new Set(savedFavs);
        if (mountedRef.current) {
          const nextList = productsPage.products.map(p => ({ ...p, isFavorite: favSet.has(p.id) }));
          setProducts(nextList);
          try { localStorage.setItem(CACHE_KEY, JSON.stringify(nextList.slice(0, 30))); } catch {}
          setProductsCursor(productsPage.cursor);
          setHasMoreProducts(productsPage.hasMore);
        }
        log.info('Products loaded', { count: productsPage.products.length });
      } catch (err) {
        log.error('Error fetching products', err instanceof Error ? err : undefined);
        if (mountedRef.current) {
          setProducts(import.meta.env.DEV ? initialProducts : []);
        }
      } finally {
        if (mountedRef.current) setInitialLoading(false);
      }
    };
    void fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading]);

  const handleLoadMoreProducts = useCallback(async () => {
    if (!hasMoreProducts || loadingMoreProducts) return;
    setLoadingMoreProducts(true);
    try {
      const page = await dataService.getProducts(productsCursor);
      let savedFavs: string[] = [];
      try { savedFavs = JSON.parse(localStorage.getItem('teronk_favorites') || '[]'); } catch { savedFavs = []; }
      const favSet = new Set(savedFavs);
      setProducts(prev => [...prev, ...page.products.map(p => ({ ...p, isFavorite: favSet.has(p.id) }))]);
      setProductsCursor(page.cursor);
      setHasMoreProducts(page.hasMore);
      log.debug('Loaded more products', { added: page.products.length });
    } catch (err) {
      log.error('Error loading more products', err instanceof Error ? err : undefined);
      showToast(
        lang === 'ar' ? 'تعذّر تحميل المزيد من الإعلانات' : 'Could not load more listings',
        'error',
      );
    } finally {
      setLoadingMoreProducts(false);
    }
  }, [hasMoreProducts, loadingMoreProducts, productsCursor, showToast, lang]);

  const handleToggleFavorite = useCallback((id: string) => {
    setProducts(prev => {
      const target = prev.find(p => p.id === id);
      const nowFavorite = !target?.isFavorite;
      const updated = prev.map(p => p.id === id ? { ...p, isFavorite: nowFavorite } : p);
      const favIds = updated.filter(p => p.isFavorite).map(p => p.id);
      localStorage.setItem('teronk_favorites', JSON.stringify(favIds));
      return updated;
    });
    setSelectedProduct(prev => {
      if (!prev || prev.id !== id) return prev;
      return { ...prev, isFavorite: !prev.isFavorite };
    });
  }, []);

  const handlePublishProduct = useCallback(async (newProduct: Product, requestedPackageId?: string | null, paymentInfo?: { senderPhone: string; paymentProofUrl: string } | null) => {
    try {
      const id = await dataService.addProduct(newProduct);
      setProducts(prev => [{ ...newProduct, id, moderationStatus: 'approved', hidden: false }, ...prev]);
      void analytics.publishListing({ id, category: newProduct.category, price: newProduct.price });
      try {
        const raw = localStorage.getItem(CACHE_KEY);
        const cached = raw ? JSON.parse(raw) : [];
        const updated = [{ ...newProduct, id, moderationStatus: 'approved' }, ...(Array.isArray(cached) ? cached : [])].slice(0, 30);
        localStorage.setItem(CACHE_KEY, JSON.stringify(updated));
      } catch {}
      showToast(lang === 'ar' ? 'تم نشر إعلانك بنجاح! 🎉' : 'Your listing is live! 🎉', 'success');
      // V70: payment now happens BEFORE the listing exists (package + receipt
      // collected on the "إعلان ممول" tab), so by the time we get here the
      // product id is the only missing piece — link the two in the same
      // publish flow instead of the old "publish free, remind to pay later"
      // toast (which nothing actually enforced).
      if (requestedPackageId && paymentInfo) {
        try {
          await dataService.submitPromotionRequest({
            productId: id,
            packageId: requestedPackageId,
            paymentMethod: 'vodafone',
            transactionId: generatePromotionTransactionRef(newProduct.ownerId),
            senderInfo: paymentInfo.senderPhone,
            paymentProofUrl: paymentInfo.paymentProofUrl,
          });
          showToast(
            lang === 'ar'
              ? 'تم استلام طلب الترويج ⭐ هيتفعل الإعلان بعد مراجعة الإدارة للإيصال'
              : 'Promotion request received ⭐ the listing will be boosted once admin reviews the receipt',
            'info',
          );
        } catch (err) {
          log.error('Error submitting promotion request after publish', err instanceof Error ? err : undefined);
          showToast(
            lang === 'ar'
              ? 'تم نشر إعلانك، لكن تعذر إرسال طلب الترويج — تقدر تعيد المحاولة من صفحة البروفايل'
              : 'Your listing is live, but the promotion request failed — you can retry it from your profile',
            'error',
          );
        }
      }
      log.info('Product published', { id, moderationStatus: 'approved', requestedPackageId: requestedPackageId || undefined });
    } catch (err) {
      log.error('Error publishing product', err instanceof Error ? err : undefined);
      const isRateLimited = err instanceof Error && /resource-exhausted|تجاوزت الحد/.test(err.message);
      showToast(
        isRateLimited
          ? (lang === 'ar' ? 'تجاوزت الحد المسموح (10 إعلانات/ساعة)، حاول تاني بعد شوية' : 'You have reached the limit (10 listings/hour) — try again later')
          : (lang === 'ar' ? 'فشل نشر الإعلان، حاول مرة أخرى' : 'Failed to publish listing, please retry'),
        'error',
      );
    }
    // V70: when this publish included a package + payment (came from
    // ProfileView's direct "اشترك وادفع الآن" buttons via the "إعلان
    // ممول" tab), send the user to their profile — where "إعلاناتي"/My
    // Ads shows the new listing and its pending promotion status —
    // instead of the generic market feed, so they land somewhere that
    // actually confirms what they just paid for.
    navigateTo(requestedPackageId && paymentInfo ? 'profile' : 'market');
  }, [showToast, lang, navigateTo]);

  const handleToggleSold = useCallback(async (productId: string, isSold: boolean) => {
    try {
      await dataService.toggleProductSold(productId, isSold);
      setProducts(prev => prev.map(p => p.id === productId ? { ...p, isSold } : p));
      setSelectedProduct(prev => prev && prev.id === productId ? { ...prev, isSold } : prev);
    } catch (err) {
      log.error('Error toggling sold status', err instanceof Error ? err : undefined);
    }
  }, []);

  const handleDeleteProduct = useCallback(async (productId: string) => {
    try {
      await dataService.deleteProduct(productId);
      setProducts(prev => prev.filter(p => p.id !== productId));
      setSelectedProduct(prev => {
        if (prev && prev.id === productId) {
          navigateTo('market');
          return null;
        }
        return prev;
      });
      showToast(lang === 'ar' ? 'تم حذف الإعلان 🗑️' : 'Listing deleted 🗑️', 'success');
      log.info('Product deleted', { id: productId });
    } catch (err) {
      log.error('Error deleting product', err instanceof Error ? err : undefined);
      showToast(
        lang === 'ar' ? 'تعذّر حذف الإعلان — حاول تاني' : 'Could not delete listing — try again',
        'error',
      );
    }
  }, [showToast, lang, navigateTo]);

  const handleToggleLike = useCallback(async (productId: string, isLiking: boolean) => {
    if (!currentUser) return;
    setProducts(prev => {
      const product = prev.find(p => p.id === productId);
      const likedBy = product?.likedBy || [];
      const newLikedBy = isLiking
        ? [...likedBy, currentUser.uid]
        : likedBy.filter((u: string) => u !== currentUser.uid);
      const newLikes = Math.max(0, (product?.likes || 0) + (isLiking ? 1 : -1));
      return prev.map(p => p.id === productId ? { ...p, likes: newLikes, likedBy: newLikedBy } : p);
    });
    setSelectedProduct(prev => {
      if (!prev || prev.id !== productId) return prev;
      const likedBy = prev.likedBy || [];
      const newLikedBy = isLiking
        ? [...likedBy, currentUser.uid]
        : likedBy.filter((u: string) => u !== currentUser.uid);
      const newLikes = Math.max(0, (prev.likes || 0) + (isLiking ? 1 : -1));
      return { ...prev, likes: newLikes, likedBy: newLikedBy };
    });
    try {
      // BUG FIX: toggleLike now derives like/unlike direction from the
      // real server state inside a transaction (see data-service.ts) —
      // `isLiking` above is only used for the optimistic local UI update,
      // never sent to the server, so a stale local cache can no longer
      // cause a "Missing or insufficient permissions" rejection.
      await dataService.toggleLike(productId, currentUser.uid);
    } catch (err) {
      log.error('Error toggling like', err instanceof Error ? err : undefined);
    }
  }, [currentUser]);

  const handleAddComment = useCallback(async (productId: string, text: string) => {
    if (!currentUser) return;
    try {
      // BUG FIX: pass the app's real profile name/avatar (Firestore
      // `users/{uid}`, already loaded on `currentUser`) instead of
      // letting addComment silently fall back to Firebase Auth's own
      // (usually-empty) displayName/photoURL — see data-service.ts.
      await dataService.addComment(productId, { text, authorName: currentUser.name, authorAvatar: currentUser.avatar });
    } catch (err) {
      log.error('Error adding comment', err instanceof Error ? err : undefined);
      const isRateLimited = err instanceof Error && /resource-exhausted|بسرعة كبيرة/.test(err.message);
      showToast(
        isRateLimited
          ? (lang === 'ar' ? 'أنت تكتب تعليقات بسرعة كبيرة، حاول تاني بعد شوية' : 'You are commenting too fast, please slow down')
          : (lang === 'ar' ? 'تعذّر إرسال التعليق، حاول تاني' : 'Could not post comment, please try again'),
        'error',
      );
    }
  }, [currentUser, showToast, lang]);

  // ── SEO meta tags ─────────────────────────────────────────────────────
  // FIX (audit): og:url was already updated per-product but the
  // <link rel="canonical">, twitter:* tags, and og:image weren't reset
  // back to defaults when leaving a product page — so canonical always
  // pointed at the homepage (contradicting og:url) and a product's image/
  // title could "leak" into the default share preview after navigating
  // away. setCanonical + the added twitter:/og:image lines keep all of
  // canonical, og:*, and twitter:* consistent with each other on every
  // render of this effect, not just the product-page branch.
  useEffect(() => {
    const setMeta = (selector: string, content: string) => {
      document.querySelector(selector)?.setAttribute('content', content);
    };
    const setCanonical = (href: string) => {
      document.querySelector('link[rel="canonical"]')?.setAttribute('href', href);
    };
    const defaultTitle = lang === 'ar' ? 'تيرونك — السوق الزراعي الذكي' : 'Teronk Agricultural Hub';
    const defaultDesc = lang === 'ar'
      ? 'سوق زراعي لبيع وشراء المحاصيل والمعدات الزراعية'
      : 'Smart agricultural marketplace for trading crops and equipment';
    const siteUrl = (import.meta.env.VITE_APP_URL || 'https://teronk.web.app').replace(/\/+$/, '');
    const defaultImg = `${siteUrl}/cover.png`;
    if (!selectedProduct || activeTab !== 'product_details') {
      document.title = defaultTitle;
      setMeta('meta[name="description"]', defaultDesc);
      setMeta('meta[property="og:title"]', defaultTitle);
      setMeta('meta[property="og:description"]', defaultDesc);
      setMeta('meta[property="og:url"]', `${siteUrl}/`);
      setMeta('meta[property="og:image"]', defaultImg);
      setMeta('meta[name="twitter:title"]', defaultTitle);
      setMeta('meta[name="twitter:description"]', defaultDesc);
      setMeta('meta[name="twitter:image"]', defaultImg);
      setCanonical(`${siteUrl}/`);
      return;
    }
    const title = (lang === 'ar' ? selectedProduct.title : selectedProduct.titleEn) || selectedProduct.title;
    const rawDesc = (lang === 'ar' ? selectedProduct.description : selectedProduct.descriptionEn) || selectedProduct.description || defaultDesc;
    const desc = rawDesc.slice(0, 160);
    const img = selectedProduct.images?.[0] || defaultImg;
    const pageTitle = `${title} — تيرونك`;
    const canonicalUrl = `${siteUrl}/products/${encodeURIComponent(selectedProduct.id)}`;
    document.title = pageTitle;
    setMeta('meta[name="description"]', desc);
    setMeta('meta[property="og:title"]', title);
    setMeta('meta[property="og:description"]', desc);
    setMeta('meta[property="og:url"]', canonicalUrl);
    setMeta('meta[property="og:image"]', img);
    setMeta('meta[name="twitter:title"]', title);
    setMeta('meta[name="twitter:description"]', desc);
    setMeta('meta[name="twitter:image"]', img);
    setCanonical(canonicalUrl);
  }, [selectedProduct, activeTab, lang]);

  return {
    products,
    setProducts,
    filteredProducts,
    initialLoading,
    hasMoreProducts,
    loadingMoreProducts,
    selectedProduct,
    setSelectedProduct,
    handleLoadMoreProducts,
    handleToggleFavorite,
    handlePublishProduct,
    handleToggleSold,
    handleDeleteProduct,
    handleToggleLike,
    handleAddComment,
  };
}
