// ============================================================
//  R12 release guards — structural checks that must never regress.
//  (gdpr.ts / the admin script run against Admin SDK + emulator in staging;
//  these pin the guarantees that review round R12 fixed.)
// ============================================================
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { erasureCardText, erasurePolicyText, erasureBase } from '../../src/lib/privacy-disclosure';

const gdpr = readFileSync('functions/src/compliance/gdpr.ts', 'utf8');
const exportFn = gdpr.slice(gdpr.indexOf('export const exportMyData'), gdpr.indexOf('export const deleteMyAccount'));
const deleteFn = gdpr.slice(gdpr.indexOf('export const deleteMyAccount'));

describe('set-admin-claim.mjs — no forged MFA', () => {
  const src = readFileSync('functions/scripts/set-admin-claim.mjs', 'utf8');
  const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

  it('never writes a literal mfaEnabled: true', () => {
    expect(code).not.toMatch(/mfaEnabled:\s*true/);
    expect(code).toMatch(/mfaEnabled:\s*factors\s*>\s*0/);
  });
  it('refuses accounts with no enrolled factor, with no bypass variable left', () => {
    expect(code).toContain('factors < 1');
    expect(code).not.toContain('NO_MFA_OK');
    expect(code).not.toContain('withoutMfa');
  });
  it('the old bypass flag is rejected (exit 1) before any Firebase call', () => {
    const r = spawnSync('node', ['scripts/set-admin-claim.mjs', '--email', 'a@b.co', '--role', 'admin', '--i-accept-admin-without-mfa'],
      { cwd: 'functions', encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('was removed');
  });
});

describe('deleteMyAccount (Blaze) — R12', () => {
  it('uses the proportional re-auth gate, not the MFA-for-everyone gate', () => {
    expect(deleteFn).toContain('requireRecentReauth(uid');
    expect(gdpr).not.toMatch(/\brequireRecentMfa\b/);
  });

  it('writes the audit record BEFORE auth.deleteUser, fail-closed and idempotent', () => {
    const audit = deleteFn.indexOf("stage = 'audit'");
    const create = deleteFn.indexOf('auditRef.create(');
    const del = deleteFn.indexOf('auth.deleteUser(uid)');
    expect(audit).toBeGreaterThan(0);
    expect(create).toBeGreaterThan(audit);
    expect(del).toBeGreaterThan(create);
    expect(deleteFn).toContain('DELETE_MY_ACCOUNT_${uid}'); // deterministic id → retries don't duplicate
  });

  it('nothing after auth.deleteUser can fail the call: bookkeeping is best-effort', () => {
    const del = deleteFn.indexOf('auth.deleteUser(uid)');
    const tail = deleteFn.slice(del);
    expect(tail).toContain("phase: 'auth_deleted'");
    // the post-delete audit update sits inside its own try/catch
    const upd = tail.indexOf("phase: 'auth_deleted'");
    expect(tail.lastIndexOf('try {', upd)).toBeGreaterThan(tail.indexOf('revokeRefreshTokens'));
    expect(tail).not.toMatch(/admin_audit_logs'\)\.add\(/); // the old post-deletion .add() is gone
  });

  it('if anything still throws after the Auth user is gone, the caller gets SUCCESS', () => {
    expect(deleteFn).toContain('let authDeleted = false;');
    expect(deleteFn).toMatch(/authDeleted = true;\s*\n\s*\} catch/);
    const c = deleteFn.indexOf('if (authDeleted) {');
    expect(c).toBeGreaterThan(0);
    expect(deleteFn.slice(c, c + 700)).toContain('return { success: true');
  });
});

describe('exportMyData — R12', () => {
  it('includes product comments + reviews written on other users’ pages', () => {
    expect(gdpr).toContain("db.collectionGroup('comments').where('uid', '==', uid)");
    expect(gdpr).toContain("db.collectionGroup('reviews').where('reviewerId', '==', uid)");
    expect(gdpr).toContain("'productComments'");
    expect(gdpr).toContain("'productReviews'");
  });
  it('no longer refuses large accounts (the 500-doc cap is gone) — it pages instead', () => {
    expect(exportFn).not.toMatch(/totalDocs\s*>\s*500/);
    expect(exportFn).not.toContain("'failed-precondition'");
    expect(exportFn).toContain('buildExportPage(');
    expect(exportFn).toContain('next: page.next');
  });
  it('burns the daily export quota only when the export COMPLETES', () => {
    const final = exportFn.indexOf('if (page.next === null)');
    expect(final).toBeGreaterThan(0);
    // the only writeRateLimit(tx, state) for 'export' is inside the final-page block
    expect(exportFn.indexOf("readRateLimit(tx, uid, 'export');")).toBeLessThan(final); // read-only check on every page
    expect(exportFn.slice(final)).toContain("readRateLimit(tx, uid, 'export')");
    expect(exportFn.slice(final)).toContain('writeRateLimit(tx, state)');
  });
  it('every section query is bound to the caller uid (a forged cursor cannot widen scope)', () => {
    const where = [...gdpr.matchAll(/\.where\('(\w+)', '==', uid\)/g)].length;
    expect(where).toBeGreaterThanOrEqual(11);
    expect(gdpr).not.toMatch(/\.where\('\w+', '==', (req|cursor)/);
  });
  it('device FCM tokens are still stripped from the export', () => {
    expect(gdpr).toContain('const { token: _token, ...rest } = d.data()');
  });
});

describe('Service Worker version is derived from the single source of truth', () => {
  const version = /APP_VERSION\s*=\s*'(\d+\.\d+\.\d+)'/.exec(readFileSync('src/lib/version.ts', 'utf8'))![1];
  it('package.json, functions/package.json and version.ts agree', () => {
    expect(JSON.parse(readFileSync('package.json', 'utf8')).version).toBe(version);
    expect(JSON.parse(readFileSync('functions/package.json', 'utf8')).version).toBe(version);
  });
  it('sw.js has no hand-written version, only the build-time token', () => {
    const sw = readFileSync('public/sw.js', 'utf8');
    expect(sw).toContain("const BUILD_VERSION = '__TERONK_BUILD_VERSION__';");
    expect(sw).not.toMatch(/CACHE_VERSION\s*=\s*'v\d+'/);
  });
  it('vite stamps the token from version.ts and build-guard re-checks dist/sw.js', () => {
    const vite = readFileSync('vite.config.ts', 'utf8');
    expect(vite).toContain('swVersionPlugin()');
    expect(vite).toContain('src/lib/version.ts');
    expect(readFileSync('scripts/build-guard.mjs', 'utf8')).toContain('__TERONK_BUILD_VERSION__');
  });
});

describe('deletion wording is one source for the policy page and the settings card', () => {
  it('both tiers: card + policy share the same base sentence', () => {
    for (const lang of ['ar', 'en'] as const) {
      for (const limited of [true, false]) {
        expect(erasureCardText(lang, limited)).toContain(erasureBase(lang));
        expect(erasurePolicyText(lang, limited, 'x@y.co')).toContain(erasureBase(lang));
      }
    }
  });
  it('free tier: both disclose that questions + answers keep name and photo', () => {
    expect(erasureCardText('ar', true)).toContain('وأسئلتك وإجاباتك');
    expect(erasurePolicyText('ar', true, 'x@y.co')).toContain('وأسئلتك وإجاباتك');
    expect(erasureCardText('en', true)).toContain('questions and answers');
    expect(erasurePolicyText('en', true, 'x@y.co')).toContain('questions and answers');
    expect(erasurePolicyText('en', true, 'x@y.co')).toContain('x@y.co');
  });
  it('full tier: neither carries the free-tier exception, both promise anonymization', () => {
    expect(erasureCardText('en', false)).not.toContain('Note: in this release');
    expect(erasureCardText('en', false)).toContain('replaced with an anonymous label');
    expect(erasurePolicyText('ar', false, 'x@y.co')).not.toContain('استثناء في هذا الإصدار');
  });
  it('AccountSettings renders from the shared module (no private copy of the sentence)', () => {
    const card = readFileSync('src/components/AccountSettings.tsx', 'utf8');
    expect(card).toContain('erasureCardText(lang, FREE_TIER_MODE)');
    expect(card).not.toContain('يتم إخفاء بياناتك الشخصية وحذف حساب المصادقة');
  });
});

describe('adding a listing must open the LISTING tab, not the sponsored tab', () => {
  it('the handler ignores non-string package ids (a click event is not a package)', () => {
    const app = readFileSync('src/App.tsx', 'utf8');
    expect(app).toContain("typeof packageId === 'string' && packageId ? packageId : null");
    expect(app).not.toContain('setPendingPackageId(packageId ?? null)');
  });
  it('MarketplaceView calls onAddProductClick() with no arguments', () => {
    const mv = readFileSync('src/components/MarketplaceView.tsx', 'utf8');
    expect(mv).toContain('onClick={() => onAddProductClick()}');
    expect(mv).not.toMatch(/onClick=\{onAddProductClick\}/);
  });
});

import { toDownloadUrl } from '../../src/lib/media-download';
describe('R13 guards', () => {
  it('verified_transactions read tolerates non-existent docs', () => {
    const rules = readFileSync('firestore.rules', 'utf8');
    const blk = rules.slice(rules.indexOf('match /verified_transactions/{txId}'));
    expect(blk.slice(0, blk.indexOf('allow create'))).toContain('resource == null');
  });
  it('toDownloadUrl forces attachment on Cloudinary and rejects non-https', () => {
    expect(toDownloadUrl('https://res.cloudinary.com/x/image/upload/v1/a.jpg', 'my pic.jpg')).toContain('/upload/fl_attachment:my_pic/v1/a.jpg');
    expect(toDownloadUrl('javascript:alert(1)', 'a.jpg')).toBeNull();
    expect(toDownloadUrl('http://x/a.jpg', 'a.jpg')).toBeNull();
  });
});
