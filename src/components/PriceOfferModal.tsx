import { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { HandCoins, X, Loader2, CheckCircle2 } from 'lucide-react';
import { formatPrice } from '../lib/format';
import { useFocusTrap } from '../hooks/use-focus-trap';

interface Props {
  lang: 'ar' | 'en';
  productTitle: string;
  productTitleEn: string;
  originalPrice: number | null;
  onClose: () => void;
  onSubmit: (offerAmount: number, message: string) => Promise<void>;
}

export default function PriceOfferModal({ lang, productTitle, productTitleEn, originalPrice, onClose, onSubmit }: Props) {
  const isRtl = lang === 'ar';
  const [amount, setAmount] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);

  const parsedAmount = Number(amount);
  const isValid = amount.trim() !== '' && Number.isFinite(parsedAmount) && parsedAmount > 0;

  const handleSubmit = async () => {
    if (!isValid || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(parsedAmount, message.trim());
      setDone(true);
      setTimeout(onClose, 1600);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setError(msg || (isRtl ? 'تعذّر إرسال العرض — حاول مرة أخرى' : 'Could not send the offer — try again'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-[95] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        dir={isRtl ? 'rtl' : 'ltr'}
        onClick={onClose}
      >
        <motion.div
          ref={panelRef}
          initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
          className="w-full sm:max-w-md bg-[var(--color-surface-container-lowest)] rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label={isRtl ? 'تقديم عرض سعر' : 'Submit a price offer'}
        >
          <div className="flex items-center justify-between px-5 py-4 bg-primary/10 border-b border-primary/20">
            <div className="flex items-center gap-2 text-primary">
              <HandCoins className="w-4.5 h-4.5" />
              <h3 className="font-sans font-semibold text-sm">{isRtl ? 'تقديم عرض سعر' : 'Submit a price offer'}</h3>
            </div>
            <button onClick={onClose} aria-label={isRtl ? 'إغلاق' : 'Close'} className="w-8 h-8 rounded-full bg-surface-container-low/70 hover:bg-surface-container-low flex items-center justify-center">
              <X className="w-4 h-4 text-primary" />
            </button>
          </div>

          {done ? (
            <div className="py-10 flex flex-col items-center gap-2 text-primary">
              <CheckCircle2 className="w-10 h-10" />
              <p className="text-sm font-medium">{isRtl ? 'تم إرسال عرضك — سيصلك رد البائع كإشعار' : 'Offer sent — you\'ll get a notification with the seller\'s reply'}</p>
            </div>
          ) : (
            <div className="p-5 space-y-4">
              <p className="text-xs text-on-surface-variant truncate">
                {isRtl ? 'الإعلان: ' : 'Listing: '}
                <span className="font-bold text-on-surface">{isRtl ? productTitle : productTitleEn}</span>
              </p>
              {originalPrice != null && (
                <p className="text-xs text-on-surface-variant">
                  {isRtl ? 'السعر المعروض: ' : 'Listed price: '}
                  <span className="font-bold text-on-surface">{formatPrice(originalPrice, isRtl ? 'ar' : 'en')}</span>
                </p>
              )}

              <div>
                <label className="text-xs font-semibold text-on-surface-variant block mb-1">
                  {isRtl ? 'عرضك' : 'Your offer'}
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min="1"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder={isRtl ? 'أدخل المبلغ' : 'Enter amount'}
                  className="w-full h-11 bg-surface-container-low border border-outline-variant rounded-xl px-3 text-sm outline-none focus:border-primary"
                />
              </div>

              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={300}
                placeholder={isRtl ? 'رسالة للبائع (اختياري)' : 'Message to the seller (optional)'}
                className="w-full h-20 resize-none bg-surface-container-low border border-outline-variant rounded-xl px-3 py-2 text-xs outline-none focus:border-primary"
              />

              {error && <p role="alert" className="text-xs text-error font-medium">{error}</p>}

              <button
                onClick={handleSubmit}
                disabled={!isValid || submitting}
                className="w-full h-11 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-40 text-on-primary text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <HandCoins className="w-4 h-4" />}
                {isRtl ? 'إرسال العرض' : 'Send offer'}
              </button>
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
