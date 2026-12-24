// ============================================================
//  V22 Phase 11 — Strengthened fraud risk scoring
// ============================================================
//
//  calculateUserRiskScore(uid) computes a 0-100 score from twelve
//  factors and writes { riskScore, riskLevel, riskScoredAt } to
//  users/{uid}. The score is the input to the moderation pipeline
//  (Phase 16): a high-risk owner (score >= 70) gets every new listing
//  routed to manual moderation, regardless of the other moderation
//  flags.
//
//  Original V21 factors (cumulative, capped at 100):
//    +30  Account age < 7 days
//    +15  Account age 7-30 days
//    +20  Listing velocity > 5 products in 24h
//    +25  Reports against the user's products (pending) > 3
//    +10  No MFA enrolled (vendors only)
//    +5   No verified transactions ever (as buyer)
//
//  V22 Phase 11 additions:
//    +15  > 5 devices registered in 24h (botnet indicator)
//    +25  > 3 products created in 1 hour (spam burst)
//    +15  Duplicate content (title > 80% similar to another of the
//         user's own products — Jaccard similarity on word tokens)
//    +20  > 2 reports received in 24h (per-user report velocity)
//    +15  > 3 rejected promotion_requests in 30 days (fake payment)
//    +15  AI usage rate-limit hit > 3 times in 7 days (abuse signal)
//
//  Levels:
//    < 40  'low'
//    40-69 'medium'
//    >= 70 'high'
//
//  firestore.rules adds riskScore/riskLevel/riskScoredAt to
//  touchesProtectedUserFields(), so a client can NEVER write their own
//  score — only the Admin SDK inside this helper + the
//  refreshRiskScore/enforceRiskScoring callables can.
//
//  V22 Phase 11: enforceRiskScoring now runs every 30 minutes (was
//  every 1 hour) for faster response to fraud patterns.
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import {
  db, auth, FieldValue, Timestamp, MUTATION_CALL_OPTIONS, assertDocId,
  writeAuditLog, Sentry,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * V22 Phase 11 — Compute a Jaccard similarity between two product titles
 * (tokenized on whitespace). Returns a 0-1 float. Used by the duplicate-
 * content factor: if a user's new product title is > 80% similar to
 * another of their own products, it's a spam signal (re-listing the same
 * item to flood the marketplace).
 *
 * Jaccard is intentionally simple — no stemming, no normalization, no
 * edit-distance. The goal is to catch the obvious case (same title
 * re-listed with minor tweaks), not to be a full plagiarism detector.
 */
