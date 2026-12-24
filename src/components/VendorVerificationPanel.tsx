// ============================================================
//  VendorVerificationPanel
//  Shown inside ProfileView — lets a vendor:
//    • See their current verification status
//    • Upload a national ID image and submit a request
//    • Re-submit after a rejection
// ============================================================

import { useState, useEffect, useRef } from 'react';
import {
  ShieldCheck, ShieldX, ShieldAlert, Upload, Loader2,
  CheckCircle, AlertCircle, Clock, RefreshCw,
} from 'lucide-react';
import { uploadToCloudinary, validateImageFile } from '../lib/cloudinary';
import { deleteStorageFilesByUrls } from '../lib/storage-upload';
import { getErrorMessage } from '../lib/error-utils';
import { submitVerificationRequest, getMyVerification } from '../lib/vendor-service';
import type { VendorVerification } from '../types';

interface Props {
  userId: string;
  userName: string;
  lang: 'ar' | 'en';
  vendorVerified?: boolean;
  onVerified?: () => void;
}

export default function VendorVerificationPanel({
  userId,
  userName,
  lang,
  vendorVerified,
  onVerified,
}: Props) {
  const isRtl = lang === 'ar';

  const [verification, setVerification] = useState<VendorVerification | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const [idImageUrl, setIdImageUrl] = useState('');
  const [selfieUrl, setSelfieUrl] = useState('');
  const [idImagePreview, setIdImagePreview] = useState('');
  const [selfiePreview, setSelfiePreview] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const selfieRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void (async () => {
      const v = await getMyVerification(userId);
      setVerification(v);
      setLoading(false);
    })();
  }, [userId]);

  const handleFileUpload = async (
    file: File,
    setUrl: (url: string) => void,
    setPreview: (url: string) => void,
    previousUrl?: string,
  ) => {
    try {
      validateImageFile(file);
    } catch (e) {
      setError(getErrorMessage(e, isRtl ? 'حدث خطأ' : 'An error occurred'));
      return;
    }
    setError('');
    const reader = new FileReader();
    reader.onload = () => setPreview(typeof reader.result === 'string' ? reader.result : '');
    reader.readAsDataURL(file);
    setUploading(true);
    setUploadProgress(0);
    try {
      const url = await uploadToCloudinary(
        file,
        `teronk/verifications/${userId}`,
        'verificationImage',
        'image',
        p => setUploadProgress(p),
      );
      if (previousUrl && previousUrl !== url) {
        void deleteStorageFilesByUrls([previousUrl]);
      }
      setUrl(url);
    } catch (e) {
      setPreview('');
      setError(getErrorMessage(e, isRtl ? 'فشل رفع الصورة' : 'Image upload failed'));
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async () => {
    if (!idImageUrl) {
      setError(isRtl ? 'يرجى رفع صورة بطاقة الهوية' : 'Please upload your ID image');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await submitVerificationRequest({
        userId,
        userName,
        idImageUrl,
        ...(selfieUrl ? { selfieUrl } : {}),
      });
      const v = await getMyVerification(userId);
      setVerification(v);
      setSuccess(true);
      // Notify parent (ProfileView) so it can refresh currentUser.vendorVerified
      // immediately instead of waiting for a full page reload.
      onVerified?.();
    } catch (e) {
      setError(getErrorMessage(e, isRtl ? 'حدث خطأ' : 'An error occurred'));
    } finally {
      setSubmitting(false);
    }
  };

  // ── Already verified ──────────────────────────────────────────────────────
  if (vendorVerified) {
    return (
      <div className="flex items-center gap-3 bg-tertiary-container/30 border border-tertiary-container rounded-2xl p-4">
        <ShieldCheck size={32} className="text-tertiary flex-shrink-0" />
        <div>
          <p className="font-medium text-on-surface text-sm">
            {isRtl ? '✅ حسابك موثق كبائع معتمد' : '✅ Verified Seller'}
          </p>
          <p className="text-on-surface-variant text-xs mt-0.5">
            {isRtl
              ? 'يظهر شارة التوثيق على منتجاتك وملفك الشخصي'
              : 'Your listings show a verified badge'}
          </p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex justify-center py-6">
        <Loader2 size={22} className="animate-spin text-primary" />
      </div>
    );
  }

  // ── Pending ───────────────────────────────────────────────────────────────
  if (verification?.status === 'pending') {
    return (
      <div className="flex items-center gap-3 bg-secondary-container/20 border border-secondary-container rounded-2xl p-4">
        <Clock size={28} className="text-secondary flex-shrink-0" />
        <div>
          <p className="font-medium text-on-surface text-sm">
            {isRtl ? 'طلب التوثيق قيد المراجعة' : 'Verification Under Review'}
          </p>
          <p className="text-on-surface-variant text-xs mt-0.5">
            {isRtl
              ? 'سيتم مراجعة طلبك خلال 24–48 ساعة'
              : 'Your request will be reviewed within 24–48 hours'}
          </p>
        </div>
      </div>
    );
  }

  // ── Rejected (allow re-submit) ────────────────────────────────────────────
  const isRejected = verification?.status === 'rejected';

  return (
    <div className="bg-surface-container rounded-2xl p-4 space-y-4 border border-outline-variant">
      {/* Header */}
      <div className="flex items-center gap-2">
        {isRejected
          ? <ShieldX size={22} className="text-error" />
          : <ShieldAlert size={22} className="text-secondary" />}
        <h3 className="font-medium text-on-surface text-sm">
          {isRejected
            ? (isRtl ? 'تم رفض الطلب السابق — أعد المحاولة' : 'Previous Request Rejected — Resubmit')
            : (isRtl ? 'توثيق حساب البائع' : 'Vendor Account Verification')}
        </h3>
      </div>

      {isRejected && verification?.rejectionReason && (
        <div className="bg-error/10 border border-error/30 rounded-xl p-3 text-xs text-error">
          {isRtl ? 'سبب الرفض: ' : 'Rejection reason: '}{verification.rejectionReason}
        </div>
      )}

      <p className="text-on-surface-variant text-xs leading-relaxed">
        {isRtl
          ? 'ارفع صورة بطاقة الهوية الوطنية. سيقوم فريقنا بمراجعتها وتفعيل شارة البائع الموثق.'
          : 'Upload your national ID image. Our team will review it and activate the Verified Seller badge.'}
      </p>

      {/* National ID upload */}
      <div className="space-y-2">
        <label className="text-xs font-semibold text-on-surface-variant">
          {isRtl ? 'صورة بطاقة الهوية *' : 'National ID Image *'}
        </label>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={e => {
            const f = e.target.files?.[0];
            if (f) void handleFileUpload(f, setIdImageUrl, setIdImagePreview, idImageUrl);
            e.target.value = '';
          }}
        />
        {idImageUrl && idImagePreview ? (
          <div className="relative">
            <img src={idImagePreview} alt="ID" className="w-full h-32 object-cover rounded-xl" loading="lazy" decoding="async" />
            <button
              onClick={() => { setIdImageUrl(''); setIdImagePreview(''); }}
              className="absolute top-2 end-2 bg-black/50 text-white rounded-full p-1 hover:bg-black/70"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        ) : (
          <button
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="w-full border-2 border-dashed border-outline-variant hover:border-primary rounded-xl p-6 flex flex-col items-center gap-2 transition-colors disabled:opacity-50"
          >
            {uploading ? (
              <>
                <Loader2 size={22} className="animate-spin text-primary" />
                <span className="text-xs text-outline">{uploadProgress}%</span>
              </>
            ) : (
              <>
                <Upload size={22} className="text-outline" />
                <span className="text-xs text-outline">
                  {isRtl ? 'اضغط لاختيار صورة (JPG/PNG، حتى 5MB)' : 'Click to upload (JPG/PNG, max 5MB)'}
                </span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Selfie with ID (optional) */}
      <div className="space-y-2">
        <label className="text-xs font-semibold text-on-surface-variant">
          {isRtl ? 'صورة سيلفي مع الهوية (اختياري)' : 'Selfie with ID (optional)'}
        </label>
        <input
          ref={selfieRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={e => {
            const f = e.target.files?.[0];
            if (f) void handleFileUpload(f, setSelfieUrl, setSelfiePreview, selfieUrl);
            e.target.value = '';
          }}
        />
        {selfieUrl && selfiePreview ? (
          <div className="relative">
            <img src={selfiePreview} alt="Selfie" className="w-full h-28 object-cover rounded-xl" loading="lazy" decoding="async" />
            <button
              onClick={() => { setSelfieUrl(''); setSelfiePreview(''); }}
              className="absolute top-2 end-2 bg-black/50 text-white rounded-full p-1"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        ) : (
          <button
            onClick={() => selfieRef.current?.click()}
            disabled={uploading}
            className="w-full border border-dashed border-outline-variant rounded-xl p-3 flex items-center gap-2 text-xs text-outline hover:border-secondary transition-colors disabled:opacity-50"
          >
            <Upload size={15} />
            {isRtl ? 'أضف صورة سيلفي مع الهوية' : 'Add selfie with ID'}
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 bg-error/10 text-error text-xs rounded-xl p-3">
          <AlertCircle size={14} />
          {error}
        </div>
      )}

      {success && (
        <div className="flex items-center gap-2 bg-tertiary-container/30 text-on-surface text-xs rounded-xl p-3">
          <CheckCircle size={14} className="text-tertiary" />
          {isRtl ? 'تم إرسال الطلب بنجاح! سنراجعه خلال 24–48 ساعة.' : 'Request sent! We\'ll review it within 24–48 hours.'}
        </div>
      )}

      {!success && (
        <button
          onClick={handleSubmit}
          disabled={submitting || uploading || !idImageUrl}
          className="w-full bg-primary text-on-primary font-medium text-sm py-3 rounded-xl hover:opacity-90 active:scale-95 transition-all disabled:opacity-40 flex items-center justify-center gap-2"
        >
          {submitting
            ? <><Loader2 size={16} className="animate-spin" />{isRtl ? 'جارٍ الإرسال...' : 'Sending...'}</>
            : <><ShieldCheck size={16} />{isRtl ? 'إرسال طلب التوثيق' : 'Submit Verification Request'}</>
          }
        </button>
      )}
    </div>
  );
}
