// ============================================================
//  useDarkMode — Dark mode state hook (extracted from App.tsx)
// ============================================================
//
//  Encapsulates dark/light theme management:
//    • Initialize from localStorage('teronk_theme')
//    • Fall back to prefers-color-scheme media query
//    • Toggle document.documentElement classList ('dark' / 'light')
//    • Persist to localStorage on toggle
//
//  Returns a stable object so consumers can destructure without
//  triggering re-renders on every render cycle.
//
//  AUDIT FIX: the dark-mode toggle button moved out of App.tsx's fixed
//  floating button (always-on-top on every page) and into ProfileEditor,
//  mirroring how the language switcher was already moved there (see the
//  comment in ProfileEditor.tsx). That means useDarkMode() is now called
//  from TWO places at once — App.tsx (for the Alt+T keyboard shortcut)
//  and ProfileEditor (for the new in-editor toggle) — and without cross-
//  instance sync, each call kept its own independent `useState`, so
//  toggling in one place wouldn't update the other's `darkMode` boolean
//  until it remounted (the DOM class + localStorage were still correct,
//  but a stale Sun/Moon icon or switch position could show briefly).
//  Fixed the same way useLocale() already solves this for language: a
//  window CustomEvent that every hook instance listens for.
// ============================================================

import { useState, useEffect, useCallback, useRef } from 'react';
import { createLogger } from '../lib/logger';

const log = createLogger('useDarkMode');

const THEME_EVENT = 'teronk:theme-change';

export interface UseDarkModeResult {
  darkMode: boolean;
  toggleDarkMode: () => void;
}

export function useDarkMode(): UseDarkModeResult {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const stored = localStorage.getItem('teronk_theme');
    if (stored === 'dark') return true;
    if (stored === 'light') return false;
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  // BUGFIX: broadcasting (dispatchEvent/localStorage/log) used to happen
  // inside the setState *updater function* passed to toggleDarkMode. React
  // invokes updater functions during the render phase (and twice in dev
  // StrictMode), so that side effect fired mid-render and synchronously
  // called setState on every OTHER useDarkMode() instance (e.g. App.tsx) —
  // producing "Cannot update a component (App) while rendering a different
  // component (ProfileEditor)" and, under StrictMode's double-invoke,
  // "Maximum update depth exceeded". Fix: keep the updater pure and do all
  // side effects in a useEffect that runs after commit. `skipBroadcast`
  // prevents that effect from re-dispatching the event when the state
  // change came FROM the event (avoids an instance-to-instance echo loop).
  const skipBroadcast = useRef(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    document.documentElement.classList.toggle('light', !darkMode);
    localStorage.setItem('teronk_theme', darkMode ? 'dark' : 'light');
    log.debug('Theme toggled', { theme: darkMode ? 'dark' : 'light' });
    if (!skipBroadcast.current) {
      window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: darkMode }));
    }
    skipBroadcast.current = false;
  }, [darkMode]);

  // Stay in sync with any OTHER useDarkMode() instance's toggle (see the
  // file-level comment above) — without this, this instance's `darkMode`
  // would only reflect its own toggles, not ones made elsewhere.
  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      skipBroadcast.current = true;
      setDarkMode(detail);
    };
    window.addEventListener(THEME_EVENT, onChange);
    return () => window.removeEventListener(THEME_EVENT, onChange);
  }, []);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => !prev);
  }, []);

  return { darkMode, toggleDarkMode };
}
