import { useState } from 'react';
import { Smartphone, X } from 'lucide-react';

interface AppInstallBannerProps {
  lang: 'ar' | 'en';
  isInstalled: boolean;
  onInstall: () => void;
  onToggleAppMode: () => void;
}

const DISMISS_KEY = 'teronk_install_banner_dismissed';

export default function AppInstallBanner({ lang, isInstalled, onInstall }: AppInstallBannerProps) {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });

  // Hide completely once installed or dismissed — never crowd mobile UI.
  if (isInstalled || dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch {}
  };

  return (
    <div className="bg-gradient-to-r from-primary-dark to-primary text-on-primary px-3 py-1.5 sm:px-4 sm:py-2 text-xs font-medium flex items-center justify-between gap-2 border-b border-primary-dark/40">
      <div className="flex items-center gap-1.5 min-w-0">
        <Smartphone className="w-4 h-4 shrink-0 text-white" aria-hidden="true" />
        <span className="truncate">
          {lang === 'ar' ? 'نزّل تطبيق تيرونك للتصفح السريع' : 'Install Teronk for faster access'}
        </span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onInstall}
          className="px-3 py-1 bg-white/20 hover:bg-white/30 text-white rounded-full text-3xs font-semibold transition-all active:scale-95 cursor-pointer"
        >
          {lang === 'ar' ? 'تثبيت' : 'Install'}
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label={lang === 'ar' ? 'إخفاء' : 'Dismiss'}
          className="p-1 text-white/80 hover:text-white hover:bg-white/15 rounded-full transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
