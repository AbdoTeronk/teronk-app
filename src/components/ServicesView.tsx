import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Search, Phone, Star, MapPin, BadgeCheck, Compass, Warehouse, Check, Heart, MessageCircle } from 'lucide-react';
import type { ServiceProvider, Product } from '../types';
import OptimizedImage from './OptimizedImage';
import { clickableProps } from '../lib/a11y';
import { isPromotionActive } from '../lib/promotion-tiers';

interface ServicesViewProps {
  lang: 'ar' | 'en';
  services: ServiceProvider[];
  products?: Product[];
  onAddServiceClick: () => void;
  onProductSelect?: (product: Product) => void;
  toggleFavorite?: (id: string) => void;
}

function ServicesView({ lang, services, products = [], onAddServiceClick, onProductSelect, toggleFavorite }: ServicesViewProps) {
  const isRtl = lang === 'ar';
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSector, setSelectedSector] = useState<string>('all');
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [contactedId, setContactedId] = useState<string | null>(null);

  // Every service posted through Add Listing (category: services) is routed
  // straight to its own sector tab via listingType (packaging / cold_storage / factory / export).
  // Keeps a `product` reference (like LandsView does) so the card can open
  // the full product page — with its like / comment / share — same as the market.
  type ServiceListItem = ServiceProvider & { product?: Product };

  const productServices = useMemo<ServiceListItem[]>(() => products
    .filter(p => p.category === 'services' && ['packaging', 'cold_storage', 'factory', 'export', 'equipment_rental', 'wanted_request', 'agronomist', 'harvest_labor', 'agri_inputs'].includes(p.listingType || ''))
    .map((p): ServiceListItem => ({
      id: p.id,
      name: p.title,
      nameEn: p.titleEn,
      sector: p.listingType as ServiceProvider['sector'],
      description: p.description,
      descriptionEn: p.descriptionEn,
      location: p.location,
      locationEn: p.locationEn,
      rating: typeof p.rating === 'number' ? p.rating : 0,
      imageUrl: p.images?.[0] || '',
      phone: p.phone || '',
      countryCode: p.countryCode,
      isPremium: isPromotionActive(p),
      tags: [],
      tagsEn: [],
      product: p,
    })), [products]);

  const allServices = useMemo<ServiceListItem[]>(() => [...productServices, ...services], [productServices, services]);

  const sectors = [
    { id: 'all', label: 'الكل', labelEn: 'All', icon: '🌐' },
    { id: 'packaging', label: 'فرز وتغليف', labelEn: 'Packaging & Sorting', icon: '📦' },
    { id: 'cold_storage', label: 'ثلاجات تبريد', labelEn: 'Cold Storage', icon: '❄️' },
    { id: 'factory', label: 'تصنيع غذائي', labelEn: 'Food Factories', icon: '🏭' },
    { id: 'export', label: 'مراكز تصدير', labelEn: 'Export Hubs', icon: '🚢' },
    { id: 'equipment_rental', label: 'تأجير معدات', labelEn: 'Equipment Rental', icon: '🚜' },
    { id: 'wanted_request', label: 'مطلوب للشراء', labelEn: 'Wanted to Buy', icon: '📝' },
    { id: 'agronomist', label: 'مهندس زراعي', labelEn: 'Agronomist', icon: '👨‍🌾' },
    { id: 'harvest_labor', label: 'عمالة وحصاد', labelEn: 'Harvest Labor', icon: '👷' },
    { id: 'agri_inputs', label: 'تقاوي ومستلزمات', labelEn: 'Seeds & Inputs', icon: '🌱' },
  ];

  // V48 PERF: Track timer for cleanup on unmount
  const contactedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => { if (contactedTimerRef.current) clearTimeout(contactedTimerRef.current); };
  }, []);

  const handleCommunicate = useCallback((id: string) => {
    setContactedId(id);
    if (contactedTimerRef.current) clearTimeout(contactedTimerRef.current);
    contactedTimerRef.current = setTimeout(() => {
      setContactedId(null);
    }, 2000);
  }, []);

  const sectorCounts = useMemo(() => {
    const counts: Record<string, number> = { all: allServices.length };
    for (const item of allServices) counts[item.sector] = (counts[item.sector] ?? 0) + 1;
    return counts;
  }, [allServices]);

  const availableLocations = useMemo(() => {
    const set = new Set<string>();
    for (const item of allServices) {
      const loc = (isRtl ? item.location : item.locationEn).trim();
      if (loc) set.add(loc);
    }
    return [...set].slice(0, 12);
  }, [allServices, isRtl]);

  const filteredServices = allServices.filter(s => {
    if (selectedSector !== 'all' && s.sector !== selectedSector) return false;
    if (locationFilter !== 'all' && (isRtl ? s.location : s.locationEn).trim() !== locationFilter) return false;

    // Search query
    if (searchQuery.trim() !== '') {
      const q = searchQuery.toLowerCase();
      return (
        s.name.toLowerCase().includes(q) ||
        s.nameEn.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.descriptionEn.toLowerCase().includes(q)
      );
    }

    return true;
  });

  return (
    <div className="space-y-8 pb-12">
      {/* Welcome & Sector Filter Section */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="font-sans font-extrabold text-lg sm:text-2xl text-primary mb-0.5 sm:mb-1">
            {isRtl ? "مركز الخدمات والشركات الزراعية" : "Agricultural Services Hub"}
          </h2>
          <p className="text-[11px] sm:text-sm text-on-surface-variant line-clamp-1 sm:line-clamp-none">
            {isRtl 
              ? "كل ما يحتاجه المزارع والتاجر: تغليف، تبريد، تصدير، تأجير معدات، مطلوب للشراء، مهندسين زراعيين، عمالة حصاد، ومستلزمات." 
              : "Connect with the largest packing houses, export cold chains, and agronomic hubs."
            }
          </p>
        </div>
      </div>

      {/* Search Input */}
      <section className="relative">
        <div className="relative">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-12 bg-surface-container-low border border-outline-variant rounded-xl ps-12 pe-4 text-on-surface placeholder:text-outline focus:border-primary focus:ring-1 focus:ring-primary text-sm text-start"
            placeholder={isRtl ? "ابحث عن شركات أو خدمات معينة..." : "Search service providers..."}
            dir="rtl"
          />
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-on-surface-variant" />
        </div>
      </section>

      {/* Sector Category Grid */}
      <section className="space-y-3">
        <h3 className="font-sans font-bold text-base text-primary">
          {isRtl ? "قطاعات الخدمات" : "Service Sectors"}
        </h3>
        <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5 sm:gap-3">
          {sectors.map(sector => (
            <button
              key={sector.id}
              onClick={() => setSelectedSector(sector.id)}
              className={`p-1.5 sm:p-3 rounded-xl flex flex-col items-center justify-center gap-0.5 sm:gap-1.5 border text-center transition-all active:scale-95 duration-100 cursor-pointer ${
                selectedSector === sector.id
                  ? 'bg-primary-container text-on-primary-container border-primary ring-2 ring-primary-container/20'
                  : 'bg-[var(--color-surface-container-lowest)] border-outline-variant/30 text-on-surface hover:border-primary/50'
              }`}
            >
              <div className="w-6 h-6 sm:w-9 sm:h-9 rounded-full bg-surface-container-low flex items-center justify-center text-sm sm:text-lg">
                <span>{sector.icon}</span>
              </div>
              <span className="text-[9.5px] sm:text-xs font-semibold leading-tight line-clamp-1">
                {isRtl ? sector.label : sector.labelEn}
              </span>
              <span className="text-[9px] sm:text-3xs font-bold px-1.5 rounded-full bg-surface-container text-on-surface-variant leading-tight">
                {sectorCounts[sector.id] ?? 0}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Provider Listings */}
      <section className="space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <h3 className="font-sans font-bold text-lg text-primary">
            {isRtl ? "مقدمو الخدمات والطلبات" : "Service Providers & Requests"}
          </h3>
          {availableLocations.length >= 2 && (
            <div className="flex items-center gap-1.5 overflow-x-auto hide-scroll">
              <button
                type="button"
                onClick={() => setLocationFilter('all')}
                className={`px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold border whitespace-nowrap transition-colors active:scale-95 ${locationFilter === 'all' ? 'bg-secondary/20 text-secondary border-secondary/40' : 'bg-surface text-on-surface-variant border-outline-variant'}`}
              >
                {isRtl ? 'كل المحافظات' : 'All Locations'}
              </button>
              {availableLocations.map(loc => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => setLocationFilter(locationFilter === loc ? 'all' : loc)}
                  className={`px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold border whitespace-nowrap transition-colors active:scale-95 ${locationFilter === loc ? 'bg-secondary/20 text-secondary border-secondary/40' : 'bg-surface text-on-surface-variant border-outline-variant'}`}
                >
                  {loc}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-3 sm:space-y-5">
          {filteredServices.map(service => (
            <div
              key={service.id}
              {...clickableProps(() => { if (service.product && onProductSelect) onProductSelect(service.product); })}
              className={`flex flex-col md:flex-row bg-[var(--color-surface-container-lowest)] rounded-2xl overflow-hidden shadow-xs hover:shadow-lg transition-all duration-300 border border-outline-variant/60 group ${service.product ? 'cursor-pointer' : ''}`}
            >
              {/* Cover Image Container - محسّن */}
              <div className="w-full md:w-72 h-32 sm:h-44 md:h-auto relative bg-gradient-to-br from-primary-container via-surface-container-low to-tertiary-container overflow-hidden border-b md:border-b-0 md:border-l border-outline-variant/70 shadow-inner">
                {service.imageUrl ? (
                  <>
                    {/* V-fix: many provider photos here are square product/stock
                        shots (not full-bleed farm photos like the Market/Lands
                        cards), so a plain object-cover made them look like a
                        flat sticker pasted over the container background —
                        hard edges with no falloff. A blurred, scaled copy of
                        the same photo sits behind it to fill the frame with
                        matching color/texture, and a soft inset shadow blends
                        the real photo's edges into that backdrop instead of
                        cutting off sharply — same visual language the Market
                        and Lands cards already use (gradient container +
                        inner shadow), just carried through to the photo edge
                        itself. */}
                    <div
                      className="absolute inset-0 bg-cover bg-center scale-110 blur-xl opacity-70"
                      style={{ backgroundImage: `url(${service.imageUrl})` }}
                      aria-hidden="true"
                    />
                    <OptimizedImage
                      src={service.imageUrl}
                      alt={isRtl ? service.name : service.nameEn}
                      width={400}
                      height={300}
                      className="relative w-full h-full object-cover group-hover:scale-105 transition-transform duration-700 ease-out"
                    />
                    <div className="absolute inset-0 shadow-[inset_0_0_28px_10px_rgba(0,0,0,0.12)] pointer-events-none" />
                    {/* Overlay effect عند Hover */}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/20 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
                  </>
                ) : (
                  /* Placeholder محسّن عند عدم وجود صورة */
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-primary-container/30 via-surface-container-low/50 to-tertiary-container/30">
                    <span className="text-6xl drop-shadow-md" role="img" aria-label="service">
                      {sectors.find(sec => sec.id === service.sector)?.icon || '🏢'}
                    </span>
                    <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-primary-container/50 text-on-primary-container">
                      {isRtl 
                        ? (service.sector === 'packaging' ? 'فرز وتغليف' : service.sector === 'cold_storage' ? 'ثلاجات تبريد' : service.sector === 'factory' ? 'تصنيع غذائي' : service.sector === 'export' ? 'مراكز تصدير' : 'خدمة')
                        : (service.sector || 'Service')
                      }
                    </span>
                  </div>
                )}
                {service.isPremium && (
                  <div className="absolute top-3 left-3 bg-white/95 backdrop-blur px-3 py-1 rounded-full flex items-center gap-1 shadow-sm border border-outline-variant/20">
                    <span className="w-1.5 h-1.5 rounded-full bg-tertiary-container animate-pulse" />
                    <span className={`text-3xs font-semibold text-primary uppercase ${isRtl ? 'tracking-normal' : 'tracking-wider'}`}>
                      {isRtl ? "شريك معتمد" : "Premium"}
                    </span>
                  </div>
                )}
                {service.product && toggleFavorite && (() => {
                  const product = service.product;
                  return (
                  <button
                    onClick={e => { e.stopPropagation(); toggleFavorite(product.id); }}
                    className={`absolute top-3 ${isRtl ? 'left-3' : 'right-3'} w-9 h-9 rounded-full flex items-center justify-center backdrop-blur-sm transition-all shadow-sm ${
                      product.isFavorite ? 'bg-[var(--color-sponsored-bg)] text-white' : 'bg-white/90 text-[var(--color-on-surface-variant)] hover:text-[var(--color-sponsored-light)]'
                    }`}
                    title={isRtl ? 'إعجاب' : 'Like'}
                  >
                    <Heart className={`w-4 h-4 ${product.isFavorite ? 'fill-current' : ''}`} />
                  </button>
                  );
                })()}
              </div>

              {/* Service details */}
              <div className="p-3.5 sm:p-3 sm:p-5 flex-1 flex flex-col justify-between">
                <div>
                  <div className="flex justify-between items-start mb-2">
                    <div>
                      <div className="flex items-center gap-1.5 mb-1">
                        <h4 className="font-sans font-bold text-base md:text-lg text-primary">
                          {isRtl ? service.name : service.nameEn}
                        </h4>
                        <BadgeCheck className="w-4 h-4 text-primary fill-primary-container" />
                      </div>
                      <div className="flex items-center gap-1 text-xs text-on-surface-variant">
                        <MapPin className="w-3.5 h-3.5 text-outline" />
                        <span>{isRtl ? service.location : service.locationEn}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {service.product && (
                        <div className="flex items-center gap-1 text-xs text-on-surface-variant">
                          <MessageCircle className="w-3.5 h-3.5" />
                          {/* V22 Phase 2: use the server-maintained
                              `commentCount` counter (V21-BACKEND Phase 2)
                              instead of the legacy `product.comments`
                              embedded array, which is no longer written. */}
                          <span>{(service.product as Product & { commentCount?: number }).commentCount ?? 0}</span>
                        </div>
                      )}
                      <div className="flex items-center gap-1 font-medium text-xs text-tertiary">
                        {service.rating > 0 ? (<>
                          <Star className="w-3.5 h-3.5 fill-tertiary-fixed-dim" />
                          <span>{service.rating.toFixed(1)}</span>
                        </>) : <span className="text-on-surface-variant">{isRtl ? 'لا توجد تقييمات' : 'No ratings yet'}</span>}
                      </div>
                    </div>
                  </div>

                  <p className="text-xs md:text-sm text-on-surface-variant leading-snug sm:leading-relaxed mb-2 sm:mb-4 line-clamp-1 sm:line-clamp-2">
                    {isRtl ? service.description : service.descriptionEn}
                  </p>

                  {/* Specs labels */}
                  {service.specs && service.specs.length > 0 && (
                    <div className="grid grid-cols-2 gap-1.5 sm:gap-2 mb-2 sm:mb-4">
                      {service.specs.map((spec, sidx) => (
                        <div key={sidx} className="px-2 py-1.5 sm:p-2 rounded-lg bg-surface-container-low text-3xs md:text-xs">
                          <span className="text-outline block mb-0.5">
                            {isRtl ? spec.label : spec.labelEn}
                          </span>
                          <span className="font-bold text-primary block">
                            {isRtl ? spec.value : spec.valueEn}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Tag pills */}
                  <div className="flex flex-wrap gap-1 sm:gap-1.5 mb-2.5 sm:mb-5">
                    {(isRtl ? service.tags : service.tagsEn).map((tag, tidx) => (
                      <span key={tidx} className="px-2 py-0.5 sm:px-2.5 sm:py-1 bg-surface-container border border-outline-variant/35 rounded-md sm:rounded-lg text-3xs font-semibold text-on-surface-variant">
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex gap-3">
                  <button
                    onClick={e => { e.stopPropagation(); handleCommunicate(service.id); }}
                    className="flex-1 h-9 sm:h-11 bg-primary hover:bg-primary-container text-white rounded-xl text-xs font-medium flex items-center justify-center gap-2 active:scale-95 transition-all duration-100 cursor-pointer"
                  >
                    {contactedId === service.id ? (
                      <>
                        <Check className="w-4 h-4 text-white" />
                        {isRtl ? "تم بدء المحادثة" : "Message Initiated"}
                      </>
                    ) : (
                      <>
                        <Compass className="w-4 h-4 text-white" />
                        {isRtl ? "تواصل مع الشركة" : "Communicate"}
                      </>
                    )}
                  </button>
                  <a
                    href={`tel:${service.phone}`}
                    onClick={e => e.stopPropagation()}
                    className="w-9 h-9 sm:w-11 sm:h-11 border border-outline hover:bg-surface-container-low text-outline rounded-xl flex items-center justify-center active:scale-95 transition-all duration-100"
                    title={isRtl ? "اتصال" : "Call"}
                  >
                    <Phone className="w-4 h-4 text-primary" />
                  </a>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Advertising Promoted Banner */}
      <section className="bg-secondary-container/20 border border-secondary-container/60 rounded-2xl p-4 sm:p-6 relative overflow-hidden">
        <div className="relative z-10 max-w-sm space-y-4">
          <h3 className="font-sans font-bold text-base md:text-lg text-on-secondary-container">
            {isRtl ? "وسّع نطاق أعمالك اليوم!" : "Expand Your Professional Reach"}
          </h3>
          <p className="text-xs md:text-sm text-on-secondary-container opacity-90 leading-relaxed">
            {isRtl 
              ? "سجل محطتك للتغليف، ثلاجتك المبردة أو مكتب التصدير لتصل إلى آلاف المزارعين والمنتجين المحتاجين لخدماتك."
              : "List your processing facility, advisory hub, or cold chain logistic enterprise to connect directly with thousands of verified growers."
            }
          </p>
          <button 
            onClick={onAddServiceClick}
            className="bg-primary text-white hover:brightness-110 px-5 py-2.5 rounded-full text-xs font-medium transition-transform active:scale-95 cursor-pointer"
          >
            {isRtl ? "سجل شركتك الآن" : "List Your Enterprise"}
          </button>
        </div>

        {/* Absolute logo overlay */}
        <div className="absolute -left-8 -bottom-8 opacity-10 pointer-events-none">
          <Warehouse className="w-40 h-40 text-on-secondary-container" />
        </div>
      </section>
    </div>
  );
}

// V48 PERF: Wrap in React.memo
const ServicesViewMemo = React.memo(ServicesView);
export default ServicesViewMemo;
