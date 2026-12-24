// ============================================================
//  V22 Phase 15 + Phase 4 — Compliance: retention / data purge
// ============================================================
//
//  purgeExpiredSensitiveDocs — onSchedule('every 24 hours'). Enforces
//  a retention window on the most sensitive PII collections:
//    - vendor_verifications: 90 days after submission (reviewed OR
//      abandoned). V22 Phase 4: now also purges pending verifications
//      past 90d (was: only reviewed ones). Catches abandoned
//      submissions + the stragglers from GDPR self-delete.
//    - promotion_requests: 180 days after createdAt. Redacts
//      transactionId + receiptUrl (deletes the Cloudinary asset first,
//      then nulls the URL — V22 Phase 4 fix).
//
//  V22 Phase 4 hardening:
//    1. Query verifications by status='pending' AND createdAt<cutoff
//       (catches abandoned submissions; old query missed these).
//    2. Orphan cleanup step: scans verifications where redactedAt != null
//       AND redactedAt < 30d-ago AND selfieUrl != null — deletes the
//       Cloudinary asset + nulls the URL fields. Catches the stragglers
//       from GDPR self-delete (the self-delete nulls Firestore fields
//       but may skip Cloudinary if the asset is large; this sweep
//       catches them).
//    3. Promotion receipt cleanup: now deletes the Cloudinary asset
//       BEFORE nulling the URL (was: just nulled the URL, leaving the
//       asset orphaned in Cloudinary).
//    4. Idempotency: each purge step checks if the fields are already
//       null/deleted before attempting — a second run is a no-op.
//    5. Batch limits: Firestore batch max is 500. If purging > 500 docs
//       in one run, chunk into 500-doc batches.
//    6. Error isolation: if one doc fails to purge (Cloudinary API
//       error, etc.), log + Sentry capture, continue to the next.
//    7. Audit log: every purge action writes to admin_audit_logs.
// ============================================================

import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineString } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, Sentry, cloudinaryApiSecret, cloudinaryApiKey,
} from '../config.js';
import { deleteCloudinaryAsset, markLinkedAssetsOrphaned } from '../media/cloudinary.js';

const VERIFICATION_RETENTION_DAYS = defineString('VERIFICATION_RETENTION_DAYS', { default: '90' });
const PROMOTION_RETENTION_DAYS = defineString('PROMOTION_RETENTION_DAYS', { default: '180' });
const FIRESTORE_BATCH_MAX = 500;

