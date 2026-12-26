import { toDownloadUrl } from '../lib/media-download';
import React, { useState, useEffect, useRef } from 'react';
import { useFocusTrap } from '../hooks/use-focus-trap';
import { ArrowLeft, ArrowRight, Share2, Heart, Star, MapPin, Inbox, Calendar, Phone, MessageSquare, Check, CheckCircle, Zap, ShieldCheck, AlertOctagon, Download, Eye, Flag, HandCoins } from 'lucide-react';
import type { Product, ReportReason, ProductReview } from '../types';
import { formatPrice } from '../lib/format';
import ProductEngagement from './ProductEngagement';
import VendorRatingModal from './VendorRatingModal';
import ReportModal from './ReportModal';
import PriceOfferModal from './PriceOfferModal';
import WeatherWidget from './WeatherWidget';
import { dataService } from '../lib/data-service';
import { getVendorRatingSummary } from '../lib/vendor-service';
import type { UserData } from '../types';
// V24-B — OptimizedImage for the main gallery picture only. The
// thumbnail strip + reviewer avatars stay as raw <img> (they're tiny
// enough that the optimization pipeline adds overhead without
// benefit — see worklog follow-up).
import OptimizedImage from './OptimizedImage';
import { createLogger } from '../lib/logger';
import { safeMediaUrl, isSafeMediaUrl, SAFE_MEDIA_FALLBACK_SVG } from '../lib/url-safety';
import { clickableProps } from '../lib/a11y';
import { fetchMarketPricesCached, type MarketPrice } from '../lib/price-service';
import { getMarketBenchmark } from '../lib/market-benchmark';
import ProductCard from './ProductCard';
import TradeCostCalculator from './product/TradeCostCalculator';
import { pickSimilarProducts, type SellerSummary } from '../lib/trade-helpers';

const log = createLogger('ProductDetailsView');

// V24-B: Tiny low-quality URL for the blurred gallery backdrop.
// The backdrop is heavily blurred (blur-2xl) and semi-transparent (opacity-60),
// so a full-resolution image is wasteful. This inserts Cloudinary w_200,q_10
// transformations to reduce the backdrop payload by ~95%.
function backdropUrl(url: string): string {
  return url.replace('/upload/', '/upload/w_200,q_10,f_auto/');
}

interface ProductDetailsViewProps {
  lang: 'ar' | 'en';
  product: Product;
  toggleFavorite: (id: string) => void;
  onBack: () => void;
  onOpenChat?: (name: string, phone: string, avatar?: string, initialMsg?: string) => void;
  onToggleSold?: (productId: string, isSold: boolean) => void;
  currentUser?: UserData | null;
  onToggleLike?: (productId: string, isLiking: boolean) => void;
  onAddComment?: (productId: string, text: string) => void;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
  onSellerClick?: (seller: SellerSummary) => void;
  allProducts?: Product[];
  onProductSelect?: (product: Product) => void;
}

