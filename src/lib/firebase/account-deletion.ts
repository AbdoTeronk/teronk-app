// ============================================================
//  account-deletion.ts — FREE-TIER (Spark) account deletion
// ============================================================
//  V70 AUDIT ADDITION — Google Play hard requirement:
//  "Apps that allow users to create an account must also allow
//  users to delete their account in-app."
//
//  The full server-side flow (functions/src/compliance/gdpr.ts
//  deleteMyAccount callable) is unreachable while the project runs
//  on the Firebase Spark plan (no Cloud Functions). Previously the
//  UI simply disabled deletion — a Play submission blocker.
//
//  This module implements a REAL, best-effort client-side deletion
//  flow that runs entirely within firestore.rules permissions:
//
//   1. Guards replicated from the server flow:
//        • no active listings (classified in memory with the same
//          legacy-doc defaults as gdpr.ts GUARD 2: isSold !== true,
//          hidden !== true, moderationStatus 'approved' — see the
//          V70.2 R8 fix note on assertNoActiveListings below)
//        • no pending verified_transactions as seller
//        • never the last super_admin (refused outright on free
//          tier — admin accounts must be removed server-side)
//   2. PII anonymization in ONE atomic write through the rules'
//      isSelfDelete() path (+ the canonical name/email/avatar/
//      governorate fields via the owner self-update privilege).
//   3. FCM token cleanup (messaging.deleteToken).
//   4. Firebase Auth account hard-deletion (auth.deleteUser —
//      requires a fresh login; we surface requires-recent-login
//      so the UI can ask the user to re-authenticate first).
//
//  What is intentionally retained (documented in /privacy, allowed
//  by GDPR Art. 17(3)(b) — tax/anti-fraud):
//   • marketplace transaction records + published-listing history
//   • authored comments/reviews (stored under other users' docs).
//     ⚠ V70.2 R10 CORRECTION: the old note claimed these carry no
//     profile PII — wrong: each comment/review document denormalizes
//     the author's display name + avatar (comments.name/avatar,
//     reviews.reviewerName/reviewerAvatar). Under Spark a client can
//     neither enumerate (no collectionGroup read rule) nor edit them
//     (comments/reviews are immutable by rule), so the Spark path
//     CANNOT erase them — an accepted, documented limitation (state it
//     in /privacy). The Blaze server flow (gdpr.ts) anonymizes them.
//   • in-app notification docs (client-side delete is not granted
//     by firestore.rules; they are unreachable PII-wise once the
//     profile doc carries no name/email — the server flow removes
//     them when the paid tier is used)
// ============================================================

import {
  deleteUser,
  signOut,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocs,
  query,
  where,
  collection,
  serverTimestamp,
} from 'firebase/firestore';
import { getDb, getAuthInstance } from './app';
import { deleteFcmToken } from './messaging';
import { createLogger } from '../logger';

const log = createLogger('firebase:account-deletion');

export interface FreeTierDeletionGuardResult {
  ok: boolean;
  /** Arabic, user-presentable reason when ok === false. */
  reasonAr?: string;
  /** English, user-presentable reason when ok === false. */
  reasonEn?: string;
  /** True when the Auth SDK rejected the call because login is stale. */
  requiresRecentLogin?: boolean;
}

interface ProfileDoc {
  role?: string | null;
  name?: string | null;
  email?: string | null;
  avatar?: string | null;
  governorate?: string | null;
  displayName?: string | null;
  phone?: string | null;
  photoURL?: string | null;
  vendorVerified?: boolean | null;
  adminRole?: string | null;
  mfaEnrolledAt?: unknown;
  vendorBusinessName?: string | null;
  vendorLocation?: string | null;
  deletedAt?: unknown;
}

/** Same active-listing predicate as the server flow (gdpr.ts GUARD 2). */
async function assertNoActiveListings(uid: string): Promise<FreeTierDeletionGuardResult> {
  try {
    const db = getDb()!;
    // V70.2 R8 FIX (legacy-doc blind spot — client parity with gdpr.ts
    // GUARD 2): this guard previously queried
    // `isSold == false && hidden == false` in Firestore. Firestore
    // equality filters NEVER match a document whose field is missing, so
    // legacy products created before the `hidden`/`isSold` fields existed
    // were invisible to this guard: deletion proceeded and those listings
    // stayed publicly readable forever after the account was gone (the
    // products read rule defaults moderationStatus to 'approved' for
    // exactly those legacy docs). Query by ownerId only and classify
    // "active" in memory using the same defaults the read rule applies:
    //   active = isSold !== true
    //         && hidden !== true
    //         && (moderationStatus ?? 'approved') == 'approved'
    const ownedProductsSnap = await getDocs(query(
      collection(db, 'products'),
      where('ownerId', '==', uid),
    ));
    const hasActiveListings = ownedProductsSnap.docs.some((entry) => {
      const v = entry.data() as Record<string, unknown>;
      const moderationStatus = typeof v.moderationStatus === 'string' ? v.moderationStatus : 'approved';
      return v.isSold !== true
        && v.hidden !== true
        && moderationStatus === 'approved';
    });
    if (hasActiveListings) {
      return {
        ok: false,
        reasonAr: 'لديك إعلانات نشطة — حدّد كل إعلان كـ"مباع" أو احذفه قبل حذف الحساب.',
        reasonEn: 'You have active listings — mark each as sold or delete them before deleting your account.',
      };
    }
    return { ok: true };
  } catch (err) {
    log.warn('freeTierDelete: active-listings check failed (failing closed)', err instanceof Error ? err.message : err);
    return {
      ok: false,
      reasonAr: 'تعذّر التحقق من إعلاناتك الآن — حاول مرة أخرى.',
      reasonEn: 'Could not verify your listings right now — please try again.',
    };
  }
}

