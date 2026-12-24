// ============================================================
//  V21 Phase 21 — useFocusTrap
// ============================================================
//
//  A tiny focus-trap for modal dialogs. On mount (when `active` is
//  true) it (a) records the currently-focused element so it can be
//  restored on close, (b) moves focus to the first focusable element
//  inside the trap container, and (c) captures Tab / Shift+Tab so
//  focus never leaves the dialog. On deactivate, focus is returned
//  to the original trigger — required for WCAG 2.2 SC 2.4.3.
//
//  Pass a ref to the trap's outermost element. The hook is a no-op
//  when `active` is false or the ref is unattached.
// ============================================================

import { useEffect, useRef, type RefObject } from 'react';

// Elements that count as "focusable" for tab order. <a> requires an
// href; <input>/<button>/<select>/<textarea> must not be disabled.
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusable(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

/**
 * Activates a focus trap on the container referenced by `ref` while
 * `active` is true. Restores focus to the prior element on deactivate.
 */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  onEscape?: () => void,
): void {
  // Keep the latest handler in a ref so a new inline callback each render
  // does NOT re-run the effect (which would re-steal focus).
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const root = ref.current;
    if (!root) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;

    // Move focus into the trap on the next tick so children have a
    // chance to mount (motion.div, AnimatePresence, etc.).
    const initialTimer = window.setTimeout(() => {
      const focusables = getFocusable(root);
      const first = focusables[0];
      if (first) {
        first.focus();
      } else {
        // No interactive child — focus the container itself so screen
        // readers land inside the dialog.
        root.setAttribute('tabindex', '-1');
        root.focus();
      }
    }, 0);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && escapeRef.current) {
        e.stopPropagation();
        escapeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusables = getFocusable(root);
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;
      const current = document.activeElement as HTMLElement | null;

      if (e.shiftKey) {
        if (current === first || !root.contains(current)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (current === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    root.addEventListener('keydown', onKey);

    return () => {
      window.clearTimeout(initialTimer);
      root.removeEventListener('keydown', onKey);
      // Restore focus to whatever opened the modal.
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };
  }, [ref, active]);
}
