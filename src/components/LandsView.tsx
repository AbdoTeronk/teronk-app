import { useState, useMemo } from 'react';
import { MapPin, Maximize, DollarSign, Search, Phone, CheckCircle, Star, Heart } from 'lucide-react';
import type { Product } from '../types';
import OptimizedImage from './OptimizedImage';
import WeatherWidget from './WeatherWidget';
import landSunriseBanner from '../assets/land-field-hero.jpg';
import { clickableProps } from '../lib/a11y';
import { isPromotionActive } from '../lib/promotion-tiers';

interface LandsViewProps {
  lang: 'ar' | 'en';
  currentCountry: string;
  products?: Product[];
  onProductSelect?: (product: Product) => void;
  toggleFavorite?: (id: string) => void;
}

// Shared shape for both real (Firestore-backed) and curated sample land
// cards, so the merged list has one consistent type. The optional
// `product` field carries the full Product data for real listings.
interface LandListItem {
  id: string | number;
  type: 'sale' | 'rent' | 'subdivision';
  titleAr: string;
  titleEn: string;
  locationAr: string;
  locationEn: string;
  price: string;
  area: string;
  image: string;
  isPremium: boolean;
  owner: string;
  phone?: string;
  features: string[];
  countryCode: string;
  product?: Product;
}

