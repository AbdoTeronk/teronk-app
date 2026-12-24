// ============================================================
//  ui/Button.tsx — shared Button primitive
// ============================================================
//
//  V58 — introduced to stop the drift from 194 independently
//  hand-styled <button> elements across 36 files (no two exactly
//  alike). This does NOT replace all of them in one pass — see
//  the migration note at the bottom of this file for why, and
//  how to migrate a screen safely.
//
//  Variants below were reverse-engineered from the most common
//  real patterns already in the codebase (AddProductView, Header,
//  AdminPanel, TeronkLogin, TransportView, etc.) so adopting this
//  component is a pure refactor, not a redesign:
//    - primary   → bg-primary hover:bg-primary-dark text-on-primary
//    - secondary → bg-secondary-strong text-white (AA-safe gold; see
//                  src/index.css V58 comment on --color-secondary-strong)
//    - outline   → border border-outline-variant bg-surface
//    - ghost     → transparent, hover:bg-surface-container
//    - destructive → bg-error text-on-error
//    - icon      → circular, for icon-only buttons (w-9/10/11 h-9/10/11
//                  rounded-full patterns seen throughout)
//
//  Focus rings are NOT reimplemented here — src/index.css already
//  applies a global `button:focus-visible` outline, which this
//  component inherits automatically by rendering a native <button>.
// ============================================================

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'icon';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner in place of the leading icon and disables the button. */
  loading?: boolean;
  /** Stretches the button to the full width of its container. */
  fullWidth?: boolean;
  /** Optional leading icon (hidden while loading — the spinner takes its place). */
  icon?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-primary hover:bg-primary-dark text-on-primary shadow-sm',
  secondary: 'bg-secondary-strong hover:opacity-90 text-white shadow-sm',
  outline: 'border border-outline-variant bg-surface text-on-surface hover:bg-surface-container',
  ghost: 'bg-transparent text-on-surface-variant hover:bg-surface-container',
  destructive: 'bg-error hover:opacity-90 text-on-error shadow-sm',
  // Circular icon button — caller supplies size via the `size` prop; padding
  // is intentionally symmetric (no separate icon-size scale) to match the
  // w-9/10/11 h-9/10/11 rounded-full pattern used across Header/ProfileView/etc.
  icon: 'rounded-full bg-surface-container text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high',
};

const SIZE_CLASSES: Record<ButtonVariant, Record<ButtonSize, string>> = {
  primary: { sm: 'h-9 px-3.5 text-xs', md: 'h-11 px-4 text-sm', lg: 'h-12 px-6 text-base' },
  secondary: { sm: 'h-9 px-3.5 text-xs', md: 'h-11 px-4 text-sm', lg: 'h-12 px-6 text-base' },
  outline: { sm: 'h-9 px-3.5 text-xs', md: 'h-11 px-4 text-sm', lg: 'h-12 px-6 text-base' },
  ghost: { sm: 'h-9 px-3 text-xs', md: 'h-10 px-4 text-sm', lg: 'h-11 px-5 text-base' },
  destructive: { sm: 'h-9 px-3.5 text-xs', md: 'h-11 px-4 text-sm', lg: 'h-12 px-6 text-base' },
  icon: { sm: 'w-9 h-9', md: 'w-10 h-10', lg: 'w-11 h-11' },
};

/**
 * Shared button primitive. Not a global find/replace of every existing
 * <button> — see the migration note at the bottom of this file.
 *
 * @example
 *   <Button variant="primary" icon={<Save className="w-4 h-4" />}>Save</Button>
 *   <Button variant="icon" size="md" aria-label="Close"><X className="w-5 h-5" /></Button>
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    fullWidth = false,
    icon,
    disabled,
    className = '',
    children,
    ...rest
  },
  ref,
) {
  const isDisabled = disabled || loading;
  const isIconOnly = variant === 'icon';

  const classes = [
    'inline-flex items-center justify-center gap-1.5 rounded-xl font-semibold',
    'transition-all active:scale-[.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100',
    'cursor-pointer',
    isIconOnly ? 'rounded-full' : '',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[variant][size],
    fullWidth ? 'w-full' : '',
    className,
  ].filter(Boolean).join(' ');

  return (
    <button ref={ref} className={classes} disabled={isDisabled} aria-busy={loading || undefined} {...rest}>
      {loading ? (
        <Loader2 className={isIconOnly ? 'w-4 h-4 animate-spin' : 'w-4 h-4 animate-spin'} aria-hidden="true" />
      ) : icon}
      {!isIconOnly && children}
      {isIconOnly && !loading && children}
    </button>
  );
});

export default Button;

// ============================================================
//  Migration note (why the other 194 buttons weren't auto-replaced)
// ============================================================
//
//  A repo-wide scan found 194 <button> elements across 36 files with
//  effectively zero exact duplicate className strings — each one has
//  bespoke padding/sizing/gap tailored to its layout context (pill
//  tags, badge-sized icon circles, full-bleed CTAs, etc). A blind
//  regex/codemod pass would risk silent visual regressions across 36
//  screens with no automated way to catch them (no visual regression
//  tests exist in this repo yet).
//
//  This component is the new standard for buttons going forward.
//  To migrate an existing screen safely:
//    1. Open the file, find the <button>.
//    2. Match its existing classes to the closest variant/size above.
//    3. Replace with <Button variant="..." size="...">, keep any
//       one-off classes (e.g. `w-full`, custom margins) in `className`.
//    4. Visually diff the screen (Storybook/manual) before merging.
//  Do this file-by-file/PR-by-PR, not as one bulk change.
