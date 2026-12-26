import React from 'react';
import { motion } from 'motion/react';
import { Star, MapPin, Heart, Sparkles, BadgeCheck } from 'lucide-react';
import type { Product, FirestoreTimestamp } from '../types';
import { formatPrice } from '../lib/format';
// V21 Phase 20 — useLocale provides all localized content (favorite-toggle
// label, RTL direction, etc.).
import { useLocale } from '../lib/i18n';
// V24-B — OptimizedImage replaces the raw <img> in the card image slot.
// Generates Cloudinary srcset (400/800/1200w), uses lazy loading +
// async decoding + a blur placeholder, sets explicit width/height to
// prevent CLS. The image fills the parent container (absolute inset-0)
// so the existing aspect-ratio + object-cover layout is preserved.
import OptimizedImage from './OptimizedImage';
import { showsFeaturedBadge } from '../lib/promotion-tiers';
import { getVendorRatingSummary } from '../lib/vendor-service';

const CAT_EMOJI: Record<string, string> = {
  fruits: '🍊', vegetables: '🥬', grains: '🌾', equipment: '🚜',
  irrigation: '💧', fertilizers: '🧪', lands: '🏞️', others: '📦',
};

// V54 — Per-crop emoji for the "no image" placeholder. Falls back to the
// broad CAT_EMOJI (e.g. 🥬 for any vegetable) when the product's title
// doesn't match a known crop keyword, so every product still gets an icon.
// Matched against BOTH the Arabic and English title (case-insensitive),
// checked in order — first match wins. Keep entries specific-before-generic
// (e.g. "بطاطا حلوة" before "بطاطس") to avoid a broader keyword shadowing
// a more specific one.
// Kept in sync with the crop-emoji map used by the price ticker in
// MarketplaceView.tsx — same emoji per crop, so the icon for e.g. tomatoes
// looks identical whether it's the ticker or a product card placeholder.
const CROP_EMOJI: Array<{ keywords: string[]; emoji: string }> = [
  { keywords: ['طماطم', 'طماط', 'tomato'], emoji: '🍅' },
  { keywords: ['بطاطا حلوة', 'sweet potato'], emoji: '🍠' },
  { keywords: ['بطاطس', 'بطاطا', 'potato'], emoji: '🥔' },
  { keywords: ['بصل', 'onion'], emoji: '🧅' },
  { keywords: ['خيار', 'cucumber'], emoji: '🥒' },
  { keywords: ['كوسة', 'كوسا', 'zucchini', 'courgette'], emoji: '🥒' },
  { keywords: ['فلفل', 'pepper'], emoji: '🫑' },
  { keywords: ['باذنجان', 'eggplant', 'aubergine'], emoji: '🍆' },
  { keywords: ['كرنب', 'ملفوف', 'cabbage'], emoji: '🥬' },
  { keywords: ['خس', 'lettuce'], emoji: '🥬' },
  { keywords: ['جزر', 'carrot'], emoji: '🥕' },
  { keywords: ['فاصوليا', 'لوبيا', 'bean'], emoji: '🫘' },
  { keywords: ['ثوم', 'garlic'], emoji: '🧄' },
  { keywords: ['ليمون', 'lemon', 'lime'], emoji: '🍋' },
  { keywords: ['موز', 'banana'], emoji: '🍌' },
  { keywords: ['تفاح', 'apple'], emoji: '🍎' },
  { keywords: ['برتقال', 'orange'], emoji: '🍊' },
  { keywords: ['فراولة', 'strawberry'], emoji: '🍓' },
  { keywords: ['عنب', 'grape'], emoji: '🍇' },
  { keywords: ['مانجو', 'mango'], emoji: '🥭' },
  { keywords: ['بطيخ', 'watermelon'], emoji: '🍉' },
  { keywords: ['شمام', 'كنتالوب', 'melon', 'cantaloupe'], emoji: '🍈' },
  { keywords: ['أرز', 'رز', 'rice'], emoji: '🍚' },
  { keywords: ['قمح', 'wheat'], emoji: '🌾' },
  { keywords: ['ذرة', 'corn', 'maize'], emoji: '🌽' },
];

function getProductEmoji(p: { title?: string; titleEn?: string; category: string }): string {
  const haystack = `${p.title || ''} ${p.titleEn || ''}`.toLowerCase();
  for (const { keywords, emoji } of CROP_EMOJI) {
    if (keywords.some((k) => haystack.includes(k.toLowerCase()))) return emoji;
  }
  return CAT_EMOJI[p.category] || '🌾';
}

// A listing counts as "جديد / New" for its first 48h.
const FRESH_WINDOW_MS = 48 * 60 * 60 * 1000;
function isFreshListing(createdAt: FirestoreTimestamp | number | undefined): boolean {
  const ms = createdAt && typeof createdAt === 'object' && 'toDate' in createdAt
    ? createdAt.toDate().getTime()
    : (typeof createdAt === 'number' ? createdAt : 0);
  if (!ms) return false;
  return Date.now() - ms < FRESH_WINDOW_MS;
}