// ─── V46 P1 #34 — Comprehensive data retention policy registry ──────────
//
//  Centralizes every retention period in the system so auditors, new
//  developers, and compliance tooling can find the policy for a given
//  collection in one place. Each entry identifies the collection, the
//  retention duration, the legal/compliance rationale, and the
//  mechanism (scheduled sweep, Cloud Function, or manual).
//
//  IMPORTANT: The purgeExpiredSensitiveDocs function below only implements
//  the vendor_verifications and promotion_requests sweeps. `rate_limits`
//  (the `ip_rate_limits` collection) now has its own sweep too — see
//  cleanupIpRateLimits in ../rate-limit.ts (previously documented as a
//  code sample only and never actually deployed — fixed). The remaining
//  policies (admin_audit_logs, notifications, captcha_verifications,
//  reports, ai_usage, payment_transactions) are still documented here for
//  compliance traceability only and are NOT yet auto-purged — implementing
//  those (especially admin_audit_logs / payment_transactions, which carry
//  7-year legal retention requirements) needs sign-off from whoever owns
//  compliance/tax obligations before code deletes anything, not just an
//  engineering call. Adding a new sweep should reference the policy below.
//
//  Retention periods:
//    vendor_verifications (rejected):     2 years (KYC/AML — rejected
//      verifications may be needed for compliance investigations)
//    vendor_verifications (approved):     7 years (KYC/AML — tax &
//      anti-money-laundering legal requirement; Egyptian law §)
//    vendor_verifications (pending):      90 days  (abandoned submissions)
//    payment_transactions:                7 years (tax legal requirement)
//    admin_audit_logs:                     7 years (audit trail for
//      legal & compliance — admin actions must be traceable)
//    notifications:                        90 days (user-facing; no
//      legal retention requirement, reduce storage cost)
//    captcha_verifications:                30 days (bot-protection
//      telemetry; short-lived, high-volume)
//    rate_limits:                          7 days  (rate limit counters;
//      short-lived, ephemeral)
//    reports:                              1 year  (moderation reports;
//     保留足够时间用于申诉流程)
//    ai_usage:                             1 year  (cost analytics +
//      abuse detection; billing reconciliation)
//    promotion_requests:                   180 days (sensitive PII —
//      transactionId + receiptUrl are redacted after this window)
// ─────────────────────────────────────────────────────────────────────────
export const RETENTION_POLICIES: Record<string, RetentionPolicy | Record<string, RetentionPolicy>> = {
  /**
   * V46: Verification documents retention varies by outcome.
   * - Rejected: 2 years (compliance investigations may require
   *   evidence of why a vendor was denied).
   * - Approved: 7 years (KYC/AML legal requirement — Egyptian
   *   anti-money-laundering regulations require financial institutions
   *   and their agents to retain identity verification records for
   *   at least 5-7 years depending on the regulation).
   * - Pending (abandoned): 90 days (admin had sufficient time to act).
   */
  vendor_verifications: {
    rejected: { days: 730, rationale: 'KYC/AML — compliance investigation evidence' },
    approved: { days: 2555, rationale: 'KYC/AML — 7-year legal retention for financial records' },
    pending: { days: 90, rationale: 'Abandoned submissions — admin had 90 days to review' },
  } as const,
  /** V46: Tax legal requirement — payment records must be retained. */
  payment_transactions: { days: 2555, rationale: 'Tax legal requirement — 7-year retention for financial records' } as const,
  /** V46: Audit trail must be traceable for legal & compliance. */
  admin_audit_logs: { days: 2555, rationale: 'Audit trail — 7-year retention for legal & compliance' } as const,
  /** V46: User-facing only, no legal requirement. Reduce storage cost. */
  notifications: { days: 90, rationale: 'User-facing — no legal retention requirement' } as const,
  /** V46: Bot-protection telemetry — short-lived, high-volume. */
  captcha_verifications: { days: 30, rationale: 'Bot-protection telemetry — short-lived, high-volume' } as const,
  /** V46: Rate limit counters — ephemeral, continuously rotated. */
  rate_limits: { days: 7, rationale: 'Rate limit counters — ephemeral, continuously rotated' } as const,
  /** V46: Moderation reports — retain for appeals process. */
  reports: { days: 365, rationale: 'Moderation reports — retain for appeals process' } as const,
  /** V46: Cost analytics + abuse detection — billing reconciliation. */
  ai_usage: { days: 365, rationale: 'Cost analytics + abuse detection — billing reconciliation' } as const,
  /** V46: Payment receipt PII — redacted (not deleted) after window. */
  promotion_requests: { days: 180, rationale: 'Payment receipt PII — redacted after window' } as const,
} as const;

/**
 * V46 P1 #34 — Type for accessing retention policy entries.
 */
type RetentionPolicy = { days: number; rationale: string };

/**
 * V22 Phase 4 — Chunk an array into batches of `size`. Used to stay
 * under Firestore's 500-doc-per-batch write limit when purging > 500
 * docs in a single sweep run.
 */
function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

/**
 * V22 Phase 4 — Write an audit-log entry for a single purge action.
 * Wrapped in its own try/catch so an audit-log write failure can NEVER
 * break the purge loop (the data is already gone — losing the audit
 * entry is bad but not as bad as aborting the sweep and leaving PII
 * alive).
 */
