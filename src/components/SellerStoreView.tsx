import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, MapPin, ShieldCheck, Star, Share2, Store, Package } from 'lucide-react';
import type { Product } from '../types';
import ProductCard from './ProductCard';
import { getVendorRatingSummary } from '../lib/vendor-service';
import { buildSellerStoreUrl, type SellerSummary } from '../lib/trade-helpers';
import { safeMediaUrl } from '../lib/url-safety';

interface SellerStoreViewProps {
  lang: 'ar' | 'en';
  seller: SellerSummary;
  products: Product[];
  onBack: () => void;
  onProductSelect: (product: Product) => void;
  onToggleFavorite: (id: string) => void;
}

type ListingFilter = 'available' | 'all' | 'sold';

export default function SellerStoreView({
  lang,
  seller,
  products,
  onBack,
  onProductSelect,
  onToggleFavorite,
}: SellerStoreViewProps) {
  const isRtl = lang === 'ar';
  const [vendorRating, setVendorRating] = useState<{ average: number; count: number } | null>(null);

  const sellerProducts = useMemo(
    () =>
      products.filter((p) => {
        if (!p || p.ownerId !== seller.ownerId) return false;
        if ((p as { hidden?: boolean }).hidden) return false;
        return !p.moderationStatus || p.moderationStatus === 'approved';
      }),
    [products, seller.ownerId],
  );

  const activeCount = useMemo(() => sellerProducts.filter((p) => !p.isSold).length, [sellerProducts]);
  const soldCount = useMemo(() => sellerProducts.filter((p) => p.isSold).length, [sellerProducts]);

  const [filter, setFilter] = useState<ListingFilter>(() => (activeCount > 0 ? 'available' : 'all'));

  const filteredListings = useMemo(() => {
    if (filter === 'available') return sellerProducts.filter((p) => !p.isSold);
    if (filter === 'sold') return sellerProducts.filter((p) => p.isSold);
    return sellerProducts;
  }, [sellerProducts, filter]);

  const primaryLocation = useMemo(() => {
    const first = sellerProducts.find((p) => (isRtl ? p.location : p.locationEn));
    return first ? (isRtl ? first.location : first.locationEn) : '';
  }, [sellerProducts, isRtl]);

  const sellerAvatar = safeMediaUrl(seller.avatar || sellerProducts.find((p) => p.farmerAvatar)?.farmerAvatar);
  const isVerified = Boolean(seller.verified || sellerProducts.some((p) => p.ownerVerified));

  useEffect(() => {
    let active = true;
    if (!seller.ownerId) return;
    void getVendorRatingSummary(seller.ownerId).then((r) => {
      if (active) setVendorRating(r);
    });
    return () => {
      active = false;
    };
  }, [seller.ownerId]);

  const storeUrl = buildSellerStoreUrl(seller.ownerId);
  const shareText = isRtl
    ? `تصفح كل منتجات ${seller.name} على تيرونك (${activeCount} إعلان متاح):\n${storeUrl}`
    : `Check out all listings from ${seller.name} on Teronk (${activeCount} available):\n${storeUrl}`;
  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  const BackIcon = isRtl ? ArrowRight : ArrowLeft;

  return (
    <div className="space-y-5 pb-8" dir={isRtl ? 'rtl' : 'ltr'}>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:text-primary-deep transition-colors"
      >
        <BackIcon className="w-4 h-4" />
        {isRtl ? 'رجوع' : 'Back'}
      </button>

      {/* Public seller header card — public listing data only, no private fields */}
      <section className="rounded-2xl border border-outline-variant/60 bg-surface-container-lowest p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="w-16 h-16 rounded-full bg-primary-container text-primary font-extrabold text-xl flex items-center justify-center overflow-hidden border-2 border-primary/20 shrink-0">
            {sellerAvatar ? (
              <img
                src={sellerAvatar}
                alt={seller.name}
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              seller.name?.charAt(0) || '🌾'
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg md:text-xl font-extrabold text-on-surface truncate">
                {seller.name}
              </h1>
              {isVerified && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-secondary/15 text-secondary text-3xs font-bold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {isRtl ? 'بائع موثق' : 'Verified'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-on-surface-variant">
              <span className="inline-flex items-center gap-1">
                <Star className="w-3.5 h-3.5 fill-tertiary-fixed-dim text-tertiary-fixed-dim" />
                <strong className="text-on-surface">{vendorRating === null ? '…' : vendorRating.average}</strong>
                <span>({vendorRating === null ? '…' : `${vendorRating.count} ${isRtl ? 'تقييم' : 'ratings'}`})</span>
              </span>
              {primaryLocation && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-primary" />
                  {primaryLocation}
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <Store className="w-3.5 h-3.5 text-primary" />
                {isRtl ? `${activeCount} متاح` : `${activeCount} available`}
                {soldCount > 0 ? (isRtl ? ` • ${soldCount} تم بيعه` : ` • ${soldCount} sold`) : ''}
              </span>
            </div>
          </div>

          <a
            href={whatsappShareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#25D366] text-white text-xs font-bold hover:brightness-95 transition-all shrink-0"
          >
            <Share2 className="w-3.5 h-3.5" />
            {isRtl ? 'مشاركة المتجر على واتساب' : 'Share Store on WhatsApp'}
          </a>
        </div>

        {/* Filter chips */}
        <div className="flex items-center gap-2 overflow-x-auto hide-scroll pt-1">
          {([
            { id: 'available', label: isRtl ? `المتاح (${activeCount})` : `Available (${activeCount})` },
            { id: 'all', label: isRtl ? `الكل (${sellerProducts.length})` : `All (${sellerProducts.length})` },
            { id: 'sold', label: isRtl ? `تم البيع (${soldCount})` : `Sold (${soldCount})` },
          ] as const).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                aria-pressed={active}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap transition-all ${
                  active
                    ? 'bg-primary text-on-primary border-primary shadow-sm'
                    : 'bg-surface text-on-surface-variant border-outline-variant hover:border-primary/50'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Listings grid */}
      {filteredListings.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-outline-variant p-10 text-center space-y-2 text-on-surface-variant">
          <Package className="w-8 h-8 mx-auto opacity-50" />
          <p className="text-sm font-semibold">
            {isRtl ? 'لا توجد إعلانات في هذا التصنيف حاليًا.' : 'No listings in this filter right now.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredListings.map((item, idx) => (
            <ProductCard
              key={item.id}
              product={item}
              index={idx}
              onSelect={onProductSelect}
              onToggleFavorite={onToggleFavorite}
            />
          ))}
        </div>
      )}
    </div>
  );
}