export default function LandsView({ lang, currentCountry, products = [], onProductSelect, toggleFavorite }: LandsViewProps) {
  const isRtl = lang === 'ar';
  
  const [activeFilter, setActiveFilter] = useState<'all' | 'sale' | 'rent' | 'subdivision'>('all');

  // Every land product posted through Add Listing (category: lands) lands here,
  // routed straight to its own tab (sale / rent / subdivision) via listingType.
  const realLands = useMemo<LandListItem[]>(() => products
    .filter(p => p.category === 'lands')
    .map((p): LandListItem => ({
      id: p.id,
      type: (p.listingType === 'rent' || p.listingType === 'subdivision') ? p.listingType : 'sale',
      titleAr: p.title,
      titleEn: p.titleEn,
      locationAr: p.location,
      locationEn: p.locationEn,
      price: p.price ? `${p.price} ${p.unit}` : (isRtl ? 'تواصل للسعر' : 'Contact for price'),
      area: `${p.quantityAvailable || ''} ${p.quantityUnit || ''}`.trim() || '-',
      image: p.images?.[0] || 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%231e5631"/></svg>',
      isPremium: isPromotionActive(p),
      owner: p.farmerName,
      phone: p.phone,
      features: [],
      countryCode: p.countryCode,
      product: p,
    })), [products, isRtl]);

  // Curated sample listings, kept as fallback showcase content
  const lands: LandListItem[] = [
    {
      id: 1,
      type: 'sale',
      titleAr: 'أرض زراعية خصبة للبيع - طريق مصر إسكندرية',
      titleEn: 'Fertile Agricultural Land - Alex Desert Road',
      locationAr: 'طريق مصر إسكندرية الصحراوي',
      locationEn: 'Cairo-Alex Desert Road',
      price: '5,000,000 ج.م',
      area: '10 أفدنة',
      image: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%231e5631"/></svg>',
      isPremium: true,
      owner: 'شركة النور للتنمية الزراعية',
      features: isRtl ? ['مياه نيلية', 'كهرباء', 'مسجلة شهر عقاري'] : ['Nile Water', 'Electricity', 'Registered'],
      countryCode: 'EG'
    },
    {
      id: 2,
      type: 'rent',
      titleAr: 'مزرعة مجهزة للإيجار السنوي',
      titleEn: 'Fully Equipped Farm for Annual Rent',
      locationAr: 'وادي النطرون، البحيرة',
      locationEn: 'Wadi El Natrun, Beheira',
      price: '150,000 ج.م / سنة',
      area: '5 أفدنة',
      image: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%234d7c0f"/></svg>',
      isPremium: false,
      owner: 'م. أحمد محمود',
      features: isRtl ? ['بئر مياه خاص', 'استراحة عمال', 'تربة رملية'] : ['Private Well', 'Workers Rest', 'Sandy Soil'],
      countryCode: 'EG'
    },
    {
      id: 3,
      type: 'sale',
      titleAr: 'أرض استثمارية مميزة للبيع',
      titleEn: 'Premium Investment Land for Sale',
      locationAr: 'الواحات البحرية، الجيزة',
      locationEn: 'Bahariya Oasis, Giza',
      price: '1,200,000 ج.م',
      area: '20 فدان',
      image: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%23a16207"/></svg>',
      isPremium: true,
      owner: 'مؤسسة الواحات',
      features: isRtl ? ['طاقة شمسية', 'جاهزة للزراعة', 'أوراق تقنين'] : ['Solar Power', 'Ready to Farm', 'Legal Papers'],
      countryCode: 'EG'
    },
    {
      id: 4,
      type: 'subdivision',
      titleAr: 'تقسيم أراضي زراعية مميزة',
      titleEn: 'Premium Agricultural Land Subdivision',
      locationAr: 'طريق الفيوم',
      locationEn: 'Fayoum Road',
      price: '150,000 ج.م للفدان',
      area: 'قطع من 1 إلى 5 أفدنة',
      image: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%237c2d12"/></svg>',
      isPremium: true,
      owner: 'شركة الأفق للاستثمار',
      features: isRtl ? ['تسهيلات في السداد', 'حراسة', 'مصدر مياه'] : ['Payment Plans', 'Security', 'Water Source'],
      countryCode: 'EG'
    },
    {
      id: 5,
      type: 'sale',
      titleAr: 'أرض زراعية خصبة في حائل',
      titleEn: 'Fertile Agricultural Land in Hail',
      locationAr: 'حائل، المملكة العربية السعودية',
      locationEn: 'Hail, Saudi Arabia',
      price: '850,000 ر.س',
      area: '25,000 م٢',
      image: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%231e5631"/></svg>',
      isPremium: true,
      owner: 'شركة حائل للتطوير',
      features: isRtl ? ['مياه آبار', 'مخطط معتمد', 'كهرباء'] : ['Well Water', 'Approved Plan', 'Electricity'],
      countryCode: 'SA'
    },
    {
      id: 6,
      type: 'sale',
      titleAr: 'مزرعة عنب في كاليفورنيا',
      titleEn: 'Vineyard in Napa Valley, CA',
      locationAr: 'نابا فالي، كاليفورنيا، أمريكا',
      locationEn: 'Napa Valley, California, USA',
      price: '$2,500,000',
      area: '15 Acres',
      image: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="%234d7c0f"/></svg>',
      isPremium: true,
      owner: 'Napa Valley Realty',
      features: isRtl ? ['مناخ مثالي', 'نظام ري متطور', 'إنتاج عالي'] : ['Perfect Climate', 'Irrigation System', 'High Yield'],
      countryCode: 'US'
    }
  ];

  const filteredLands = [...realLands, ...lands].filter(land => 
    land.countryCode === currentCountry && 
    (activeFilter === 'all' || land.type === activeFilter)
  );

  return (
    <div className="space-y-3 sm:space-y-6 pb-24" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Header Banner */}
      <div className="relative overflow-hidden bg-primary-dark mt-2 rounded-2xl sm:rounded-3xl pt-6 pb-5 px-4 sm:pt-14 sm:pb-10 sm:px-6">
        {/* Land field hero photo — bundled local JPG asset (kept under the
            img-src 'self' CSP directive, no external host). Source photo is
            portrait-oriented, so `bg-position` is biased toward the lower
            two-thirds (the field + tea glass) rather than the plain sky,
            which is what `bg-center` was cropping down to on a wide/short
            banner. */}
        <div
          className="absolute inset-0 bg-cover"
          style={{ backgroundImage: `url(${landSunriseBanner})`, backgroundPosition: 'center 70%' }}
        ></div>
        {/* Lighter, bottom-anchored overlay: keeps the hero text readable
            while actually letting the farmland artwork behind it show
            through (the previous overlay was dark enough — via-primary-
            dark/60 near the top — to wash the art out almost entirely). */}
        <div className="absolute inset-0 bg-gradient-to-t from-primary-dark/90 via-primary-dark/35 to-transparent"></div>
        <div className="relative z-10 text-center space-y-4">
          <h1 className="text-2xl sm:text-2xl sm:text-3xl md:text-4xl font-black text-white">
            {isRtl ? "سوق الأراضي الزراعية" : "Agricultural Lands Market"}
          </h1>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 space-y-8">
        {/* Search and Filters */}
        <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
          <div className="relative w-full md:w-96">
            <Search className={`absolute ${isRtl ? 'right-4' : 'left-4'} top-1/2 -translate-y-1/2 text-outline w-5 h-5`} />
            <input 
              type="text" 
              placeholder={isRtl ? "ابحث عن منطقة، مساحة، أو سعر..." : "Search by location, size, or price..."}
              className={`w-full bg-[var(--color-surface-container-lowest)] border border-outline-variant rounded-full py-3.5 ${isRtl ? 'pr-12 pl-4' : 'pl-12 pr-4'} focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/50 transition-all shadow-sm`}
            />
          </div>

          <div className="flex gap-2 w-full md:w-auto overflow-x-auto hide-scroll pb-2">
            {([
              { id: 'all', label: isRtl ? 'الكل' : 'All' },
              { id: 'sale', label: isRtl ? 'للبيع' : 'For Sale' },
              { id: 'rent', label: isRtl ? 'للإيجار' : 'For Rent' },
              { id: 'subdivision', label: isRtl ? 'تقسيم أراضي' : 'Land Subdivision' }
            ] as const).map(filter => (
              <button
                key={filter.id}
                onClick={() => setActiveFilter(filter.id)}
                className={`px-3.5 py-1.5 sm:px-6 sm:py-2.5 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap transition-all flex-shrink-0 active:scale-95 ${
                  activeFilter === filter.id 
                    ? 'bg-primary-dark text-white shadow-md' 
                    : 'bg-[var(--color-surface-container-lowest)] text-on-surface-variant border border-outline-variant hover:bg-surface-container-low'
                }`}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>

        {/* Weather — relevant to irrigation/harvest timing decisions for
            land buyers/sellers browsing this page. Uses the visitor's own
            location (falls back to Cairo) since a single listing's exact
            plot isn't selected yet at this list-view stage. */}
        <WeatherWidget lang={lang} className="max-w-sm" />

        {/* Listings Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6">
          {filteredLands.map(land => (
            <div
              key={land.id}
              {...clickableProps(() => { if (land.product && onProductSelect) onProductSelect(land.product); })}
              className="bg-[var(--color-surface-container-lowest)] rounded-xl overflow-hidden border border-outline-variant/70 shadow-sm hover:shadow-xl transition-all duration-300 group cursor-pointer flex flex-col">
              {/* Image Container */}
              <div className="relative h-28 sm:h-48 overflow-hidden bg-gradient-to-br from-[#e2f2e5] via-[#cde8d3] to-[#b5dbbe] rounded-t-xl border-b border-outline-variant/70 shadow-inner">
                <OptimizedImage
                  src={land.image}
                  alt={isRtl ? land.titleAr : land.titleEn}
                  width={400}
                  height={208}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700 shadow-inner"
                />
                <div className="absolute top-4 right-4 flex flex-col gap-2">
                  <span className={`px-3 py-1 rounded-full text-xs font-semibold shadow-sm ${land.type === 'sale' ? 'bg-[var(--color-success-bg)] text-white' : land.type === 'subdivision' ? 'bg-primary text-on-primary' : 'bg-tertiary text-on-tertiary'}`}>
                    {land.type === 'sale' ? (isRtl ? 'للبيع' : 'For Sale') : land.type === 'subdivision' ? (isRtl ? 'تقسيم أراضي' : 'Land Subdivision') : (isRtl ? 'للإيجار' : 'For Rent')}
                  </span>
                </div>
                {land.isPremium && (
                  <div className="absolute top-4 left-4 bg-white/95 backdrop-blur-sm text-on-primary-container px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1 shadow-sm">
                    <Star className="w-3 h-3 fill-primary text-primary" />
                    {isRtl ? 'مميز' : 'Premium'}
                  </div>
                )}
                {land.product && toggleFavorite && (() => {
                  const product = land.product;
                  return (
                  <button
                    onClick={e => { e.stopPropagation(); toggleFavorite(product.id); }}
                    className={`absolute bottom-3 ${isRtl ? 'left-3' : 'right-3'} w-9 h-9 rounded-full flex items-center justify-center backdrop-blur-sm transition-all shadow-sm ${
                      product.isFavorite ? 'bg-[var(--color-sponsored-bg)] text-white' : 'bg-white/90 text-[var(--color-on-surface-variant)] hover:text-[var(--color-sponsored-light)]'
                    }`}
                    title={isRtl ? 'إعجاب' : 'Like'}
                  >
                    <Heart className={`w-4 h-4 ${product.isFavorite ? 'fill-current' : ''}`} />
                  </button>
                  );
                })()}
                <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/75 to-transparent p-2.5 sm:p-4">
                  <h3 className="text-white font-bold text-sm sm:text-lg line-clamp-1">{isRtl ? land.titleAr : land.titleEn}</h3>
                  <div className="flex items-center gap-1.5 text-outline-variant mt-1">
                    <MapPin className="w-3.5 h-3.5" />
                    <span className="text-xs font-medium">{isRtl ? land.locationAr : land.locationEn}</span>
                  </div>
                </div>
              </div>

              {/* Content Details */}
              <div className="p-3 sm:p-5 flex-1 flex flex-col">
                <div className="flex items-center justify-between gap-2 mb-2.5 pb-2.5 sm:mb-4 sm:pb-4 border-b border-outline-variant/50">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-full bg-primary-container shrink-0 flex items-center justify-center text-primary">
                      <DollarSign className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </div>
                    <div>
                      <p className="text-3xs text-outline font-medium uppercase">{isRtl ? 'السعر المطلوب' : 'Asking Price'}</p>
                      <p className="text-primary-dark font-bold text-sm sm:text-lg whitespace-nowrap">{land.price}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-right">
                    <div>
                      <p className="text-3xs text-outline font-medium uppercase">{isRtl ? 'المساحة' : 'Area'}</p>
                      <p className="text-on-surface font-bold text-sm sm:text-lg whitespace-nowrap">{land.area}</p>
                    </div>
                    <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-full bg-surface-container-low shrink-0 flex items-center justify-center text-on-surface-variant">
                      <Maximize className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1 sm:gap-1.5 mb-2.5 sm:mb-5">
                  {land.features.map((feature, idx) => (
                    <span key={idx} className="bg-surface-container-low text-on-surface-variant border border-outline-variant/50 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md sm:rounded-lg text-3xs sm:text-xs font-semibold flex items-center gap-1">
                      <CheckCircle className="w-3 h-3 text-primary" />
                      {feature}
                    </span>
                  ))}
                </div>

                <div className="mt-auto flex items-center justify-between gap-2 sm:gap-4">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-surface-container overflow-hidden shrink-0">
                      <div className="w-full h-full bg-surface-container-high flex items-center justify-center">
                        <span className="text-xs font-medium text-outline">{land.owner.charAt(0)}</span>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-on-surface-variant">{land.owner}</span>
                  </div>
                  {land.phone ? (
                    <a
                      href={`tel:${land.phone}`}
                      onClick={(e) => e.stopPropagation()}
                      aria-label="تواصل مع صاحب الأرض"
                      className="bg-primary hover:bg-primary-dark text-white px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1.5 shrink-0"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      {isRtl ? 'تواصل' : 'Contact'}
                    </a>
                  ) : (
                    <button aria-label="تواصل مع صاحب الأرض" className="bg-primary hover:bg-primary-dark text-white px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1.5 shrink-0">
                      <Phone className="w-3.5 h-3.5" />
                      {isRtl ? 'تواصل' : 'Contact'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
