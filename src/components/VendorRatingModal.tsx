import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Star, X, Send, Loader2 } from 'lucide-react';
import {
  getVendorReviews,
  hasReviewedVendor,
  submitVendorReview,
} from '../lib/vendor-service';
import type { VendorReview } from '../types';
import { getErrorMessage } from '../lib/error-utils';
// V21 Phase 21 — focus trap on the vendor-rating panel.
import { useFocusTrap } from '../hooks/use-focus-trap';
import { isSafeMediaUrl } from '../lib/url-safety';

// ─── Star Picker ──────────────────────────────────────────────────────────────

function StarPicker({
  value,
  onChange,
  readOnly = false,
}: {
  value: number;
  onChange?: (v: number) => void;
  readOnly?: boolean;
}) {
  const [hovered, setHovered] = useState(0);
  return (
    <div className="flex gap-1">
      {[1, 2, 3, 4, 5].map(star => (
        <button
          key={star}
          type="button"
          disabled={readOnly}
          onMouseEnter={() => !readOnly && setHovered(star)}
          onMouseLeave={() => !readOnly && setHovered(0)}
          onClick={() => !readOnly && onChange?.(star)}
          className={`transition-transform ${readOnly ? 'cursor-default' : 'hover:scale-125 active:scale-110'}`}
        >
          <Star
            size={readOnly ? 14 : 26}
            className={`transition-colors ${
              star <= (hovered || value)
                ? 'fill-secondary-light text-secondary-light'
                : 'text-outline-variant'
            }`}
          />
        </button>
      ))}
    </div>
  );
}

// ─── Single Review Card ────────────────────────────────────────────────────────

function ReviewCard({ review, isRtl }: { review: VendorReview; isRtl: boolean }) {
  const initials = review.reviewerName
    .split(' ')
    .map(w => w[0])
    .join('')
    .substring(0, 2)
    .toUpperCase();

  const dateStr = review.createdAt?.toDate
    ? review.createdAt.toDate().toLocaleDateString(isRtl ? 'ar-EG' : 'en-US', {
        year: 'numeric', month: 'short', day: 'numeric',
      })
    : '';

  return (
    <div className="bg-surface-container rounded-2xl p-4 flex gap-3">
      {review.reviewerAvatar && isSafeMediaUrl(review.reviewerAvatar) ? (
        <img src={review.reviewerAvatar} alt={review.reviewerName || (isRtl ? 'صورة المُقيّم' : 'Reviewer avatar')} className="w-9 h-9 rounded-full object-cover flex-shrink-0" loading="lazy" decoding="async" />
      ) : (
        <div className="w-9 h-9 rounded-full bg-primary-container flex items-center justify-center text-xs font-medium text-primary flex-shrink-0">
          {initials}
        </div>
      )}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-on-surface text-sm">{review.reviewerName}</span>
          <StarPicker value={review.rating} readOnly />
          {dateStr && <span className="text-outline text-xs mr-auto">{dateStr}</span>}
        </div>
        <p className="text-on-surface-variant text-sm mt-1 leading-relaxed">{review.comment}</p>
      </div>
    </div>
  );
}

// ─── Main Modal ────────────────────────────────────────────────────────────────

interface VendorRatingModalProps {
  vendorId: string;
  vendorName: string;
  currentUserId?: string;
  currentUserName?: string;
  currentUserAvatar?: string;
  lang: 'ar' | 'en';
  onClose: () => void;
}