/** Same pending-transaction predicate as the server flow (gdpr.ts GUARD 3). */
async function assertNoPendingTransactions(uid: string): Promise<FreeTierDeletionGuardResult> {
  try {
    const db = getDb()!;
    const snap = await getDocs(query(
      collection(db, 'verified_transactions'),
      where('sellerId', '==', uid),
      where('status', '==', 'pending'),
    ));
    if (snap.size > 0) {
      return {
        ok: false,
        reasonAr: 'لديك معاملات قيد الانتظار كبائع — يرجى حلها قبل حذف الحساب.',
        reasonEn: 'You have pending transactions as a seller — resolve them before deleting your account.',
      };
    }
    return { ok: true };
  } catch {
    // verified_transactions may legitimately be unreadable for a plain
    // user on some rules versions — treat "cannot read" as "cannot prove
    // empty" → fail closed, exactly like the listings guard.
    return {
      ok: false,
      reasonAr: 'تعذّر التحقق من معاملاتك الآن — حاول مرة أخرى.',
      reasonEn: 'Could not verify your transactions right now — please try again.',
    };
  }
}

/**
 * Hide every product owned by `uid` and null its phone (V70.2 R9/R10).
 * Idempotent: only documents that are still visible or still carry a
 * phone are written, so it is cheap to run before AND after the
 * deletedAt write and again on a retry. Batched at 450 (cap is 500).
 * Returns the number of documents it updated.
 */
