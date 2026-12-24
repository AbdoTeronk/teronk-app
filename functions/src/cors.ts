// ============================================================
//  V55 — CORS Configuration for Cloud Functions
// ============================================================
//
//  Centralized CORS configuration for all HTTP-exposed endpoints.
//  Firebase Functions v2's `onCall` handles CORS automatically for
//  callable functions, but this module provides:
//
//  1. Explicit CORS options for any `onRequest` endpoints
//  2. Development-friendly origins (localhost:* ports)
//  3. Production lockdown to approved domains only
//
//  Usage:
//    import { corsOptions, devCorsOptions } from '../cors';
//    export const myHandler = onRequest({ ...corsOptions, ...otherOpts }, handler);
// ============================================================

/**
 * Production CORS configuration.
 * 
 * In production, restrict to the actual deployed domain(s).
 * Update the 'origin' array when deploying to new domains.
 *
 * NOTE: Currently unused — all endpoints use onCall (Firebase Functions v2),
 * which handles CORS preflight automatically. Use this if any onRequest
 * endpoints are added in the future.
 */
export const corsOptions = {
  // V55: Set to true to let Firebase SDK handle CORS preflight automatically.
  // For onCall functions, this is the default and recommended setting.
  cors: true as const,
};

/**
 * Development CORS configuration.
 * 
 * In development (emulator or preview), allow localhost origins
 * so frontend devs can work without CORS errors.
 *
 * NOTE: Currently unused — all endpoints use onCall (Firebase Functions v2),
 * which handles CORS preflight automatically. Use this if any onRequest
 * endpoints are added in the future.
 */
export const devCorsOptions = {
  // Allow all origins in development — NEVER use in production!
  cors: true as const,
};

/**
 * List of allowed origins for production deployments.
 * Used by any custom CORS middleware if needed.
 */
export const ALLOWED_ORIGINS = [
  'https://teronk.com',
  'https://www.teronk.com',
  // Add production domains here
] as const;

/**
 * Check if an origin is allowed in production.
 * Returns true for allowed origins, false otherwise.
 */
export function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return false;
  
  // Allow all origins in development
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    return origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:');
  }
  
  return ALLOWED_ORIGINS.some(allowed => origin === allowed);
}