function jaccardSimilarity(a: string, b: string): number {
  const toksA = new Set(a.toLowerCase().split(/\s+/).filter(Boolean));
  const toksB = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  if (toksA.size === 0 || toksB.size === 0) return 0;
  let intersection = 0;
  for (const t of toksA) if (toksB.has(t)) intersection++;
  const union = toksA.size + toksB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * V21 Phase 15 + V22 Phase 11 — Fraud risk score (internal helper).
 *
 * Computes a 0-100 score from twelve factors (six original V21 + six
 * new V22 Phase 11) and writes { riskScore, riskLevel, riskScoredAt }
 * to users/{uid}. The score is the input to the moderation pipeline
 * (Phase 16): a high-risk owner (score >= 70) gets every new listing
 * routed to manual moderation.
 */
export async function calculateUserRiskScore(uid: string): Promise<{
  score: number;
  level: 'low' | 'medium' | 'high';
  factors: string[];
}> {
  const factors: string[] = [];
  let score = 0;

  // Read the user doc + Auth record in parallel — both are needed for
  // separate factors (createdAt from user doc, MFA from Auth).
  const [userSnap, authUser] = await Promise.all([
    db.collection('users').doc(uid).get(),
    auth.getUser(uid).catch((err: unknown) => {
      // Auth unreachable — fail with a conservative score (no factors
      // can be computed). The user doc may still exist; we just can't
      // verify MFA, so we skip that factor (don't add the +10).
      logger.warn('calculateUserRiskScore: auth.getUser failed', { uid, err });
      return null;
    }),
  ]);

  // Factor 1 + 2: account age. createdAt is set when the user doc was
  // first written (by the client after sign-up). A user < 7 days old is
  // the strongest fraud signal in the model (+30) — most marketplace
  // scams burn the account within a week of creation.
  const userData = userSnap.exists ? (userSnap.data() as Record<string, unknown> | undefined) : undefined;
  const createdAtField: unknown = userData?.createdAt;
  let accountAgeMs = 0;
  if (createdAtField instanceof Timestamp) {
    accountAgeMs = Date.now() - createdAtField.toMillis();
  } else if (typeof createdAtField === 'string') {
    const parsed = Date.parse(createdAtField);
    if (!Number.isNaN(parsed)) accountAgeMs = Date.now() - parsed;
  }
  if (accountAgeMs > 0 && accountAgeMs < 7 * DAY_MS) {
    score += 30;
    factors.push('account_age_under_7d');
  } else if (accountAgeMs >= 7 * DAY_MS && accountAgeMs < 30 * DAY_MS) {
    score += 15;
    factors.push('account_age_7_to_30d');
  }

  // Factor 3: listing velocity (> 5 products in 24h, V21 original).
  // The query is covered by the existing (ownerId, createdAt) composite
  // index.
  const velocityCutoff = Timestamp.fromMillis(Date.now() - DAY_MS);
  const velocitySnap = await db.collection('products')
    .where('ownerId', '==', uid)
    .where('createdAt', '>', velocityCutoff)
    .get();
  if (velocitySnap.size > 5) {
    score += 20;
    factors.push(`listing_velocity_${velocitySnap.size}_in_24h`);
  }

  // Factor 4: reports against the user's products (pending, > 3, V21 original).
  // The query is covered by the existing (productOwnerId) single-field index.
  const reportsSnap = await db.collection('reports')
    .where('productOwnerId', '==', uid)
    .where('status', '==', 'pending')
    .get();
  if (reportsSnap.size > 3) {
    score += 25;
    factors.push(`pending_reports_${reportsSnap.size}`);
  }

  // Factor 5: no MFA (vendors only, V21 original). A vendor without
  // MFA is a higher fraud risk — vendors handle money.
  const isVendor = userData?.vendorVerified === true;
  if (isVendor && authUser) {
    const mfaActive = (authUser.multiFactor?.enrolledFactors?.length ?? 0) > 0;
    if (!mfaActive) {
      score += 10;
      factors.push('vendor_no_mfa');
    }
  }

  // Factor 6: no verified transactions ever (as buyer, V21 original).
  if (authUser) {
    const txSnap = await db.collection('verified_transactions')
      .where('buyerId', '==', uid)
      .limit(1)
      .get();
    if (txSnap.empty) {
      score += 5;
      factors.push('no_verified_transactions');
    }
  }

  // ─── V22 Phase 11 additions ───────────────────────────────────────────

  // Factor 7: device-fingerprinting signal. > 5 devices registered in
  // the last 24h is a botnet indicator — a legitimate user rarely
  // logs in from > 2 devices in a day. The query is on the devices
  // subcollection, scoped to the user, ordered by lastSeenAt desc.
  if (authUser) {
    const deviceCutoff = Timestamp.fromMillis(Date.now() - DAY_MS);
    const deviceSnap = await db.collection('users').doc(uid).collection('devices')
      .where('lastSeenAt', '>', deviceCutoff)
      .limit(6)
      .get();
    if (deviceSnap.size > 5) {
      score += 15;
      factors.push(`device_velocity_${deviceSnap.size}_in_24h`);
    }
  }

  // Factor 8: listing velocity pattern — > 3 products in 1 HOUR is a
  // spam burst (vs. factor 3's > 5 in 24h which catches sustained
  // spamming). The 1h window catches scripted bulk-listing attacks
  // that the 24h window would average out.
  const hourCutoff = Timestamp.fromMillis(Date.now() - HOUR_MS);
  const hourVelocitySnap = await db.collection('products')
    .where('ownerId', '==', uid)
    .where('createdAt', '>', hourCutoff)
    .limit(4)
    .get();
  if (hourVelocitySnap.size > 3) {
    score += 25;
    factors.push(`listing_burst_${hourVelocitySnap.size}_in_1h`);
  }

  // Factor 9: duplicate content detection. For each of the user's
  // recent products (last 30 days, capped at 50 for cost), compute
  // Jaccard similarity against the others. If any pair is > 80%
  // similar, it's a re-listing spam signal.
  const dupCutoff = Timestamp.fromMillis(Date.now() - 30 * DAY_MS);
  const recentProductsSnap = await db.collection('products')
    .where('ownerId', '==', uid)
    .where('createdAt', '>', dupCutoff)
    .limit(50)
    .get();
  const titles = recentProductsSnap.docs
    .map((d) => String(d.data()?.title || ''))
    .filter((t) => t.length > 0);
  let duplicateFound = false;
  for (let i = 0; i < titles.length && !duplicateFound; i++) {
    for (let j = i + 1; j < titles.length; j++) {
      // Safe: loop bounds guarantee i, j are valid indices into titles.
      if (jaccardSimilarity(titles[i] as string, titles[j] as string) > 0.8) {
        duplicateFound = true;
        break;
      }
    }
  }
  if (duplicateFound) {
    score += 15;
    factors.push('duplicate_content');
  }

  // Factor 10: report velocity. > 2 reports RECEIVED in 24h (vs.
  // factor 4's > 3 PENDING reports which catches the backlog). The
  // 24h window catches a sudden spike of reports against the user
  // (e.g. a scam listing that just went viral and got reported by
  // 10 users in an hour).
  const reportVelocityCutoff = Timestamp.fromMillis(Date.now() - DAY_MS);
  const reportVelocitySnap = await db.collection('reports')
    .where('productOwnerId', '==', uid)
    .where('createdAt', '>', reportVelocityCutoff)
    .limit(3)
    .get();
  if (reportVelocitySnap.size > 2) {
    score += 20;
    factors.push(`report_velocity_${reportVelocitySnap.size}_in_24h`);
  }

  // Factor 11: payment failure pattern. > 3 rejected promotion_requests
  // in 30 days is a fake-payment-attempt signal — a legitimate user
  // rarely has > 1 rejected payment in a month.
  const paymentCutoff = Timestamp.fromMillis(Date.now() - 30 * DAY_MS);
  const rejectedPromotionsSnap = await db.collection('promotion_requests')
    .where('uid', '==', uid)
    .where('status', '==', 'rejected')
    .where('createdAt', '>', paymentCutoff)
    .limit(4)
    .get();
  if (rejectedPromotionsSnap.size > 3) {
    score += 15;
    factors.push(`payment_failures_${rejectedPromotionsSnap.size}_in_30d`);
  }

  // Factor 12: AI abuse signal. > 3 ai_usage rate-limit hits in 7 days
  // means the user has repeatedly tried to exceed the daily AI cap —
  // a strong abuse signal. We track this via the ai_usage collection
  // (each rate-limit hit logs a doc with category='rate_limit_hit').
  const aiAbuseCutoff = Timestamp.fromMillis(Date.now() - 7 * DAY_MS);
  const aiAbuseSnap = await db.collection('ai_usage')
    .where('uid', '==', uid)
    .where('category', '==', 'rate_limit_hit')
    .where('ts', '>', aiAbuseCutoff)
    .limit(4)
    .get();
  if (aiAbuseSnap.size > 3) {
    score += 15;
    factors.push(`ai_abuse_${aiAbuseSnap.size}_in_7d`);
  }

  // Cap at 100.
  if (score > 100) score = 100;
  const level: 'low' | 'medium' | 'high' = score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low';

  // Persist the score to users/{uid}. Admin SDK bypasses firestore.rules.
  // This is the canonical read path for the moderation pipeline + the
  // admin panel's risk-score column. Failures here are non-fatal — the
  // returned score is still correct, just not cached for next time.
  await db.collection('users').doc(uid).set({
    riskScore: score,
    riskLevel: level,
    riskScoredAt: FieldValue.serverTimestamp(),
  }, { merge: true }).catch((err: unknown) =>
    logger.warn('calculateUserRiskScore: failed to persist score (non-fatal)', { uid, err }),
  );

  return { score, level, factors };
}

/**
 * V21 Phase 15 — Admin-only callable that recalculates a user's fraud
 * risk score on demand. Used by the admin panel's "refresh" button
 * next to a user's risk-score column. If `targetUid` is omitted, the
 * callable refreshes ALL users (capped at 200 per call to bound cost)
 * — this is the manual "rescore everyone" path an admin can run after
 * deploying a model change.
 *
 * Permission: manage_admins (super_admin only). The risk score is
 * sensitive — it determines whether a user's new listings go to
 * manual moderation — so we gate it tighter than `read_audit_logs`
 * (which admins + moderators have).
 *
 * Returns `{ refreshed: number, targetUid?: string }` so the admin UI
 * can show "refreshed N users" or "refreshed user X".
 */
export const refreshRiskScore = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  const { uid: actorId, role } = await requireAdminRole(req, 'manage_admins');
  const targetUid = assertDocId(req.data?.targetUid, 'targetUid', 128, false);

  if (targetUid) {
    // Single-user refresh.
    const result = await calculateUserRiskScore(targetUid);
    await writeAuditLog({
      actorId,
      action: 'ADMIN_REFRESH_RISK_SCORE',
      targetType: 'user',
      targetId: targetUid,
      before: null,
      after: { riskScore: result.score, riskLevel: result.level, factors: result.factors },
    });
    return { refreshed: 1, targetUid, riskScore: result.score, riskLevel: result.level };
  }

  // Bulk refresh — cap at 200 per call to bound Firestore cost. The
  // admin can re-invoke for the next batch (ordered by createdAt desc
  // so the newest users — most likely to need a fresh score — go first).
  // Moderator cannot bulk-refresh (manage_admins is super_admin only).
  if (role !== 'super_admin') {
    throw new HttpsError('permission-denied', 'حذف المستخدمين جماعيًا يتطلب صلاحية super_admin');
  }
  const usersSnap = await db.collection('users')
    .orderBy('createdAt', 'desc')
    .limit(200)
    .get();
  let refreshed = 0;
  for (const doc of usersSnap.docs) {
    try {
      await calculateUserRiskScore(doc.id);
      refreshed++;
    } catch (err) {
      logger.warn('refreshRiskScore: calculateUserRiskScore failed for user (non-fatal, continuing)', { uid: doc.id, err });
    }
  }
  await writeAuditLog({
    actorId,
    action: 'ADMIN_REFRESH_RISK_SCORE_BULK',
    targetType: 'user',
    targetId: 'bulk',
    before: null,
    after: { refreshed, totalScanned: usersSnap.size },
  });
  return { refreshed, totalScanned: usersSnap.size };
});

