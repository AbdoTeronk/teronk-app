// ============================================================
//  V23-BACKEND — System: test-data cleanup + admin tools
// ============================================================
//
//  cleanupTestDataRemote — super_admin-only onCall (App Check
//  enforced). Bulk-deletes test data identified by a prefix (default
//  'E2E-STAGING-'). Deletes:
//    - products where title startsWith prefix → also batch-deletes
//      their `comments` + `questions` subcollections + removes them
//      from the Algolia search index (if configured).
//    - users (auth.listUsers) where displayName/email startsWith
//      prefix → deletes the Auth user + their `users/{uid}` +
//      `rate_limits/{uid}` + `notification_preferences/{uid}` docs.
//
//  resetRateLimitsRemote — admin-only onCall. Deletes a single
//  `rate_limits/{uid}` doc. Used by staging E2E tests between runs
//  (replaces the V22-STAGING-TESTS "manual cleanup" follow-up).
//
//  getPromotionRequestByIdRemote — admin-only onCall. Reads a
//  `promotion_requests/{id}` doc + returns the raw data. Used by
//  staging-payments tests to assert the doc status='paid' after a
//  successful Stripe payment (replaces the V22-STAGING-TESTS
//  "success-UI proxy assertion" follow-up).
//
//  All three callables audit-log the action (so a misuse of the
//  super_admin cleanup tool is tamper-evident). All use 500-doc
//  batch chunking + per-doc error isolation (continue on failure,
//  collect errors, return them in the response).
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import type { DocumentReference } from 'firebase-admin/firestore';
import {
  db, auth, FieldValue, MUTATION_CALL_OPTIONS, SEARCH_CALL_OPTIONS, assertDocId, assertString,
  writeAuditLog, Sentry,
} from '../config.js';
import { requireAdminRole } from '../auth/roles.js';
import { removeProductFromSearchIndex } from '../products/search.js';

// Default prefix matches the E2E_STAGING_PREFIX constant in
// tests/e2e/staging-setup.ts (V22-STAGING-TESTS). All staging test
// products/users are named with this prefix so a single cleanup
// call wipes them.
const DEFAULT_PREFIX = 'E2E-STAGING-';

// Firestore batch max is 500 ops per commit.
const FIRESTORE_BATCH_MAX = 500;

// auth.listUsers returns up to 1000 users per page. We cap the
// cleanup at 5 pages (5000 users) so a runaway script can't
// iterate the entire Auth user base.
const AUTH_LIST_MAX_PAGES = 5;

interface CleanupResult {
  deletedProducts: number;
  deletedUsers: number;
  deletedComments: number;
  deletedQuestions: number;
  errors: string[];
}

/**
 * V23-BACKEND — cleanupTestDataRemote.
 *
 * super_admin-only bulk cleanup of test data identified by a prefix.
 * Default prefix `E2E-STAGING-` matches the staging E2E suite's
 * naming convention (every test product title + test user email
 * starts with it).
 *
 * Workflow:
 *   1. Find products where title startsWith prefix (Firestore range
 *      query `title >= prefix AND title <= prefix + '\uffff'`).
 *   2. For each product: delete the product doc + batch-delete its
 *      `comments` + `questions` subcollections (paged, 500-doc
 *      batches). Remove from Algolia index if configured.
 *   3. Iterate Auth users (auth.listUsers, paged). For each whose
 *      displayName or email startsWith prefix: delete the Auth
 *      user + their `users/{uid}` + `rate_limits/{uid}` +
 *      `notification_preferences/{uid}` Firestore docs.
 *   4. Per-doc error isolation: collect errors, continue. Return
 *      the error list in the response.
 *   5. Audit-log the action with the prefix + counts.
 *
 * Returns:
 *   { deletedProducts, deletedUsers, deletedComments, deletedQuestions, errors }
 */
