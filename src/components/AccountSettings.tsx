// ============================================================
//  AccountSettings — extracted from ProfileView
// ============================================================
//  GDPR/CCPA data-privacy card shown to signed-in users.
//  Provides "Export my data" + "Delete my account" actions
//  and in-app legal links (Privacy Policy / Terms of Service).
// ============================================================

import { ShieldCheck, Download, Trash2, Info } from 'lucide-react';
import { FREE_TIER_MODE, FREE_TIER_UNAVAILABLE } from '../lib/free-tier-flags';
import { erasureCardText } from '../lib/privacy-disclosure';

interface AccountSettingsProps {
  lang: 'ar' | 'en';
  isExporting: boolean;
  onExportMyData: () => void;
  onDeleteAccountClick: () => void;
  onOpenLegal?: (path: '/privacy' | '/terms') => void;
}

export default function AccountSettings({
  lang,
  isExporting,
  onExportMyData,
  onDeleteAccountClick,
  onOpenLegal,
}: AccountSettingsProps) {
  const isRtl = lang === 'ar';
  // V68: export gated under FREE_TIER_MODE (Spark, no Blaze) — see
  // free-tier-flags.ts for why a trustworthy full export needs the
  // server. Disabled + explained, not silently broken.
  const exportGated = FREE_TIER_UNAVAILABLE.exportMyData;
  // V70 AUDIT FIX (Google Play blocker): account deletion is NO LONGER
  // gated — ProfileView now routes deletion through the real free-tier
  // client-side flow (lib/firebase/account-deletion.ts) when the server
  // callable is unavailable. Play policy REQUIRES in-app deletion for
  // apps with account creation.

  return (
    <div className="bg-[var(--color-surface-container-lowest)] rounded-2xl p-5 border border-outline-variant/35 shadow-sm space-y-4">
      <div className="flex items-center gap-2 border-b border-outline-variant/30 pb-2">
        <ShieldCheck className="w-4 h-4 text-primary" />
        <h3 className="font-semibold text-sm text-on-surface">
          {isRtl ? 'خصوصية بياناتك' : 'Your data privacy'}
        </h3>
      </div>
      <p className="text-[11.5px] text-on-surface-variant leading-relaxed">
        {/* Same wording source as the Privacy Policy page (lib/privacy-disclosure.ts)
            so this card can never promise more than the policy does. */}
        {erasureCardText(lang, FREE_TIER_MODE)}
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={onExportMyData}
          disabled={isExporting || exportGated}
          title={exportGated ? (isRtl ? 'غير متاح في النسخة المجانية حاليًا' : 'Not available on the free tier yet') : undefined}
          className="flex items-center justify-center gap-2 px-4 py-2.5 bg-surface-container-high text-on-surface hover:bg-surface-container-highest border border-outline-variant rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:bg-surface-container disabled:text-on-surface-variant disabled:border-outline-variant/60 disabled:cursor-not-allowed"
        >
          {isExporting ? (
            <>
              <span className="w-4 h-4 border-2 border-on-surface border-t-transparent rounded-full animate-spin"></span>
              {isRtl ? 'جارٍ التحضير...' : 'Preparing...'}
            </>
          ) : (
            <>
              <Download className="w-4 h-4" />
              {isRtl ? 'تصدير بياناتي' : 'Export my data'}
            </>
          )}
        </button>
        <button
          type="button"
          onClick={onDeleteAccountClick}
          title={undefined}
          className="flex items-center justify-center gap-2 px-4 py-2.5 bg-error/10 hover:bg-error/20 text-error border border-error/30 rounded-xl text-xs font-semibold transition-colors active:scale-95 cursor-pointer disabled:bg-surface-container disabled:text-on-surface-variant disabled:cursor-not-allowed"
        >
          <Trash2 className="w-4 h-4" />
          {isRtl ? 'حذف حسابي' : 'Delete my account'}
        </button>
      </div>
      {exportGated && (
        <p className="flex items-start gap-1.5 text-[11px] text-on-surface-variant bg-surface-container rounded-lg p-2.5">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          {isRtl
            ? 'التصدير الذاتي الكامل يحتاج خوادم Cloud Functions (خطة Firebase المدفوعة) وغير متاح في هذا الإصدار — لطلب نسخة من بياناتك راسلنا (التفاصيل في سياسة الخصوصية). حذف الحساب يعمل مباشرة من جهازك.'
            : 'Full self-service export needs Cloud Functions (paid Firebase plan) and is not available in this release — email us to request a copy of your data (see the Privacy Policy). Account deletion works right now on-device.'}
        </p>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 pt-2 border-t border-outline-variant/30 text-xs">
        <button
          type="button"
          onClick={() => onOpenLegal?.('/privacy')}
          className="text-primary font-bold hover:text-primary-deep cursor-pointer"
        >
          {isRtl ? 'سياسة الخصوصية' : 'Privacy Policy'}
        </button>
        <button
          type="button"
          onClick={() => onOpenLegal?.('/terms')}
          className="text-primary font-bold hover:text-primary-deep cursor-pointer"
        >
          {isRtl ? 'الشروط والأحكام' : 'Terms of Service'}
        </button>
      </div>
    </div>
  );
}