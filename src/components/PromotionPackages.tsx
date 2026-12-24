import { useState } from 'react';
import { motion } from 'motion/react';
import { Check, Crown, BadgeCheck, CreditCard, Wallet, Loader2, Shield, Sparkles } from 'lucide-react';
import { useLocale } from '../lib/i18n';
import { openPaymobIframe, type PaymentProvider } from '../lib/payments';
import { AD_PACKAGES } from '../mocks/seed-data';
import { FREE_TIER_MODE } from '../lib/free-tier-flags';

interface PromotionPackagesProps {
  selectedPackage: string | null;
  onSelectPackage: (id: string) => void;
  /**
   * V23 — Optional payment-method chooser. When at least one of
   * `onPayWithStripe` / `onPayWithPaymob` is provided, a "Choose payment
   * method" section renders below the selected package with two buttons.
   * The chooser ONLY renders after a package is selected.
   *
   * Callers that don't supply callbacks (e.g. AddProductView, which
   * collects package intent for the publish flow) keep the legacy
   * behavior — no chooser, the parent reads `selectedPackage` and
   * decides what to do.
   *
   * Callers that DO supply callbacks (e.g. ProfileView's promotion flow)
   * wire each button to the corresponding remote:
   *   - onPayWithStripe → submitPromotionRequestRemote({ paymentMethod: 'card' })
   *                      + createStripePaymentIntentRemote + Stripe.js confirm.
   *   - onPayWithPaymob → createPaymobPaymentKeyRemote + openPaymobIframe.
   *
   * The parent must pass `productId` separately — this component doesn't
   * know which product the user is promoting (it's a generic package
   * selector). App.tsx passes productId to ProfileView, which passes it
   * through to the payment callbacks.
   */
  onPayWithStripe?: (packageId: string) => void | Promise<void>;
  onPayWithPaymob?: (packageId: string) => void | Promise<{ paymentKey?: string; iframeUrl?: string } | void>;
  /**
   * V23 — Initial payment-provider preference. Used to pre-select which
   * button is highlighted when the chooser renders. Defaults to 'stripe'
   * (the international default). The `usePaymentProvider` hook in
   * src/lib/payments.ts can resolve this from the user's profile/locale.
   */
  paymentProvider?: PaymentProvider;
  /** V23 — Disable both buttons while a payment flow is in flight. */
  isProcessingPayment?: boolean;
}

// Helper function to get price unit label based on the package's actual
// duration (periodAr/periodEn from data.ts), instead of assuming a fixed
// daily/monthly cadence. Each package's `price` is a flat price for its
// stated period (e.g. 200 EGP for "يومين"/2 days, 500 EGP for "أسبوع"/a
// week) — NOT a per-day or per-month rate — so the unit label must reflect
// that exact period or it misrepresents the price (e.g. showing "EGP/day"
// for a package that is actually "EGP for 2 days" understates the cost by
// implying it recurs daily).
function getPriceUnit(pkg: { periodAr: string; periodEn: string }, isRtl: boolean): string {
  return isRtl ? `ج.م / ${pkg.periodAr}` : `EGP / ${pkg.periodEn}`;
}