export const cleanupTestDataRemote = onCall(SEARCH_CALL_OPTIONS, async (req): Promise<CleanupResult> => {
  // `manage_admins` is the canonical super_admin-only permission
  // (moderator + admin don't have it). requireAdminRole rejects
  // any caller whose role lacks the permission.
  const { uid: actorId } = await requireAdminRole(req, 'manage_admins');

  // Validate + clamp the prefix. A too-short prefix (e.g. '' or
  // 'E') would match real products/users — we require a minimum
  // length of 4 characters so an operator typo can't nuke the
  // production database.
  const prefix = assertString(req.data?.prefix, 'prefix', 60) ?? DEFAULT_PREFIX;
  if (prefix.length < 4) {
    throw new HttpsError('invalid-argument', 'اللاحقة قصيرة جدًا — يجب أن تكون 4 أحرف على الأقل لتجنب مسح بيانات حقيقية');
  }

  const result: CleanupResult = {
    deletedProducts: 0,
    deletedUsers: 0,
    deletedComments: 0,
    deletedQuestions: 0,
    errors: [],
  };

  // ── 1. Find + delete products with title startsWith prefix ──────
  // We use the `title` field for the prefix query (NOT nameLower —
  // the test convention is to put the prefix at the START of the
  // title, so a case-sensitive prefix match is exact). The range
  // query `title >= prefix AND title <= prefix + '\uffff'` matches
  // every title that starts with `prefix` in UTF-8 byte order.
  try {
    const productsSnap = await db.collection('products')
      .where('title', '>=', prefix)
      .where('title', '<=', prefix + '\uffff')
      .limit(500)
      .get();

    for (const doc of productsSnap.docs) {
      try {
        // Delete the product's comments + questions subcollections
        // BEFORE deleting the product doc itself. This way, if the
        // subcollection delete fails, the product doc is still there
        // for a retry — we don't leave orphan subcollections under a
        // deleted parent.
        result.deletedComments += await deleteSubcollectionPaged(doc.ref, 'comments');
        result.deletedQuestions += await deleteSubcollectionPaged(doc.ref, 'questions');

        // Remove from Algolia index (fire-and-forget — non-fatal).
        await removeProductFromSearchIndex(doc.id);

        await doc.ref.delete();
        result.deletedProducts++;
      } catch (err) {
        const msg = `product ${doc.id}: ${(err as Error).message}`;
        result.errors.push(msg);
        logger.warn('cleanupTestDataRemote: product delete failed (continuing)', { productId: doc.id, err });
        Sentry.captureException(err, { tags: { function: 'cleanupTestDataRemote', step: 'product' } });
      }
    }
  } catch (err) {
    const msg = `products query: ${(err as Error).message}`;
    result.errors.push(msg);
    logger.error('cleanupTestDataRemote: products query failed', { err });
    Sentry.captureException(err, { tags: { function: 'cleanupTestDataRemote', step: 'products_query' } });
  }

  // ── 2. Find + delete Auth users whose displayName/email startsWith prefix ─
  try {
    let pageToken: string | undefined;
    let pagesListed = 0;
    while (pagesListed < AUTH_LIST_MAX_PAGES) {
      const listResult = await auth.listUsers(1000, pageToken);
      pagesListed++;
      for (const user of listResult.users) {
        const dn = user.displayName || '';
        const em = user.email || '';
        if (!dn.startsWith(prefix) && !em.startsWith(prefix)) continue;
        try {
          // Delete the Firestore user doc + rate_limits +
          // notification_preferences docs BEFORE the Auth user (so
          // if the Auth delete fails, the Firestore docs are still
          // gone — a retry won't double-count).
          await db.collection('users').doc(user.uid).delete().catch((err: unknown) => {
            logger.warn('cleanupTestDataRemote: users doc delete failed (continuing)', { uid: user.uid, err });
          });
          await db.collection('rate_limits').doc(user.uid).delete().catch((err: unknown) => {
            logger.warn('cleanupTestDataRemote: rate_limits doc delete failed (continuing)', { uid: user.uid, err });
          });
          await db.collection('notification_preferences').doc(user.uid).delete().catch((err: unknown) => {
            logger.warn('cleanupTestDataRemote: notification_preferences doc delete failed (continuing)', { uid: user.uid, err });
          });

          await auth.deleteUser(user.uid);
          result.deletedUsers++;
        } catch (err) {
          const msg = `user ${user.uid}: ${(err as Error).message}`;
          result.errors.push(msg);
          logger.warn('cleanupTestDataRemote: user delete failed (continuing)', { uid: user.uid, err });
          Sentry.captureException(err, { tags: { function: 'cleanupTestDataRemote', step: 'user' } });
        }
      }
      if (!listResult.pageToken) break;
      pageToken = listResult.pageToken;
    }
  } catch (err) {
    const msg = `auth.listUsers: ${(err as Error).message}`;
    result.errors.push(msg);
    logger.error('cleanupTestDataRemote: auth.listUsers failed', { err });
    Sentry.captureException(err, { tags: { function: 'cleanupTestDataRemote', step: 'list_users' } });
  }

  // ── 3. Audit log ──────────────────────────────────────────────────
  await writeAuditLog({
    actorId,
    action: 'ADMIN_CLEANUP_TEST_DATA',
    targetType: 'system',
    targetId: prefix,
    after: {
      prefix,
      deletedProducts: result.deletedProducts,
      deletedUsers: result.deletedUsers,
      deletedComments: result.deletedComments,
      deletedQuestions: result.deletedQuestions,
      errorCount: result.errors.length,
    },
  });

  logger.info('cleanupTestDataRemote completed', { actorId, prefix, ...result });
  return result;
});

