import { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Flag, X, Loader2, CheckCircle2 } from 'lucide-react';
import type { ReportReason } from '../types';
// V21 Phase 21 — focus trap so Tab/Shift+Tab stay inside the modal,
// focus starts on the first interactive element, and focus is restored
// to the trigger on close.
import { useFocusTrap } from '../hooks/use-focus-trap';

interface Props {
  lang: 'ar' | 'en';
  productTitle: string;
  onClose: () => void;
  onSubmit: (reason: ReportReason, details: string) => Promise<void>;
}

const REASONS: { value: ReportReason; ar: string; en: string }[] = [
  { value: 'spam', ar: 'محتوى مزعج / إعلان مكرر', en: 'Spam / duplicate listing' },
  { value: 'fraud', ar: 'احتيال أو نصب', en: 'Fraud or scam' },
  { value: 'inappropriate', ar: 'محتوى غير لائق', en: 'Inappropriate content' },
  { value: 'wrong_info', ar: 'معلومات أو سعر غير صحيح', en: 'Wrong info or price' },
  { value: 'sold_elsewhere', ar: 'تم البيع بالفعل', en: 'Already sold' },
  { value: 'other', ar: 'سبب آخر', en: 'Other' },
];

export default function ReportModal({ lang, productTitle, onClose, onSubmit }: Props) {
  const isRtl = lang === 'ar';
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // V21 Phase 21 — focus trap.
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);

  const handleSubmit = async () => {
    if (!reason || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(reason, details.trim());
      setDone(true);
      setTimeout(onClose, 1600);
    } catch (err) {
      const message = err instanceof Error ? err.message : undefined;
      setError(
        message === 'ALREADY_REPORTED'
          ? (isRtl ? 'لقد أبلغت عن هذا الإعلان مسبقًا' : 'You already reported this listing')
          : (isRtl ? 'تعذّر إرسال البلاغ — حاول مرة أخرى' : 'Could not submit report — try again')
      );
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
          aria-label={isRtl ? 'الإبلاغ عن إعلان' : 'Report listing'}
        >
          <div className="flex items-center justify-between px-5 py-4 bg-error/10 border-b border-error/20">
            <div className="flex items-center gap-2 text-error">
              <Flag className="w-4.5 h-4.5" />
              <h3 className="font-sans font-semibold text-sm">{isRtl ? 'الإبلاغ عن إعلان' : 'Report listing'}</h3>
            </div>
            <button onClick={onClose} aria-label={isRtl ? 'إغلاق' : 'Close'} className="w-8 h-8 rounded-full bg-surface-container-low/70 hover:bg-surface-container-low flex items-center justify-center">
              <X className="w-4 h-4 text-error" />
            </button>
          </div>

          {done ? (
            <div className="py-10 flex flex-col items-center gap-2 text-primary">
              <CheckCircle2 className="w-10 h-10" />
              <p className="text-sm font-medium">{isRtl ? 'تم إرسال بلاغك — شكرًا لمساعدتنا' : 'Report sent — thanks for helping'}</p>
            </div>
          ) : (
            <div className="p-5 space-y-4">
              <p className="text-xs text-on-surface-variant truncate">
                {isRtl ? 'الإعلان: ' : 'Listing: '}<span className="font-bold text-on-surface">{productTitle}</span>
              </p>

              <div className="space-y-2">
                {REASONS.map((r) => (
                  <label
                    key={r.value}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${
                      reason === r.value ? 'border-error/50 bg-error/10' : 'border-outline-variant/50 hover:bg-surface-container-low'
                    }`}
                  >
                    <input
                      type="radio"
                      name="report-reason"
                      checked={reason === r.value}
                      onChange={() => setReason(r.value)}
                      className="accent-red-600"
                    />
                    <span className="text-xs font-medium text-on-surface">{isRtl ? r.ar : r.en}</span>
                  </label>
                ))}
              </div>

              <textarea
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                maxLength={500}
                placeholder={isRtl ? 'تفاصيل إضافية (اختياري)' : 'Additional details (optional)'}
                className="w-full h-20 resize-none bg-surface-container-low border border-outline-variant rounded-xl px-3 py-2 text-xs outline-none focus:border-primary"
              />

              {error && <p role="alert" className="text-xs text-error font-medium">{error}</p>}

              <button
                onClick={handleSubmit}
                disabled={!reason || submitting}
                className="w-full h-11 rounded-xl bg-error hover:bg-error/90 disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Flag className="w-4 h-4" />}
                {isRtl ? 'إرسال البلاغ' : 'Submit report'}
              </button>
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