export default function VendorRatingModal({
  vendorId,
  vendorName,
  currentUserId,
  currentUserName,
  currentUserAvatar,
  lang,
  onClose,
}: VendorRatingModalProps) {
  const isRtl = lang === 'ar';

  const [reviews, setReviews] = useState<VendorReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [alreadyReviewed, setAlreadyReviewed] = useState(false);

  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  // V21 Phase 21 — focus trap on the rating panel (always active while
  // mounted; the parent unmounts on close).
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);

  const avgRating =
    reviews.length > 0
      ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10
      : 0;

  useEffect(() => {
    let active = true;
    // AUDIT FIX: same defensive shape as AddProductView's addMedia — both
    // getVendorReviews/hasReviewedVendor already catch their own errors
    // today, so this can't actually throw in practice, but without
    // try/finally any future failable step added to this Promise.all
    // would leave the modal stuck on its loading spinner forever with no
    // recovery path. try/finally guarantees setLoading(false) always runs.
    void (async () => {
      setLoading(true);
      try {
        const [rvs, already] = await Promise.all([
          getVendorReviews(vendorId),
          currentUserId ? hasReviewedVendor(vendorId, currentUserId) : Promise.resolve(false),
        ]);
        if (active) {
          setReviews(rvs);
          setAlreadyReviewed(already);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [vendorId, currentUserId]);

  const handleSubmit = async () => {
    if (!currentUserId || !currentUserName) return;
    if (rating === 0) {
      setSubmitError(isRtl ? 'اختر عدد النجوم أولاً' : 'Please select a star rating');
      return;
    }
    if (comment.trim().length < 10) {
      setSubmitError(isRtl ? 'الرجاء كتابة تعليق (10 أحرف على الأقل)' : 'Please write a comment (min 10 chars)');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      await submitVendorReview({
        vendorId,
        reviewerId: currentUserId,
        reviewerName: currentUserName,
        reviewerAvatar: currentUserAvatar,
        rating,
        comment: comment.trim(),
        createdAt: null,
      });
      setSubmitted(true);
      // Reload reviews to show the new one
      const updated = await getVendorReviews(vendorId);
      setReviews(updated);
      setAlreadyReviewed(true);
    } catch (err) {
      setSubmitError(getErrorMessage(err, isRtl ? 'حدث خطأ' : 'An error occurred'));
    } finally {
      setSubmitting(false);
    }
  };

  const canReview =
    !!currentUserId &&
    currentUserId !== vendorId &&
    !alreadyReviewed;

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
      >
        {/* Backdrop */}
        <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />

        <motion.div
          ref={panelRef}
          dir={isRtl ? 'rtl' : 'ltr'}
          className="relative bg-surface w-full sm:max-w-lg rounded-t-3xl sm:rounded-xl shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col"
          initial={{ y: 60, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 60, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 320, damping: 28 }}
          onClick={e => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label={isRtl ? `تقييمات ${vendorName}` : `${vendorName}'s Reviews`}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-outline-variant flex-shrink-0">
            <div>
              <h2 className="font-bold text-on-surface text-lg">
                {isRtl ? `تقييمات ${vendorName}` : `${vendorName}'s Reviews`}
              </h2>
              {reviews.length > 0 && (
                <div className="flex items-center gap-2 mt-0.5">
                  <StarPicker value={Math.round(avgRating)} readOnly />
                  <span className="text-sm text-outline font-medium">
                    {avgRating} ({reviews.length} {isRtl ? 'تقييم' : 'reviews'})
                  </span>
                </div>
              )}
            </div>
            <button onClick={onClose} aria-label={isRtl ? 'إغلاق' : 'Close'} className="w-9 h-9 rounded-full bg-surface-container flex items-center justify-center text-outline hover:text-on-surface transition-colors">
              <X size={18} />
            </button>
          </div>

          {/* Content */}
          <div className="overflow-y-auto flex-1 p-5 space-y-4">
            {/* Submit new review form */}
            {canReview && !submitted && (
              <div className="bg-primary-container/20 border border-primary-container rounded-2xl p-4 space-y-3">
                <h3 className="font-semibold text-on-surface text-sm">
                  {isRtl ? 'أضف تقييمك' : 'Leave a Review'}
                </h3>
                <StarPicker value={rating} onChange={setRating} />
                <textarea
                  className="w-full bg-surface border border-outline-variant rounded-xl p-3 text-sm text-on-surface placeholder:text-outline resize-none focus:outline-none focus:border-primary"
                  rows={3}
                  maxLength={500}
                  placeholder={isRtl ? 'اكتب تجربتك مع هذا البائع...' : 'Share your experience with this seller...'}
                  value={comment}
                  onChange={e => setComment(e.target.value)}
                />
                {submitError && (
                  <p role="alert" className="text-error text-xs">{submitError}</p>
                )}
                <button
                  onClick={handleSubmit}
                  disabled={submitting}
                  className="flex items-center gap-2 bg-primary text-on-primary text-sm font-semibold px-4 py-2 rounded-xl hover:opacity-90 active:scale-95 transition-all disabled:opacity-50"
                >
                  {submitting ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                  {isRtl ? 'إرسال التقييم' : 'Submit Review'}
                </button>
              </div>
            )}

            {submitted && (
              <div className="bg-tertiary-container/30 border border-tertiary-container rounded-2xl p-4 text-center text-sm text-on-surface font-medium">
                ✅ {isRtl ? 'شكراً! تم إضافة تقييمك بنجاح' : 'Thanks! Your review was submitted.'}
              </div>
            )}

            {alreadyReviewed && !submitted && currentUserId && currentUserId !== vendorId && (
              <p className="text-xs text-outline text-center py-1">
                {isRtl ? 'لقد قمت بتقييم هذا البائع من قبل' : 'You have already reviewed this seller'}
              </p>
            )}

            {!currentUserId && (
              <p className="text-xs text-outline text-center py-1 border border-outline-variant rounded-xl p-3">
                {isRtl ? 'يجب تسجيل الدخول لإضافة تقييم' : 'Sign in to leave a review'}
              </p>
            )}

            {/* Reviews list */}
            {loading ? (
              <div className="flex justify-center py-8">
                <Loader2 size={28} className="animate-spin text-primary" />
              </div>
            ) : reviews.length === 0 ? (
              <div className="text-center py-8 text-outline text-sm">
                {isRtl ? 'لا توجد تقييمات بعد — كن أول من يقيّم!' : 'No reviews yet — be the first!'}
              </div>
            ) : (
              <div className="space-y-3">
                {reviews.map(r => (
                  <ReviewCard key={r.id} review={r} isRtl={isRtl} />
                ))}
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
