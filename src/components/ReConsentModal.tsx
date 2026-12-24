// ============================================================
//  V24-A — src/components/ReConsentModal.tsx
// ============================================================
//
//  Modal that appears when needsReconsent.privacy || needsReconsent.terms
//  is true (computed by the useConsentCheck hook in src/lib/consent.ts).
//  Shows the updated policy text (privacy and/or terms) with a
//  scrollable area. Two buttons: "Accept" (green) + "Decline" (red —
//  logs out the user).
//
//  ─── UX decision: Esc key does NOT close ────────────────────────
//  The modal forces a choice. The user CANNOT dismiss it without
//  accepting or declining — the Esc key is intercepted + ignored.
//  This is intentional: a user who hits Esc to "deal with it later"
//  would continue using the app under the OLD consent, which is
//  exactly the situation the re-consent flow exists to prevent.
//  GDPR Art. 7 requires consent to be "freely given, specific,
//  informed + unambiguous" — silently continuing under stale
//  consent is none of those. The Decline button is the explicit
//  "I don't accept" path (which logs the user out, since the app
//  can't legally operate without consent).
//
//  ─── Accessibility ──────────────────────────────────────────────
//  role="dialog", aria-modal="true", aria-labelledby pointing at
//  the modal title. Focus trap via the existing useFocusTrap hook
//  (src/hooks/use-focus-trap.ts). On close, focus returns to the
//  element that opened the modal (the trigger button — in this
//  case, there's no explicit trigger, so focus returns to <body>).
//
//  ─── RTL + bilingual ────────────────────────────────────────────
//  The modal respects the `lang` prop ('ar' | 'en'). Arabic strings
//  are UTF-8 literals. RTL is applied via dir={lang === 'ar' ? 'rtl' : 'ltr'}.
// ============================================================

import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ShieldCheck, X, Check, AlertTriangle, Loader2 } from 'lucide-react';
import { useFocusTrap } from '../hooks/use-focus-trap';
import { recordConsentRemote, type CurrentConsentVersion } from '../lib/consent';

import { createLogger } from '../lib/logger';
const log = createLogger('ReConsentModal');

export interface ReConsentModalProps {
  lang: 'ar' | 'en';
  /** The current policy versions (from getCurrentConsentVersion). */
  currentVersions: CurrentConsentVersion | null;
  /** Whether the privacy policy needs re-consent. */
  needsPrivacy: boolean;
  /** Whether the terms of service needs re-consent. */
  needsTerms: boolean;
  /** Called after the user accepts ALL flagged policies. */
  onAccept: () => void;
  /** Called when the user declines (the app should log them out). */
  onDecline: () => void;
}

type SubmitState = 'idle' | 'submitting' | 'done' | 'error';

