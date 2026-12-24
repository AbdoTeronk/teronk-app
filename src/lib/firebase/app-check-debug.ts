// ============================================================
//  firebase/app-check-debug.ts — pure helpers for App Check DEBUG mode
// ============================================================
//
//  No Firebase imports on purpose: these are plain functions so they can be
//  unit-tested without mocking the SDK (see tests/unit/app-check-debug.test.ts).
// ============================================================

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * True when `token` is a well-formed random (version-4) UUID.
 *
 * A debug token registered in Firebase Console lets ANYONE who knows it mint
 * valid App Check tokens (it bypasses attestation entirely), so it must be
 * unguessable: generate it with `crypto.randomUUID()`, never type one by hand.
 */
export function isUuidV4(token: string): boolean {
  return UUID_V4.test(token);
}

export interface AppCheckFailureInfo {
  /** HTTP status of the failed token exchange, when the SDK reports one. */
  httpStatus: number | null;
  /** Human-readable, actionable explanation for the developer console. */
  hint: string;
}

/**
 * Turns the SDK's terse token-exchange error into something actionable.
 * Never throws, whatever it is given.
 */
export function describeAppCheckFailure(err: unknown): AppCheckFailureInfo {
  const e = (err ?? {}) as { code?: unknown; customData?: { httpStatus?: unknown } };
  const status = typeof e.customData?.httpStatus === 'number' ? e.customData.httpStatus : null;

  if (status === 403) {
    return {
      httpStatus: 403,
      hint:
        'App Check rejected the DEBUG token (HTTP 403 on exchangeDebugToken) — reCAPTCHA is not involved in debug mode. ' +
        'Likely causes, in order: ' +
        '(1) the token is not registered: Firebase Console → App Check → Apps → <this web app> → ⋮ → "Manage debug tokens" → Add ' +
        '(also the case if it was deleted, e.g. after rotating a leaked token while .env.local still holds the old value); ' +
        '(2) the "Firebase App Check API" is disabled for the Google Cloud project; ' +
        '(3) the browser API key is restricted and does not allow the Firebase App Check API. ' +
        'Until fixed, Firestore/Auth requests go out WITHOUT an App Check token — fine while enforcement is OFF, ' +
        'but they will be rejected once enforcement is ON.',
    };
  }

  return {
    httpStatus: status,
    hint:
      'App Check could not obtain a token' +
      (typeof e.code === 'string' ? ` (${e.code})` : '') +
      (status !== null ? `, HTTP ${status}` : '') +
      '. Check the browser Network tab for the failing exchange request.',
  };
}