export async function hideAllOwnedProducts(uid: string): Promise<number> {
  const { writeBatch } = await import('firebase/firestore');
  const dbFull = getDb()!;
  const snap = await getDocs(query(
    collection(dbFull, 'products'),
    where('ownerId', '==', uid),
  ));
  const pending = snap.docs.filter((entry) => {
    const v = entry.data() as Record<string, unknown>;
    return v.hidden !== true || (v.phone !== null && v.phone !== undefined);
  });
  for (let i = 0; i < pending.length; i += 450) {
    const batch = writeBatch(dbFull);
    for (const entry of pending.slice(i, i + 450)) {
      batch.update(entry.ref, {
        phone: null,
        hidden: true,
        hiddenBy: uid,
        hiddenAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }
  return pending.length;
}

/**
 * Run every free-tier guard, then anonymize + hard-delete the Auth user.
 * Throws a plain Error with an Arabic message on guard failure so the
 * caller can surface it directly in a toast.
 */
export async function deleteMyAccountFreeTier(uid: string): Promise<void> {
  const auth = getAuthInstance();
  if (!auth?.currentUser || auth.currentUser.uid !== uid) {
    throw new Error('جلسة غير صالحة — سجّل الدخول مرة أخرى ثم أعد المحاولة.');
  }

  const profileRef = doc(getDb()!, 'users', uid);
  const profileSnap = await getDoc(profileRef);
  const profile = (profileSnap.exists() ? profileSnap.data() : {}) as ProfileDoc;

  // Guard 0 — already deleted → idempotent success: just remove Auth.
  if (profile.deletedAt) {
    // V70.2 R10: a previous attempt may have died between the deletedAt
    // write and the Auth removal — finish the product sweep too, so the
    // retry never leaves a visible listing behind.
    try {
      await hideAllOwnedProducts(uid);
    } catch (err) {
      log.warn('freeTierDelete: guard-0 product sweep failed', err instanceof Error ? err.message : err);
      throw new Error('تعذّر إخفاء بعض إعلاناتك الآن — أعد المحاولة لإكمال الحذف.');
    }
    await finishAuthDeletion();
    return;
  }

  // Guard 1 — admins must be removed through the audited server flow.
  if (profile.role === 'super_admin' || profile.role === 'admin' || profile.role === 'moderator') {
    throw new Error(
      'حسابات الإداريين تُحذف عبر العملية المُدقَّقة على الخادم فقط — تواصل مع الدعم.',
    );
  }

  // Guards 2 + 3 (same business rules as the Cloud Function).
  const listings = await assertNoActiveListings(uid);
  if (!listings.ok) throw new Error(listings.reasonAr ?? 'تعذّر الحذف.');
  const tx = await assertNoPendingTransactions(uid);
  if (!tx.ok) throw new Error(tx.reasonAr ?? 'تعذّر الحذف.');

  // ── Seller-PII erasure on EVERY remaining product (V70.2 R9) ─────────
  //  Critical owner-review finding: product documents carry
  //  denormalized seller identity (phone, farmerName, farmerAvatar)
  //  that stayed publicly readable after deletion — sold+approved
  //  listings kept the deleted seller's name/photo/phone in plain
  //  sight (the products read rule serves approved listings to
  //  anonymous visitors).
  //
  //  Client-side limits (firestore.rules `touchesProtectedFields()`
  //  means a client can NEVER write farmerName/farmerAvatar — only the
  //  Admin-SDK Blaze flow can null those; see
  //  functions/src/compliance/product-anonymization.ts). So the Spark
  //  path does the strongest erasure rules allow:
  //    • phone → null on every owned product (owner-writable field),
  //    • hidden: true on EVERY owned product — sold included. With the
  //      R9 products-read hardening (hidden != true in the public
  //      branch), a hidden listing is no longer publicly readable by
  //      ANYONE but its owner/admin, which takes the protected identity
  //      fields fully out of public reach.
  //  Documented divergence from the Blaze flow: there, sold listings
  //  stay visible but anonymous (placeholder seller name); under Spark
  //  they become owner-only. The retained legal record is
  //  verified_transactions (opaque uids) — unaffected either way.
  //  Runs BEFORE the profile self-delete write so every product write
  //  is still authorized by the ordinary owner-update path (the R9
  //  rules guard blocks product writes once deletedAt lands on the
  //  profile). Batched at 450 (Firestore batch cap is 500).
  try {
    await hideAllOwnedProducts(uid);
  } catch (err) {
    // Fail closed: if the erasure sweep cannot complete, do NOT proceed
    // to profile anonymization + auth deletion — the user keeps their
    // account and can retry (identical philosophy to the guards above).
    log.warn('freeTierDelete: product PII strip failed (failing closed)', err instanceof Error ? err.message : err);
    throw new Error('تعذّر إخفاء إعلاناتك الآن — لم يتم حذف الحساب. حاول مرة أخرى.');
  }

  // ── Atomic PII anonymization (isSelfDelete rules path) ────────────────
  // One write covering BOTH the protected fields (permitted by
  // isSelfDelete) and the canonical profile fields (owner-writable).
  // name/email/avatar/governorate ride the owner self-update privilege;
  // deletedAt/role/… ride isSelfDelete. Neither path can be satisfied
  // by any other caller on this doc.
  await import('firebase/firestore').then(({ setDoc }) => setDoc(profileRef, {
    deletedAt: serverTimestamp(),
    // isSelfDelete-allowed protected fields → nulled
    displayName: null,
    phone: null,
    photoURL: null,
    vendorVerified: false,
    role: null,
    adminRole: null,
    mfaEnrolledAt: null,
    vendorBusinessName: null,
    vendorLocation: null,
    // canonical profile fields → nulled (V70 C-2 parity)
    name: null,
    email: null,
    avatar: null,
    governorate: null,
  }, { merge: true }));

  // ── Post-commit sweep (V70.2 R10 — closes the create/delete race) ─────
  //  A listing created by a parallel session AFTER the first sweep but
  //  BEFORE deletedAt landed is still public. Now that deletedAt is
  //  committed no NEW listing can be created (rules: ownerAccountActive),
  //  so one more sweep is final. The R10 hide-only rules exception lets
  //  the owner of a deleted account hide/de-phone their own products.
  //  If this sweep fails the profile is already anonymized, so we throw
  //  and keep the Auth user: the retry takes Guard 0 (deletedAt present)
  //  which re-runs this same sweep before removing Auth.
  try {
    await hideAllOwnedProducts(uid);
  } catch (err) {
    log.warn('freeTierDelete: post-commit product sweep failed', err instanceof Error ? err.message : err);
    throw new Error('تم تثبيت حذف حسابك لكن تعذّر إخفاء بعض إعلاناتك — أعد المحاولة لإكمال الحذف.');
  }

  // ── FCM token cleanup (best-effort — never blocks deletion) ───────────
  try { await deleteFcmToken(); } catch { /* non-fatal */ }

  // ── Hard-delete the Firebase Auth account ─────────────────────────────
  await finishAuthDeletion();
}

async function finishAuthDeletion(): Promise<void> {
  const auth = getAuthInstance();
  const user = auth?.currentUser;
  if (!user) {
    throw new Error('جلسة غير صالحة — سجّل الدخول مرة أخرى ثم أعد المحاولة.');
  }
  try {
    await deleteUser(user);
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
    if (code.includes('requires-recent-login')) {
      const recent = new Error('انتهت صلاحية الجلسة — سجّل الدخول مرة أخرى ثم أعد المحاولة.') as Error & { code?: string };
      recent.code = 'auth/requires-recent-login';
      throw recent;
    }
    throw err;
  }
  await signOut(auth).catch(() => undefined);
}
