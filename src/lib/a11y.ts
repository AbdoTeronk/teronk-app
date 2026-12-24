// ============================================================
//  src/lib/a11y.ts — small accessibility helpers
// ============================================================
import type { KeyboardEvent } from 'react';

/**
 * Props that make a non-semantic element (div/span) behave like a button for
 * keyboard + assistive tech users: focusable, announced as a button, and
 * activated with Enter / Space — in addition to the mouse click.
 * Prefer a real <button> where the layout allows; use this for card-like
 * click targets that contain block content.
 */
export function clickableProps(handler: () => void, label?: string) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    ...(label ? { 'aria-label': label } : {}),
    onClick: handler,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      // Ignore key presses that bubbled up from a nested control.
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handler();
      }
    },
  };
}