export default React.memo(function ProductDetailsView({
  lang,
  product,
  toggleFavorite,
  onBack,
  onOpenChat,
  onToggleSold,
  currentUser,
  onToggleLike,
  onAddComment,
  showToast,
  onSellerClick,
  allProducts,
  onProductSelect
}: ProductDetailsViewProps) {
  const isRtl = lang === 'ar';

  const [activeImgIdx, setActivePhotoIdx] = useState(0);
  const [showCallPrompt, setShowCallPrompt] = useState(false);
  const callPromptRef = useRef<HTMLDivElement>(null);
  useFocusTrap(callPromptRef, showCallPrompt, () => setShowCallPrompt(false));
  const [shareToast, setShareToast] = useState(false);
  const [downloadToast, setDownloadToast] = useState(false);
  const [showVendorRating, setShowVendorRating] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportedToast, setReportedToast] = useState(false);
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [offerSentToast, setOfferSentToast] = useState(false);
  const [marketPrices, setMarketPrices] = useState<MarketPrice[]>([]);

  useEffect(() => {
    let active = true;
    void fetchMarketPricesCached().then(({ prices }) => {
      if (active) setMarketPrices(prices);
    });
    return () => { active = false; };
  }, []);

  const similarProducts = pickSimilarProducts(product, allProducts ?? [], 4);

  const benchmark = getMarketBenchmark(
    {
      title: `${product.title} ${product.titleEn || ''}`,
      price: product.price,
      currency: product.currency,
      unit: `${product.unit || ''} ${product.unitEn || ''}`,
    },
    marketPrices,
  );

  // Dynamic OpenGraph tags for rich link previews & client-side SEO
  useEffect(() => {
    const prevTitle = document.title;
    const title = isRtl ? `${product.title} | تيرونك` : `${product.titleEn || product.title} | Teronk`;
    document.title = title;
    const desc = isRtl
      ? `${product.title} — ${formatPrice(product.price, 'ar')} ${product.unit} — ${product.location}`
      : `${product.titleEn || product.title} — ${formatPrice(product.price, 'en')} ${product.unitEn} — ${product.locationEn}`;
    const updates: Array<[string, string]> = [
      ['og:title', title],
      ['og:description', desc],
      ['og:url', window.location.href],
    ];
    if (product.images[0] && isSafeMediaUrl(product.images[0])) {
      updates.push(['og:image', product.images[0]]);
    }
    const prevMeta: Array<[HTMLMetaElement, string]> = [];
    for (const [prop, val] of updates) {
      const el = document.querySelector(`meta[property="${prop}"]`) as HTMLMetaElement | null;
      if (el) {
        prevMeta.push([el, el.content]);
        el.content = val;
      }
    }
    return () => {
      document.title = prevTitle;
      for (const [el, oldVal] of prevMeta) el.content = oldVal;
    };
  }, [product, isRtl]);

  // Toast auto-hide with proper cleanup
  useEffect(() => {
    if (!shareToast) return;
    const t = setTimeout(() => setShareToast(false), 3000);
    return () => clearTimeout(t);
  }, [shareToast]);

  useEffect(() => {
    if (!downloadToast) return;
    const t = setTimeout(() => setDownloadToast(false), 4000);
    return () => clearTimeout(t);
  }, [downloadToast]);

  const thumbnails = product.images;
  // BUG FIX: كان في fallback لرقم وهمي ثابت ('+20 102 345 6789') لما المنتج
  // مفيهوش رقم — أي زائر كان بيتصل/يبعت شات لرقم عشوائي مش بتاع البائع
  // الحقيقي. دلوقتي contactPhone بقى null لو مفيش رقم، وأزرار الاتصال/الشات
  // بتتخفي أو تتعطل بدل ما تقدّم رقم غلط.
  const contactPhone = product.phone || null;

  // ── SEO: بيانات منظّمة (JSON-LD) لصفحة المنتج ──────────────────────
  useEffect(() => {
    if (!product?.id) return;

    const schema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: (lang === 'ar' ? product.title : product.titleEn) || product.title,
      description: ((lang === 'ar' ? product.description : product.descriptionEn) || product.description)?.slice(0, 5000),
      image: product.images,
      url: `https://teronk.com/products/${encodeURIComponent(product.id)}`,
    };

    // Only emit an Offer when a real numeric price + currency exist — never a
    // fabricated price of 0 (misleading structured data).
    if (typeof product.price === 'number' && product.price > 0 && product.currency) {
      schema.offers = {
        '@type': 'Offer',
        price: product.price,
        priceCurrency: product.currency,
        availability: product.isSold
          ? 'https://schema.org/OutOfStock'
          : 'https://schema.org/InStock',
        url: `https://teronk.com/products/${encodeURIComponent(product.id)}`,
        seller: {
          '@type': 'Person',
          name: product.farmerName,
        },
      };
    }

    if (product.reviewsCount > 0) {
      schema.aggregateRating = {
        '@type': 'AggregateRating',
        ratingValue: product.rating,
        reviewCount: product.reviewsCount,
      };
    }

    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = 'product-jsonld';
    // V20.1: escape </script> and <!-- in the JSON string. JSON.stringify
    // does NOT escape these sequences — a product title containing
    // `</script><script>alert(1)</script>` would otherwise break out of
    // the JSON-LD script element when the DOM is serialized (e.g. by a
    // crawler reading document.documentElement.outerHTML).
    script.text = JSON.stringify(schema)
      .replace(/</g, '\\u003c')
      .replace(/-->/g, '--\\u003e');

    document.getElementById('product-jsonld')?.remove();
    document.head.appendChild(script);

    return () => { document.getElementById('product-jsonld')?.remove(); };
  }, [product, lang]);

  // BUG FIX: `product.views` is a snapshot from whenever this product was
  // last fetched into local state — it's never live-subscribed. Once
  // incrementProductView() wrote the new count to Firestore, nothing
  // re-fetched the product, so the number on screen stayed stuck at the
  // stale value until a full page reload. `displayedViews` mirrors
  // product.views but gets bumped by 1 locally the moment our own
  // increment is confirmed, so the visible count updates immediately.
  // BUG FIX: `product.farmerRating`/`farmerReviewsCount` are hardcoded to
  // 0 at listing creation and never updated afterward (see
  // vendor-service.ts) — fetch the real, live-aggregated seller rating
  // instead so this always-visible badge doesn't permanently read "0".
  const [vendorRating, setVendorRating] = useState<{ average: number; count: number } | null>(null);
  useEffect(() => {
    let active = true;
    if (!product.ownerId) return;
    void getVendorRatingSummary(product.ownerId).then((r) => { if (active) setVendorRating(r); });
    return () => { active = false; };
  }, [product.ownerId]);

  // BUG FIX: a comment notification (OS push deep link `/products/{id}#comments`,
  // or the in-app bell — see Header.tsx's handleLiveNotificationClick)
  // used to land the user on the product page with no indication that a
  // comment was why they were there — "the message they sent never
  // appeared" as reported. Scroll to the comments section and clear the
  // hash so it doesn't re-trigger on a later same-page hash change.
  useEffect(() => {
    if (window.location.hash !== '#comments') return;
    const el = document.getElementById('comments');
    if (el) {
      // Let the rest of the page finish laying out first.
      requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }, [product.id]);

  const [displayedViews, setDisplayedViews] = useState(product.views || 0);
  useEffect(() => { setDisplayedViews(product.views || 0); }, [product.id, product.views]);

  // Real view counter — one increment per browser session per listing,
  // so refreshing or reopening the same product doesn't inflate the
  // count. Firestore rules cap this to a +1 write on `views` only.
  useEffect(() => {
    if (!product.id) return;
    const key = `teronk_viewed_${product.id}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    void dataService.incrementProductView(product.id).then((counted) => {
      if (counted) setDisplayedViews((v) => v + 1);
    });
  }, [product.id]);

  const handleSubmitReport = async (reason: ReportReason, details: string) => {
    if (!currentUser) throw new Error('NOT_LOGGED_IN');
    await dataService.submitReport({
      productId: product.id,
      productTitle: isRtl ? product.title : product.titleEn,
      productOwnerId: product.ownerId,
      reporterId: currentUser.uid ?? '',
      reporterName: currentUser.name,
      reason,
      details,
    });
    // dataService.submitReport already throws `new Error('ALREADY_REPORTED')`
    // directly (a plain Firestore direct-write check, not a Cloud Function
    // error code) — no remapping needed here anymore.
  };

  const handleSubmitOffer = async (offerAmount: number, message: string) => {
    if (!currentUser) throw new Error('NOT_LOGGED_IN');
    await dataService.submitPriceOffer({
      productId: product.id,
      offerAmount,
      message,
    });
  };

  const handleShareProduct = () => {
    const shareText = isRtl
      ? `🌾 شاهد منتج "${product.title}" بسعر ${formatPrice(product.price, 'ar')} ${product.unit} على تطبيق تيرونك الزراعي!`
      : `🌾 Check out "${product.titleEn}" for ${formatPrice(product.price, 'en')} ${product.unitEn} on Teronk App!`;
    const shareUrl = window.location.href;

    if (navigator.share) {
      navigator.share({
        title: isRtl ? product.title : product.titleEn,
        text: shareText,
        url: shareUrl,
      }).catch(() => {});
    } else {
      // AUDIT FIX: clipboard.writeText() can reject (denied permission,
      // insecure context, no user-gesture in some browsers) — it wasn't
      // awaited/caught before, so setShareToast(true) ran unconditionally
      // right after, showing a "copied!" toast even when the copy
      // actually failed. Now the success toast only fires once the copy
      // genuinely succeeds, and a failure gets its own honest message
      // instead of a false positive.
      navigator.clipboard.writeText(`${shareText}\n${shareUrl}`)
        .then(() => setShareToast(true))
        .catch(() => showToast?.(isRtl ? 'تعذّر نسخ الرابط' : 'Could not copy the link', 'error'));
    }
  };

  const handleDownloadMedia = async () => {
    try {
      // R13: Cloudinary fl_attachment forces a real download (the `download`
      // attribute is ignored cross-origin); files are triggered one by one
      // with a short gap so the browser doesn't drop them as popups.
      const base = product.title.replace(/\s+/g, '_');
      const files: Array<{ url: string; name: string }> = [];
      product.images.forEach((u, i) => {
        const url = toDownloadUrl(u, `${base}_photo_${i + 1}.jpg`);
        if (url) files.push({ url, name: `${base}_photo_${i + 1}.jpg` });
      });
      if (product.videoUrl) {
        const url = toDownloadUrl(product.videoUrl, `${base}_promotional_video.mp4`);
        if (url) files.push({ url, name: `${base}_promotional_video.mp4` });
      }
      if (files.length === 0) {
        showToast?.(isRtl ? 'لا توجد صور أو فيديو للتنزيل' : 'No media to download', 'error');
        return;
      }
      for (const f of files) {
        const link = document.createElement('a');
        link.href = f.url;
        link.download = f.name;
        link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        await new Promise((r) => setTimeout(r, 400));
      }
      setDownloadToast(true);
    } catch {
      showToast?.(isRtl ? 'تعذّر بدء التنزيل — حاول تاني' : 'Could not start the download — try again', 'error');
    }
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-12 text-right" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* V21 Phase 21 — h1 anchor for the product-details tab. */}
      <h1 className="sr-only">
        {isRtl ? `تفاصيل المنتج: ${product.title}` : `Product details: ${product.titleEn}`}
      </h1>

      {/* V21 Phase 16 follow-up — owner-viewing-pending banner. The
          moderation pipeline (V21-BACKEND) sets moderationStatus on
          createProduct; an owner re-opening their own pending listing
          sees this banner explaining why their ad isn't in the public
          market yet. Strangers never reach this view for a pending
          product (firestore.rules read gate). */}
      {(() => {
        const ms = product.moderationStatus;
        if (ms === 'pending') {
          return (
            <div
              role="status"
              className="bg-secondary-container border border-secondary/40 text-on-secondary-container rounded-2xl px-4 py-3 text-xs font-medium flex items-start gap-2"
            >
              <AlertOctagon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {isRtl
                  ? 'هذا المنتج قيد المراجعة من قبل الإدارة — لن يظهر في السوق حتى يتم اعتماده.'
                  : 'This product is pending admin review — it will not appear in the market until approved.'}
              </span>
            </div>
          );
        }
        if (ms === 'rejected') {
          return (
            <div
              role="alert"
              className="bg-error/10 border border-error/40 text-error rounded-2xl px-4 py-3 text-xs font-medium flex items-start gap-2"
            >
              <AlertOctagon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {isRtl
                  ? 'تم رفض هذا المنتج من قبل الإدارة. راجع السبب وعدّل الإعلان ثم أعد المحاولة.'
                  : 'This product was rejected by admin review. Check the reason, edit your listing, and try again.'}
              </span>
            </div>
          );
        }
        return null;
      })()}

      {shareToast && (
        <div role="status" aria-live="polite" className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-on-surface text-surface px-5 py-2.5 rounded-full shadow-2xl text-xs font-medium flex items-center gap-2 animate-bounce">
          <Check className="w-4 h-4 text-primary-light" />
          <span>{isRtl ? "تم نسخ تفاصيل ورابط المنتج بنجاح 📋" : "Product details & link copied!"}</span>
        </div>
      )}

      {downloadToast && (
        <div role="status" aria-live="polite" className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-primary text-white px-5 py-2.5 rounded-full shadow-2xl text-xs font-medium flex items-center gap-2 animate-bounce">
          <Check className="w-4 h-4 text-white" />
          <span>{isRtl ? "📥 تم بدء تنزيل صور وفيديوهات المنتج على هاتفك بنجاح!" : "📥 Product images & videos downloaded to phone!"}</span>
        </div>
      )}

      {/* Top sticky-ish custom Bar */}
      <div className="flex items-center justify-between px-2 py-3 bg-surface-container-lowest rounded-xl border border-outline-variant/30 shadow-sm">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            aria-label={isRtl ? 'رجوع' : 'Back'}
            className="w-10 h-10 rounded-full bg-surface-container-low hover:bg-surface-container flex items-center justify-center transition-colors cursor-pointer"
          >
            {isRtl ? <ArrowRight className="w-5 h-5 text-primary" /> : <ArrowLeft className="w-5 h-5 text-primary" />}
          </button>
          <span className="font-sans font-bold text-base text-primary hidden md:inline">
            {isRtl ? "تفاصيل المنتج" : "Product Details"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span
            className="hidden sm:flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container-low text-on-surface-variant text-xs font-medium"
            title={isRtl ? 'عدد المشاهدات' : 'View count'}
          >
            <Eye className="w-4 h-4" />
            {displayedViews.toLocaleString(isRtl ? 'ar-EG' : 'en-US')}
          </span>

          {currentUser && currentUser.uid !== product.ownerId && (
            <button
              onClick={() => setShowReportModal(true)}
              className="w-10 h-10 rounded-full bg-surface-container-low hover:bg-error/10 flex items-center justify-center transition-colors cursor-pointer text-error"
              title={isRtl ? 'الإبلاغ عن الإعلان' : 'Report listing'}
              aria-label={isRtl ? 'الإبلاغ عن الإعلان' : 'Report listing'}
            >
              <Flag className="w-4 h-4" />
            </button>
          )}

          {currentUser && currentUser.uid === product.ownerId && onToggleSold && (
            <button
              onClick={() => onToggleSold(product.id, !product.isSold)}
              className={`px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-all border cursor-pointer ${
                product.isSold
                  ? 'bg-surface-container-low text-outline border-outline-variant hover:bg-surface-container'
                  : 'bg-surface-container-low text-on-surface border-outline-variant hover:bg-surface-container shadow-xs'
              }`}
              title={product.isSold ? (isRtl ? 'تحديد كمتاح مرة أخرى' : 'Mark as available again') : (isRtl ? 'تحديد كتم البيع' : 'Mark as sold')}
            >
              {product.isSold ? <CheckCircle className="w-4 h-4 text-outline" /> : <Zap className="w-4 h-4 text-secondary" />}
              <span className="hidden sm:inline">
                {product.isSold ? (isRtl ? 'تم البيع ✓' : 'Sold ✓') : (isRtl ? 'تحديد كتم البيع' : 'Mark as Sold')}
              </span>
            </button>
          )}

          <button
            onClick={handleDownloadMedia}
            className="px-3 py-2 rounded-xl bg-primary-container hover:bg-primary-container text-on-primary-container text-xs font-medium flex items-center gap-1.5 transition-all border border-primary/30 shadow-xs cursor-pointer"
            title={isRtl ? "تحميل كل الصور والفيديو على الجوال" : "Download images & video to phone"}
          >
            <Download className="w-4 h-4 text-primary-dark animate-pulse" />
            <span className="hidden sm:inline">{isRtl ? "تحميل الصور والفيديو للجوال 📥" : "Download Media 📥"}</span>
          </button>

          <button
            onClick={handleShareProduct}
            className="w-10 h-10 rounded-full bg-surface-container-low hover:bg-surface-container flex items-center justify-center transition-colors cursor-pointer text-primary"
            title={isRtl ? "مشاركة المنتج" : "Share Product"}
            aria-label={isRtl ? "مشاركة المنتج" : "Share Product"}
          >
            <Share2 className="w-4 h-4" />
          </button>

          <button
            onClick={() => toggleFavorite(product.id)}
            aria-label={product.isFavorite ? (isRtl ? 'إزالة من المفضلة' : 'Remove from favorites') : (isRtl ? 'إضافة للمفضلة' : 'Add to favorites')}
            className="w-10 h-10 rounded-full bg-surface-container-low hover:bg-surface-container flex items-center justify-center transition-colors cursor-pointer"
          >
            <Heart className={`w-4 h-4 transition-transform active:scale-90 ${product.isFavorite ? 'fill-error text-error scale-110' : 'text-primary'}`} />
          </button>
        </div>
      </div>

      {/* Main content grid split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

        {/* Left column (Visual Gallery & Location Map) */}
        <div className="lg:col-span-7 space-y-6">

          {/* Gallery Main Picture */}
          <div className="relative rounded-2xl overflow-hidden shadow-sm bg-surface-container-low group">
            {/* Blurred cover backdrop: fills the frame with a scaled/blurred
                copy of the same photo so images that don't match the 4:3
                frame never show plain white letterboxing behind them. */}
            <img
              src={backdropUrl(thumbnails[activeImgIdx] || product.images[0] || '')}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-60"
            />
            {/* V24-B — OptimizedImage replaces the raw <img> for the main
                gallery picture. Uses eager loading + high fetchPriority
                (it's above-the-fold on the product details page) + a
                larger srcset (up to 1200w) for retina displays. */}
            <OptimizedImage
              src={thumbnails[activeImgIdx] || product.images[0] || ''}
              alt={isRtl ? product.title : product.titleEn}
              width={800}
              height={600}
              loading="eager"
              fetchPriority="high"
              sizes="(max-width: 1024px) 100vw, 58vw"
              widths={[600, 800, 1200]}
              objectFit="contain"
              className={`relative w-full aspect-[4/3] ${product.isSold ? 'grayscale-[0.4] opacity-85' : ''}`}
            />

            {product.isSold && (
              <div className="absolute inset-0 bg-on-surface/30 flex items-center justify-center">
                <div className="bg-white/95 text-on-surface px-6 py-2.5 rounded-full text-sm font-semibold uppercase tracking-[0.2em] shadow-2xl border border-white/50 animate-scale-in">
                  {isRtl ? "تم البيع" : "Sold"}
                </div>
              </div>
            )}
            <div className="absolute bottom-4 left-4 right-4 flex justify-center gap-1.5">
              {thumbnails.map((_, idx) => (
                <div
                  key={idx}
                  {...clickableProps(() => setActivePhotoIdx(idx))}
                  className={`w-2 h-2 rounded-full cursor-pointer transition-all duration-150 ${
                    idx === activeImgIdx ? 'bg-primary scale-110' : 'bg-white/60 hover:bg-surface-container-lowest'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Thumbnails Row */}
          {thumbnails.length > 1 && (
            <div className="flex gap-3 overflow-x-auto hide-scroll py-1">
              {thumbnails.map((thumb, idx) => (
                <div
                  key={idx}
                  {...clickableProps(() => setActivePhotoIdx(idx))}
                  className={`min-w-[100px] h-20 rounded-xl overflow-hidden border-2 transition-all cursor-pointer ${
                    idx === activeImgIdx
                      ? 'border-primary ring-2 ring-primary-container/20 scale-[1.02] shadow-sm'
                      : 'border-outline-variant/60 opacity-80 hover:opacity-100'
                  }`}
                >
                  <img src={safeMediaUrl(thumb) || SAFE_MEDIA_FALLBACK_SVG} alt={`Thumb ${idx}`} loading="lazy" decoding="async" className="w-full h-full object-cover" referrerPolicy="no-referrer" onError={(e) => { (e.target as HTMLImageElement).src = SAFE_MEDIA_FALLBACK_SVG; }} />
                </div>
              ))}
            </div>
          )}

          {/* Map Section */}
          <div className="bg-surface-container-lowest rounded-2xl p-4 border border-outline-variant/35 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-sans font-bold text-base text-primary">
                {isRtl ? "موقع المزرعة" : "Farm Location"}
              </h3>
              <span className="text-xs text-outline flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-primary" />
                {isRtl ? product.location : product.locationEn}
              </span>
            </div>

            <div className="h-44 rounded-xl overflow-hidden relative border border-outline-variant/40 bg-primary-container/40 flex items-center justify-center">
              {/* AUDIT (v32): this used to be a hardcoded stock photo of
                  "Wadi El Natrun" with a hardcoded "Nour Organic Farm"
                  label — shown identically on every product regardless of
                  its actual location or farmer. Product has no lat/lng
                  field to plot a real map (only a location string), so
                  rather than keep fake, misleading map imagery, this
                  shows an honest placeholder with the product's real
                  location text. If precise coordinates get added to the
                  product schema later, swap this for a real Leaflet map
                  (already a dependency — see vendor-leaflet chunk). */}
              <div className="absolute inset-0 opacity-[0.07]" style={{
                backgroundImage: 'radial-gradient(circle, var(--color-primary) 1.5px, transparent 1.5px)',
                backgroundSize: '18px 18px',
              }} />
              <div className="relative bg-primary/95 text-white px-4 py-1.5 rounded-full shadow-md flex items-center gap-1.5 text-xs font-medium">
                <MapPin className="w-4 h-4 text-white" />
                <span>{isRtl ? product.location : product.locationEn}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right column (Info stats & Interactive call action) */}
        <div className="lg:col-span-5 space-y-6">

          {/* Header & Farmer Section */}
          <div className="bg-surface-container-lowest rounded-2xl p-4 sm:p-6 border border-outline-variant/35 shadow-sm space-y-3 sm:space-y-4">
            <div className="flex justify-between items-start">
              <div>
                <span className={`inline-block bg-secondary-container text-on-secondary-container px-3 py-1 rounded-full text-3xs font-medium uppercase mb-2 ${isRtl ? 'tracking-normal' : 'tracking-wider'}`}>
                  {isRtl ? "محصول عضوي موثق" : "Organic Certified"}
                </span>
                <h2 className="font-sans font-extrabold text-xl md:text-2xl text-primary leading-tight">
                  {isRtl ? product.title : product.titleEn}
                </h2>
                {/* تاريخ نشر حقيقي — من product.createdAt (Firestore
                    serverTimestamp)، مش نص ثابت. لو الحقل مش موجود
                    (منتج قديم قبل إضافة الحقل) العنصر مبيظهرش خالص. */}
                {product.createdAt && (
                  <div className="flex items-center gap-1 text-xs text-on-surface-variant font-semibold mt-1">
                    <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {isRtl ? 'نُشر في ' : 'Posted '}
                      {product.createdAt.toDate().toLocaleDateString(isRtl ? 'ar-EG-u-nu-latn' : 'en-US', {
                        day: 'numeric', month: 'long', year: 'numeric',
                      })}
                    </span>
                  </div>
                )}
              </div>
              <div className="text-left">
                <div className="text-primary font-bold text-2xl tracking-tight">{formatPrice(product.price, isRtl ? 'ar' : 'en')}</div>
                <div className="text-on-surface-variant text-3xs font-semibold">
                  {isRtl ? product.unit : product.unitEn}
                </div>
                {currentUser && currentUser.uid !== product.ownerId && product.price != null && !product.isSold && (
                  <button
                    onClick={() => setShowOfferModal(true)}
                    className="mt-2 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-primary/10 hover:bg-primary/20 text-primary text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <HandCoins className="w-3.5 h-3.5" />
                    {isRtl ? 'قدّم عرض سعر' : 'Make an offer'}
                  </button>
                )}
              </div>
            </div>

            {benchmark && (
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold w-fit ${
                  benchmark.level === 'fair'
                    ? 'bg-primary/10 text-primary'
                    : benchmark.level === 'below'
                    ? 'bg-amber-500/15 text-amber-800'
                    : 'bg-error/10 text-error'
                }`}
              >
                <span>{benchmark.level === 'fair' ? '✅' : benchmark.level === 'below' ? '⚠️' : '📈'}</span>
                <span>{isRtl ? benchmark.labelAr : benchmark.labelEn}</span>
              </div>
            )}

            {/* Quick WhatsApp & Facebook Share */}
            <div className="flex items-center gap-2 flex-wrap">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(
                  isRtl
                    ? `🌾 ${product.title}
💰 السعر: ${formatPrice(product.price, 'ar')} ${product.unit}
📦 الكمية: ${product.quantityAvailable} ${product.quantityUnit}
📍 الموقع: ${product.location}
🔗 ${window.location.href}`
                    : `🌾 ${product.titleEn || product.title}
💰 Price: ${formatPrice(product.price, 'en')} ${product.unitEn}
📦 Qty: ${product.quantityAvailable} ${product.quantityUnitEn}
📍 Location: ${product.locationEn}
🔗 ${window.location.href}`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#25D366]/15 hover:bg-[#25D366]/25 text-[#128C7E] text-xs font-semibold transition-colors"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                {isRtl ? 'مشاركة واتساب' : 'Share on WhatsApp'}
              </a>
              <a
                href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(window.location.href)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#1877F2]/10 hover:bg-[#1877F2]/20 text-[#1877F2] text-xs font-semibold transition-colors"
              >
                <Share2 className="w-3.5 h-3.5" />
                {isRtl ? 'مشاركة فيسبوك' : 'Share on Facebook'}
              </a>
            </div>

            {/* Trade Cost Calculator (goods + estimated transport) */}
            {product.price != null && product.price > 0 && !product.isSold && (
              <TradeCostCalculator
                unitPrice={product.price}
                unitLabel={isRtl ? (product.unit || 'وحدة') : (product.unitEn || 'unit')}
                currency={product.currency || (isRtl ? 'ج.م' : 'EGP')}
                isRtl={isRtl}
              />
            )}

            {/* Farmer card profile — avatar & name open public SellerStoreView */}
            <div className="flex items-center gap-3 p-3 bg-surface-container-low rounded-xl border border-outline-variant/20">
              <button
                type="button"
                onClick={() => onSellerClick?.({
                  ownerId: product.ownerId,
                  name: product.farmerName,
                  avatar: product.farmerAvatar,
                  verified: product.ownerVerified,
                })}
                disabled={!onSellerClick || !product.ownerId}
                className="w-12 h-12 rounded-full bg-primary-container flex items-center justify-center text-on-primary-container overflow-hidden shadow-sm font-bold text-lg flex-shrink-0 hover:ring-2 hover:ring-primary/40 transition-all disabled:pointer-events-none"
                title={isRtl ? 'عرض كل إعلانات البائع' : 'View all seller listings'}
              >
                {product.farmerAvatar ? (
                  <img
                    src={product.farmerAvatar}
                    alt={product.farmerName}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                    loading="lazy" decoding="async" />
                ) : (
                  product.farmerName?.charAt(0) || '🌾'
                )}
              </button>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  {onSellerClick && product.ownerId ? (
                    <button
                      type="button"
                      onClick={() => onSellerClick({
                        ownerId: product.ownerId,
                        name: product.farmerName,
                        avatar: product.farmerAvatar,
                        verified: product.ownerVerified,
                      })}
                      className="font-sans font-semibold text-sm text-on-surface hover:text-primary hover:underline truncate transition-colors text-start"
                    >
                      {product.farmerName}
                    </button>
                  ) : (
                    <span className="font-sans font-medium text-sm text-on-surface truncate">
                      {product.farmerName}
                    </span>
                  )}
                  {/* Vendor verified badge */}
                  {/* HARMONY FIX: was text-tertiary (terracotta) — the
                      identical "verified farmer/seller" badge on
                      ProductCard.tsx uses text-secondary (gold). Same
                      concept, list view vs detail view, now the same
                      color instead of switching hue when the user
                      navigates from one to the other. */}
                  {product.ownerVerified && (
                    <span title={isRtl ? 'بائع موثق' : 'Verified Seller'}>
                      <ShieldCheck className="w-4 h-4 text-secondary flex-shrink-0" />
                    </span>
                  )}
                </div>
                {/* Clickable star row → opens rating modal */}
                <button
                  onClick={() => setShowVendorRating(true)}
                  className="flex items-center gap-1 text-xs text-on-surface-variant hover:text-primary transition-colors group"
                >
                  <Star className="w-3.5 h-3.5 fill-tertiary-fixed-dim text-tertiary-fixed-dim" />
                  <span className="font-bold text-on-surface">{vendorRating === null ? '…' : vendorRating.average}</span>
                  <span className="text-outline group-hover:text-primary underline-offset-2 group-hover:underline">
                    ({vendorRating === null ? '…' : (isRtl ? `${vendorRating.count} تقييم` : `${vendorRating.count} ratings`)})
                  </span>
                </button>
              </div>
              <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1.5 shrink-0">
                {onSellerClick && product.ownerId && (
                  <button
                    type="button"
                    onClick={() => onSellerClick({
                      ownerId: product.ownerId,
                      name: product.farmerName,
                      avatar: product.farmerAvatar,
                      verified: product.ownerVerified,
                    })}
                    className="px-3 py-1.5 bg-primary/10 hover:bg-primary/20 text-primary text-xs font-semibold rounded-full transition-colors whitespace-nowrap"
                  >
                    {isRtl ? 'كل إعلاناته' : 'All listings'}
                  </button>
                )}
                <button
                  onClick={() => setShowVendorRating(true)}
                  className="px-3 py-1.5 border border-primary hover:bg-primary/5 text-primary text-xs font-semibold rounded-full transition-all duration-150 active:scale-95 flex items-center gap-1 whitespace-nowrap"
                >
                  <Star className="w-3 h-3 fill-primary" />
                  {isRtl ? "قيّم البائع" : "Rate Seller"}
                </button>
              </div>
            </div>

            {/* Weather at the listing's actual location — only shown when
                the listing carries real coordinates (product.lat/lng),
                relevant for crop/land listings where irrigation/harvest
                timing depends on the specific plot's forecast, not the
                visitor's own location. */}
            {product.lat != null && product.lng != null && (
              <WeatherWidget lang={lang} lat={product.lat} lng={product.lng} />
            )}

            {/* Seller Quick Contact & Chat Panel */}
            <div className="p-4 bg-secondary-container/20 rounded-xl border border-primary/20 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-primary">
                  {isRtl ? "بيانات التواصل المباشر ومفاوضة السعر" : "Direct Contact & Price Negotiation"}
                </span>
                <div className="flex items-center gap-1">
                  <span className="text-3xs text-primary font-medium">
                    {isRtl ? "متاح للاتصال والواتساب" : "Available for calls & WhatsApp"}
                  </span>
                  <span className="flex h-2 w-2 relative">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary-light opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {contactPhone ? (
                  <a
                    href={`tel:${contactPhone}`}
                    className="flex items-center justify-between p-2.5 bg-surface-container-lowest border border-outline rounded-xl hover:border-primary transition-all text-xs font-medium text-on-surface"
                  >
                    <div className="flex items-center gap-1.5">
                      <div className="w-7 h-7 rounded-full bg-primary/10 text-primary flex items-center justify-center">
                        <Phone className="w-3.5 h-3.5" />
                      </div>
                      <span className="font-mono text-on-surface-variant tracking-tight text-xs">{contactPhone}</span>
                    </div>
                    <span className="text-3xs text-primary underline">
                      {isRtl ? "اتصال" : "Call"}
                    </span>
                  </a>
                ) : (
                  <div className="flex items-center gap-1.5 p-2.5 bg-surface-container-low border border-outline-variant rounded-xl text-xs font-semibold text-on-surface-variant">
                    <Phone className="w-3.5 h-3.5 opacity-50" />
                    {isRtl ? "لا يوجد رقم متاح لهذا الإعلان" : "No phone number provided"}
                  </div>
                )}

                <button
                  disabled={!contactPhone}
                  onClick={() => {
                    if (!contactPhone || !onOpenChat) return;
                    const msg = isRtl
                      ? `مرحباً، أنا مهتم بمنتجك "${product.title}" على تيرونك`
                      : `Hi, I'm interested in your listing "${product.titleEn}" on Teronk`;
                    onOpenChat(product.farmerName, contactPhone, product.farmerAvatar, msg);
                  }}
                  className="flex items-center justify-center gap-1.5 p-2.5 bg-primary hover:bg-primary-dark text-on-primary rounded-xl text-xs font-medium transition-all active:scale-[.98] cursor-pointer shadow-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-primary"
                >
                  <MessageSquare className="w-4 h-4 text-white" />
                  <span>{isRtl ? "واتساب" : "WhatsApp"}</span>
                </button>
              </div>
            </div>

            {/* Specifications metrics grid */}
            <div className="grid grid-cols-2 gap-4">
              <div className="p-3 border border-outline-variant/30 rounded-xl flex items-center gap-3 bg-surface-container-lowest">
                <Inbox className="w-5 h-5 text-primary" />
                <div className="text-right">
                  <div className="text-outline text-3xs font-semibold">
                    {isRtl ? "الكمية المتاحة" : "Available Capacity"}
                  </div>
                  <div className="text-on-surface font-medium text-xs md:text-sm">
                    {product.quantityAvailable} {isRtl ? product.quantityUnit : product.quantityUnitEn}
                  </div>
                </div>
              </div>
              <div className="p-3 border border-outline-variant/30 rounded-xl flex items-center gap-3 bg-surface-container-lowest">
                <Calendar className="w-5 h-5 text-primary" />
                <div className="text-right">
                  <div className="text-outline text-3xs font-semibold">
                    {isRtl ? "تاريخ الحصاد" : "Harvest Date"}
                  </div>
                  <div className="text-on-surface font-medium text-xs md:text-sm">
                    {isRtl ? product.harvestDate : product.harvestDateEn}
                  </div>
                </div>
              </div>
            </div>

            {/* Description Text */}
            <div className="space-y-1.5 pt-2">
              <h4 className="text-xs font-medium text-on-surface">
                {isRtl ? "تفاصيل الوصف" : "Detailed Description"}
              </h4>
              <p className="text-xs md:text-sm text-on-surface-variant leading-relaxed">
                {isRtl ? product.description : product.descriptionEn}
              </p>
            </div>
          </div>

          {/* ===== ❤️💬 اللايك والتعليقات (الجديد) =====
              id="comments" is the scroll target for comment
              notifications — see the hash-scroll effect above. */}
          <div id="comments">
            <ProductEngagement
              lang={lang}
              product={product}
              currentUser={currentUser}
              onToggleLike={onToggleLike}
              onAddComment={onAddComment}
              showToast={showToast}
            />
          </div>

          {/* Vendor Reviews — live from Firestore */}
          <button
            onClick={() => setShowVendorRating(true)}
            className="w-full bg-surface-container-lowest rounded-2xl p-5 border border-outline-variant/35 shadow-sm flex items-center justify-between hover:border-primary/50 hover:shadow-md transition-all group"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-secondary-container flex items-center justify-center">
                <Star className="w-5 h-5 fill-secondary-light text-secondary-light" />
              </div>
              <div className="text-start">
                <p className="font-medium text-on-surface text-sm">
                  {isRtl ? "تقييمات البائع" : "Seller Reviews"}
                </p>
                <p className="text-xs text-outline">
                  {vendorRating === null
                    ? (isRtl ? 'جاري التحميل...' : 'Loading...')
                    : isRtl
                      ? `${vendorRating.average} ⭐ · ${vendorRating.count} تقييم — اضغط للعرض أو الإضافة`
                      : `${vendorRating.average} ⭐ · ${vendorRating.count} ratings — tap to view or add`}
                </p>
              </div>
            </div>
            <span className="text-primary text-xs font-medium group-hover:underline">
              {isRtl ? "عرض الكل" : "View All"}{" "}<span aria-hidden="true">→</span>
            </span>
          </button>

          {/* V20: Product Reviews (verified-transaction gated) — live from
              Firestore subcollection. Replaces the legacy mockReviews
              placeholder. A buyer can only leave a review after a verified
              transaction (contacting the seller through in-app chat). */}
          <ProductReviewsSection lang={lang} product={product} currentUser={currentUser} showToast={showToast} />

          {/* Teronk Trade Protection Guarantee Card */}
          <div className="bg-surface-container-low rounded-2xl p-5 border border-outline-variant/35 shadow-sm space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary flex-shrink-0">
                <ShieldCheck className="w-5 h-5 text-primary" />
              </div>
              <div className="space-y-1">
                <h4 className="font-sans font-medium text-xs md:text-sm text-primary">
                  {isRtl ? "ضمان الأمان والتفتيش" : "Safe Trade Guarantee"}
                </h4>
                <p className="text-xs text-on-surface-variant leading-relaxed">
                  {isRtl
                    ? "نضمن مطابقة المحصول للمواصفات وصحة الأوزان. في حال وجود أي خلاف أو تلاعب بالأسعار أو تأخير في الشحن، يمكنك تصعيد الأمر لمركز فض النزاعات."
                    : "We guarantee crop quality compliance and correct weights. In case of pricing disputes, fraud, or delivery delays, file an official case."
                  }
                </p>
              </div>
            </div>
          </div>

        </div>
      </div>

      {/* MOBILE FIXED BOTTOM ACTIONS BAR */}
      <div className="fixed bottom-0 left-0 right-0 bg-surface-container-lowest border-t border-outline-variant/40 px-4 py-3 z-50 lg:hidden shadow-lg flex gap-3">
        {product.isSold ? (
          <div className="flex-1 bg-surface-container text-outline h-11 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 opacity-80 cursor-not-allowed">
            <Check className="w-4 h-4" />
            {isRtl ? "هذا المنتج تم بيعه" : "This item is sold"}
          </div>
        ) : (
          <>
            <button
              disabled={!contactPhone}
              onClick={() => contactPhone && setShowCallPrompt(true)}
              className="flex-1 bg-primary text-white h-11 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 active:scale-95 transition-transform cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Phone className="w-4 h-4 text-white" />
              {isRtl ? "اتصال هاتفي" : "Phone Call"}
            </button>
            <button
              disabled={!contactPhone}
              onClick={() => {
                if (!contactPhone || !onOpenChat) return;
                const msg = isRtl
                  ? `مرحباً، أنا مهتم بمنتجك "${product.title}" على تيرونك`
                  : `Hi, I'm interested in your listing "${product.titleEn}" on Teronk`;
                onOpenChat(product.farmerName, contactPhone, product.farmerAvatar, msg);
              }}
              className="flex-1 bg-primary-container text-white h-11 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 active:scale-95 transition-transform cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <MessageSquare className="w-4 h-4 text-white" />
              {isRtl ? "واتساب" : "WhatsApp"}
            </button>
          </>
        )}
      </div>

      {/* Similar Products Section */}
      {similarProducts.length > 0 && onProductSelect && (
        <section className="mt-8 space-y-3" aria-label={isRtl ? 'إعلانات مشابهة' : 'Similar listings'}>
          <h2 className="text-base font-extrabold text-on-surface">
            {isRtl ? 'إعلانات مشابهة' : 'Similar Listings'}
          </h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
            {similarProducts.map((sim, idx) => (
              <ProductCard
                key={sim.id}
                product={sim}
                index={idx}
                onSelect={onProductSelect}
                onToggleFavorite={toggleFavorite}
              />
            ))}
          </div>
        </section>
      )}

      {/* Micro-interaction Contact Dialogs */}
      {showCallPrompt && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div ref={callPromptRef} role="dialog" aria-modal="true" aria-labelledby="call-prompt-title" className="bg-surface-container-lowest rounded-2xl max-w-sm w-full p-6 text-center space-y-4 border border-outline-variant/40 shadow-2xl">
            <div className="w-12 h-12 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto">
              <Phone className="w-6 h-6" />
            </div>
            <h3 id="call-prompt-title" className="font-sans font-bold text-lg text-primary">
              {isRtl ? "بدء اتصال هاتفي" : "Start Phone Call"}
            </h3>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              {isRtl
                ? `سيتم تحويلك بالرقم الموثق للمزارع ${product.farmerName}.`
                : `You will be connected to the secure phone number of ${product.farmerName}.`
              }
            </p>
            <div className="p-3 bg-surface-container rounded-xl font-bold text-lg tracking-wider text-primary select-all">
              {contactPhone}
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setShowCallPrompt(false)}
                className="flex-1 py-2 bg-primary text-white rounded-full text-xs font-medium cursor-pointer"
              >
                {isRtl ? "حسناً" : "Ok"}
              </button>
              <button
                onClick={() => setShowCallPrompt(false)}
                className="flex-1 py-2 border border-outline text-outline rounded-full text-xs font-semibold cursor-pointer"
              >
                {isRtl ? "إلغاء" : "Cancel"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ⭐ Vendor Rating Modal */}
      {showVendorRating && (
        <VendorRatingModal
          vendorId={product.ownerId}
          vendorName={product.farmerName}
          currentUserId={currentUser?.uid}
          currentUserName={currentUser?.name}
          currentUserAvatar={currentUser?.avatar}
          lang={lang}
          onClose={() => {
            setShowVendorRating(false);
            // Refresh the live rating badge in case a review was just
            // submitted (submitVendorReview already invalidates the cache).
            if (product.ownerId) void getVendorRatingSummary(product.ownerId).then(setVendorRating);
          }}
        />
      )}

      {/* 🚩 Report listing modal */}
      {showReportModal && (
        <ReportModal
          lang={lang}
          productTitle={isRtl ? product.title : product.titleEn}
          onClose={() => setShowReportModal(false)}
          onSubmit={async (reason, details) => {
            await handleSubmitReport(reason, details);
            setReportedToast(true);
            setTimeout(() => setReportedToast(false), 3000);
          }}
        />
      )}

      {reportedToast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-error text-white px-5 py-2.5 rounded-full shadow-2xl text-xs font-medium flex items-center gap-2 animate-bounce">
          <Check className="w-4 h-4 text-white" />
          <span>{isRtl ? "تم إرسال بلاغك بنجاح" : "Report submitted"}</span>
        </div>
      )}

      {/* 💰 Price offer modal */}
      {showOfferModal && (
        <PriceOfferModal
          lang={lang}
          productTitle={product.title}
          productTitleEn={product.titleEn}
          originalPrice={product.price}
          onClose={() => setShowOfferModal(false)}
          onSubmit={async (offerAmount, message) => {
            await handleSubmitOffer(offerAmount, message);
            setOfferSentToast(true);
            setTimeout(() => setOfferSentToast(false), 3000);
          }}
        />
      )}

      {offerSentToast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-primary text-on-primary px-5 py-2.5 rounded-full shadow-2xl text-xs font-medium flex items-center gap-2 animate-bounce">
          <Check className="w-4 h-4" />
          <span>{isRtl ? "تم إرسال عرضك بنجاح" : "Offer sent"}</span>
        </div>
      )}
    </div>
  );
});