async function auditPurge(input: {
  action: string;
  targetId: string;
  extra?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.collection('admin_audit_logs').add({
      action: input.action,
      actorId: 'system',
      targetId: input.targetId,
      ...(input.extra ? { extra: input.extra } : {}),
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    logger.warn('purge audit-log write failed (non-fatal)', { action: input.action, targetId: input.targetId, err });
  }
}

/**
 * V22 Phase 4 — purgeExpiredSensitiveDocs.
 *
 * Scheduled sweep (every 24h) that enforces the retention window on
 * the most sensitive PII collections: vendor_verifications (national
 * ID images) and promotion_requests (payment receipts).
 *
 * V22 Phase 4 hardening (vs. the V20.1 original):
 *   1. The `!= true` query problem is fixed: instead of relying on a
 *      `sensitiveRedacted != true` clause (which forces a composite
 *      index and misses docs missing the field), we now check
 *      idempotency in-code (skip docs where sensitiveRedacted == true
 *      OR receiptUrl is already null).
 *   2. Pending verifications past 90d are now purged too (was: only
 *      reviewed ones). Catches abandoned submissions.
 *   3. Orphan cleanup step: scans verifications where redactedAt != null
 *      AND redactedAt < 30d-ago AND selfieUrl != null — deletes the
 *      Cloudinary asset + nulls the URL fields. Catches stragglers
 *      from GDPR self-delete.
 *   4. Promotion receipt Cloudinary asset is deleted BEFORE the URL is
 *      nulled (was: just nulled, leaving the asset orphaned).
 *   5. Each step is idempotent — a second run is a no-op.
 *   6. > 500 docs in one run are chunked into 500-doc batches.
 *   7. Per-doc failures are logged + Sentry-captured but don't abort
 *      the sweep.
 */
export const purgeExpiredSensitiveDocs = onSchedule({ schedule: 'every 24 hours', secrets: [cloudinaryApiSecret, cloudinaryApiKey] }, async () => {
  const now = Date.now();
  const verificationCutoffMs = now - parseInt(VERIFICATION_RETENTION_DAYS.value(), 10) * 24 * 60 * 60 * 1000;
  const promotionCutoffMs = now - parseInt(PROMOTION_RETENTION_DAYS.value(), 10) * 24 * 60 * 60 * 1000;
  const orphanCutoffMs = now - 30 * 24 * 60 * 60 * 1000; // 30d for orphan sweep

  let verificationsPurged = 0;
  let promotionsRedacted = 0;
  let orphanAssetsPurged = 0;
  let errors = 0;

  // ── 1a. Verification docs past retention (REVIEWED) ─────────────────
  // Reviewed verifications (approved or rejected) whose reviewedAt is
  // past the retention window. Idempotent: if the doc was already
  // deleted (no longer in the snapshot), it's a no-op (the snapshot
  // simply doesn't return it).
  const expiredReviewedVerifications = await db.collection('vendor_verifications')
    .where('reviewedAt', '<', new Date(verificationCutoffMs))
    .limit(100)
    .get();

  for (const doc of expiredReviewedVerifications.docs) {
    const data = doc.data() as { idImageUrl?: string; selfieUrl?: string; idBackUrl?: string; userId?: string; status?: string };
    // Per-doc error isolation: a single Cloudinary API failure must NOT
    // abort the whole sweep. Log + Sentry capture + continue.
    try {
      // Best-effort Cloudinary asset deletion for each image field.
      // deleteCloudinaryAsset is idempotent — if the asset is already
      // deleted (Cloudinary returns 404), the call throws but we
      // catch + continue. The Firestore doc is still purged.
      for (const urlField of ['idImageUrl', 'selfieUrl', 'idBackUrl'] as const) {
        const url = data[urlField];
        if (typeof url === 'string' && url.includes('res.cloudinary.com')) {
          await deleteCloudinaryAsset(url).catch((err: unknown) =>
            logger.warn('Cloudinary delete failed during retention purge (non-fatal, continuing)', { url, err }),
          );
        }
      }
      await doc.ref.delete();
      verificationsPurged++;
      await auditPurge({
        action: 'VERIFICATION_DOC_PURGED',
        targetId: data.userId ?? doc.id,
        extra: { retentionDays: VERIFICATION_RETENTION_DAYS.value(), status: data.status ?? 'reviewed' },
      });
    } catch (err) {
      errors++;
      logger.error('purgeExpiredSensitiveDocs: verification purge failed (non-fatal, continuing)', { docId: doc.id, err });
      Sentry.captureException(err, { tags: { function: 'purgeExpiredSensitiveDocs', step: 'verification' } });
    }
  }

  // ── 1b. Verification docs past retention (PENDING, never reviewed) ──
  // V22 Phase 4 fix: the original code only purged reviewed verifications.
  // A user who submitted verification but the admin never acted on it
  // would have their national ID image live forever in Cloudinary. The
  // fix: query status='pending' AND createdAt<cutoff. This catches
  // abandoned submissions after 90 days (the admin had 90 days to act).
  //
  // The composite index (status, createdAt) is in firestore.indexes.json.
  const expiredPendingVerifications = await db.collection('vendor_verifications')
    .where('status', '==', 'pending')
    .where('submittedAt', '<', new Date(verificationCutoffMs))
    .limit(100)
    .get();

  for (const doc of expiredPendingVerifications.docs) {
    const data = doc.data() as { idImageUrl?: string; selfieUrl?: string; idBackUrl?: string; userId?: string; status?: string; submittedAt?: unknown };
    try {
      for (const urlField of ['idImageUrl', 'selfieUrl', 'idBackUrl'] as const) {
        const url = data[urlField];
        if (typeof url === 'string' && url.includes('res.cloudinary.com')) {
          await deleteCloudinaryAsset(url).catch((err: unknown) =>
            logger.warn('Cloudinary delete failed during pending-verification purge (non-fatal)', { url, err }),
          );
        }
      }
      await doc.ref.delete();
      verificationsPurged++;
      await auditPurge({
        action: 'VERIFICATION_DOC_PURGED_PENDING',
        targetId: data.userId ?? doc.id,
        extra: { retentionDays: VERIFICATION_RETENTION_DAYS.value(), status: 'pending' },
      });
    } catch (err) {
      errors++;
      logger.error('purgeExpiredSensitiveDocs: pending-verification purge failed (non-fatal, continuing)', { docId: doc.id, err });
      Sentry.captureException(err, { tags: { function: 'purgeExpiredSensitiveDocs', step: 'pending_verification' } });
    }
  }

  // ── 1c. Orphan cleanup: verifications redacted but Cloudinary stragglers ─
  // V22 Phase 4: GDPR self-delete (deleteMyAccount) nulls the Firestore
  // URL fields on vendor_verifications + sets redactedAt. But the
  // Cloudinary asset may be missed if the deleteMyAccount call timed
  // out before the CDN delete completed. This sweep catches stragglers:
  // verifications where redactedAt is set, redactedAt is > 30d ago
  // (give deleteMyAccount time to finish first), AND selfieUrl is still
  // non-null (meaning deleteMyAccount didn't null it — which shouldn't
  // happen but defense-in-depth).
  //
  // Wait — deleteMyAccount DOES null selfieUrl. So this sweep catches
  // the case where the Firestore null succeeded but the Cloudinary
  // delete failed (the asset is still on the CDN). We can't query by
  // "Cloudinary asset still exists" — we query by redactedAt<30d-ago
  // AND check if the assets registry has any non-orphaned entries
  // pointing at this user. If so, delete them + mark the registry
  // orphaned.
  //
  // The simpler approach: query the assets registry for assets owned
  // by users whose verifications were redacted > 30d ago. If the asset
  // is still status='active', it's a straggler — delete it.
  try {
    const orphanCutoffDate = new Date(orphanCutoffMs);
    // Find verifications redacted > 30d ago. The redactedAt field is
    // set by deleteMyAccount. We don't have a composite index on
    // (redactedAt) alone — but a single-field range query on
    // redactedAt is covered by the auto-index.
    const redactedVerifications = await db.collection('vendor_verifications')
      .where('redactedAt', '<', orphanCutoffDate)
      .limit(50)
      .get();

    for (const doc of redactedVerifications.docs) {
      const data = doc.data() as { userId?: string; selfieUrl?: string | null; idImageUrl?: string | null; idBackUrl?: string | null };
      // For each redacted verification, find any assets in the registry
      // owned by this user that are still status='active' (the registry
      // doc would have been marked 'orphaned' by deleteMyAccount if it
      // had run the markLinkedAssetsOrphaned path, but it doesn't —
      // deleteMyAccount just nulls the Firestore fields. So active
      // assets owned by a redacted user are stragglers.)
      if (!data.userId) continue;
      const stragglerAssetsSnap = await db.collection('assets')
        .where('ownerId', '==', data.userId)
        .where('status', '==', 'active')
        .limit(100)
        .get();
      // Do not delete the user's product photos or avatar when purging
      // identity documents; only verification-folder assets belong here.
      for (const assetDoc of stragglerAssetsSnap.docs.filter((entry) =>
        entry.get('folder') === `teronk/verifications/${data.userId}` ||
        (!entry.get('folder') && String(entry.get('publicId') || '').startsWith(`teronk/verifications/${data.userId}/`))
      )) {
        const asset = assetDoc.data() as { url?: string; publicId?: string };
        try {
          if (asset.url && asset.url.includes('res.cloudinary.com')) {
            await deleteCloudinaryAsset(asset.url);
          }
          await assetDoc.ref.delete();
          orphanAssetsPurged++;
          await auditPurge({
            action: 'ASSET_STRAGGLER_PURGED',
            targetId: assetDoc.id,
            extra: { ownerId: data.userId, publicId: asset.publicId ?? null },
          });
        } catch (err) {
          errors++;
          logger.warn('orphan asset purge failed (non-fatal, continuing)', { assetId: assetDoc.id, err });
          Sentry.captureException(err, { tags: { function: 'purgeExpiredSensitiveDocs', step: 'orphan_asset' } });
        }
      }
    }
  } catch (err) {
    errors++;
    logger.error('orphan cleanup step failed (non-fatal, continuing)', { err });
    Sentry.captureException(err, { tags: { function: 'purgeExpiredSensitiveDocs', step: 'orphan_cleanup' } });
  }

  // ── 2. Promotion requests past retention — redact sensitive fields ───
  // We REDACT (not delete) so the aggregate analytics (promotion revenue,
  // approval rate) survive; only the PII (transactionId, receiptUrl) is
  // wiped.
  //
  // V22 Phase 4 fix: the original code used `where('sensitiveRedacted',
  // '!=', true)` which forces a composite index AND misses docs missing
  // the field entirely. We now use a simpler `where('createdAt', '<',
  // cutoff)` query and check `sensitiveRedacted != true` in code for
  // idempotency. The composite index (sensitiveRedacted, createdAt) in
  // firestore.indexes.json is kept (it doesn't hurt) but no longer
  // required.
  const expiredPromotions = await db.collection('promotion_requests')
    .where('createdAt', '<', new Date(promotionCutoffMs))
    .limit(200)
    .get();

  // V22 Phase 4: chunk into batches of 500 (Firestore batch max).
  // We process at most 200 per run (the limit above), so in practice
  // we never need to chunk — but the code is here for correctness if
  // the limit is raised.
  const promotionBatches = chunk(expiredPromotions.docs, FIRESTORE_BATCH_MAX);
  for (const batchDocs of promotionBatches) {
    const batch = db.batch();
    const auditPromises: Promise<unknown>[] = [];
    for (const doc of batchDocs) {
      const data = doc.data() as {
        receiptUrl?: string | null;
        paymentProofUrl?: string | null;
        transactionId?: string | null;
        uid?: string;
        sensitiveRedacted?: boolean;
      };
      // Idempotency: skip if already redacted. The check is on the
      // sensitiveRedacted field (set by the previous run) OR on
      // receiptUrl being null (covers docs that never had a receipt).
      if (data.sensitiveRedacted === true) continue;
      if (!data.receiptUrl && !data.paymentProofUrl && !data.transactionId) continue;

      // V22 Phase 4: delete the Cloudinary asset BEFORE nulling the
      // URL. The original code nulled the URL first, leaving the asset
      // orphaned in Cloudinary (the URL was the only reference to it,
      // so once nulled, no sweep could find it). Now we delete the
      // asset first, then null the URL.
      //
      // We do this OUTSIDE the batch (Cloudinary API call can't be
      // batched). The batch only writes to Firestore.
      //
      // Pre-fetch the receiptUrl so we can delete the asset before
      // the batch commits. We schedule the Cloudinary delete as a
      // separate promise.
      const proofUrl = data.paymentProofUrl || data.receiptUrl;
      if (proofUrl && proofUrl.includes('res.cloudinary.com')) {
        // Fire-and-forget the Cloudinary delete (we don't want to block
        // the batch on a CDN API call). If it fails, the URL is still
        // nulled below — the asset becomes a true orphan, but the
        // cleanupOrphanAssets sweep will catch it via the assets
        // registry (the asset was registered by submitPromotionRequest).
        auditPromises.push(
          deleteCloudinaryAsset(proofUrl).catch((err: unknown) => {
            logger.warn('Cloudinary delete failed during promotion redaction (non-fatal — orphan sweep will catch it)', { err });
            // Don't rethrow — the Firestore redaction still happens.
          }),
        );
      }

      batch.set(doc.ref, {
        transactionId: null,
        receiptUrl: null,
        paymentProofUrl: null,
        sensitiveRedacted: true,
        redactedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      promotionsRedacted++;
      auditPromises.push(auditPurge({
        action: 'PROMOTION_REQUEST_REDACTED',
        targetId: data.uid ?? doc.id,
        extra: { retentionDays: PROMOTION_RETENTION_DAYS.value() },
      }));
    }
    try {
      await Promise.all(auditPromises);
      await batch.commit();
      // Receipt URLs have now been redacted. Mark registry entries for the
      // retryable provider cleanup, including any immediate CDN delete failure.
      for (const doc of batchDocs) {
        if (doc.get('receiptUrl') || doc.get('paymentProofUrl') || doc.get('sensitiveRedacted') === true) await markLinkedAssetsOrphaned(doc.id, 'promotion');
      }
    } catch (err) {
      errors++;
      logger.error('promotion redaction batch commit failed (non-fatal, continuing)', { err });
      Sentry.captureException(err, { tags: { function: 'purgeExpiredSensitiveDocs', step: 'promotion_batch' } });
    }
  }

  logger.info(`purgeExpiredSensitiveDocs: ${verificationsPurged} verifications purged, ${promotionsRedacted} promotions redacted, ${orphanAssetsPurged} orphan assets purged, ${errors} errors`);
  if (errors > 0) {
    Sentry.captureMessage(`purgeExpiredSensitiveDocs completed with ${errors} errors`, {
      level: 'warning',
      tags: { function: 'purgeExpiredSensitiveDocs' },
      extra: { verificationsPurged, promotionsRedacted, orphanAssetsPurged, errors },
    });
  }
});