interface ProductCardProps {
  product: Product;
  index?: number;
  onSelect: (product: Product) => void;
  onToggleFavorite: (id: string) => void;
  /** V54 — When true, applies VIP/featured card styling overrides */
  isFeaturedCard?: boolean;
}

function ProductCardImpl({ product: p, index = 0, onSelect, onToggleFavorite, isFeaturedCard = false }: ProductCardProps) {
  const { t, dir } = useLocale();
  const isRtl = dir === 'rtl';

  // BUG FIX: `p.farmerRating`/`farmerReviewsCount` are hardcoded to 0 at
  // creation and never updated (see vendor-service.ts for the full
  // explanation) — fetch the real, live-aggregated seller rating instead
  // of trusting those dead fields. Cached per-vendor, so cards sharing
  // the same seller don't each fire a fresh query.
  const [vendorRating, setVendorRating] = React.useState<{ average: number; count: number } | null>(null);
  React.useEffect(() => {
    let active = true;
    if (!p.ownerId) return;
    void getVendorRatingSummary(p.ownerId).then((r) => { if (active) setVendorRating(r); });
    return () => { active = false; };
  }, [p.ownerId]);

  return (
    <motion.article
      initial={{ opacity: 0, y: 22 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index * 0.06, 0.5), duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      whileHover={{ y: -6 }}
      onClick={() => onSelect(p)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(p); } }}
      role="button"
      tabIndex={0}
      aria-label={isRtl ? `${p.title} — ${formatPrice(p.price, 'ar')} ${p.unit}` : `${p.titleEn} — ${formatPrice(p.price, 'en')} ${p.unitEn}`}
      className={`group relative bg-surface rounded-2xl overflow-hidden border cursor-pointer shadow-[0_2px_10px_-4px_rgba(0,0,0,0.08)] transition-all duration-300 hover:shadow-lg active:scale-[0.98] ${
        isFeaturedCard 
          ? 'border-[var(--color-gold-light)]/60 hover:border-[var(--color-gold-light)]' 
          : showsFeaturedBadge(p.promotedPackage)
            ? 'border-sponsored/60' 
            : 'border-outline-variant/70'
      } ${isFeaturedCard ? 'vip-border-shine' : ''}`}
    >
      <div className="relative aspect-[4/3] sm:aspect-square overflow-hidden bg-gradient-to-br from-primary-container via-surface-container-low to-surface-container">
        {/* HARMONY FIX: gradient used to end on `tertiary-container`
            (terracotta), adding a third competing hue to a purely
            decorative background behind the product emoji. Ends on the
            neutral `surface-container` instead — the primary-tinted start
            still reads as "branded", the rest stays quiet. */}
        {/* Placeholder محسّن - يظهر عند عدم وجود صورة */}
        {!p.images?.[0] && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 group-hover:scale-105 transition-transform duration-500">
            <span className="text-4xl sm:text-4xl sm:text-6xl drop-shadow-md" role="img" aria-label={p.category}>{getProductEmoji(p)}</span>
            <span className={`text-3xs sm:text-xs font-semibold px-2 sm:px-3 py-0.5 sm:py-1.5 rounded-full ${
              isFeaturedCard 
                ? 'bg-[var(--color-gold-light)]/20 text-[var(--color-gold-dark)]' 
                : 'bg-primary-container/50 text-on-primary-container'
            }`}>
              {isRtl 
                ? (p.category === 'fruits' ? 'فواكه' : p.category === 'vegetables' ? 'خضروات' : p.category === 'grains' ? 'محاصيل' : p.category === 'equipment' ? 'معدات' : p.category === 'irrigation' ? 'ري' : p.category === 'fertilizers' ? 'مبيدات' : p.category === 'lands' ? 'أراضي' : 'منتجات')
                : p.category
              }
            </span>
          </div>
        )}
        {p.images?.[0] && (
          <div className="absolute inset-0 group-hover:scale-105 transition-transform duration-700 ease-out">
            <OptimizedImage
              src={p.images[0]}
              alt={isRtl ? p.title : p.titleEn}
              width={400}
              height={400}
              loading={index < 4 ? 'eager' : 'lazy'}
              fetchPriority={index < 2 ? 'high' : 'auto'}
              sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
              className="w-full h-full object-cover shadow-inner"
            />
            {/* Overlay effect عند Hover */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/0 via-transparent to-black/0 group-hover:from-black/10 group-hover:via-black/5 group-hover:to-black/10 transition-all duration-300" />
          </div>
        )}
        {showsFeaturedBadge(p.promotedPackage) && (
          <div className={`absolute top-0 ${isRtl ? 'right-0' : 'left-0'} bg-sponsored text-on-sponsored text-3xs font-semibold px-2 py-0.5 sm:px-2.5 sm:py-1 ${isRtl ? 'rounded-bl-lg' : 'rounded-br-lg'} flex items-center gap-1`}>
            <Star className="w-3 h-3 fill-current" />
            {isRtl ? 'مميز' : 'Featured'}
          </div>
        )}
        {!p.isFeatured && isFreshListing(p.createdAt) && (
          <div className={`absolute top-2 ${isRtl ? 'right-2' : 'left-2'} bg-primary text-on-primary text-3xs font-semibold px-1.5 py-0.5 sm:px-2 sm:py-1 rounded-full flex items-center gap-1 shadow-md`}>
            <Sparkles className="w-3 h-3" />
            {isRtl ? 'جديد' : 'New'}
          </div>
        )}
        <button
          onClick={e => { e.stopPropagation(); onToggleFavorite(p.id); }}
          // V21 Phase 21 — icon-only button needs an accessible name;
          // favorite state is reflected in the label so a screen reader
          // announces "Added to favorites" / "Removed from favorites".
          aria-label={p.isFavorite ? t('product.removeFromFavorites') : t('product.addToFavorites')}
          aria-pressed={p.isFavorite}
          className={`absolute top-2 ${isRtl ? 'left-2' : 'right-2'} w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center backdrop-blur-sm transition-all ${
            p.isFavorite ? 'bg-[var(--color-sponsored-bg)] text-white' : 'bg-surface/85 text-on-surface-variant hover:text-[var(--color-sponsored-light)]'
          }`}
        >
          <Heart className={`w-4 h-4 ${p.isFavorite ? 'fill-current' : ''}`} aria-hidden="true" />
        </button>
        {p.isSold && (
          <div className="absolute inset-0 bg-primary/70 backdrop-blur-[2px] flex items-center justify-center">
            <span className="bg-surface text-primary font-semibold text-xs px-4 py-1.5 rounded-full">
              {isRtl ? 'تم البيع' : 'Sold Out'}
            </span>
          </div>
        )}
      </div>
      <div className="p-2.5 sm:p-4">
        <div className="flex items-start justify-between gap-2 mb-1">
          <h4 className="font-display font-semibold text-xs sm:text-sm text-on-surface leading-snug line-clamp-1">
            {isRtl ? p.title : p.titleEn}
          </h4>
          {/* HARMONY FIX: this pill used to be a solid `tertiary-container`
              (terracotta) block — on a card that can simultaneously show a
              green price, a gold "Verified" icon, and a burgundy "Featured"
              badge, that's a 4th competing saturated hue on one small
              card, repeated 20-30x per grid. The star SHAPE already
              signals "rating" on its own (same reasoning already applied
              to the farmer-rating star on ProductDetailsView, which is a
              plain outline-colored icon, not a filled color block) — so
              the pill goes neutral and only the star icon keeps a light
              gold tint, matching the existing "Verified" badge pattern
              right below it (colored icon, plain surrounding text). */}
          <span className="flex items-center gap-1 text-xs font-medium text-on-surface-variant bg-surface-container-high px-1.5 py-0.5 rounded-md shrink-0">
            <Star className="w-3 h-3 fill-[var(--color-secondary-light)] text-[var(--color-secondary-light)]" />{p.rating}
          </span>
        </div>
        <div className="flex items-center gap-1 text-3xs sm:text-xs text-on-surface-variant mb-2 sm:mb-3">
          <MapPin className="w-3 h-3 shrink-0" />
          <span className="line-clamp-1">{isRtl ? p.location : p.locationEn}</span>
        </div>
        <div className="flex items-end justify-between gap-2">
          <div>
            <div className="font-display text-base sm:text-xl font-extrabold text-primary leading-none">
              {formatPrice(p.price, isRtl ? 'ar' : 'en')}
            </div>
            <div className="text-3xs text-on-surface-variant mt-1 font-semibold">
              {isRtl ? p.unit : p.unitEn}
            </div>
          </div>
          <div className="text-end hidden sm:block">
            <div className="text-xs font-medium text-on-surface line-clamp-1">{p.farmerName}</div>
            <div className="flex items-center gap-1 justify-end text-3xs text-on-surface-variant">
              <BadgeCheck className="w-3 h-3 text-secondary" />
              <span>
                {isRtl ? 'موثّق' : 'Verified'} ·{' '}
                {vendorRating === null
                  ? '…'
                  : vendorRating.count > 0
                    ? `${vendorRating.average}⭐ (${vendorRating.count})`
                    : (isRtl ? 'بائع جديد' : 'New seller')}
              </span>
            </div>
          </div>
        </div>
      </div>
    </motion.article>
  );
}

// Re-renders only when this specific product's data, language, or index
// actually changes — so typing in the search box or toggling a filter
// doesn't re-render every card in the grid, only the ones whose contents
// (or position, for the stagger animation) changed.
const ProductCard = React.memo(ProductCardImpl, (prev, next) =>
  prev.product === next.product &&
  prev.index === next.index &&
  prev.onSelect === next.onSelect &&
  prev.onToggleFavorite === next.onToggleFavorite
);

export default ProductCard;