// ============================================================
// V20: ProductReviewsSection
// ============================================================
// Live, verified-transaction-gated product reviews. Replaces the legacy
// `mockReviews` placeholder (static UI data from src/data.ts). Reviews
// come from the products/{id}/reviews subcollection; the aggregate
// product.rating + product.reviewsCount are kept in sync server-side by
// the onProductReviewWritten trigger.
//
// A buyer can only leave a review after a verified transaction — the
// createProductReview Cloud Function refuses if no eligible
// ProductContact exists for (buyer, product). The form below is
// hidden entirely for: (a) guests, (b) the product's owner, (c) buyers
// who haven't yet contacted the seller. It shows a CTA to contact the
// seller first for case (c).
function ProductReviewsSection({
  lang,
  product,
  currentUser,
  showToast,
}: {
  lang: 'ar' | 'en';
  product: Product;
  currentUser?: UserData | null;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const isRtl = lang === 'ar';
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  // Whether the current user is eligible to review (has a verified tx).
  // Initialized null = "still checking", false = "not eligible", true = "eligible".
  const [eligible, setEligible] = useState<boolean | null>(null);

  // FREE_TIER_MODE: product.rating/reviewsCount are frozen (the trigger
  // that kept them in sync is unreachable — see getProductRatingSummary
  // in data-service.ts). Compute the badge from the already-subscribed
  // `reviews` array instead (already server-filtered to hidden==false by
  // subscribeToProductReviews) — live, no extra reads, can't drift.
  const liveReviewCount = reviews.length;
  const liveAverageRating = liveReviewCount > 0
    ? Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / liveReviewCount) * 10) / 10
    : 0;

  useEffect(() => {
    if (!product.id) return;
    const unsub = dataService.subscribeToProductReviews(product.id, setReviews);
    return unsub;
  }, [product.id]);

  // Check eligibility: subscribe to the current user's verified transactions
  // and see if one exists for THIS product in 'initiated' or 'consumed' status.
  useEffect(() => {
    if (!currentUser?.uid) { setEligible(false); return; }
    if (currentUser.uid === product.ownerId) { setEligible(false); return; }
    const unsub = dataService.subscribeToMyVerifiedTransactions(currentUser.uid, (txs) => {
      const mine = txs.find((t) => t.productId === product.id && t.status !== 'revoked');
      setEligible(!!mine);
    });
    return unsub;
  }, [currentUser?.uid, product.id, product.ownerId]);

  const handleSubmit = async () => {
    if (!currentUser) return;
    if (!comment.trim()) {
      showToast?.(isRtl ? 'اكتب تعليق التقييم' : 'Write a review comment', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await dataService.submitProductReview({
        productId: product.id,
        rating,
        comment: comment.trim(),
      });
      setShowForm(false);
      setComment('');
      setRating(5);
      showToast?.(isRtl ? 'تم نشر تقييمك' : 'Review posted', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast?.(isRtl ? `تعذّر نشر التقييم: ${msg}` : `Could not post review: ${msg}`, 'error');
      log.error('submitProductReview failed', err instanceof Error ? err : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const formatDate = (ts: ProductReview['createdAt']): string => {
    if (!ts) return '';
    try {
      return ts.toDate().toLocaleDateString(isRtl ? 'ar-EG' : 'en-US');
    } catch {
      return '';
    }
  };

  return (
    <div className="bg-surface-container-lowest rounded-2xl p-4 sm:p-6 border border-outline-variant/35 shadow-sm space-y-3 sm:space-y-4" aria-busy={eligible === null}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Star className="w-4 h-4 fill-secondary-light text-secondary-light" />
          <h3 className="font-sans font-bold text-base text-primary">
            {isRtl ? 'تقييمات المنتج' : 'Product Reviews'}
          </h3>
          {liveReviewCount > 0 && (
            <span className="text-xs text-on-surface-variant">
              {liveAverageRating} ⭐ · {liveReviewCount} {isRtl ? 'تقييم' : 'reviews'}
            </span>
          )}
        </div>
        {currentUser && eligible === true && !showForm && (
          <button
            onClick={() => setShowForm(true)}
            className="px-3 py-1.5 border border-primary hover:bg-primary/5 text-primary text-xs font-semibold rounded-full transition-all active:scale-95 flex items-center gap-1"
          >
            <Star className="w-3 h-3 fill-primary" />
            {isRtl ? 'أضف تقييمًا' : 'Write a review'}
          </button>
        )}
      </div>

      {/* Review form — only for eligible buyers */}
      {showForm && (
        <div className="bg-surface-container-low rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-on-surface-variant">
              {isRtl ? 'تقييمك:' : 'Your rating:'}
            </span>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setRating(n)}
                className="text-lg leading-none"
                aria-label={`${n} stars`}
              >
                <Star className={`w-5 h-5 ${n <= rating ? 'fill-secondary-light text-secondary-light' : 'text-outline'}`} />
              </button>
            ))}
          </div>
          <textarea
            id="review-comment"
            aria-label={isRtl ? 'شارك تجربتك مع هذا المنتج/البائع...' : 'Share your experience with this product/seller...'}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={isRtl ? 'شارك تجربتك مع هذا المنتج/البائع...' : 'Share your experience with this product/seller...'}
            maxLength={1000}
            rows={3}
            className="w-full bg-surface-container-lowest border border-outline-variant rounded-xl px-3 py-2 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 resize-none"
          />
          <div className="flex items-center gap-2 justify-end">
            <button
              onClick={() => { setShowForm(false); setComment(''); }}
              className="px-3 py-1.5 text-xs font-semibold text-on-surface-variant hover:text-on-surface"
            >
              {isRtl ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              onClick={handleSubmit}
              disabled={submitting || !comment.trim()}
              className="px-4 py-1.5 bg-primary text-on-primary text-xs font-medium rounded-full disabled:opacity-40 active:scale-95 transition-transform"
            >
              {submitting ? (isRtl ? 'جارٍ النشر...' : 'Posting...') : (isRtl ? 'نشر التقييم' : 'Post review')}
            </button>
          </div>
        </div>
      )}

      {/* Eligibility notice for buyers who haven't contacted the seller yet */}
      {currentUser && currentUser.uid !== product.ownerId && eligible === false && !showForm && (
        <div className="bg-secondary-container/40 border border-secondary/30/60 rounded-xl p-3 text-xs text-on-secondary-container">
          {isRtl
            ? '💬 لتقييم هذا المنتج، تواصل مع البائع أولًا عبر "شات التطبيق" — التقييمات تقتصر على المشترين الذين تواصلوا فعليًا لمنع التقييمات الوهمية.'
            : '💬 To review this product, contact the seller first via "In-App Chat" — reviews are restricted to buyers who actually engaged, to prevent fake reviews.'}
        </div>
      )}

      {/* Reviews list */}
      {reviews.length === 0 ? (
        <p className="text-xs text-on-surface-variant text-center py-4">
          {isRtl ? 'لا توجد تقييمات بعد — كن أول من يقيّم!' : 'No reviews yet — be the first!'}
        </p>
      ) : (
        <div className="space-y-3 max-h-96 overflow-y-auto">
          {reviews.map((r) => (
            <div key={r.id} className="flex gap-3">
              <div className="w-9 h-9 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center text-xs font-semibold shrink-0 overflow-hidden">
                {r.reviewerAvatar && isSafeMediaUrl(r.reviewerAvatar) ? (
                  <img src={r.reviewerAvatar} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" loading="lazy" decoding="async" />
                ) : (r.reviewerName?.[0] || '؟')}
              </div>
              <div className="flex-1 bg-surface-container-low rounded-xl p-3">
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-medium text-on-surface">{r.reviewerName}</span>
                    <span className="flex items-center gap-0.5">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star key={i} className={`w-3 h-3 ${i < r.rating ? 'fill-secondary-light text-secondary-light' : 'text-outline'}`} />
                      ))}
                    </span>
                  </div>
                  <span className="text-3xs text-outline">{formatDate(r.createdAt)}</span>
                </div>
                <p className="text-xs text-on-surface-variant leading-relaxed">{r.comment}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
// === END ===