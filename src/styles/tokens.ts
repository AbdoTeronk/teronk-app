// Design System Tokens — Single Source of Truth
// Teronk V50 Production Hardening
// All design values MUST be imported from this file — no magic numbers in components.

export const tokens = {
  // NOTE: these mirror the CSS custom properties defined in src/index.css
  // ("Forest Emerald & Saffron Gold" v5 — see BRAND_IDENTITY.md). Keep the
  // two in sync — src/index.css is the runtime source of truth (it also
  // has light/dark variants this static object can't express), this file
  // exists for contexts that need a plain JS/TS value instead of a CSS var.
  colors: {
    primary: '#0f5c2e',      // Forest emerald — brand color, CTAs, logo
    secondary: '#b8860b',    // Saffron gold — containers, borders, decorative icons (NOT AA-safe as text; see secondaryText/secondaryStrong)
    secondaryText: '#7d5807', // Gold, darkened for use AS text color (AA-safe, 5.2:1+)
    secondaryStrong: '#7d5807', // Gold, darkened for solid-fill buttons with white text (AA-safe, 6.4:1)
    tertiary: '#a8501e',     // Burnt terracotta — services/logistics accents
    accent: '#1f6fa0',       // Petrol steel blue — transport/logistics elements (V56: was #0d6efd, drifted from index.css — resynced)
    sponsored: '#7a2138',    // Deep wine burgundy — VIP/sponsored listings
    background: '#fdfcf7',   // Warm cream — page background
    surface: '#ffffff',      // Cards, panels, elevated surfaces
    text: '#0a0a08',         // Primary text
    textSecondary: '#3f3d33', // Secondary text
    border: '#e8e4cb',       // Borders, dividers
    error: '#c1272d',        // Error states, destructive actions
    success: '#107a63',      // Success states, confirmations (audit fix: was #15803d, too close in hue to `primary` — resynced with index.css)
    warning: '#d97706',      // Warning states, cautions (was aliased to secondary/gold — index.css defines a distinct warning token)
    info: '#4f46e5',         // Informational states (audit fix: was #0284c7, too close in hue to `accent` — resynced with index.css)

    // Semantic aliases for clarity
    destructive: '#c1272d',
    muted: '#9CA3AF',
    subtle: '#f1eedd',

    // Overlay colors
    overlay: 'rgba(0, 0, 0, 0.5)',     // Modal backdrop
    overlayLight: 'rgba(0, 0, 0, 0.1)', // Hover states

    // Status colors for data visualization
    status: {
      active: '#0f5c2e',
      inactive: '#9CA3AF',
      pending: '#d97706',
      error: '#c1272d',
      info: '#4f46e5', // audit fix: resynced with colors.info above
    },
  },
  
  spacing: {
    xs: '0.25rem',    // 4px — tight spacing, icon gaps
    sm: '0.5rem',     // 8px — small gaps, padding
    md: '1rem',       // 16px — standard padding, gaps
    lg: '1.5rem',     // 24px — section padding
    xl: '2rem',       // 32px — large sections
    '2xl': '3rem',    // 48px — page sections
    '3xl': '4rem',    // 64px — hero sections
    '4xl': '6rem',    // 96px — major spacing
  },
  
  radius: {
    sm: '0.25rem',   // 4px — small elements, inputs
    md: '0.5rem',    // 8px — cards, buttons
    lg: '1rem',      // 16px — large cards, modals
    xl: '1.5rem',    // 24px — hero elements
    full: '9999px',  // Pills, avatars, badges
  },
  
  shadows: {
    sm: '0 1px 2px rgba(0, 0, 0, 0.05)',           // Subtle elevation
    md: '0 4px 6px -1px rgba(0, 0, 0, 0.07)',      // Standard cards
    lg: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',     // Dropdowns, popovers
    xl: '0 20px 25px -5px rgba(0, 0, 0, 0.15)',    // Modals
    '2xl': '0 25px 50px -12px rgba(0, 0, 0, 0.25)', // Heavy modals
    inner: 'inset 0 2px 4px rgba(0, 0, 0, 0.06)',  // Pressed states
    focus: '0 0 0 3px rgba(15, 92, 46, 0.4)',      // Focus rings (primary)
    error: '0 0 0 3px rgba(193, 39, 45, 0.4)',      // Error focus rings
  },
  
  typography: {
    fontFamily: {
      sans: ['Cairo', 'sans-serif'],
      mono: ['JetBrains Mono', 'Cairo', 'monospace'],
      display: ['Cairo', 'sans-serif'],
    },
    fontSize: {
      xs: '0.75rem',     // 12px — captions, labels
      sm: '0.875rem',    // 14px — secondary text, small buttons
      base: '1rem',      // 16px — body text (default)
      lg: '1.125rem',    // 18px — lead text, large body
      xl: '1.25rem',     // 20px — headings h4-h6
      '2xl': '1.5rem',   // 24px — heading h3
      '3xl': '1.875rem', // 30px — heading h2
      '4xl': '2.25rem',  // 36px — heading h1
      '5xl': '3rem',     // 48px — display text
    },
    fontWeight: {
      normal: '400',
      medium: '500',
      semibold: '600',
      bold: '700',
    },
    lineHeight: {
      tight: '1.25',
      normal: '1.5',
      relaxed: '1.75',
    },
    letterSpacing: {
      tight: '-0.025em',
      normal: '0em',
      wide: '0.025em',
      wider: '0.05em',
    },
  },
  
  breakpoints: {
    sm: '320px',   // Small phone (iPhone SE)
    md: '375px',   // Standard phone
    lg: '390px',   // iPhone 14
    xl: '430px',   // iPhone 14 Pro Max, Android large
    '2xl': '768px',  // Tablet portrait
    '3xl': '1024px', // Tablet landscape / small desktop
    '4xl': '1440px', // Large desktop
  },
  
  zIndex: {
    base: 0,
    dropdown: 100,
    sticky: 200,
    modal: 300,
    popover: 400,
    tooltip: 500,
    toast: 600,
    overlay: 700,
    max: 9999,
  },
  
  transitions: {
    fast: '150ms ease-in-out',
    normal: '250ms ease-in-out',
    slow: '350ms ease-in-out',
    bounce: '500ms cubic-bezier(0.34, 1.56, 0.64, 1)',
  },
  
  animation: {
    duration: {
      fast: '150ms',
      normal: '250ms',
      slow: '350ms',
      slower: '500ms',
    },
    easing: {
      default: 'cubic-bezier(0.4, 0, 0.2, 1)',
      in: 'cubic-bezier(0.4, 0, 1, 1)',
      out: 'cubic-bezier(0, 0, 0.2, 1)',
      bounce: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
    },
  },
} as const;

