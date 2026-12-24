// ============================================================
//  tests/unit/gdpr-fail-closed.test.ts
// ============================================================
//  V70.2 R11 — static guards on functions/src/compliance/gdpr.ts. The
//  Blaze deletion flow reads Firestore through the Admin SDK, so its
//  behaviour is verified on the emulator/staging; these checks pin the
//  STRUCTURAL guarantees that must never regress:
//    1. every erasure step is fail-closed (no swallowed errors),
//    2. nothing deletes the Auth account before the erasure steps,
//    3. big collections go through the chunked writer (500-write cap),
//    4. a retry after a partial failure is not blocked by the guards.
// ============================================================
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = readFileSync('functions/src/compliance/gdpr.ts', 'utf8');
const start = src.indexOf('export const deleteMyAccount');
const region = src.slice(start);

describe('deleteMyAccount is fail-closed', () => {
  it('found the function', () => { expect(start).toBeGreaterThan(0); });

  it('swallows NO errors except the defensive revokeRefreshTokens call', () => {
    const catches = [...region.matchAll(/\.catch\(/g)].map((m) => region.slice(Math.max(0, m.index! - 80), m.index!));
    // exactly one .catch( allowed, and it belongs to auth.revokeRefreshTokens
    expect(catches).toHaveLength(1);
    expect(catches[0]).toContain('revokeRefreshTokens');
  });

  it('never builds a raw db.batch() (all bulk writes use commitInChunks → ≤450 per batch)', () => {
    expect(region).not.toMatch(/db\.batch\(\)/);
    expect(region).toContain('commitInChunks(');
  });

  it('removes the Auth user only AFTER every erasure stage', () => {
    const authDelete = region.indexOf('auth.deleteUser(uid)');
    expect(authDelete).toBeGreaterThan(0);
    for (const stage of ["stage = 'products'", "stage = 'devices'", "stage = 'notifications'", "stage = 'vendor_verifications'", 'anonymizeByQuery(']) {
      const at = region.lastIndexOf(stage);
      expect(at, `${stage} must exist`).toBeGreaterThan(0);
      expect(at, `${stage} must run before auth.deleteUser`).toBeLessThan(authDelete);
    }
  });

  it('re-reads products AFTER the profile write (no stale guard-time snapshot)', () => {
    const profileWrite = region.indexOf('await profileRef.set({');
    const sweep = region.indexOf('const sweepSnap');
    expect(profileWrite).toBeGreaterThan(0);
    expect(sweep).toBeGreaterThan(profileWrite);
  });

  it('resume mode: guards are skipped when the profile already carries deletedAt', () => {
    expect(region).toContain('if (!alreadyAnonymized) {');
    // the active-listings guard lives INSIDE that block
    const resumeOpen = region.indexOf('if (!alreadyAnonymized) {');
    const guard2 = region.indexOf('── GUARD 2: refuse if caller has active listings');
    const stageProfile = region.indexOf("stage = 'profile'");
    expect(guard2).toBeGreaterThan(resumeOpen);
    expect(guard2).toBeLessThan(stageProfile);
  });

  it('final error is a retryable HttpsError that tells the user the account was NOT deleted yet', () => {
    expect(region).toContain('فلم يُحذف حسابك بعد');
    expect(region).toMatch(/captureException\(err, \{ tags: \{ function: 'deleteMyAccount', stage \} \}\)/);
  });
});

describe('content-creating callables refuse accounts mid-deletion', () => {
  const cfg = readFileSync('functions/src/config.ts', 'utf8');
  it('getServerProfile throws permission-denied when users/{uid}.deletedAt is set', () => {
    const fn = cfg.slice(cfg.indexOf('export async function getServerProfile'));
    expect(fn).toContain('if (d?.deletedAt) accountDeleted = true;');
    expect(fn).toMatch(/if \(accountDeleted\) \{\s*throw new HttpsError\('permission-denied'/);
    // the throw must be OUTSIDE the swallowing try/catch
    expect(fn.indexOf('if (accountDeleted)')).toBeGreaterThan(fn.indexOf('users doc read failed'));
  });
});
