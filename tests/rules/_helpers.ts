// ============================================================
//  tests/rules/_helpers.ts — shared setup for the firestore.rules suite
// ============================================================
//
//  All 15 rule-test files in tests/rules/ import from this module.
//  It owns the single TestEnvironment instance (initialized against
//  firestore.rules), the per-test Firestore-clear hook, and the
//  makeUser() helpers that produce authenticated emulator contexts
//  carrying the SAME custom claims the production onUserMfaEnrolled
//  trigger sets on real admin accounts (role + mfaEnabled).
//
//  Why a shared module (vs. each file re-initializing): the emulator
//  test environment binds to a single Firestore port (8080) + project
//  id. Initializing it twice throws. Splitting the legacy 669-line
//  tests/firestore.rules.test.ts into 15 domain-focused files would
//  have required duplicating the beforeAll/afterAll/beforeEach block
//  in every file — and worse, only the FIRST file's initializeTestEnvironment
//  call would succeed, the rest would fail with "port in use".
//
//  Solution: this module owns `testEnv` as a module-level singleton.
//  Each test file imports `setupTestEnv` (called once in a top-level
//  beforeAll) + the `seed` / `ownerDb` / `strangerDb` / `adminMfaDb`
//  helpers. The vitest runner invokes each file in the SAME process
//  (firebase emulators:exec boots the emulator once, then vitest runs
//  every file under tests/rules/ sequentially), so the singleton
//  pattern is safe.
// ============================================================

import { beforeAll, afterAll, beforeEach } from 'vitest';
import * as fs from 'node:fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

// Re-exported so test files don't need a second import line.
export { assertFails, assertSucceeds };

const PROJECT_ID = 'teronk-rules-test';
const RULES_PATH = 'firestore.rules';

let testEnv: RulesTestEnvironment | null = null;

/**
 * Initialize the rules-test environment against firestore.rules.
 * Called once per test file (the underlying Firebase emulator is
 * shared across files because vitest runs in a single process under
 * `firebase emulators:exec`). The first invocation wins; subsequent
 * calls in the same process return the cached `testEnv`.
 */
export function setupTestEnv(): void {
  beforeAll(async () => {
    if (testEnv) return;
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(RULES_PATH, 'utf8'),
        host: 'localhost',
        port: 8080,
      },
    });
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
      testEnv = null;
    }
  });

  beforeEach(async () => {
    if (testEnv) {
      await testEnv.clearFirestore();
    }
  });
}

function env(): RulesTestEnvironment {
  if (!testEnv) {
    throw new Error(
      'Rules test environment not initialized. Did you forget to call setupTestEnv() in beforeAll?',
    );
  }
  return testEnv;
}

/**
 * V70.2 R9: an authenticated context for an ARBITRARY uid + claims —
 * used by the deleted-account rules tests (an account whose Firestore
 * profile carries deletedAt but whose Auth session/token still works,
 * exactly the "deletion in progress" window).
 */
export function customDb(uid: string, claims: Record<string, unknown> = {}) {
  return env().authenticatedContext(uid, claims).firestore();
}

// ─── Canonical UIDs ────────────────────────────────────────────────────────
//  Reused across every test file so the role × MFA matrix is consistent.
// OWNER    — a regular user (no admin role, no MFA).
// STRANGER — another regular user, used as the "not the owner" principal.
// ADMIN / MODERATOR / SUPER_ADMIN — admin UIDs paired with custom claims.
export const OWNER = 'owner-uid';
export const STRANGER = 'stranger-uid';
export const ADMIN = 'admin-uid';
export const MODERATOR = 'mod-uid';
export const SUPER_ADMIN = 'super-uid';