// Type exports for TypeScript consumers
export type Tokens = typeof tokens;
export type Color = typeof tokens.colors;
export type Spacing = typeof tokens.spacing;
export type Radius = typeof tokens.radius;
export type Shadow = typeof tokens.shadows;
export type Typography = typeof tokens.typography;
export type Breakpoint = typeof tokens.breakpoints;
export type ZIndex = typeof tokens.zIndex;

// CSS custom property generator (for runtime theming if needed)
export function toCssCustomProperties(prefix = 'tk'): Record<string, string> {
  const flatten = (obj: Record<string, unknown>, path = ''): Record<string, string> => {
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(obj)) {
      const cssVar = `--${prefix}-${path ? `${path}-` : ''}${key}`;
      if (typeof value === 'object' && value !== null) {
        Object.assign(result, flatten(value as Record<string, unknown>, path ? `${path}-${key}` : key));
      } else {
        result[cssVar] = String(value);
      }
    }
    return result;
  };
  return flatten(tokens);
}

// Utility: Get a token value by path (e.g., getToken('colors.primary'))
export function getToken(path: string): string {
  const parts = path.split('.');
  let current: unknown = tokens;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      throw new Error(`Invalid token path: ${path}`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  if (typeof current !== 'string') {
    throw new Error(`Token path does not resolve to a string value: ${path}`);
  }
  return current;
}

export default tokens;
