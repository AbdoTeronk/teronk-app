// ============================================================
//  V24-B — Push permission prompt (first-run modal)
// ============================================================
//
//  Modal that appears for signed-in users who haven't yet enabled
//  push notifications AND haven't dismissed the prompt in the last
//  30 days. Two actions:
//
//    "Enable"   -> requestNotificationPermission() -> if granted,
//                  getFcmToken() -> registerPushTokenRemote() ->
//                  success toast. If denied, a re-enable hint toast.
//    "Not now"  -> dismissPushPrompt() (localStorage, 30d) +
//                  hides the modal.
//
//  Bilingual (ar/en) via useLocale. RTL-aware. Focus-trapped.
//
//  z-index: 100 (same level as the install modal; above toasts z-120
//  is intentional — the prompt is a deliberate one-time interaction
//  and should NOT be obscured by a toast).
// ============================================================

import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Bell, X, CheckCircle, AlertCircle } from 'lucide-react';
import { useLocale } from '../lib/i18n';
import { useFocusTrap } from '../hooks/use-focus-trap';
import {
  requestNotificationPermission,
  getFcmToken,
  registerPushTokenRemote,
  shouldShowPushPrompt,
  dismissPushPrompt,
} from '../lib/push-notifications';
import { FREE_TIER_MODE } from '../lib/free-tier-flags';

// FREE_TIER_MODE: sendPushNotification / registerPushToken are Cloud
// Functions with NO free-tier fallback — on Spark (no Blaze, no
// functions deployed) a token can be registered but nothing can ever
// be sent to it. Prompting for OS-level notification permission for a
// feature that can never deliver anything is worse than not asking:
// it burns the user's one shot at that permission dialog for nothing,
// and re-asking after a browser-level "denied" requires the user to
// dig into browser settings. So the whole prompt stays fully
// suppressed under FREE_TIER_MODE — not just the button — until Blaze
// is enabled and functions/ is deployed. See docs/FREE_TIER_MODE.md.

interface PushPermissionPromptProps {
  /** Show only when the user is signed in. */
  isSignedIn: boolean;
  /** Callback to surface a toast message to the user. */
  showToast?: (message: string, type: 'success' | 'error' | 'info') => void;
}

export default function PushPermissionPrompt({
  isSignedIn,
  showToast,
}: PushPermissionPromptProps): React.ReactElement | null {
  const { locale } = useLocale();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, visible);

  // Show only after a short delay so we don't punch the user in the
  // face the moment they sign in (the cookie-consent banner + install
  // prompt may also be vying for attention).
  useEffect(() => {
    if (FREE_TIER_MODE) return;
    if (!isSignedIn) return;
    if (!shouldShowPushPrompt()) return;
    const t = window.setTimeout(() => setVisible(true), 2500);
    return () => window.clearTimeout(t);
  }, [isSignedIn]);

  // Escape key -> dismiss (same as "Not now").
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleDismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
     
  }, [visible]);

  const ar = locale === 'ar';
  const title = ar ? 'تفعيل الإشعارات' : 'Enable push notifications';
  const body = ar
    ? 'ابقَ على اطلاع بالأسئلة والإجابات والتقييمات الجديدة على منتجاتك — حتى عندما يكون التطبيق مغلقًا.'
    : 'Stay on top of new questions, answers, and reviews on your products — even when the app is closed.';
  const enableLabel = ar ? 'تفعيل' : 'Enable';
  const notNowLabel = ar ? 'ليس الآن' : 'Not now';

  function handleDismiss(): void {
    dismissPushPrompt();
    setVisible(false);
  }

  async function handleEnable(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const perm = await requestNotificationPermission();
      if (perm !== 'granted') {
        showToast?.(
          ar
            ? 'تم رفض الإذن — يمكنك إعادة تفعيله من إعدادات المتصفح'
            : 'Permission denied — you can re-enable it from your browser settings',
          'info',
        );
        handleDismiss();
        return;
      }
      const token = await getFcmToken();
      if (!token) {
        showToast?.(
          ar ? 'تعذّر الحصول على رمز الإشعارات' : 'Could not obtain a push token',
          'error',
        );
        handleDismiss();
        return;
      }
      try {
        await registerPushTokenRemote({ token });
      } catch (regErr) {
        // V48: "Missing or insufficient permissions" can happen if the
        // Cloud Function's IAM permissions aren't configured yet, or
        // during a deployment window. Show a warning instead of an error
        // — the notification permission was granted and the token was
        // obtained, only the backend registration failed. It will retry
        // on the next app load via usePushNotifications().
        const isPermErr = regErr instanceof Error && regErr.message?.includes('Missing or insufficient permissions');
        if (isPermErr) {
          showToast?.(
            ar ? 'سيتم تفعيل الإشعارات تلقائياً عند توفر الخدمة' : 'Notifications will activate automatically when the service is available',
            'info',
          );
        } else {
          throw regErr;
        }
      }
      showToast?.(
        ar ? 'تم تفعيل الإشعارات بنجاح' : 'Push notifications enabled',
        'success',
      );
      setVisible(false);
      // Don't persist a dismissal — the user enabled, so future
      // prompts are gated on permission === 'denied' (browser-side)
      // which means they won't re-appear.
    } catch {
      showToast?.(
        ar ? 'حدث خطأ أثناء التفعيل' : 'An error occurred during setup',
        'error',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className="fixed inset-0 z-[100] bg-on-surface/70 backdrop-blur-sm flex items-center justify-center p-4"
          dir={ar ? 'rtl' : 'ltr'}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            ref={panelRef}
            initial={{ scale: 0.95, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.95, y: 20 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="relative bg-surface border border-outline-variant rounded-xl max-w-sm w-full p-6 shadow-2xl space-y-5"
          >
            <button
              type="button"
              onClick={handleDismiss}
              aria-label={notNowLabel}
              className="absolute top-3 end-3 w-8 h-8 rounded-full flex items-center justify-center bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>

            <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto shadow-inner">
              <Bell className="w-7 h-7 text-primary" aria-hidden="true" />
            </div>

            <div className="space-y-2 text-center">
              <h3 className="text-base font-bold text-on-surface">{title}</h3>
              <p className="text-xs sm:text-xs text-on-surface-variant leading-relaxed">
                {body}
              </p>
            </div>

            <ul className="space-y-1.5 text-xs text-on-surface-variant">
              <li className="flex items-center gap-2">
                <CheckCircle className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                <span>{ar ? 'إشعارات بالإجابات على أسئلتك' : 'New answers on your questions'}</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                <span>{ar ? 'تنبيهات عند تقييم منتجاتك' : 'Alerts when your products get reviewed'}</span>
              </li>
              <li className="flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-secondary shrink-0" aria-hidden="true" />
                <span>{ar ? 'يمكنك إيقافها في أي وقت من الإعدادات' : 'You can turn them off any time in Settings'}</span>
              </li>
            </ul>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={handleEnable}
                disabled={busy}
                autoFocus
                className="w-full px-4 py-2.5 bg-primary text-white hover:bg-primary/90 rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
              >
                {busy ? (ar ? 'جاري التفعيل...' : 'Enabling...') : enableLabel}
              </button>
              <button
                type="button"
                onClick={handleDismiss}
                disabled={busy}
                className="w-full px-4 py-2.5 bg-transparent text-on-surface-variant hover:bg-surface-container-high rounded-full text-xs font-medium transition-all cursor-pointer disabled:opacity-60"
              >
                {notNowLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
