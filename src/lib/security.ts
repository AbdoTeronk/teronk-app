// ============================================================
//  Security helpers — client-side defense-in-depth
// ============================================================
//
//  These helpers complement (do NOT replace) server-side enforcement:
//    • verifyAppCheckToken: validate that App Check is initialized
//      and producing tokens (catches dev misconfiguration early)
//    • sanitizeUserInput: client-side UX-level input trimming
//    • isSafeRedirectTarget: prevent open-redirect via return-to URLs
//    • getCspNonce: future-proof for nonce-based CSP upgrade
//
//  All real security decisions are made server-side (Firestore Rules,
//  Cloud Functions enforceAppCheck, Admin SDK). These helpers exist
//  to fail fast on the client when something is misconfigured, and
//  to add belt-and-suspenders defense against future regressions.
// ============================================================

import { createLogger } from './logger';

const log = createLogger('security');

/**
 * Verifies that App Check is initialized and can produce a token.
 * Returns true if App Check is operational, false otherwise.
 * In dev (no reCAPTCHA key set), this returns false but logs only
 * a debug message — dev builds use a debug token instead.
 */
export async function verifyAppCheck(): Promise<boolean> {
  try {
    // Lazy import to avoid pulling Firebase into the boot path.
    // v36: the firebase module now exposes `getAppCheckInstance` (which
    // lazily initializes App Check on first call) + we import the SDK's
    // `getToken` directly to force-refresh the token.
    const { getAppCheckInstance } = await import('./firebase');
    const { getToken: getAppCheckToken } = await import('firebase/app-check');
    const instance = getAppCheckInstance();
    if (!instance) {
      log.warn('App Check verification skipped — instance not initialized (recaptcha key missing?)');
      return false;
    }
    // Force-refresh the token to verify the provider is working
    await getAppCheckToken(instance, /* forceRefresh */ true);
    log.debug('App Check verified successfully');
    return true;
  } catch (err) {
    // In dev, App Check may not be configured — that's OK, the server
    // still enforces it. In prod, this is a real problem.
    // The `?.` guards a runtime that doesn't populate import.meta.env at
    // all (never happens under Vite/Vitest, which always provide it) —
    // kept as a defensive guard against a non-Vite bundler substituting a
    // bare `import.meta` in the future.
    /* v8 ignore next */
    if (import.meta.env?.DEV) {
      log.debug('App Check not configured in dev (expected)');
    } else {
      log.error('App Check verification failed — production may be misconfigured', err instanceof Error ? err : undefined);
    }
    return false;
  }
}

/**
 * Sanitizes user input for client-side display.
 * NOTE: This is UX-only — the server ALWAYS re-validates via Zod
 * schemas + Cloud Functions. Never trust client-side sanitization
 * for security decisions.
 */
export function sanitizeUserInput(input: string, maxLength = 5000): string {
  if (typeof input !== 'string') return '';
  // Trim leading/trailing whitespace
  let out = input.trim();
  // Enforce max length
  if (out.length > maxLength) {
    out = out.slice(0, maxLength);
  }
  // Strip null bytes (defensive — null bytes can confuse some downstream systems)
  out = out.replace(/\0/g, '');
  // Normalize unicode (NFC) so equivalent strings compare equal
  out = out.normalize('NFC');
  return out;
}

/**
 * Validates that a redirect target is safe (same-origin or one of
 * our allowlisted paths). Prevents open-redirect attacks via
 * ?return_to= or ?redirect= query params.
 */
const SAFE_REDIRECT_PATHS = [
  '/',
  '/market',
  '/profile',
  '/transport',
  '/services',
  '/lands',
  '/privacy',
  '/terms',
];

export function isSafeRedirectTarget(target: string | null | undefined): boolean {
  if (!target || typeof target !== 'string') return false;
  // Reject anything over 200 chars (legit internal redirects are short)
  if (target.length > 200) return false;
  // Must start with / (no protocol-relative URLs)
  if (!target.startsWith('/')) return false;
  // Reject backslashes (some browsers normalize these)
  if (target.includes('\\')) return false;
  // Reject anything that looks like a scheme (//evil.com, /\evil.com)
  if (target.startsWith('//')) return false;
  // Allow exact path matches
  if (SAFE_REDIRECT_PATHS.includes(target)) return true;
  // Allow product detail deep links: /products/{id}
  if (/^\/products\/[a-zA-Z0-9_-]{1,128}$/.test(target)) return true;
  // Allow tab deep links: /?tab=market etc.
  if (/^\/\?tab=(market|transport|services|add|profile|lands|community)$/.test(target)) return true;
  return false;
}

/**
 * Returns a CSP nonce for use in dynamically-injected scripts/styles.
 * Currently unused (we use 'strict-dynamic' instead) but kept here
 * for the future nonce-based CSP upgrade path.
 */
export function getCspNonce(): string | null {
  // Read from meta tag if present
  const meta = document.querySelector('meta[name="csp-nonce"]') as HTMLMetaElement | null;
  if (meta?.content) return meta.content;
  return null;
}

/**
 * Detects if the page is being viewed in an iframe (which our CSP
 * forbids via frame-ancestors 'none'). Used by analytics to flag
 * potential embedding attempts.
 */
export function isFramed(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    // Cross-origin access to window.top throws — that means we ARE framed
    return true;
  }
}

/**
 * Reports a CSP violation to Sentry (via the logger). Called from
 * the document's SecurityPolicyViolationEvent listener (set up in
 * main.tsx).
 */
export function reportCspViolation(violation: SecurityPolicyViolationEvent): void {
  log.warn('CSP violation blocked', {
    blockedURI: violation.blockedURI,
    violatedDirective: violation.violatedDirective,
    documentURI: violation.documentURI,
    lineNumber: violation.lineNumber,
    columnNumber: violation.columnNumber,
    sample: violation.sample?.slice(0, 100), // truncate to avoid log bloat
  });
}
