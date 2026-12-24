// ============================================================
//  tests/rules/rate-limits.test.ts
// ============================================================
//
//  Coverage: /rate_limits/{uid} + /global_quotas/{quotaId} +
//  /admin_audit_logs/{logId} + /market_prices/{doc}.
//
//  /rate_limits: per-(user, action) counter windows. Read + write
//  both denied to clients — only the Admin SDK inside the
//  readRateLimit/writeRateLimit helpers (transactional) ever
//  touches these docs.
//
//  /global_quotas: same as rate_limits but for project-wide caps
//  (e.g. "max total promotions per day across all users").
//
//  /admin_audit_logs: tamper-evident moderation trace. super_admin
//  with read_audit_logs perm + MFA can read. Everyone else denied.
//  Write is always denied (Admin SDK only — writeAuditLog helper).
//
//  /market_prices: server-write-only. Anyone can read (the prices
//  feed is public), nobody can write from the client (refreshMarketPrices
//  owns this).
//
//  Test cases (9):
//   - rate_limits: client read → FAIL
//   - rate_limits: client write → FAIL
//   - rate_limits: admin-with-MFA client access → FAIL
//   - global_quotas: client read + write → FAIL
//   - admin_audit_logs: super_admin WITH MFA read → PASS
//   - admin_audit_logs: admin WITH MFA read → FAIL (no read_audit_logs perm)
//   - admin_audit_logs: moderator WITH MFA read → FAIL
//   - admin_audit_logs: super_admin WITHOUT MFA read → FAIL
//   - admin_audit_logs: client create → FAIL
//   - market_prices: client write → FAIL (even admin-with-MFA)
//   - market_prices: anonymous read → PASS
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  strangerDb,
  adminMfaDb,
  adminNoMfaDb,
  STRANGER,
  ADMIN,
  MODERATOR,
  SUPER_ADMIN,
} from './_helpers';

setupTestEnv();

describe('/rate_limits — never client-accessible', () => {
  test('a user cannot read or reset their own rate limit counter', async () => {
    await seed(async (db) => { await db.doc(`rate_limits/${STRANGER}`).set({ commentCount: 20 }); });
    await assertFails(strangerDb().doc(`rate_limits/${STRANGER}`).get());
    await assertFails(strangerDb().doc(`rate_limits/${STRANGER}`).set({ commentCount: 0 }));
  });

  test('an admin WITH MFA cannot read or write rate_limits via the client SDK', async () => {
    await seed(async (db) => { await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' }); });
    await assertFails(adminMfaDb('admin').doc(`rate_limits/${STRANGER}`).get());
    await assertFails(adminMfaDb('admin').doc(`rate_limits/${STRANGER}`).set({ commentCount: 0 }));
  });
});

describe('/global_quotas — fully admin-SDK-only', () => {
  test('a client CANNOT read or write global_quotas', async () => {
    await seed(async (db) => { await db.doc('global_quotas/promotion_daily').set({ count: 5 }); });
    await assertFails(strangerDb().doc('global_quotas/promotion_daily').get());
    await assertFails(strangerDb().doc('global_quotas/promotion_daily').set({ count: 999 }));
  });
});

describe('/admin_audit_logs — super_admin-only reads (read_audit_logs perm)', () => {
  const logId = 'log-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`admin_audit_logs/${logId}`).set({
        action: 'ban_user', target: STRANGER, actorId: SUPER_ADMIN, createdAt: new Date(),
      });
    });
  });

  test('super_admin WITH MFA CAN read audit logs', async () => {
    await assertSucceeds(adminMfaDb('super_admin').doc(`admin_audit_logs/${logId}`).get());
  });

  test('admin WITH MFA CANNOT read audit logs (needs read_audit_logs = super_admin only)', async () => {
    await assertFails(adminMfaDb('admin').doc(`admin_audit_logs/${logId}`).get());
  });

  test('moderator WITH MFA CANNOT read audit logs', async () => {
    await assertFails(adminMfaDb('moderator').doc(`admin_audit_logs/${logId}`).get());
  });

  test('super_admin WITHOUT MFA CANNOT read audit logs', async () => {
    await assertFails(adminNoMfaDb('super_admin').doc(`admin_audit_logs/${logId}`).get());
  });

  test('a client CANNOT create an audit log entry directly (tamper-evidence)', async () => {
    await assertFails(
      strangerDb().doc('admin_audit_logs/forged').set({ action: 'fake_action', target: 'x' }),
    );
  });
});

describe('/market_prices — server-write-only', () => {
  test('nobody, not even admin with MFA, can write from the client', async () => {
    await seed(async (db) => { await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' }); });
    await assertFails(adminMfaDb('admin').doc('market_prices/latest').set({ prices: [] }));
  });

  test('anyone can read market_prices (public feed)', async () => {
    await seed(async (db) => { await db.doc('market_prices/latest').set({ prices: [] }); });
    const { anonDb } = await import('./_helpers');
    await assertSucceeds(anonDb().doc('market_prices/latest').get());
  });
});
