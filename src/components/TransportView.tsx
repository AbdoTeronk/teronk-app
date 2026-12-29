import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Truck, Search, Phone, Star, MapPin, ShieldCheck, ThermometerSnowflake, Ruler, Container } from 'lucide-react';
import type { TransportProvider, Product } from '../types';

interface TransportViewProps {
  lang: 'ar' | 'en';
  providers: TransportProvider[];
  products?: Product[];
  onAddVehicleClick: () => void;
  /** BUG FIX: previously missing — user-posted transport products had no
      way to navigate to their own details page (see productProviders
      mapping below for the matching image-loss fix). Mirrors
      LandsView/ServicesView's onProductSelect. */
  onProductSelect?: (product: Product) => void;
}

// Keep these in sync with the "transport" subtypes in AddProductView (add-product additions)
const VEHICLE_TYPES: Record<string, { ar: string; en: string }> = {
  dabbaba: { ar: 'دبابة', en: 'Heavy Truck' },
  shafr: { ar: 'شفر', en: 'Chevrolet' },
  barrad: { ar: 'براد', en: 'Refrigerated' },
  hawiya: { ar: 'حوية', en: 'Container' },
};

function TransportView({ lang, providers, products = [], onAddVehicleClick, onProductSelect }: TransportViewProps) {
  const isRtl = lang === 'ar';
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedType, setSelectedType] = useState<string>('all');

  // Real vehicle listings posted by users under the "transport" category
  // go straight to their matching slot here (دبابة / شفر / براد / حوية),
  // same as they're defined in the Add Listing screen.
  //
  // BUG FIX: this mapping used to build a plain TransportProvider-shaped
  // object with no `image` and no reference back to the source `Product`
  // — so a user-posted vehicle always rendered the generic <Truck> icon
  // instead of its uploaded photo, and had nowhere to send a click (no
  // `onSelect`), unlike every other category (Lands/Services/Market),
  // which keep `image`/`product` and wire onProductSelect. Now carries
  // both, same as LandsView's `realLands` mapping.
  const productProviders: TransportProvider[] = useMemo(() => products
    .filter(p => p.category === 'transport' && p.listingType && VEHICLE_TYPES[p.listingType])
    .map(p => ({
      id: p.id,
      companyName: p.farmerName,
      companyNameEn: p.farmerName,
      type: p.listingType as TransportProvider['type'],
      capacity: `${p.quantityAvailable || ''} ${p.quantityUnit || ''}`.trim() || '-',
      capacityEn: `${p.quantityAvailable || ''} ${p.quantityUnitEn || ''}`.trim() || '-',
      coverage: p.location,
      coverageEn: p.locationEn,
      rating: typeof p.rating === 'number' ? p.rating : 0,
      reviewsCount: typeof p.reviewsCount === 'number' ? p.reviewsCount : 0,
      pricing: p.price ? `${p.price} ${p.unit}` : (isRtl ? 'تواصل للسعر' : 'Contact for price'),
      pricingEn: p.price ? `${p.price} ${p.unitEn}` : 'Contact for price',
      phone: p.phone || '',
      countryCode: p.countryCode,
      image: p.images?.[0],
      product: p,
    })), [products, isRtl]);

  const allProviders = useMemo(() => [...productProviders, ...providers], [productProviders, providers]);
  
  // Quote states mapped by provider ID
  const [quoteState, setQuoteState] = useState<Record<string, 'idle' | 'loading' | 'success'>>({});

  // V48 PERF: Track setTimeout IDs for cleanup on unmount
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.length = 0;
    };
  }, []);

  const handleGetQuote = useCallback((providerId: string) => {
    // Micro-interaction simulating API request
    setQuoteState(prev => ({ ...prev, [providerId]: 'loading' }));

    const t1 = setTimeout(() => {
      setQuoteState(prev => ({ ...prev, [providerId]: 'success' }));

      // Reset after 2 seconds
      const t2 = setTimeout(() => {
        setQuoteState(prev => ({ ...prev, [providerId]: 'idle' }));
      }, 2000);
      timersRef.current.push(t2);
    }, 1200);
    timersRef.current.push(t1);
  }, []);

  const filteredProviders = allProviders.filter(p => {
    // Filter by type
    if (selectedType !== 'all' && p.type !== selectedType) return false;

    // Filter by search query
    if (searchQuery.trim() !== '') {
      const q = searchQuery.toLowerCase();
      return (
        p.companyName.toLowerCase().includes(q) ||
        p.companyNameEn.toLowerCase().includes(q) ||
        p.coverage.toLowerCase().includes(q) ||
        p.coverageEn.toLowerCase().includes(q)
      );
    }

    return true;
  });

  return (
    <div className="space-y-8 pb-12">
      {/* Title & Description */}
      <div>
        <h2 className="font-sans font-extrabold text-2xl text-primary mb-1">
          {isRtl ? "خدمات النقل واللوجستيات" : "Transport & Logistics Hub"}
        </h2>
        <p className="text-sm text-on-surface-variant">
          {isRtl 
            ? "شاحنات وسيارات مجهزة لنقل المحاصيل بأمان ونقاوة عالية." 
            : "Refrigerated and general duty trucks to move your harvests with absolute safety."
          }
        </p>
      </div>

      {/* Search & Quick Filters */}
      <section className="space-y-4">
        <div className="flex gap-2">
          <div className="relative flex-grow">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-12 bg-surface-container-low border border-outline-variant rounded-xl ps-12 pe-4 text-on-surface placeholder:text-outline focus:border-primary focus:ring-1 focus:ring-primary text-sm text-start"
              placeholder={isRtl ? "البحث عن مسار أو شاحنة..." : "Search routes or vehicle types..."}
              dir="rtl"
            />
            <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-on-surface-variant" />
          </div>
        </div>

        {/* Filter pills */}
        <div className="flex gap-2 overflow-x-auto hide-scroll pb-1">
          <button
            onClick={() => setSelectedType('all')}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
              selectedType === 'all' 
                ? 'bg-primary-container text-on-primary-container' 
                : 'bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest'
            }`}
          >
            <Truck className="w-3.5 h-3.5" />
            {isRtl ? "كل الشاحنات" : "All Trucks"}
          </button>
          <button
            onClick={() => setSelectedType('dabbaba')}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
              selectedType === 'dabbaba' 
                ? 'bg-primary-container text-on-primary-container' 
                : 'bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest'
            }`}
          >
            <Truck className="w-3.5 h-3.5" />
            {isRtl ? "دبابة" : "Heavy Truck"}
          </button>
          <button
            onClick={() => setSelectedType('shafr')}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
              selectedType === 'shafr' 
                ? 'bg-primary-container text-on-primary-container' 
                : 'bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest'
            }`}
          >
            <Ruler className="w-3.5 h-3.5" />
            {isRtl ? "شفر" : "Chevrolet"}
          </button>
          <button
            onClick={() => setSelectedType('barrad')}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
              selectedType === 'barrad' 
                ? 'bg-primary-container text-on-primary-container' 
                : 'bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest'
            }`}
          >
            <ThermometerSnowflake className="w-3.5 h-3.5" />
            {isRtl ? "براد" : "Refrigerated"}
          </button>
          <button
            onClick={() => setSelectedType('hawiya')}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
              selectedType === 'hawiya' 
                ? 'bg-primary-container text-on-primary-container' 
                : 'bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest'
            }`}
          >
            <Container className="w-3.5 h-3.5" />
            {isRtl ? "حوية" : "Container"}
          </button>
        </div>
      </section>

      {/* Become a Provider CTA */}
      <section className="relative overflow-hidden bg-gradient-to-br from-primary via-primary to-primary-dark text-white rounded-2xl p-3.5 sm:p-6 shadow-md flex items-center justify-between gap-3">
        <div className="z-10 relative space-y-1 sm:space-y-2 flex-1 min-w-0">
          <h2 className="font-sans font-bold text-lg md:text-xl">
            {isRtl ? "اربح مع تيرونك" : "Earn with Teronk"}
          </h2>
          <p className="text-3xs sm:text-xs md:text-sm text-white/90 line-clamp-1 sm:line-clamp-none sm:max-w-[260px]">
            {isRtl 
              ? "سجل أسطولك أو شاحنتك وابدأ في نقل المحاصيل الزراعية اليوم."
              : "Register your fleet and start moving premium harvests today."
            }
          </p>
          <button 
            onClick={onAddVehicleClick}
            className="mt-1.5 sm:mt-2 px-4 py-1.5 sm:px-5 sm:py-2 bg-secondary-container hover:bg-secondary-container/90 text-on-secondary-container rounded-full text-xs font-semibold transition-all hover:scale-105 active:scale-95 duration-150 cursor-pointer"
          >
            {isRtl ? "أضف مركبتك الآن" : "Add Your Vehicle"}
          </button>
        </div>
        
        {/* Background icon */}
        <div className="absolute -left-4 -bottom-4 opacity-15 transform rotate-12 pointer-events-none">
          <Truck className="w-40 h-40 text-white" />
        </div>
      </section>

      {/* Listings Section */}
      <section className="space-y-4">
        <div className="flex justify-between items-end">
          <h3 className="font-sans font-bold text-lg text-primary">
            {isRtl ? "الناقلون المتاحون" : "Available Logistics"}
          </h3>
          <span className="text-xs text-outline font-medium">
            {filteredProviders.length} {isRtl ? "مقدم خدمة متوفر" : "Providers found"}
          </span>
        </div>

        <div className="space-y-4">
          {filteredProviders.length === 0 && (
            <div className="text-center py-10 px-4 bg-surface rounded-2xl border border-outline-variant/50 shadow-xs space-y-2.5">
              <div className="text-4xl">🚚</div>
              <p className="font-bold text-sm text-on-surface">
                {isRtl ? 'لسه مفيش ناقلين في القسم ده' : 'No carriers in this category yet'}
              </p>
              <p className="text-xs text-on-surface-variant max-w-xs mx-auto">
                {isRtl ? 'كن أول ناقل يضيف مركبته ويستقبل طلبات نقل المحاصيل.' : 'Be the first carrier to list your vehicle and receive requests.'}
              </p>
              <button
                type="button"
                onClick={onAddVehicleClick}
                className="mt-1 inline-flex items-center gap-1.5 px-5 py-2 bg-primary text-on-primary rounded-full text-xs font-semibold active:scale-95 transition-transform"
              >
                {isRtl ? 'أضف مركبتك الآن' : 'Add Your Vehicle'}
              </button>
            </div>
          )}
          {filteredProviders.map((prov) => {
            const currentQuote = quoteState[prov.id] || 'idle';
            return (
              <div
                key={prov.id}
                onClick={() => { if (prov.product && onProductSelect) onProductSelect(prov.product); }}
                role={prov.product ? 'button' : undefined}
                tabIndex={prov.product ? 0 : undefined}
                onKeyDown={(e) => {
                  if (!prov.product || !onProductSelect) return;
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onProductSelect(prov.product); }
                }}
                className={`bg-[var(--color-surface-container-lowest)] rounded-xl shadow-sm border border-outline-variant/30 overflow-hidden flex flex-col hover:shadow-md transition-shadow ${prov.product ? 'cursor-pointer' : ''}`}
              >
                {/* Header Info */}
                <div className="p-4 flex gap-4">
                  {/* Left Icon Panel — shows the vehicle's real photo for
                      user-posted listings (prov.image), falls back to the
                      generic truck icon for curated/sample providers that
                      have none. */}
                  <div className="w-16 h-16 md:w-20 md:h-20 rounded-lg bg-surface-container flex-shrink-0 flex items-center justify-center text-primary relative overflow-hidden">
                    {prov.image ? (
                      <img src={prov.image} alt={isRtl ? prov.companyName : prov.companyNameEn} className="w-full h-full object-cover" loading="lazy" />
                    ) : (
                      <Truck className="w-8 h-8 md:w-10 md:h-10 text-primary-container" />
                    )}
                    {prov.isTopRated && (
                      <span className="absolute top-1 start-1 bg-tertiary text-white px-1.5 py-0.5 rounded-full text-3xs font-semibold shadow-xs">
                        {isRtl ? "ممتاز" : "Top Rated"}
                      </span>
                    )}
                    {prov.isEco && (
                      <span className="absolute -bottom-1 -right-1 bg-secondary-container text-on-secondary-container px-1.5 py-0.5 rounded text-3xs font-medium flex items-center gap-0.5">
                        <span className="w-1.5 h-1.5 bg-primary rounded-full inline-block" />
                        ECO
                      </span>
                    )}
                  </div>

                  {/* Text Details */}
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-start gap-2">
                      <h4 className="font-sans font-semibold text-[13px] sm:text-base text-primary leading-snug line-clamp-2 sm:truncate">
                        {isRtl ? prov.companyName : prov.companyNameEn}
                      </h4>
                      <div className="flex items-center text-tertiary font-medium text-xs gap-0.5">
                        {prov.reviewsCount > 0 && prov.rating > 0 ? (<>
                          <Star className="w-3.5 h-3.5 fill-tertiary-fixed-dim" />
                          <span>{prov.rating.toFixed(1)}</span>
                          <span className="text-3xs text-outline font-normal">({prov.reviewsCount})</span>
                        </>) : <span className="text-on-surface-variant">{isRtl ? 'لا توجد تقييمات' : 'No ratings yet'}</span>}
                      </div>
                    </div>

                    {/* Quick Specs */}
                    <div className="flex flex-wrap gap-2 mt-2">
                      <span className="bg-surface-container px-2 py-1 rounded text-3xs text-on-surface-variant font-semibold flex items-center gap-1">
                        <ThermometerSnowflake className="w-3 h-3 text-outline" />
                        {isRtl ? VEHICLE_TYPES[prov.type]?.ar : VEHICLE_TYPES[prov.type]?.en}
                      </span>
                      <span className="bg-surface-container px-2 py-1 rounded text-3xs text-on-surface-variant font-semibold flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3 text-outline" />
                        {isRtl ? `حمولة ${prov.capacity}` : `${prov.capacityEn} Capacity`}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Footer Controls & Scope */}
                <div className="px-4 pb-4 border-t border-outline-variant/10 pt-3 bg-surface-container-lowest">
                  <div className="flex items-center gap-2 text-xs text-on-surface-variant mb-4">
                    <MapPin className="w-4 h-4 text-primary flex-shrink-0" />
                    <span className="truncate">
                      {isRtl ? `المسارات: ${prov.coverage}` : `Covers: ${prov.coverageEn}`}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <p className={`text-3xs text-outline uppercase font-medium ${isRtl ? 'tracking-normal' : 'tracking-wider'}`}>
                        {isRtl ? "التسعير التقديري" : "Estimated Rate"}
                      </p>
                      <p className="text-sm font-medium text-primary">
                        {isRtl ? prov.pricing : prov.pricingEn}
                      </p>
                    </div>

                    <div className="flex gap-2">
                      <a
                        href={`tel:${prov.phone}`}
                        onClick={(e) => e.stopPropagation()}
                        className="w-10 h-10 border border-secondary text-secondary rounded-full flex items-center justify-center hover:bg-secondary/10 transition-colors active:scale-95"
                        title={isRtl ? "اتصال" : "Call"}
                        aria-label={isRtl ? "اتصال" : "Call"}
                      >
                        <Phone className="w-4 h-4" />
                      </a>
                      
                      <button
                        onClick={(e) => { e.stopPropagation(); handleGetQuote(prov.id); }}
                        disabled={currentQuote !== 'idle'}
                        className={`px-5 py-2 rounded-full text-xs font-medium shadow-sm transition-all active:scale-95 text-white ${
                          currentQuote === 'loading'
                            ? 'bg-outline-variant cursor-not-allowed text-on-surface-variant'
                            : currentQuote === 'success'
                            ? 'bg-secondary-strong text-white'
                            : 'bg-primary hover:bg-primary-container'
                        }`}
                      >
                        {currentQuote === 'idle' && (isRtl ? "اطلب تسعيرة" : "Get Quote")}
                        {currentQuote === 'loading' && (isRtl ? "جاري الإرسال..." : "Requesting...")}
                        {currentQuote === 'success' && (isRtl ? "تم إرسال الطلب!" : "Quote Sent!")}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

// V48 PERF: Wrap in React.memo
const TransportViewMemo = React.memo(TransportView);
export default TransportViewMemo;