export default function ReConsentModal({
  lang,
  currentVersions,
  needsPrivacy,
  needsTerms,
  onAccept,
  onDecline,
}: ReConsentModalProps): React.ReactElement {
  const isRtl = lang === 'ar';
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);

  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // ── Esc key interception (forces a choice) ────────────────────────
  // The default behavior of role="dialog" + Esc is to close. We
  // intercept + suppress it so the user MUST click Accept or Decline.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // ── Policy text ───────────────────────────────────────────────────
  // The full policy body lives in PrivacyPolicyView + TermsOfServiceView
  // (config-driven via getLegalConfig). For the modal, we show a
  // concise summary + a link to the full policy page. Showing the
  // FULL policy here would duplicate the config-driven render path
  // (which is a heavy component) — the summary + link is the
  // established pattern (CookieConsent.tsx does the same).
  const privacySummary = isRtl
    ? 'لقد حدّثنا سياسة الخصوصية لتوضيح كيفية جمع بياناتك واستخدامها ومشاركتها. يرجى مراجعة السياسة الكاملة قبل الموافقة.'
    : 'We\'ve updated our Privacy Policy to clarify how we collect, use, and share your data. Please review the full policy before accepting.';
  const termsSummary = isRtl
    ? 'لقد حدّثنا شروط الخدمة لتوضيح حقوقك ومسؤولياتك عند استخدام المنصة. يرجى مراجعة الشروط الكاملة قبل الموافقة.'
    : 'We\'ve updated our Terms of Service to clarify your rights and responsibilities when using the platform. Please review the full terms before accepting.';

  const sections = useMemo(() => {
    const out: Array<{ title: string; body: string; version: string; policyType: 'privacy' | 'terms' }> = [];
    if (needsPrivacy && currentVersions) {
      out.push({
        title: isRtl ? 'سياسة الخصوصية' : 'Privacy Policy',
        body: privacySummary,
        version: currentVersions.privacyVersion,
        policyType: 'privacy',
      });
    }
    if (needsTerms && currentVersions) {
      out.push({
        title: isRtl ? 'شروط الخدمة' : 'Terms of Service',
        body: termsSummary,
        version: currentVersions.termsVersion,
        policyType: 'terms',
      });
    }
    return out;
  }, [needsPrivacy, needsTerms, currentVersions, isRtl, privacySummary, termsSummary]);

  // ── Accept handler ────────────────────────────────────────────────
  // Calls recordConsentRemote for each flagged policy. If any call
  // fails, sets error + lets the user retry. On full success, calls
  // onAccept (which closes the modal in App.tsx).
  const handleAccept = async () => {
    if (submitState === 'submitting') return;
    setSubmitState('submitting');
    setErrorMsg(null);
    try {
      // Sequential — the rate-limit is 5/min, two calls is fine.
      // Parallel would race the rate-limit transaction.
      for (const s of sections) {
        await recordConsentRemote({
          policyType: s.policyType,
          version: s.version,
          action: 'accept',
        });
      }
      setSubmitState('done');
      // Brief delay so the user sees the success state before close.
      setTimeout(() => onAccept(), 500);
    } catch (err) {
      log.error('ReConsentModal: recordConsentRemote failed', err instanceof Error ? err : undefined);
      setSubmitState('error');
      setErrorMsg(
        isRtl
          ? 'تعذّر تسجيل موافقتك، تحقق من اتصالك بالإنترنت وحاول مرة أخرى.'
          : 'Could not record your consent. Check your connection and try again.',
      );
    }
  };

  // ── Decline handler ───────────────────────────────────────────────
  // Calls recordConsentRemote with action='reject' for each flagged
  // policy (audit trail — the user explicitly declined, vs. just
  // closed the modal which we don't allow), then calls onDecline
  // (which logs the user out in App.tsx).
  const handleDecline = async () => {
    if (submitState === 'submitting') return;
    setSubmitState('submitting');
    setErrorMsg(null);
    try {
      for (const s of sections) {
        try {
          await recordConsentRemote({
            policyType: s.policyType,
            version: s.version,
            action: 'reject',
          });
        } catch {
          // Non-fatal — the audit trail is best-effort. The user
          // is being logged out anyway; don't block on a failed
          // reject-record write.
        }
      }
      onDecline();
    } catch {
      // Even if the reject-record fails, proceed with the decline.
      onDecline();
    }
  };

  const titleId = 'reconsent-modal-title';
  const descId = 'reconsent-modal-desc';

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="fixed inset-0 z-[200] bg-on-surface/80 backdrop-blur-sm flex items-center justify-center p-4"
        dir={isRtl ? 'rtl' : 'ltr'}
      >
        <motion.div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={descId}
          initial={{ scale: 0.95, y: 20 }}
          animate={{ scale: 1, y: 0 }}
          exit={{ scale: 0.95, y: 20 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="bg-surface border border-outline-variant rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 p-5 border-b border-outline-variant bg-primary-container/30">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-full bg-primary/15 flex items-center justify-center">
                <ShieldCheck className="w-5 h-5 text-primary" />
              </div>
              <div>
                <h2 id={titleId} className="text-sm font-semibold text-on-surface">
                  {isRtl ? 'تحديث سياسة الاستخدام' : 'Policy Update Required'}
                </h2>
                <p id={descId} className="text-xs text-on-surface-variant font-medium">
                  {isRtl
                    ? 'يرجى مراجعة المستندات المحدّثة والموافقة عليها للمتابعة.'
                    : 'Please review and accept the updated documents to continue.'}
                </p>
              </div>
            </div>
            {/* No close button — the modal forces a choice. The X icon
                would imply "dismiss" which we explicitly DON'T allow. */}
          </div>

          {/* Body — scrollable policy sections */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {sections.length === 0 && (
              <p className="text-xs text-on-surface-variant text-center py-8">
                {isRtl ? 'لا توجد تحديثات تتطلب موافقة.' : 'No updates require your consent.'}
              </p>
            )}
            {sections.map((s) => (
              <div
                key={s.policyType}
                className="border border-outline-variant rounded-xl p-4 bg-surface-container-high/50"
              >
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-medium text-on-surface">{s.title}</h3>
                  <span className="text-3xs font-mono px-2 py-0.5 rounded-full bg-primary-container text-on-primary-container">
                    v{s.version}
                  </span>
                </div>
                <p className="text-xs text-on-surface-variant leading-relaxed">{s.body}</p>
                <a
                  href={s.policyType === 'privacy' ? '/privacy' : '/terms'}
                  className="inline-block mt-2 text-xs font-medium text-primary hover:underline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {isRtl ? 'عرض المستند الكامل ←' : 'View full document →'}
                </a>
              </div>
            ))}
          </div>

          {/* Error message (if any) */}
          {errorMsg && (
            <div className="px-5 py-2.5 bg-error/10 border-t border-error/30 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-error flex-shrink-0 mt-0.5" />
              <p className="text-xs text-error font-medium">{errorMsg}</p>
            </div>
          )}

          {/* Footer — Accept + Decline buttons */}
          <div className="p-5 border-t border-outline-variant flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={handleDecline}
              disabled={submitState === 'submitting' || submitState === 'done'}
              className="flex-1 h-11 bg-error hover:bg-error/90 text-white rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-2 shadow-md disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <X className="w-4 h-4" />
              <span>{isRtl ? 'رفض وتسجيل الخروج' : 'Decline & log out'}</span>
            </button>
            <button
              type="button"
              onClick={handleAccept}
              disabled={submitState === 'submitting' || submitState === 'done' || sections.length === 0}
              className="flex-1 h-11 bg-primary hover:bg-primary-dark text-white rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-2 shadow-md disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitState === 'submitting' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : submitState === 'done' ? (
                <Check className="w-4 h-4" />
              ) : null}
              <span>
                {submitState === 'submitting'
                  ? (isRtl ? 'جارٍ التسجيل...' : 'Recording...')
                  : submitState === 'done'
                    ? (isRtl ? 'تم ✓' : 'Done ✓')
                    : (isRtl ? 'موافقة والمتابعة' : 'Accept & continue')}
              </span>
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