export default function PromotionPackages({
  selectedPackage,
  onSelectPackage,
  onPayWithStripe,
  onPayWithPaymob,
  paymentProvider = 'stripe',
  isProcessingPayment = false,
}: PromotionPackagesProps) {
  const { t, dir } = useLocale();
  const isRtl = dir === 'rtl';
  const [activeProvider, setActiveProvider] = useState<PaymentProvider>(paymentProvider);
  const [payState, setPayState] = useState<'idle' | 'stripe' | 'paymob'>('idle');

  const showPaymentChooser = Boolean(onPayWithStripe || onPayWithPaymob) && Boolean(selectedPackage);

  const handleStripeClick = async () => {
    if (!selectedPackage || isProcessingPayment || payState !== 'idle') return;
    setActiveProvider('stripe');
    if (onPayWithStripe) {
      setPayState('stripe');
      try {
        await onPayWithStripe(selectedPackage);
      } finally {
        setPayState('idle');
      }
    }
  };

  const handlePaymobClick = async () => {
    if (!selectedPackage || isProcessingPayment || payState !== 'idle') return;
    setActiveProvider('paymob');
    if (onPayWithPaymob) {
      setPayState('paymob');
      try {
        const result = await onPayWithPaymob(selectedPackage);
        // The Paymob remote returns { paymentKey, iframeUrl, ... } —
        // open the iframe URL in a new tab so the user can complete
        // payment on Paymob's hosted checkout. The webhook will
        // update Firestore asynchronously; the parent component
        // should poll the promotion_requests doc status (or
        // subscribe via onSnapshot) to know when to refresh the UI.
        if (result && typeof result === 'object' && 'iframeUrl' in result) {
          openPaymobIframe((result as { iframeUrl: string }).iframeUrl);
        }
      } finally {
        setPayState('idle');
      }
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Section with enhanced VIP styling */}
      <div className="relative overflow-hidden rounded-2xl p-5 md:p-6 text-white"
        style={{
          background: 'var(--color-vip-gradient)',
        }}
      >
        <div className="absolute -top-12 -left-12 w-48 h-48 rounded-full blur-3xl pointer-events-none" style={{ background: 'var(--color-primary-light)', opacity: 0.4 }} />
        <div className="absolute -bottom-10 -right-10 w-40 h-40 rounded-full blur-3xl pointer-events-none" style={{ background: 'var(--color-gold-light)', opacity: 0.12 }} />
        {/* Shimmer overlay for premium feel */}
        <div className="absolute inset-0 shimmer-gold pointer-events-none" />
        <div className="relative flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg shrink-0 vip-glow"
            style={{
              background: 'var(--color-gold-gradient)',
              boxShadow: '0 4px 16px rgba(var(--color-gold-rgb), 0.35)',
            }}
          >
            <Crown className="w-6 h-6 text-[var(--color-gold-text)] crown-float" />
          </div>
          <div>
            <h3 className="font-display text-lg md:text-xl font-bold">{isRtl ? 'روّج إعلانك' : 'Promote your listing'}</h3>
            <p className="text-white/65 text-xs md:text-sm mt-0.5">{isRtl ? 'اختار باقة وخلّي محصولك يظهر لآلاف المشترين' : 'Pick a package and reach thousands of buyers'}</p>
          </div>
        </div>
      </div>

      {/* Package Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {AD_PACKAGES.map((pkg, i) => {
          const isVip = pkg.id === 'vip';
          const isGold = pkg.id === 'golden';
          const active = selectedPackage === pkg.id;
          const priceUnit = getPriceUnit(pkg, isRtl);
          
          return (
            <motion.button
              key={pkg.id}
              type="button"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.08, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
              whileHover={{ y: -5 }}
              onClick={() => onSelectPackage(pkg.id)}
              className={`relative flex flex-col rounded-2xl p-5 text-start transition-all duration-300 overflow-hidden ${
                isVip
                  ? 'text-white border-2 shadow-lg vip-border-shine'
                  : isGold
                    ? 'bg-surface border-2 border-tertiary shadow-sm hover:shadow-lg'
                    : 'bg-surface border border-outline-variant shadow-sm hover:shadow-lg'
              } ${active ? 'ring-4 ring-tertiary/50' : ''}`}
              style={isVip ? {
                background: 'var(--color-vip-gradient)',
                borderColor: 'var(--color-gold-light)',
              } : undefined}
            >
              {/* Shimmer effect for VIP card */}
              {isVip && (
                <div className="absolute inset-0 shimmer-gold pointer-events-none" />
              )}
              
              {/* VIP Badge */}
              {isVip && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 text-3xs font-semibold px-3 py-1 rounded-full shadow-md flex items-center gap-1 whitespace-nowrap z-10 gold-sparkle"
                  style={{
                    background: 'var(--color-gold-gradient)',
                    color: 'var(--color-gold-text)',
                    boxShadow: '0 2px 8px rgba(var(--color-gold-rgb), 0.4)',
                  }}
                >
                  <Crown className="w-3 h-3" />{isRtl ? 'الأعلى طلباً للشركات' : 'Most popular for companies'}
                </span>
              )}
              
              {/* Selection Checkmark */}
              {active && (
                <span
                  className={`absolute top-3 ${isRtl ? 'left-3' : 'right-3'} w-6 h-6 rounded-full flex items-center justify-center z-10 ${!isVip ? 'bg-tertiary text-on-tertiary-container' : ''}`}
                  style={isVip ? {
                    background: 'var(--color-gold-gradient)',
                    color: 'var(--color-gold-text)',
                  } : undefined}
                >
                  <Check className="w-3.5 h-3.5" strokeWidth={3.5} />
                </span>
              )}
              
              {/* Package Icon & Period */}
              <div className="flex items-center gap-2 mb-1 relative z-10">
                <span className={`leading-none ${isVip ? 'text-3xl gold-sparkle' : 'text-2xl'}`}>{pkg.icon}</span>
                <span className={`text-3xs font-semibold px-2 py-0.5 rounded-full ${isVip ? 'bg-white/15 text-white' : 'bg-surface-container text-on-surface-variant'}`}>
                  {isRtl ? pkg.periodAr : pkg.periodEn}
                </span>
              </div>
              
              {/* Package Title */}
              <h4 className={`font-display text-base font-bold relative z-10 ${isVip ? 'text-white' : 'text-on-surface'}`}>
                {isRtl ? pkg.titleAr.replace(/^\s*\S\s?/, '').trim() : pkg.titleEn.replace(/^\s*\S\s?/, '').trim()}
              </h4>
              
              {/* Price with Unit (Enhanced) */}
              <div className="flex items-baseline gap-1.5 mt-2 mb-3 relative z-10">
                <span className={`font-display text-3xl font-extrabold ${isVip ? 'text-[var(--color-gold-light)]' : isGold ? 'text-tertiary' : 'text-primary'}`}>
                  {pkg.price.toLocaleString(isRtl ? 'ar-EG' : 'en-US')}
                </span>
                <span className={`text-xs font-medium ${isVip ? 'text-white/70' : 'text-on-surface-variant'}`}>
                  {priceUnit}
                </span>
              </div>
              
              {/* Features List */}
              <ul className="space-y-1.5 relative z-10">
                {(isRtl ? pkg.featuresAr : pkg.featuresEn).map((f, j) => (
                  <li key={j} className="flex items-start gap-2 text-xs leading-snug">
                    <span className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${isVip ? 'text-[var(--color-gold-text)]' : 'bg-secondary-container text-primary'}`}
                      style={isVip ? { background: 'var(--color-gold-gradient)' } : undefined}
                    >
                      <Check className="w-2.5 h-2.5" strokeWidth={3.5} />
                    </span>
                    <span className={isVip ? 'text-white/90' : 'text-on-surface-variant'}>{f}</span>
                  </li>
                ))}
              </ul>
            </motion.button>
          );
        })}
      </div>

      {/* Payment Method Chooser */}
      {showPaymentChooser && !FREE_TIER_MODE && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-surface border border-outline-variant rounded-2xl p-4 md:p-5 shadow-sm space-y-3"
        >
          <div className="flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-primary shrink-0" />
            <h4 className="font-display text-sm md:text-base font-semibold text-on-surface">
              {t('payment.chooseMethod')}
            </h4>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Stripe / International Cards */}
            <button
              type="button"
              onClick={handleStripeClick}
              disabled={isProcessingPayment || payState !== 'idle'}
              aria-pressed={activeProvider === 'stripe'}
              className={`relative flex items-center gap-3 rounded-xl px-4 py-3.5 text-start border-2 transition-all disabled:opacity-60 ${
                activeProvider === 'stripe'
                  ? 'border-primary bg-primary-container/40'
                  : 'border-outline-variant bg-surface hover:border-primary/50'
              }`}
            >
              {payState === 'stripe' ? (
                <Loader2 className="w-5 h-5 text-primary animate-spin shrink-0" />
              ) : (
                <div className="w-5 h-5 flex items-center justify-center shrink-0">
                  {/* Visa/Mastercard style icons representation */}
                  <CreditCard className="w-5 h-5 text-primary" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-on-surface">{t('payment.payWithCard')}</div>
                <div className="flex items-center gap-1.5 mt-1">
                  {/* Card brand badges — V57: neutral outlined chips
                      instead of each brand's saturated stock color
                      (VISA blue / Mastercard red), which clashed
                      against the warm emerald/gold palette. */}
                  <span className="text-3xs font-medium px-1.5 py-0.5 rounded border border-outline-variant text-on-surface-variant">VISA</span>
                  <span className="text-3xs font-medium px-1.5 py-0.5 rounded border border-outline-variant text-on-surface-variant">MC</span>
                  <span className="text-xs text-on-surface-variant">{isRtl ? 'بطاقات دولية' : 'International'}</span>
                </div>
              </div>
              {activeProvider === 'stripe' && payState === 'idle' && (
                <Check className="w-4 h-4 text-primary shrink-0" strokeWidth={3} />
              )}
            </button>
            
            {/* Paymob / Local Egyptian Methods */}
            <button
              type="button"
              onClick={handlePaymobClick}
              disabled={isProcessingPayment || payState !== 'idle'}
              aria-pressed={activeProvider === 'paymob'}
              className={`relative flex items-center gap-3 rounded-xl px-4 py-3.5 text-start border-2 transition-all disabled:opacity-60 ${
                activeProvider === 'paymob'
                  ? 'border-primary bg-primary-container/40'
                  : 'border-outline-variant bg-surface hover:border-primary/50'
              }`}
            >
              {payState === 'paymob' ? (
                <Loader2 className="w-5 h-5 text-primary animate-spin shrink-0" />
              ) : (
                <Wallet className="w-5 h-5 text-primary shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-on-surface">{t('payment.payWithPaymob')}</div>
                <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                  {/* Egyptian payment method badges — V57: same neutral
                      outlined-chip treatment as the card badges above,
                      instead of a red/blue/green stock-color row that
                      fought the app's own emerald+gold identity. */}
                  <span className="text-3xs font-medium px-1.5 py-0.5 rounded border border-outline-variant text-on-surface-variant">Vodafone</span>
                  <span className="text-3xs font-medium px-1.5 py-0.5 rounded border border-outline-variant text-on-surface-variant">Fawry</span>
                  <span className="text-3xs font-medium px-1.5 py-0.5 rounded border border-outline-variant text-on-surface-variant">Meza</span>
                </div>
              </div>
              {activeProvider === 'paymob' && payState === 'idle' && (
                <Check className="w-4 h-4 text-primary shrink-0" strokeWidth={3} />
              )}
            </button>
          </div>
          
          {/* Processing Indicator */}
          {(payState === 'stripe' || payState === 'paymob') && (
            <div className="flex items-center gap-2 text-xs font-medium text-primary bg-primary-container/30 rounded-lg px-3 py-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              {t('payment.openingWindow')}
            </div>
          )}
        </motion.div>
      )}

      {/* Instant Activation Notice */}
      <div className="flex items-center gap-2 bg-secondary-container/50 border border-secondary/30 rounded-xl px-4 py-3 text-xs font-medium text-on-surface-variant">
        <BadgeCheck className="w-4 h-4 text-secondary shrink-0" />
        {isRtl ? 'التفعيل فوري بعد الدفع — هتلاقي إعلانك مميز بعلامة ذهبية.' : 'Instant activation after payment — your listing gets a gold badge.'}
      </div>

      {/* SSL Security Badge — V57: was hardcoded Tailwind `emerald-*`
          (a second, different green fighting the app's own primary
          emerald) plus `dark:` variants that don't respond to this
          app's manual dark-mode toggle (`html.dark`), since no
          `@custom-variant dark` is registered — only OS-level
          `prefers-color-scheme`. Switched to the theme's own
          success tokens, which adapt correctly under both. */}
      <div className="flex items-center justify-center gap-2 bg-success-container/50 border border-success/30 rounded-xl px-4 py-2.5 text-xs font-medium text-on-surface-variant">
        <Shield className="w-4 h-4 shrink-0 text-success" />
        <span>{isRtl ? 'جميع المعاملات مشفرة بتقنية 256-bit SSL' : 'All transactions secured with 256-bit SSL encryption'}</span>
        <Sparkles className="w-3.5 h-3.5 shrink-0 text-success" />
      </div>
    </div>
  );
}
// === END ===
