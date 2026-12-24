import { Smartphone } from 'lucide-react';

interface AppInstallBannerProps {
  lang: 'ar' | 'en';
  isInstalled: boolean;
  onInstall: () => void;
  onToggleAppMode: () => void;
}

export default function AppInstallBanner({ lang, isInstalled, onInstall, onToggleAppMode }: AppInstallBannerProps) {
  return (
    <div className="bg-gradient-to-r from-primary-dark to-primary text-on-primary px-4 py-2.5 text-center text-xs font-medium flex flex-col sm:flex-row items-center justify-center gap-2.5 border-b border-primary-dark/50 shadow-xs">
      <div className="flex items-center gap-1.5 justify-center">
        <Smartphone className="w-4 h-4 text-white" />
        <span>
          {lang === 'ar'
            ? "تطبيق تيرونك الذكي (Teronk App) جاهز للتثبيت والتشغيل المستقل!"
            : "Teronk Smart Agritech App is ready for standalone simulation installation!"}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button onClick={onInstall} className="px-3.5 py-1 bg-black/30 hover:bg-black/40 text-white rounded-lg text-3xs font-semibold uppercase tracking-wider transition-all duration-100 cursor-pointer shadow-md">
          {isInstalled ? (lang === 'ar' ? 'مثبّت ✓' : 'Installed ✓') : (lang === 'ar' ? 'تثبيت التطبيق 📱' : 'Install App 📱')}
        </button>
        {isInstalled && (
          <button onClick={onToggleAppMode} className="px-3 py-1 bg-white/20 hover:bg-white/30 text-white border border-white/60 rounded-lg text-3xs font-semibold transition-all duration-100 cursor-pointer">
            {lang === 'ar' ? "تفعيل وضع الهاتف" : "Phone View"}
          </button>
        )}
      </div>
    </div>
  );
}
