import { useRef } from 'react';
import { motion } from 'motion/react';
import { useFocusTrap } from '../hooks/use-focus-trap';
import { Smartphone, Loader2 } from 'lucide-react';

interface InstallModalProps {
  show: boolean;
  onClose: () => void;
  installProgress: number;
  lang: 'ar' | 'en';
  /** True while the install callable is in-flight (usePWA's isInstalling). */
  isInstalling?: boolean;
}

export default function InstallModal({ show, onClose, installProgress, lang, isInstalling = false }: InstallModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, show);

  if (!show) return null;

  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const isComplete = installProgress === 100 && !isInstalling;
  const isWorking = isInstalling || (installProgress > 0 && installProgress < 100);

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 bg-on-surface/80 backdrop-blur-xs flex items-center justify-center z-[100] p-4"
      dir={dir}
      role="dialog"
      aria-modal="true"
      aria-busy={isWorking ? 'true' : 'false'}
      aria-label={lang === 'ar' ? 'معالج تثبيت تطبيق تيرونك' : 'Teronk App Installer Wizard'}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.92 }}
        transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        className="bg-[var(--color-surface-container-lowest)] rounded-xl max-w-sm w-full p-6 border border-outline-variant/50 shadow-2xl text-center space-y-6 animate-scale-in"
      >
        <div className="w-16 h-16 rounded-2xl bg-primary-container flex items-center justify-center mx-auto shadow-inner">
          {isWorking ? (
            <Loader2 className="w-8 h-8 text-on-primary-container animate-spin" />
          ) : (
            <Smartphone className="w-8 h-8 text-on-primary-container" />
          )}
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-bold text-on-surface">
            {lang === 'ar' ? "معالج تثبيت تطبيق تيرونك" : "Teronk App Installer Wizard"}
          </h3>
          <p className="text-xs text-outline font-medium">
            {isInstalling
              ? (lang === 'ar' ? "جارٍ بدء عملية التثبيت..." : "Starting install...")
              : (lang === 'ar' ? "جاري تهيئة الحزمة وتفعيل وضع العمل بلا إنترنت..." : "Installing standalone packages & offline service workers...")}
          </p>
        </div>
        <div className="space-y-2">
          <div className="w-full bg-surface-container h-2.5 rounded-full overflow-hidden relative border border-outline-variant/50">
            <div
              className="bg-primary h-full rounded-full transition-all duration-150"
              style={{ width: `${isInstalling ? 5 : installProgress}%` }}
              role="progressbar"
              aria-valuenow={isInstalling ? 5 : installProgress}
              aria-valuemin={0}
              aria-valuemax={100}
            ></div>
          </div>
          <div className="flex justify-between items-center text-3xs text-outline font-medium font-mono">
            <span>{isInstalling ? (lang === 'ar' ? '...' : '...') : `${installProgress}%`}</span>
            <span>
              {isComplete
                ? (lang === 'ar' ? "اكتمل التثبيت!" : "Completed!")
                : isInstalling
                  ? (lang === 'ar' ? "جارٍ التهيئة..." : "Preparing...")
                  : (lang === 'ar' ? "جاري التثبيت..." : "Installing...")}
            </span>
          </div>
        </div>
        {isComplete ? (
          <button onClick={onClose} className="w-full py-2.5 bg-primary hover:bg-primary-dark text-on-primary rounded-xl text-xs font-medium transition-all shadow-md active:scale-[.98] cursor-pointer border-none">
            {lang === 'ar' ? "تشغيل التطبيق الآن 🚀" : "Launch App Now 🚀"}
          </button>
        ) : (
          <button disabled className="w-full py-2.5 bg-surface-container text-outline rounded-xl text-xs font-medium transition-all cursor-pointer opacity-60 flex items-center justify-center gap-2">
            {isWorking && <Loader2 size={14} className="animate-spin" />}
            {isInstalling
              ? (lang === 'ar' ? "جارٍ التهيئة... الرجاء الانتظار" : "Preparing... Please Wait")
              : (lang === 'ar' ? "جاري التثبيت... الرجاء الانتظار" : "Installing... Please Wait")}
          </button>
        )}
      </motion.div>
    </div>
  );
}
