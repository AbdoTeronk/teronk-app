// ============================================================
//  network-error.ts — shared CORS/network error classification
// ============================================================
//
//  Extracted from consent.ts's local isNetworkError (V48) so the same
//  detection logic can be reused wherever a Cloud Function call needs to
//  distinguish "server rejected the request" (permission-denied,
//  invalid-argument, etc. — a real bug, always surfaced) from "the
//  request never reached the server" (CORS preflight blocked, offline,
//  DNS failure, timeout — expected in local dev against a deployed
//  backend, and safe to degrade gracefully for non-critical calls).
//
//  Firebase's httpsCallable throws a generic TypeError("Failed to fetch")
//  (or platform-specific equivalents) when the browser's CORS preflight
//  is rejected — there's no structured error code to check, only the
//  message text.
// ============================================================

/** True if `err` is a CORS / network / timeout failure, not a server-side logic error. */
export function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request') ||
    msg.includes('load failed') ||
    msg.includes('preflight') ||
    msg.includes('cors') ||
    msg.includes('access-control') ||
    msg.includes('blocked by cors policy')
  );
}

/** True when running in Vite dev mode (import.meta.env.DEV). */
export function isDevMode(): boolean {
  return import.meta.env?.DEV === true;
}
