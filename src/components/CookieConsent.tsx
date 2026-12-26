import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { getCookieConsent, setCookieConsent, type CookieConsent } from '../lib/cookie-consent';
// V21 Phase 21 — focus trap on the "Manage" sub-panel of the banner.
import { useFocusTrap } from '../hooks/use-focus-trap';

/**
 * V20.2 — GDPR Art. 7 / eUKE Privacy Directive cookie consent banner.
 *
 * Shows ONLY if `localStorage.teronk_cookie_consent` is unset or fails
 * the schema validation in `getCookieConsent()`. Three actions:
 *   - "Accept all"      → analytics + marketing = true
 *   - "Essential only"  → analytics + marketing = false (GDPR default)
 *   - "Manage"          → opens a modal with per-category toggles
 *
 * Escape key dismisses to "Essential only" (GDPR-safe default).
 * RTL-aware (uses the same `lang === 'ar'` pattern as other components).
 * Sticky to bottom, ABOVE the BottomNav (z-index higher than BottomNav's
 * z-50). Accessible: role="dialog" + aria-label, keyboard-focusable.
 *
 * Uses Material Design 3 token colors already in the codebase
 * (bg-surface, text-on-surface, border-outline-variant, etc.).
 */
export default function CookieConsent({ lang }: { lang: 'ar' | 'en' }): React.ReactElement | null {
  const isRtl = lang === 'ar';
  const [visible, setVisible] = useState(false);
  const [managing, setManaging] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [marketing, setMarketing] = useState(false);
  // V21 Phase 21 — focus trap on the banner while visible. The "Manage"
  // sub-view exposes more controls but the trap covers both, since the
  // banner blocks the rest of the UI when visible (it's modal-equivalent
  // per the existing Escape-key handling).
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, visible);

  // Show the banner only if no valid consent record exists. Re-check on
  // mount (covers a user clearing localStorage mid-session).
  useEffect(() => {
    const existing = getCookieConsent();
    if (!existing) {
      // Small delay so the banner doesn't flicker during cold start.
      const t = window.setTimeout(() => setVisible(true), 400);
      return () => window.clearTimeout(t);
    }
    return;
  }, []);

  // Escape key → Essential only. The banner is modal-equivalent (it
  // blocks the rest of the UI when visible), so Escape must resolve it.
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCookieConsent(false, false);
        setVisible(false);
        setManaging(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible]);

  function handleAcceptAll(): void {
    setCookieConsent(true, true);
    setVisible(false);
    setManaging(false);
  }

  function handleEssentialOnly(): void {
    setCookieConsent(false, false);
    setVisible(false);
    setManaging(false);
  }

  function handleSavePreferences(): void {
    setCookieConsent(analytics, marketing);
    setVisible(false);
    setManaging(false);
  }

  if (!visible) return null;

  return (
    <AnimatePresence>
      <motion.div
        // z-[110] — above BottomNav (z-50) + dark-mode toggle (z-50) +
        // toasts (z-[120]); below install/login modals (z-[100]+) is
        // intentional (the banner is non-blocking UX; a modal opening
        // should overlay it).
        initial={{ opacity: 0, y: 60 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 60 }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] sm:bottom-0 inset-x-0 z-[110] px-3 pb-2 sm:pb-4"
        dir={isRtl ? 'rtl' : 'ltr'}
      >
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={isRtl ? 'موافقة ملفات الارتباط' : 'Cookie consent'}
          className="max-w-3xl mx-auto bg-surface border border-outline-variant rounded-2xl shadow-lift p-3 sm:p-5 space-y-2.5 sm:space-y-4"
        >
          {!managing ? (
            <>
              <div className="space-y-1.5">
                <h2 className="text-sm sm:text-base font-semibold text-on-surface">
                  {isRtl ? 'نستخدم ملفات الارتباط' : 'We use cookies'}
                </h2>
                <p className="text-xs sm:text-xs text-on-surface-variant leading-relaxed">
                  {isRtl
                    ? 'نستخدم ملفات الارتباط الضرورية لعمل التطبيق (المصادقة + قاعدة البيانات)، وملفات تحليلية اختيارية لتحسين الخدمة. يمكنك الموافقة على الكل أو الاكتفاء بالضرورية فقط.'
                    : 'We use strictly-necessary cookies for auth and database, plus optional analytics to improve the service. You can accept all or essential-only.'}
                  {' '}
                  <a
                    href="/privacy"
                    className="text-primary font-bold underline underline-offset-2 hover:text-primary-deep"
                  >
                    {isRtl ? 'سياسة الخصوصية' : 'Privacy Policy'}
                  </a>
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 sm:gap-2.5">
                <button
                  type="button"
                  onClick={handleAcceptAll}
                  autoFocus
                  className="flex-1 px-4 py-2.5 bg-primary text-white hover:bg-primary/90 rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer"
                >
                  {isRtl ? 'قبول الكل' : 'Accept all'}
                </button>
                <button
                  type="button"
                  onClick={handleEssentialOnly}
                  className="flex-1 px-4 py-2.5 bg-surface-container-high text-on-surface hover:bg-surface-container-highest border border-outline-variant rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer"
                >
                  {isRtl ? 'الضرورية فقط' : 'Essential only'}
                </button>
                <button
                  type="button"
                  onClick={() => setManaging(true)}
                  className="flex-1 px-4 py-2.5 bg-transparent text-on-surface-variant hover:bg-surface-container-high rounded-full text-xs font-medium transition-all cursor-pointer"
                >
                  {isRtl ? 'إدارة' : 'Manage'}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <h2 className="text-sm sm:text-base font-semibold text-on-surface">
                  {isRtl ? 'إدارة ملفات الارتباط' : 'Manage cookies'}
                </h2>
                <p className="text-xs text-on-surface-variant leading-relaxed">
                  {isRtl
                    ? 'الضرورية مفعّلة دائمًا. يمكنك تفعيل أو تعطيل الفئات الاختيارية.'
                    : 'Necessary cookies are always on. Toggle optional categories below.'}
                </p>
              </div>
              <div className="space-y-3">
                <ConsentToggle
                  label={isRtl ? 'ضرورية (مصادقة + قاعدة بيانات)' : 'Necessary (auth + database)'}
                  description={isRtl ? 'مطلوبة لعمل التطبيق — لا يمكن تعطيلها.' : 'Required for the app to function — cannot be disabled.'}
                  checked
                  disabled
                />
                <ConsentToggle
                  label={isRtl ? 'تحليلات (Firebase Analytics)' : 'Analytics (Firebase Analytics)'}
                  description={isRtl ? 'إحصاءات استخدام مجهولة الهوية لتحسين الخدمة.' : 'Anonymous usage stats to improve the service.'}
                  checked={analytics}
                  onChange={setAnalytics}
                />
                <ConsentToggle
                  label={isRtl ? 'تسويق' : 'Marketing'}
                  description={isRtl ? 'بكسلات إعلانية — غير مستخدمة حاليًا.' : 'Ad pixels — not currently in use.'}
                  checked={marketing}
                  onChange={setMarketing}
                />
              </div>
              <div className="flex flex-col sm:flex-row gap-2 sm:gap-2.5">
                <button
                  type="button"
                  onClick={handleSavePreferences}
                  className="flex-1 px-4 py-2.5 bg-primary text-white hover:bg-primary/90 rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer"
                >
                  {isRtl ? 'حفظ التفضيلات' : 'Save preferences'}
                </button>
                <button
                  type="button"
                  onClick={handleEssentialOnly}
                  className="flex-1 px-4 py-2.5 bg-surface-container-high text-on-surface hover:bg-surface-container-highest border border-outline-variant rounded-full text-xs font-medium transition-all active:scale-95 cursor-pointer"
                >
                  {isRtl ? 'الضرورية فقط' : 'Essential only'}
                </button>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}

function ConsentToggle(props: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (v: boolean) => void;
}): React.ReactElement {
  return (
    <label className={`flex items-start gap-3 p-3 rounded-xl border border-outline-variant ${props.disabled ? 'bg-surface-container-high/50' : 'bg-surface-container-high/30 hover:bg-surface-container-high/60'} transition-colors cursor-pointer`}>
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange?.(e.target.checked)}
        className="mt-0.5 w-4 h-4 accent-primary cursor-pointer"
      />
      <div className="flex-1 space-y-0.5">
        <div className="text-xs font-semibold text-on-surface">{props.label}</div>
        <div className="text-xs text-on-surface-variant leading-snug">{props.description}</div>
      </div>
    </label>
  );
}