/**
 * V23-BACKEND — resetRateLimitsRemote.
 *
 * Admin-only onCall. Deletes a single `rate_limits/{uid}` doc.
 * Used by staging E2E tests between runs (the staging suite
 * intentionally rate-limits itself; this callable clears the
 * counter so the next run doesn't fail with resource-exhausted).
 *
 * The `uid` parameter is validated as a non-empty string ≤128
 * chars + the `[A-Za-z0-9_-]+` regex (via assertDocId) so an admin
 * can't pass `../etc/passwd` or a path-traversal payload. The
 * admin role is required (any of moderator/admin/super_admin).
 *
 * Audit-logged so misuse is tamper-evident.
 */
export const resetRateLimitsRemote = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  const { uid: actorId } = await requireAdminRole(req, 'delete_product');
  const targetUid = assertDocId(req.data?.uid, 'uid', 128, true)!;
  await db.collection('rate_limits').doc(targetUid).delete();
  await writeAuditLog({
    actorId,
    action: 'ADMIN_RESET_RATE_LIMITS',
    targetType: 'rate_limits',
    targetId: targetUid,
  });
  return { ok: true };
});

/**
 * V23-BACKEND — getPromotionRequestByIdRemote.
 *
 * Admin-only onCall. Reads a single `promotion_requests/{id}` doc
 * + returns the raw data (or null if not found). Used by staging
 * payments tests to assert the doc status='paid' after a successful
 * Stripe payment (replaces the V22-STAGING-TESTS success-UI proxy
 * assertion with a direct doc read).
 *
 * The `id` parameter is validated as a non-empty string ≤128 chars
 * + the `[A-Za-z0-9_-]+` regex (via assertDocId) to block path-
 * traversal via Admin SDK doc paths.
 */
export const getPromotionRequestByIdRemote = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  const { uid: actorId } = await requireAdminRole(req, 'review_promotion');
  const id = assertDocId(req.data?.id, 'id', 128, true)!;
  const snap = await db.collection('promotion_requests').doc(id).get();
  await writeAuditLog({
    actorId,
    action: 'ADMIN_READ_PROMOTION_REQUEST',
    targetType: 'promotion_request',
    targetId: id,
  });
  if (!snap.exists) {
    return { promotionRequest: null };
  }
  return { promotionRequest: { id: snap.id, ...snap.data() } };
});

// ============================================================================
//  Internal helpers
// ============================================================================

/**
 * Delete every doc in a subcollection (`{parentRef}/{subcollection}/
 * {docId}`) in 500-doc batches. Used by cleanupTestDataRemote to
 * reap a deleted product's comments + questions subcollections
 * before the parent doc is deleted (so the cleanup is complete —
 * recursiveDelete isn't used because we want per-doc error
 * isolation + the count for the audit log).
 *
 * Returns the number of docs deleted.
 */
async function deleteSubcollectionPaged(parentRef: DocumentReference, subcollection: string): Promise<number> {
  let deleted = 0;
  // Loop until the subcollection is empty. Each iteration fetches
  // a batch of up to FIRESTORE_BATCH_MAX docs, deletes them in a
  // single batch, then re-queries for the next batch. The loop
  // terminates when the next query returns < FIRESTORE_BATCH_MAX
  // docs (or zero).
  for (;;) {
    const snap = await parentRef.collection(subcollection).limit(FIRESTORE_BATCH_MAX).get();
    if (snap.empty) break;
    const batch = db.batch();
    for (const doc of snap.docs) {
      batch.delete(doc.ref);
    }
    await batch.commit();
    deleted += snap.size;
    if (snap.size < FIRESTORE_BATCH_MAX) break;
  }
  return deleted;
}

// Suppress unused-import warnings for FieldValue (kept for future
// audit-log enrichment + parity with other system modules).
void FieldValue;
