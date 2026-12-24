// ============================================================
//  V24-B — PWA install-prompt banner
// ============================================================
//
//  Bottom-fixed banner that appears when useInstallPrompt() reports
//  canInstall=true (i.e. the beforeinstallprompt event fired AND the
//  user hasn't dismissed it in the last 7 days). The 7-day dismissal
//  is handled inside the hook (persisted to localStorage).
//
//  Single "Install" action calls promptInstall() which:
//    1. Triggers the browser's native install prompt.
//    2. Tracks the user's choice.
//    3. On 'accepted' → marks as installed (banner won't show again).
//    4. On 'dismissed' → records the timestamp so we don't nag for 7d.
//
//  Bilingual (ar/en) via useLocale. RTL-aware (dir from <html>).
//
//  z-index: 105 (same level as PwaUpdateBanner — the two never show
//  simultaneously; if both wanted to, the SW-update banner takes
//  precedence because it appears after deploy, while the install
//  prompt appears for first-time visitors).
//
//  Accessibility: role="dialog" + aria-label so screen readers
//  announce the install prompt as an interactive region. The
//  buttons have explicit aria-labels (the icons are decorative).
// ============================================================

import type React from 'react';
import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Download, X } from 'lucide-react';
import { useInstallPrompt } from '../lib/pwa';
import { useLocale } from '../lib/i18n';

export default function InstallPromptBanner(): React.ReactElement | null {
  const { canInstall, isInstalled, promptInstall, dismissInstall } = useInstallPrompt();
  const { locale } = useLocale();
  const [busy, setBusy] = useState(false);

  // Don't render if the app is already installed OR no deferred prompt.
  // canInstall already covers the 7-day dismissal, so no extra gate.
  const visible = canInstall && !isInstalled;
  if (!visible) return null;

  const ar = locale === 'ar';
  const title = ar ? 'ثبّت تيرونك لتجربة أفضل' : 'Install Teronk for a better experience';
  const subtitle = ar
    ? 'وصول سريع من الشاشة الرئيسية + يعمل بدون إنترنت'
    : 'Quick access from your home screen + works offline';
  const installLabel = ar ? 'تثبيت' : 'Install';
  const dismissLabel = ar ? 'ليس الآن' : 'Not now';

  const handleInstall = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await promptInstall();
    } finally {
      setBusy(false);
    }
  };

  // The component returns the AnimatePresence only when visible so
  // the exit animation can run on dismissal (useInstallPrompt sets
  // canInstall=false on dismiss). We can't early-return above if we
  // want the exit animation, so we render a fragment below.
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="dialog"
          aria-label={title}
          initial={{ opacity: 0, y: 60 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 60 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          className="fixed bottom-4 inset-x-0 z-[105] px-3 flex justify-center pointer-events-none"
        >
          <div className="pointer-events-auto max-w-2xl w-full bg-surface border border-outline-variant rounded-2xl shadow-lift px-4 py-3 flex items-center gap-3">
            <Download className="w-5 h-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-on-surface leading-snug truncate">{title}</p>
              <p className="text-xs text-on-surface-variant leading-snug truncate">{subtitle}</p>
            </div>
            <button
              type="button"
              onClick={handleInstall}
              disabled={busy}
              className="shrink-0 px-3 py-1.5 bg-primary text-white rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer hover:bg-primary/90 disabled:opacity-60 disabled:cursor-wait"
            >
              {installLabel}
            </button>
            <button
              type="button"
              onClick={dismissInstall}
              aria-label={dismissLabel}
              className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
