// ============================================================
//  useKeyboardShortcuts — Global keyboard navigation
// ============================================================
//
//  Accessibility: keyboard shortcuts for power users.
//    • Alt+1..6  → navigate between tabs (market/transport/services/add/profile/lands)
//    • Alt+/     → focus search
//    • Alt+t     → toggle theme
//    • Alt+l     → toggle language (ar/en)
//    • Esc       → close any modal (handled by individual modals)
//    • ?         → show shortcuts help (when not in input)
//
//  All shortcuts are documented in the SkipLink tooltip + the
//  help modal (rendered by KeyboardShortcutsHelp component).
// ============================================================

import { useEffect, useCallback } from 'react';

interface UseKeyboardShortcutsParams {
  onNavigate: (tab: string) => void;
  onToggleTheme: () => void;
  onToggleLanguage: () => void;
  onFocusSearch: () => void;
  onShowHelp: () => void;
}

export function useKeyboardShortcuts({
  onNavigate,
  onToggleTheme,
  onToggleLanguage,
  onFocusSearch,
  onShowHelp,
}: UseKeyboardShortcutsParams): void {
  const handleKey = useCallback((e: KeyboardEvent) => {
    // Don't intercept when typing in inputs (except for Esc which is
    // handled by modals themselves)
    const target = e.target as HTMLElement;
    const isInput = target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.isContentEditable ||
                    target.tagName === 'SELECT';

    // Show help with ? (only when not in input)
    if (e.key === '?' && !isInput && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      onShowHelp();
      return;
    }

    // All other shortcuts require Alt
    if (!e.altKey) return;

    const tabMap: Record<string, string> = {
      '1': 'market',
      '2': 'transport',
      '3': 'services',
      '4': 'add',
      '5': 'profile',
      '6': 'lands',
    };

    const mappedTab = tabMap[e.key];
    if (mappedTab) {
      e.preventDefault();
      onNavigate(mappedTab);
      return;
    }

    if (e.key === '/') {
      e.preventDefault();
      onFocusSearch();
      return;
    }

    if (e.key.toLowerCase() === 't') {
      e.preventDefault();
      onToggleTheme();
      return;
    }

    if (e.key.toLowerCase() === 'l') {
      e.preventDefault();
      onToggleLanguage();
      return;
    }
  }, [onNavigate, onToggleTheme, onToggleLanguage, onFocusSearch, onShowHelp]);

  useEffect(() => {
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [handleKey]);
}
