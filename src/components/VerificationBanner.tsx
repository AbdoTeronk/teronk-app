import { Mail } from 'lucide-react';

interface VerificationBannerProps {
  lang: 'ar' | 'en';
  needsVerification: boolean;
  resending: boolean;
  onResend: () => void;
}

export default function VerificationBanner({ lang, needsVerification, resending, onResend }: VerificationBannerProps) {
  if (!needsVerification) return null;

  return (
    <div className="bg-secondary-strong text-white text-center text-xs font-medium px-4 py-2.5 flex flex-col sm:flex-row items-center justify-center gap-2">
      <div className="flex items-center gap-1.5">
        <Mail className="w-4 h-4" />
        <span>
          {lang === 'ar'
            ? 'من فضلك فعّل بريدك الإلكتروني عشان تقدر تنزل إعلانات — تحقق من صندوق الوارد'
            : 'Please verify your email to post listings — check your inbox'}
        </span>
      </div>
      <button
        onClick={onResend}
        disabled={resending}
        className="px-3 py-1 bg-black/25 hover:bg-black/35 text-white rounded-lg text-3xs font-semibold uppercase tracking-wider transition-all cursor-pointer disabled:opacity-60"
      >
        {resending
          ? (lang === 'ar' ? 'جارٍ الإرسال...' : 'Sending...')
          : (lang === 'ar' ? 'إعادة إرسال رابط التفعيل' : 'Resend verification')}
      </button>
    </div>
  );
}
