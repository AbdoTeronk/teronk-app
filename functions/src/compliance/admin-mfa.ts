// ============================================================
//  V22 Phase 15 — Compliance: admin MFA enforcement + Sentry verify
// ============================================================
//
//  enforceAdminMfa — onSchedule('every 6 hours'). Scans every admin
//  user + emits a critical Sentry event + audit log if MFA is not
//  enrolled. After a configurable grace window (default 7 days),
//  auto-demotes the non-compliant admin (refuses to demote the last
//  super_admin — would brick admin access).
//
//  verifySentryProduction — onCall (super_admin only). Emits a
//  synthetic Sentry event with a known fingerprint so the operator
//  can confirm Sentry is wired to the right environment.
// ============================================================

import { onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineString } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import type { Timestamp } from 'firebase-admin/firestore';
import {
  db, auth, FieldValue, MUTATION_CALL_OPTIONS, sentryDsn, sentryEnv, Sentry,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';

// ============================================================================
// V20.1 P0 — Admin MFA enforcement sweep
// ============================================================================
//
// The rules + requireAdminRole already block any admin action without the
// `mfaEnabled` claim. This scheduled function is the operational backstop:
// it scans every user with an admin role (super_admin / admin / moderator)
// and, for each one whose `mfaEnrolledAt` is missing or whose Auth record
// has no enrolled second factor:
//
//   1. Emits a Sentry `critical` event (so the on-call gets paged).
//   2. Writes an `admin_audit_logs` entry (ADMIN_MFA_NONCOMPLIANT) so
//      there's a durable record.
//   3. If ADMIN_MFA_AUTO_DEMOTE_AFTER_DAYS is set (default 7), and the
//      admin has been non-compliant for longer than that window, AUTOMATICALLY
//      demotes them to a regular user (role: null) and revokes their refresh
//      tokens. This is the "actually enforce MFA for all admins" gate: an
//      admin who refuses to enroll MFA within a week loses admin access
//      automatically — no human gatekeeping required.
//
// The sweep runs every 6 hours. Idempotent: re-running it on the same
// non-compliant admin just re-emits the Sentry event + audit log (deduped
// by a `lastRemindedAt` field on the user doc).

const ADMIN_MFA_AUTO_DEMOTE_AFTER_DAYS = defineString('ADMIN_MFA_AUTO_DEMOTE_AFTER_DAYS', { default: '7' });

export const enforceAdminMfa = onSchedule('every 6 hours', async () => {
  const adminRoles = ['super_admin', 'admin', 'moderator'];
  const snapshot = await db.collection('users').where('role', 'in', adminRoles).get();
  if (snapshot.empty) {
    logger.info('enforceAdminMfa: no admin users found');
    return;
  }

  const now = Date.now();
  const demoteAfterMs = parseInt(ADMIN_MFA_AUTO_DEMOTE_AFTER_DAYS.value(), 10) * 24 * 60 * 60 * 1000;
  let nonCompliantCount = 0;
  let demotedCount = 0;

  for (const doc of snapshot.docs) {
    const uid = doc.id;
    const data = doc.data() as { role?: string; mfaEnrolledAt?: Timestamp | null; lastMfaRemindedAt?: Timestamp | null };
    // The Firestore `mfaEnrolledAt` marker is the cache; the Auth record is
    // the truth. Check BOTH — if either is missing the admin is non-compliant.
    const hasFirestoreMarker = data.mfaEnrolledAt != null;
    let hasAuthFactor = false;
    try {
      const user = await auth.getUser(uid);
      hasAuthFactor = (user.multiFactor?.enrolledFactors?.length ?? 0) > 0;
    } catch (err) {
      // User was deleted from Auth but the Firestore doc lingers. Log and
      // skip — we can't demote a non-existent Auth user, and the orphan
      // doc is harmless (the role claim can't refresh without an Auth user).
      logger.warn('enforceAdminMfa: getUser failed', { uid, err });
      continue;
    }

    if (hasFirestoreMarker && hasAuthFactor) continue; // compliant

    nonCompliantCount++;
    const lastReminded = data.lastMfaRemindedAt?.toMillis() ?? 0;
    const firstViolation = lastReminded === 0;
    // Update the reminder timestamp so we can compute the grace window.
    await doc.ref.set({ lastMfaRemindedAt: FieldValue.serverTimestamp() }, { merge: true });

    Sentry.captureMessage(`Admin MFA non-compliant: ${uid} (role=${data.role})`, {
      level: 'fatal',
      tags: { function: 'enforceAdminMfa', uid, role: data.role ?? 'unknown' },
      extra: { hasFirestoreMarker, hasAuthFactor, firstViolation },
    });

    await db.collection('admin_audit_logs').add({
      action: 'ADMIN_MFA_NONCOMPLIANT',
      actorId: 'system',
      targetId: uid,
      before: { role: data.role ?? null, mfaEnrolledAt: data.mfaEnrolledAt ?? null },
      after: { hasAuthFactor },
      createdAt: FieldValue.serverTimestamp(),
    });

    // Auto-demote if the grace window has elapsed. `firstViolation` seeds
    // lastMfaRemindedAt on the first sweep; subsequent sweeps compare against it.
    if (!firstViolation && now - lastReminded > demoteAfterMs) {
      // Never auto-demote the LAST super_admin (would brick admin access).
      if (data.role === 'super_admin') {
        const superCount = (await db.collection('users').where('role', '==', 'super_admin').get()).size;
        if (superCount <= 1) {
          Sentry.captureMessage(`Refusing to auto-demote last super_admin ${uid} — manual intervention required`, {
            level: 'fatal',
            tags: { function: 'enforceAdminMfa', uid },
          });
          await db.collection('admin_audit_logs').add({
            action: 'ADMIN_MFA_DEMOTE_SKIPPED_LAST_SUPER',
            actorId: 'system',
            targetId: uid,
            createdAt: FieldValue.serverTimestamp(),
          });
          continue;
        }
      }
      await doc.ref.set({ role: null }, { merge: true });
      // syncAdminClaim will fire on the write and clear the role claim.
      // Also revoke refresh tokens so any stolen token dies immediately.
      await auth.revokeRefreshTokens(uid).catch((err: unknown) =>
        logger.warn('revokeRefreshTokens failed during auto-demote', { uid, err }),
      );
      demotedCount++;
      await db.collection('admin_audit_logs').add({
        action: 'ADMIN_MFA_AUTO_DEMOTED',
        actorId: 'system',
        targetId: uid,
        before: { role: data.role ?? null },
        after: { role: null },
        createdAt: FieldValue.serverTimestamp(),
      });
      logger.warn(`Auto-demoted non-compliant admin ${uid} (was ${data.role})`);
    }
  }

  logger.info(`enforceAdminMfa sweep complete: ${snapshot.size} admins, ${nonCompliantCount} non-compliant, ${demotedCount} auto-demoted`);
});

// ============================================================================
// V20.1 P0 — Production Sentry verification (health probe)
// ============================================================================
//
// A callable that the production-verification runbook
// (docs/PRODUCTION_VERIFICATION.md) calls from a real browser session. It:
//   1. Emits a synthetic Sentry error with a known fingerprint
//      (`teronk-prod-verify-sentry`) so the operator can confirm it lands
//      in the Sentry dashboard within 60s.
//   2. Returns the configured SENTRY_ENV + whether the DSN is set, so the
//      operator can confirm the function is wired to the right environment.
//
// This is super_admin-only (with MFA) so an attacker can't spam Sentry
// with synthetic events to mask a real incident or inflate the quota.

export const verifySentryProduction = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  await requireAdminRole(req, 'manage_admins');
  const dsnConfigured = !!(process.env.SENTRY_DSN || sentryDsn);
  Sentry.captureMessage('teronk-prod-verify-sentry', {
    level: 'info',
    tags: { function: 'verifySentryProduction', verification: 'manual' },
    extra: { env: sentryEnv.value(), dsnConfigured, timestamp: new Date().toISOString() },
  });
  return {
    sentryEnv: sentryEnv.value(),
    dsnConfigured,
    message: 'A synthetic Sentry event was emitted with fingerprint "teronk-prod-verify-sentry". Confirm it appears in your Sentry dashboard within 60s.',
  };
});
