import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Crown } from 'lucide-react';
import type { Product } from '../types';
import { formatPrice } from '../lib/format';

interface Props {
  isRtl: boolean;
  products: Product[]; // already filtered to isFeatured + promotedPackage==='vip', capped
  onSelect: (product: Product) => void;
}

const ROTATE_MS = 5000;

// V60 — this used to be a static "buy our VIP package" ad with no
// connection to any real product. Per AD_PACKAGES, the vip tier
// specifically promises "بانر ترويجي كبير داخل التطبيق" (a large
// promotional banner) for the LISTING itself, not just an ad for the
// package. This renders up to 4 real vip-tier listings, auto-rotating
// one at a time in the same banner slot — tapping it opens that
// listing, same as tapping any other product.
export default function VipBannerCarousel({ isRtl, products, onSelect }: Props) {
  const [index, setIndex] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setIndex(0); // the set of vip products changed (new one added/expired) — start from the top
  }, [products.length]);

  useEffect(() => {
    if (products.length <= 1) return; // nothing to rotate between
    timerRef.current = setInterval(() => {
      setIndex((i) => (i + 1) % products.length);
    }, ROTATE_MS);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [products.length]);

  const product = products[index];
  if (!product) return null;

  return (
    <div
      className="relative overflow-hidden rounded-2xl cursor-pointer group"
      onClick={() => onSelect(product)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSelect(product); }}
      aria-label={isRtl ? `عرض إعلان: ${product.title}` : `View listing: ${product.titleEn}`}
    >
      <AnimatePresence mode="wait">
        <motion.div
          key={product.id}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.5 }}
          className="relative"
        >
          {/* Real product photo as the banner background — this is now
              an ad for the actual listing, not generic marketing art. */}
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url(${product.images?.[0] || ''})` }}
          />
          <div className="absolute inset-0" style={{ background: 'var(--color-vip-gradient)', opacity: 0.82 }} />
          <div className="absolute -top-20 -left-20 w-72 h-72 rounded-full bg-[var(--color-primary)]/40 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-16 -right-16 w-64 h-64 rounded-full bg-[var(--color-gold-light)]/15 blur-3xl pointer-events-none" />
          <div className="absolute inset-0 opacity-[0.04] pointer-events-none"
            style={{ backgroundImage: 'radial-gradient(#ffffff 1px, transparent 1px)', backgroundSize: '24px 24px' }} />

          <div className="relative flex flex-col sm:flex-row items-center gap-4 px-5 py-6 md:px-8 md:py-7 min-h-[132px]">
            <div className="flex items-center gap-4 flex-1 min-w-0">
              <div className="w-14 h-14 md:w-16 md:h-16 rounded-2xl flex items-center justify-center shadow-lg shrink-0 overflow-hidden"
                style={{ boxShadow: '0 4px 20px rgba(var(--color-gold-rgb), 0.35)' }}
              >
                {product.images?.[0]
                  ? <img src={product.images[0]} alt="" className="w-full h-full object-cover" />
                  : <Crown className="w-7 h-7 md:w-8 md:h-8 text-[var(--color-gold-text)]" />}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span className="inline-flex items-center gap-1 text-3xs font-semibold px-2.5 py-0.5 rounded-full uppercase tracking-wider"
                    style={{
                      background: 'rgba(var(--color-gold-rgb), 0.2)',
                      color: 'var(--color-gold-light)',
                      border: '1px solid rgba(var(--color-gold-rgb), 0.3)',
                    }}
                  >
                    <Crown className="w-3 h-3" />
                    {isRtl ? 'إعلان مموّل' : 'Sponsored'}
                  </span>
                </div>
                <h2 className="font-display text-lg md:text-xl lg:text-[1.4rem] font-extrabold text-white leading-tight truncate">
                  {isRtl ? product.title : product.titleEn}
                </h2>
                <p className="text-white/80 text-sm md:text-base font-semibold mt-1">
                  {formatPrice(product.price, isRtl ? 'ar' : 'en')}
                </p>
              </div>
            </div>
            <div
              className="flex items-center gap-2 font-semibold text-sm px-6 py-3 rounded-full shadow-lg shrink-0"
              style={{
                background: 'var(--color-gold-gradient)',
                color: 'var(--color-gold-text)',
                boxShadow: '0 4px 16px rgba(var(--color-gold-rgb), 0.4)',
              }}
            >
              <Crown className="w-4 h-4" />
              {isRtl ? 'اطّلع على الإعلان' : 'View listing'}
            </div>
          </div>
        </motion.div>
      </AnimatePresence>

      {/* Position dots — only meaningful with more than one sponsor */}
      {products.length > 1 && (
        <div className="absolute bottom-2.5 inset-x-0 flex items-center justify-center gap-1.5 z-10">
          {products.map((p, i) => (
            <button
              key={p.id}
              onClick={(e) => { e.stopPropagation(); setIndex(i); }}
              aria-label={isRtl ? `الإعلان ${i + 1}` : `Ad ${i + 1}`}
              className={`h-1.5 rounded-full transition-all ${i === index ? 'w-5 bg-white' : 'w-1.5 bg-white/40'}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
