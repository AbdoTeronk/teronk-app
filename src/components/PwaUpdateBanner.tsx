// ============================================================
//  V24-B — PWA update banner
// ============================================================
//
//  Bottom-fixed banner that appears when useServiceWorkerUpdate()
//  reports a new SW waiting to activate. Two actions:
//    - "Update"  -> calls applyUpdate() (sends SKIP_WAITING +
//      reloads on controllerchange).
//    - "Dismiss" -> hides the banner; will reappear next time a
//      new SW waits (i.e. on the next deploy).
//
//  Bilingual (ar/en) via useLocale() so the FR/TR locales fall back
//  to English. RTL-aware (dir inherits from <html dir="rtl"> which
//  useLocale keeps in sync).
//
//  z-index: 105 (above BottomNav z-50, dark-mode toggle z-50; below
//  modals z-100, toasts z-120, cookie consent z-110).
//
//  Accessibility: role="alert" + aria-live="polite" so a screen
//  reader announces the new version without stealing focus.
// ============================================================

import type React from 'react';
import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { RefreshCw, X } from 'lucide-react';
import { useServiceWorkerUpdate } from '../lib/pwa';
import { useLocale } from '../lib/i18n';

export default function PwaUpdateBanner(): React.ReactElement | null {
  const { isUpdateAvailable, applyUpdate } = useServiceWorkerUpdate();
  const { locale } = useLocale();
  const [dismissed, setDismissed] = useState(false);

  // Each new waiting SW re-arms the banner — the dismissed flag is
  // local component state, not persisted, so a deploy tomorrow will
  // show the banner again even if the user dismissed today's.
  const visible = isUpdateAvailable && !dismissed;

  // Labels: ar/en bilingual strings, chosen directly from `locale`
  // (no i18n dictionary keys defined for this banner yet).
  const ar = locale === 'ar';
  const title = ar
    ? 'يتوفر إصدار جديد — اضغط للتحديث'
    : 'New version available — click to update';
  const updateLabel = ar ? 'تحديث' : 'Update';
  const dismissLabel = ar ? 'إغلاق' : 'Dismiss';

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="alert"
          aria-live="polite"
          initial={{ opacity: 0, y: 60 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 60 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] sm:bottom-4 inset-x-0 z-[105] px-3 flex justify-center pointer-events-none"
        >
          <div className="pointer-events-auto max-w-2xl w-full bg-primary text-white border border-primary-deep rounded-2xl shadow-lift px-4 py-3 flex items-center gap-3">
            <RefreshCw className="w-5 h-5 shrink-0 animate-spin-slow" aria-hidden="true" />
            <p className="flex-1 text-xs sm:text-sm font-medium leading-snug">
              {title}
            </p>
            <button
              type="button"
              onClick={() => { void applyUpdate(); }}
              className="shrink-0 px-3 py-1.5 bg-white text-primary rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer hover:bg-white/90"
            >
              {updateLabel}
            </button>
            <button
              type="button"
              onClick={() => setDismissed(true)}
              aria-label={dismissLabel}
              className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center bg-white/15 hover:bg-white/25 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