/**
 * V21 Phase 15 + V22 Phase 11 — Scheduled sweep that recomputes the
 * fraud risk score for every user who created a product in the last
 * 24h. Runs every 30 minutes (V22 Phase 11: was every 60 minutes —
 * faster response to fraud patterns). The cost is bounded because we
 * only scan users with recent product activity, not all users.
 *
 * The sweep is idempotent — re-running it on the same user just
 * recomputes the score (calculateUserRiskScore persists via Admin SDK
 * merge). The 30min cadence means a user's score is at most 30min
 * stale, which is well within the moderation-decision latency budget
 * (a new listing goes to pending review, an admin has up to 24h to
 * act, the score is recomputed long before then).
 *
 * The query uses the existing (ownerId, createdAt) composite index on
 * products to find recent listers, then dedupes the owner IDs in
 * memory (a single user can list multiple products in 24h).
 */
export const enforceRiskScoring = onSchedule('every 30 minutes', async () => {
  try {
    const cutoff = Timestamp.fromMillis(Date.now() - 24 * 60 * 60 * 1000);
    const recentProductsSnap = await db.collection('products')
      .where('createdAt', '>', cutoff)
      .limit(500)
      .get();
    if (recentProductsSnap.empty) {
      logger.info('enforceRiskScoring: no products created in last 24h, skipping');
      return;
    }
    const ownerIds = new Set<string>();
    for (const doc of recentProductsSnap.docs) {
      const ownerId = doc.data()?.ownerId;
      if (typeof ownerId === 'string' && ownerId) ownerIds.add(ownerId);
    }
    let refreshed = 0;
    for (const uid of ownerIds) {
      try {
        await calculateUserRiskScore(uid);
        refreshed++;
      } catch (err) {
        logger.warn('enforceRiskScoring: calculateUserRiskScore failed (non-fatal, continuing)', { uid, err });
      }
    }
    logger.info(`enforceRiskScoring: refreshed ${refreshed} of ${ownerIds.size} unique owners (${recentProductsSnap.size} products in 24h)`);
  } catch (err) {
    logger.error('enforceRiskScoring sweep failed', { err });
    Sentry.captureException(err, { tags: { function: 'enforceRiskScoring' } });
  }
});
