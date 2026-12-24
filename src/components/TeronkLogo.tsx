
interface TeronkLogoProps {
  className?: string;
  size?: number;
  /** Render the filled/solid variant (used on dark or busy backgrounds,
   *  favicons, and anywhere a crisp small-size silhouette is needed). */
  variant?: 'outline' | 'solid';
}

/**
 * Teronk brand mark — "Green Plant Cross" (Internal Design)
 * 
 * A clean, modern agricultural logo featuring:
 * - A rounded square emblem in forest emerald green (#0f5c2e)
 * - A stylized plant/cross symbol representing growth and agriculture
 * - A full elliptical dome (sprout arch) with a center stem, base bar,
 *   and 4 root legs
 * 
 * Matches the app icon (icon-192.png / icon-512.png / favicon.svg).
 * Built on a 24x24 grid so it stays crisp from 16px (favicon) up to hero sizes.
 */
export default function TeronkLogo({ className = "text-primary", size = 44, variant = 'outline' }: TeronkLogoProps) {
  // Brand colors
  const brandGreen = "#0f5c2e";
  const brandWhite = "#ffffff";

  if (variant === 'solid') {
    // Solid variant: Green rounded square with white plant symbol
    // This matches the app icon (icon-192.png)
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        role="img"
        aria-label="Teronk"
      >
        {/* Rounded square background */}
        <rect
          width="22"
          height="22"
          x="1"
          y="1"
          rx="4.8"
          ry="4.8"
          fill={brandGreen}
        />
        {/* Sprout/seed symbol - full elliptical dome */}
        <path
          d="M5.4 16 A6.6 13.2 0 0 1 18.6 16"
          fill="none"
          stroke={brandWhite}
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Center stem */}
        <path d="M12 3.2v10.1" stroke={brandWhite} strokeWidth="1.9" strokeLinecap="round" />
        {/* Base bar */}
        <path d="M4.2 16h15.6" stroke={brandWhite} strokeWidth="1.9" strokeLinecap="round" />
        {/* Roots/legs (2 balanced pairs for crisp small-size legibility) */}
        <path d="M7.5 16v4.8" stroke={brandWhite} strokeWidth="1.9" strokeLinecap="round" />
        <path d="M12 16v4.8" stroke={brandWhite} strokeWidth="1.9" strokeLinecap="round" />
        <path d="M16.5 16v4.8" stroke={brandWhite} strokeWidth="1.9" strokeLinecap="round" />
      </svg>
    );
  }

  // Outline variant: Just the plant symbol for use on light backgrounds
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="Teronk"
    >
      {/* Optional subtle rounded container for outline mode */}
      <rect
        width="22"
        height="22"
        x="1"
        y="1"
        rx="4.8"
        ry="4.8"
        stroke="currentColor"
        strokeWidth="1.6"
        fill="none"
      />
      {/* Sprout/seed symbol - full elliptical dome */}
      <path
        d="M5.4 16 A6.6 13.2 0 0 1 18.6 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Center stem */}
      <path d="M12 3.2v10.1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      {/* Base bar */}
      <path d="M4.2 16h15.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      {/* Roots/legs (3 balanced strokes for crisp small-size legibility) */}
      <path d="M7.5 16v4.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M12 16v4.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M16.5 16v4.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** Horizontal lockup: mark + wordmark, for headers / splash / marketing. */
export function TeronkLogoLockup({
  size = 40, className = "text-primary", showTagline = false, lang = 'ar',
}: { size?: number; className?: string; showTagline?: boolean; lang?: 'ar' | 'en' }) {
  return (
    <div className="flex items-center gap-2.5" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <TeronkLogo size={size} className={className} />
      <div className="flex flex-col justify-center leading-none">
        <span className="font-display font-bold text-lg tracking-tight text-primary">
          {lang === 'ar' ? 'تيرونك' : 'TERONK'}
        </span>
        {showTagline && (
          <span className="font-sans text-3xs font-semibold text-on-surface-variant mt-0.5">
            {lang === 'ar' ? 'السوق الزراعي الذكي' : 'Smart Agri Marketplace'}
          </span>
        )}
      </div>
    </div>
  );
}