/**
 * Seeds data as the Admin SDK (bypassing rules entirely). Used to
 * pre-populate documents before a test asserts a rule outcome on a
 * client-context read/write. The seed callback receives the admin
 * Firestore instance.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function seed(fn: (db: any) => Promise<void>): Promise<void> {
  await env().withSecurityRulesDisabled(async (adminCtx) => {
    await fn(adminCtx.firestore());
  });
}

// ─── Client-context Firestore handles ──────────────────────────────────────
//
//  Each helper returns a fresh Firestore instance bound to a specific
//  authenticated identity. The custom-claims object mirrors what the
//  production onUserMfaEnrolled trigger sets on real admin accounts:
//    - `role`         : 'admin' | 'moderator' | 'super_admin'
//    - `mfaEnabled`   : true | false (server-set enrollment cache)
//    - `firebase.sign_in_second_factor`: present only after MFA sign-in
//  firestore.rules requires BOTH claims for privileged access
//  — see the userRole() + adminMfaVerified() helpers in the rules file.
//
//  `email_verified: true` is included below because it's Firebase Auth's
//  own standard ID-token claim (not a custom one we set) and OWNER/STRANGER
//  represent normal verified users in every test that isn't specifically
//  about the email-verification gate itself — see unverifiedOwnerDb /
//  unverifiedStrangerDb for that gate's own tests.

export const ownerDb = () => env().authenticatedContext(OWNER, { email_verified: true }).firestore();
export const strangerDb = () => env().authenticatedContext(STRANGER, { email_verified: true }).firestore();
export const anonDb = () => env().unauthenticatedContext().firestore();

/**
 * Same identities as ownerDb()/strangerDb() but WITHOUT the email_verified
 * claim — simulates a signed-up-but-not-yet-verified account. Used only by
 * tests for rules that specifically gate on request.auth.token.email_verified
 * (products, comments, reviews, vendor_reviews, vendor_verifications,
 * promotion_requests — see each match block's "email_verified" condition).
 */
export const unverifiedOwnerDb = () => env().authenticatedContext(OWNER, { email_verified: false }).firestore();
export const unverifiedStrangerDb = () => env().authenticatedContext(STRANGER, { email_verified: false }).firestore();

/**
 * An admin whose token proves both MFA enrollment and a completed
 * second-factor sign-in. Used for privileged read/write happy paths.
 */
export const adminMfaDb = (role: 'admin' | 'moderator' | 'super_admin' = 'admin') =>
  env().authenticatedContext(
    role === 'super_admin' ? SUPER_ADMIN : role === 'moderator' ? MODERATOR : ADMIN,
    { role, mfaEnabled: true, firebase: { sign_in_second_factor: 'totp' } },
  ).firestore();

/**
 * An admin WITHOUT the mfaEnabled claim — simulates a stolen-password
 * attacker (valid credentials, no second factor). Every readAdminData() /
 * hasAdminPermission() gate MUST reject this context.
 */
export const adminNoMfaDb = (role: 'admin' | 'moderator' | 'super_admin' = 'admin') =>
  env().authenticatedContext(
    role === 'super_admin' ? SUPER_ADMIN : role === 'moderator' ? MODERATOR : ADMIN,
    { role },
  ).firestore();

/**
 * An admin WITH mfaEnabled AND a freshly-stamped `iat` claim. Needed for
 * rules that go through recentMfaAuth() (the 5-minute auth_time window —
 * e.g. /config writes and manage_admins user updates): createMockUserToken
 * derives auth_time from `iat` and defaults BOTH to 0 when the test doesn't
 * pass one, so without this stamp EVERY emulator context looks like a
 * 55-years-stale login and recentMfaAuth() rejects it. Real Firebase ID
 * tokens always carry a fresh auth_time, so the mock token must too — this
 * is a test-simulation fix, not a rules change.
 */
export const adminRecentMfaDb = (role: 'admin' | 'moderator' | 'super_admin' = 'admin') =>
  env().authenticatedContext(
    role === 'super_admin' ? SUPER_ADMIN : role === 'moderator' ? MODERATOR : ADMIN,
    { role, mfaEnabled: true, firebase: { sign_in_second_factor: 'totp' }, iat: Math.floor(Date.now() / 1000) },
  ).firestore();

/**
 * A previously-MFA'd admin whose second factor was just revoked. The
 * onUserMfaEnrolled trigger clears the claim AND revokes refresh tokens,
 * but a stolen ID token (captured before revocation) can still be replayed
 * for up to 1h. readAdminData() MUST reject this — the claim is gone.
 */
export const revokedMfaDb = (role: 'admin' | 'moderator' | 'super_admin' = 'admin') =>
  env().authenticatedContext(
    role === 'super_admin' ? SUPER_ADMIN : role === 'moderator' ? MODERATOR : ADMIN,
    { role, mfaEnabled: false },
  ).firestore();
