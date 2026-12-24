// ============================================================
//  KeyboardShortcutsHelp — modal documenting all keyboard shortcuts
// ============================================================
//
//  Renders when the user presses `?`. Lists every shortcut with its
//  action in the current language (all 9 locales supported via i18n).
//  Closes on Esc / outside click / close button. Accessible: role="dialog",
//  aria-labelledby, focus trap, Escape to close.
//
//  v37: migrated from lang==='ar'? ternaries to useLocale() + t().
// ============================================================

import { useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { X } from 'lucide-react';
import { useLocale } from '../lib/i18n';
import { useFocusTrap } from '../hooks/use-focus-trap';

interface KeyboardShortcutsHelpProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ShortcutDef {
  keys: string;
  i18nKey: string;
}

const SHORTCUTS: ShortcutDef[] = [
  { keys: 'Alt + 1', i18nKey: 'shortcuts.market' },
  { keys: 'Alt + 2', i18nKey: 'shortcuts.transport' },
  { keys: 'Alt + 3', i18nKey: 'shortcuts.services' },
  { keys: 'Alt + 4', i18nKey: 'shortcuts.add' },
  { keys: 'Alt + 5', i18nKey: 'shortcuts.profile' },
  { keys: 'Alt + 6', i18nKey: 'shortcuts.lands' },
  { keys: 'Alt + /', i18nKey: 'shortcuts.search' },
  { keys: 'Alt + T', i18nKey: 'shortcuts.theme' },
  { keys: 'Alt + L', i18nKey: 'shortcuts.language' },
  { keys: '?', i18nKey: 'shortcuts.help' },
  { keys: 'Esc', i18nKey: 'shortcuts.close' },
];

export default function KeyboardShortcutsHelp({ isOpen, onClose }: KeyboardShortcutsHelpProps) {
  const { t } = useLocale();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-help-title"
    >
      <motion.div
        ref={dialogRef}
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="bg-surface-container-lowest rounded-2xl shadow-modal max-w-md w-full max-h-[80vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between p-5 border-b border-outline-variant">
          <h2 id="shortcuts-help-title" className="font-display text-xl font-bold text-on-surface">
            {t('shortcuts.title')}
          </h2>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-surface-container text-on-surface-variant transition-colors focus-ring"
            aria-label={t('shortcuts.close')}
          >
            <X className="w-5 h-5" />
          </button>
        </header>
        <div className="p-5">
          <ul className="space-y-2" role="list">
            {SHORTCUTS.map((s) => (
              <li
                key={s.keys}
                className="flex items-center justify-between gap-3 py-2 px-3 rounded-lg hover:bg-surface-container transition-colors"
              >
                <span className="text-on-surface text-sm">{t(s.i18nKey)}</span>
                <kbd
                  className="font-mono text-xs font-semibold bg-surface-container-high text-on-surface px-2.5 py-1 rounded-md border border-outline-variant shadow-xs whitespace-nowrap"
                >
                  {s.keys}
                </kbd>
              </li>
            ))}
          </ul>
        </div>
      </motion.div>
    </motion.div>
  );
}
