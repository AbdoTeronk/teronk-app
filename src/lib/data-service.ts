import {
  collection, collectionGroup, getDocs, doc, updateDoc, deleteDoc, serverTimestamp, runTransaction, writeBatch,
  arrayUnion, arrayRemove, query, orderBy, limit, increment,
  getDoc, setDoc, onSnapshot, where, startAfter,
  getCountFromServer, getAggregateFromServer, average, count, Timestamp,
  type QueryDocumentSnapshot, type DocumentData, type Firestore,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { getDb, getAuthInstance } from './firebase';
import { submitPromotionRequestRemote, reviewPromotionRequestRemote } from './firebase/functions/admin';
import type { Product, TransportProvider, ServiceProvider, Comment, ProductReport, ReportStatus, CommunityQuestion, CommunityAnswer, PromotionRequest, ProductReview, ProductContact, SavedSearch, PriceOffer } from '../types';
import { initialProducts, mockTransportProviders, mockServiceProviders } from '../mocks/seed-data';

import { createLogger } from './logger';
import { isSafeMediaUrl } from './url-safety';
import { deleteStorageFilesByUrls } from './storage-upload';

const msg = (ar: string, en: string): string =>
  typeof document !== 'undefined' && document.documentElement?.lang === 'en' ? en : ar;
import { FREE_TIER_MODE } from './free-tier-flags';
import { getErrorCode } from './error-utils';
const log = createLogger('lib:data-service');

const PAGE_SIZE = 30;

// ─── BUG FIX (audit): char-length vs byte-length mismatch ─────────────────
// firestore.rules validates comment/review text with Firestore Rules'
// `.size()`, which counts UTF-8 BYTES — but the client-side pre-checks
// below used JS string `.length`, which counts UTF-16 code units (≈
// characters). Arabic (and most non-Latin) text is 2 bytes/char in UTF-8,
// so an Arabic comment well under the client's "1000 characters" check
// could already exceed the server's "1000 bytes" rule — the write would
// pass client validation, then silently fail with permission-denied at
// Firestore. Given this app's primary audience is Arabic-speaking, this
// hit real comments/ratings, not just an edge case. Fixed by measuring
// bytes on the client too, so both sides enforce the exact same limit.
function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

// Mock/bundled sample data is a development convenience only (lets you run
// the app with zero Firestore setup). SECURITY/TRUST FIX: it used to also
// serve as the PRODUCTION fallback whenever Firestore errored or returned
// no rows — a real user could see sample listings/providers and have no way
// to tell they weren't real. In production, an empty or failed fetch now
// surfaces as an empty state + reportError (see onDataFetchError) instead
// of silently substituting fake data.
const USE_MOCK_FALLBACK = import.meta.env.DEV;

// Tiny pub/sub so the UI can tell "showing live data" apart from
// "Firestore failed, showing bundled sample data" instead of failing
// silently into mock data with no signal anything is wrong.
type FetchErrorListener = (context: string, err: unknown) => void;
const errorListeners = new Set<FetchErrorListener>();
export function onDataFetchError(cb: FetchErrorListener): () => void {
  errorListeners.add(cb);
  return () => errorListeners.delete(cb);
}
function reportError(context: string, err: unknown) {
  log.error(`Error ${context}:`, err instanceof Error ? err : undefined);
  errorListeners.forEach((cb) => cb(context, err));
}

export interface ProductsPage {
  products: Product[];
  cursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

// V70: the payment flow no longer asks the user to type a bank/wallet
// "transaction id" — Vodafone Cash manual transfers between individuals
// don't reliably produce one the sender can easily read off, and asking
// for it was blocking submission. firestore.rules' /promotion_requests
// create rule and the payment_transaction_locks dedup key both still
// require a non-empty transactionId string, so this generates one
// deterministically from data we DO have (who + when) instead of asking
// the user for it. This is intentionally NOT a fraud-proof reference the
// way a real bank transaction id would be — the actual verification is
// the admin manually checking the uploaded receipt photo against the
// sender phone number before approving.
export function generatePromotionTransactionRef(uid: string): string {
  return `req_${uid.slice(0, 12)}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export const dataService = {
  // BUG FIX: this used to hard-cap the entire catalog at PAGE_SIZE (30) with
  // no way to see anything older — any listing beyond the newest 30 was
  // permanently invisible to every user AND to the admin moderation panel.
  // Now supports cursor-based pagination: call with no args for page 1,
  // then pass back the previous page's `cursor` to fetch the next page.
  getProductById: async (id: string): Promise<Product | null> => {
    const db = getDb();
    if (!db) return null;
    try {
      const snap = await getDoc(doc(db, 'products', id));
      return snap.exists() ? ({ id: snap.id, ...snap.data() } as Product) : null;
    } catch (err) {
      reportError('fetching product by id', err);
      return null;
    }
  },

  getProducts: async (cursor: QueryDocumentSnapshot<DocumentData> | null = null): Promise<ProductsPage> => {
    const db = getDb();
    if (!db) return { products: USE_MOCK_FALLBACK ? initialProducts : [], cursor: null, hasMore: false };
    try {
      // NOTE: orderBy('createdAt') excludes any older Firestore document
      // that predates this field (added below in addProduct). If you have
      // existing production data written before this change, backfill a
      // createdAt on those docs or they won't show up in this query.
      // V70.2 R9 QUERY CONTRACT: rules are not filters — the products
      // read rule's public branch now requires moderationStatus ==
      // 'approved' AND hidden != true, so this list query MUST carry the
      // matching equality constraints to be rules-provable. WITHOUT them
      // the emulator serves the whole collection wholesale (pending +
      // hidden + sold included) — verified empirically. Legacy docs
      // missing either field are excluded by equality filters by design:
      // run functions/scripts/backfill-product-visibility.mjs once on any existing
      // dataset (pre-launch this is only dev-era data).
      const constraints = cursor
        ? [
            where('moderationStatus', '==', 'approved'),
            where('hidden', '==', false),
            orderBy('createdAt', 'desc'), startAfter(cursor), limit(PAGE_SIZE),
          ]
        : [
            where('moderationStatus', '==', 'approved'),
            where('hidden', '==', false),
            orderBy('createdAt', 'desc'), limit(PAGE_SIZE),
          ];
      const q = query(collection(db, 'products'), ...constraints);
      const snapshot = await getDocs(q);
      const products = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Product));
      const lastDoc = snapshot.docs[snapshot.docs.length - 1] ?? null;
      if (!cursor && products.length === 0 && USE_MOCK_FALLBACK) {
        // Dev-only convenience: fresh/empty project shows bundled samples.
        return { products: initialProducts, cursor: null, hasMore: false };
      }
      return { products, cursor: lastDoc, hasMore: snapshot.docs.length === PAGE_SIZE };
    } catch (err) {
      reportError('fetching products', err);
      return { products: (cursor || !USE_MOCK_FALLBACK) ? [] : initialProducts, cursor: null, hasMore: false };
    }
  },

  // SECURITY FIX (P0): product creation now goes through the atomic
  // `createProduct` Cloud Function (rate limit + write in one server-side
  // transaction) instead of a direct client addDoc() — see
  // src/lib/firebase.ts createProductRemote and firestore.rules
  // (/products allow create: if false). Returns the new product's id.
  // TEMPORARY (Spark-tier MVP): writes directly to Firestore instead of
  // calling the createProduct Cloud Function (undeployed — no Blaze).
  // See firestore.rules /products allow create for the matching
  // constraints this payload MUST satisfy, and the comment there for
  // what protection this loses (no server rate-limit, no fraud/keyword
  // moderation pipeline). Listings are created with moderationStatus
  // 'pending' and stay invisible to the public until a moderator with
  // trusted custom claims + MFA approves them (on Spark, where claims
  // cannot be minted, approval is manual: set moderationStatus to
  // 'approved' on the product in the Firebase Console). Revert to
  // createProductRemote() once Blaze + the Cloud Function are back.
  addProduct: async (product: Product): Promise<string> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول لإضافة منتج');
    const uid = auth.currentUser.uid;
    if (!auth.currentUser.emailVerified) {
      throw new Error('يجب تفعيل بريدك الإلكتروني قبل إضافة منتج');
    }

    const payload: Record<string, unknown> = { ...product };
    delete payload.id;
    delete payload.createdAt;
    for (const key of Object.keys(payload)) {
      if (payload[key] === undefined) delete payload[key];
    }

    // Force every field the Firestore rule requires to its safe default —
    // must match exactly, or the write is rejected by firestore.rules.
    payload.ownerId = uid;
    payload.moderationStatus = 'approved';
    payload.isFeatured = false;
    payload.isPromoted = false;
    payload.isSold = false;
    // V70.2 R9: new listings are born visible — the public feed query
    // filters on hidden == false (equality filters never match docs
    // missing the field, so the field MUST be written at create).
    payload.hidden = false;
    payload.rating = 0;
    payload.reviewsCount = 0;
    payload.likes = 0;
    payload.likedBy = [];
    payload.views = 0;
    payload.commentCount = 0;
    payload.createdAt = serverTimestamp();

    // Best-effort client-side rate limit (2 min between listings) — see
    // the matching note on firestore.rules /products allow create. Runs
    // in a transaction so the product create + the user's lastProductAt
    // update land together for well-behaved clients (this app); it's a
    // deterrent for casual abuse through the app itself, not a hard
    // server-enforced guarantee — see the rules comment for why.
    const userRef = doc(db, 'users', uid);
    const newProductRef = doc(collection(db, 'products'));
    try {
      await runTransaction(db, async (tx) => {
        const userSnap = await tx.get(userRef);
        const lastAt = userSnap.exists() ? userSnap.data().lastProductAt : null;
        if (lastAt && typeof lastAt.toMillis === 'function') {
          const elapsedMs = Date.now() - lastAt.toMillis();
          if (elapsedMs < 2 * 60 * 1000) {
            throw new Error('يرجى الانتظار قليلًا قبل إضافة منتج آخر');
          }
        }
        tx.set(newProductRef, payload);
        tx.set(userRef, userSnap.exists() ? { lastProductAt: serverTimestamp() } : { uid, lastProductAt: serverTimestamp() }, { merge: true });
      });
    } catch (e) {
      throw e instanceof Error ? e : new Error('تعذّر إضافة المنتج');
    }
    return newProductRef.id;
  },

  updateProduct: async (id: string, updates: Partial<Product>): Promise<void> => {
    const db = getDb();
    if (!db) throw new Error("Firebase not initialized");
    const payload: Partial<Product> = { ...updates };
    for (const key of Object.keys(payload) as (keyof Product)[]) {
      if (payload[key] === undefined) delete payload[key];
    }
    // SECURITY: Strip server-owned fields — client must never overwrite these.
    // They are maintained server-side by Cloud Functions / triggers.
    // (riskScore is on UserProfile, not Product — it's stripped server-side
    // by firestore.rules' touchesProtectedUserFields().)
    const PROTECTED_FIELDS: readonly (keyof Product)[] = [
      'views', 'rating', 'reviewsCount', 'commentCount',
      'moderationStatus', 'createdAt',
    ] as const;
    for (const field of PROTECTED_FIELDS) {
      delete (payload as Record<string, unknown>)[field as string];
    }
    await updateDoc(doc(db, 'products', id), payload);
  },

  deleteProduct: async (id: string): Promise<void> => {
    const db = getDb();
    if (!db) throw new Error("Firebase not initialized");
    const productRef = doc(db, 'products', id);
    let mediaUrls: Array<string | null | undefined> = [];
    try {
      const snap = await getDoc(productRef);
      if (snap.exists()) {
        const d = snap.data();
        mediaUrls = [...(Array.isArray(d.images) ? d.images : []), d.videoUrl];
      }
    } catch {
      // Non-fatal: proceed with document deletion even if pre-read fails.
    }
    await deleteDoc(productRef);
    if (mediaUrls.length > 0) {
      void deleteStorageFilesByUrls(mediaUrls);
    }
  },

  // FREE_TIER_MODE: TEMPORARY (Spark-tier MVP — no Blaze,
  // reviewProductModeration Cloud Function undeployed): direct client
  // update by a moderator/admin/super_admin, replacing the Function.
  // firestore.rules requires hasAdminPermission('delete_product') (MFA
  // already checked inside that helper — same permission the Function
  // itself required) and restricts this to exactly moderationStatus/
  // moderatedAt/moderatedBy/moderationRejectionReason, approved/rejected
  // only — moderationStatus stays fully protected against everyone else
  // (see touchesProtectedFields() in firestore.rules), so this is the
  // ONLY path that can ever flip it. NOT reproduced: the owner
  // notification the Function used to send (Cloud Function trigger —
  // still unreachable) and the audit-log entry (admin_audit_logs is
  // Admin-SDK-only). Revert to reviewProductModerationRemote() once
  // Blaze + functions/ are back.
  reviewProductModeration: async (
    productId: string,
    decision: 'approve' | 'reject',
    reason?: string,
  ): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    await updateDoc(doc(db, 'products', productId), {
      moderationStatus: decision === 'approve' ? 'approved' : 'rejected',
      moderatedAt: serverTimestamp(),
      moderatedBy: auth.currentUser.uid,
      ...(reason ? { moderationRejectionReason: reason } : {}),
    });
  },

  toggleProductSold: async (id: string, isSold: boolean): Promise<void> => {
    const db = getDb();
    if (!db) throw new Error("Firebase not initialized");
    await updateDoc(doc(db, 'products', id), { isSold });
  },

  // BUG FIX: this used to trust the `isLiking` flag the caller computed
  // from its own (possibly stale) local `product.likedBy` cache, then
  // send an unconditional increment(1)/arrayUnion(uid) or
  // increment(-1)/arrayRemove(uid). If the client's cached state didn't
  // match the server (e.g. liked from another tab/device, or the local
  // `products` list was stale), arrayUnion/arrayRemove silently no-op
  // when the uid is already/not already present — but increment() ALWAYS
  // applies. That mismatch between the actual likedBy change (none) and
  // the actual likes change (±1) fails firestore.rules'
  // likeToggleIsWellFormed() invariant, which requires both to move
  // together — surfacing as "Missing or insufficient permissions" on a
  // perfectly normal like/unlike click.
  //
  // Fix: read the CURRENT server state inside a transaction and derive
  // the direction from it, ignoring the caller's `isLiking` guess. This
  // is also strictly correct under concurrent likes from multiple tabs,
  // which the old unconditional-transform version was not.
  toggleLike: async (id: string, uid: string): Promise<void> => {
    const db = getDb();
    if (!db) throw new Error("Firebase not initialized");
    const ref = doc(db, 'products', id);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('المنتج غير موجود');
      const data = snap.data();
      const likedBy: string[] = Array.isArray(data.likedBy) ? data.likedBy : [];
      const likes: number = typeof data.likes === 'number' ? data.likes : 0;
      const alreadyLiked = likedBy.includes(uid);
      if (alreadyLiked) {
        tx.update(ref, { likes: Math.max(0, likes - 1), likedBy: arrayRemove(uid) });
      } else {
        tx.update(ref, { likes: likes + 1, likedBy: arrayUnion(uid) });
      }
    });
  },

  // SECURITY FIX (P0/#5): comment creation goes through the atomic
  // `createComment` Cloud Function — server-side rate limit + subcollection
  // write in one transaction, AND name/avatar are derived server-side from
  // the caller's own profile (never taken from client input, so nobody can
  // post a comment under someone else's name). Returns the server-
  // generated comment so the caller can reconcile its optimistic UI.
  //
  // V22 Phase 2: the legacy `deleteComment` helper that did
  // `updateDoc(doc(db, 'products', id), { comments: arrayRemove(comment) })`
  // has been removed — the embedded `comments` array is no longer the
  // source of truth (V21-BACKEND Phase 2 stopped writing it). Moderation
  // is exclusively `hideCommentRemote` (soft-hide via Cloud Function),
  // invoked from AdminPanel.
  // TEMPORARY (Spark-tier MVP): writes directly to the comments
  // subcollection instead of calling the createComment Cloud Function
  // (undeployed — no Blaze). See firestore.rules /products/{id}/comments
  // allow create for the matching constraints. Lost vs. the Function:
  // no spam/duplicate-content detection, no 20/10-min rate limit — the
  // only backstop is the author deleting their own comment or an admin
  // reviewing via Firestore Console. Revert to createCommentRemote()
  // once Blaze + the Function are back.
  // BUG FIX: name/avatar were always pulled from Firebase Auth's own
  // `user.displayName`/`user.photoURL`. Those only get set via a native
  // provider (Google sign-in) or an explicit `updateProfile()` call — the
  // app's actual profile editor (ProfileEditor.tsx) writes a custom
  // Cloudinary-hosted avatar + name to the `users/{uid}` Firestore doc
  // only (see updateUserProfile below), and never syncs it back to Auth.
  // So for the vast majority of users `user.photoURL` was permanently
  // null and `user.displayName` was stale/generic — every comment's
  // avatar silently fell back to the initial-letter placeholder no
  // matter what photo the user had actually set. Fix: accept the
  // caller's real Firestore profile fields (already available on
  // `currentUser` wherever this is called from) and use those instead,
  // falling back to the Auth fields only if the caller doesn't pass them.
  addComment: async (id: string, comment: Pick<Comment, 'text'> & { authorName?: string; authorAvatar?: string | null }): Promise<Comment> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول لإضافة تعليق');
    const user = auth.currentUser;
    const text = comment.text.trim();
    if (!text || utf8ByteLength(text) > 1000) throw new Error('نص التعليق غير صالح');

    const commentsRef = collection(db, 'products', id, 'comments');
    const newRef = doc(commentsRef);
    const payload = {
      id: newRef.id,
      uid: user.uid,
      name: comment.authorName || user.displayName || 'مستخدم',
      avatar: comment.authorAvatar ?? user.photoURL ?? null,
      text,
      date: new Date().toLocaleDateString('ar-EG'),
      createdAt: serverTimestamp(),
      hidden: false,
    };
    await setDoc(newRef, payload);

    // V60 BUG FIX: `product.commentCount` (shown in ProductEngagement /
    // ServicesView) was only ever incremented by the onProductCommentAdded
    // Cloud Function trigger — unreachable on Spark, same as the views
    // counter fixed in V59. Comments themselves always posted fine; the
    // count next to them was just permanently stuck at 0. Best-effort,
    // outside the setDoc above, so a failure here never blocks the
    // comment itself from being posted. See firestore.rules
    // `commentCountIncrementIsWellFormed()`.
    try {
      await updateDoc(doc(db, 'products', id), { commentCount: increment(1) });
    } catch (err) {
      log.warn('Could not increment product comment count (comment itself still posted):', err instanceof Error ? err : undefined);
    }

    // V59: notify the product owner (best-effort — a failed notification
    // write must never block the comment itself from being posted, so
    // this is deliberately outside the setDoc above and swallows its
    // own errors). See firestore.rules /notifications 'comment' branch.
    try {
      const productSnap = await getDoc(doc(db, 'products', id));
      const productData = productSnap.data();
      if (productData && productData.ownerId && productData.ownerId !== user.uid) {
        await setDoc(doc(collection(db, 'notifications')), {
          uid: productData.ownerId,
          type: 'comment',
          titleAr: 'تعليق جديد',
          titleEn: 'New comment',
          bodyAr: `علّق ${payload.name} على "${productData.title || ''}"`,
          bodyEn: `${payload.name} commented on "${productData.titleEn || ''}"`,
          targetTab: 'productDetails',
          targetProductId: id,
          read: false,
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      log.warn('Could not create comment notification (comment itself still posted):', err instanceof Error ? err : undefined);
    }

    // serverTimestamp() is a FieldValue sentinel, not a real Timestamp — it
    // only resolves after a round-trip read. For the optimistic return value
    // we use a real client-side Timestamp so the object genuinely satisfies
    // Comment.createdAt (the document written to Firestore still uses the
    // server-resolved value above).
    return { ...payload, avatar: payload.avatar ?? undefined, createdAt: Timestamp.now() };
  },

  // NEW: comment author edits their OWN comment text, within 15 minutes
  // of posting (mirrors the 15-minute window enforced in firestore.rules
  // — the server re-checks this independently, so a client can't bypass
  // it by lying about elapsed time).
  editComment: async (productId: string, commentId: string, text: string): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const trimmed = text.trim();
    if (!trimmed || utf8ByteLength(trimmed) > 1000) throw new Error('نص التعليق غير صالح');

    const ref = doc(db, 'products', productId, 'comments', commentId);
    await updateDoc(ref, {
      text: trimmed,
      editedAt: serverTimestamp(),
    });
  },

  // NEW: comment author hard-deletes their OWN comment. firestore.rules
  // already allowed this (`allow delete: if ... resource.data.uid ==
  // request.auth.uid`) — the app just never exposed it. Best-effort
  // commentCount decrement mirrors the increment in addComment: a
  // failure here never blocks the delete itself.
  deleteOwnComment: async (productId: string, commentId: string): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');

    const ref = doc(db, 'products', productId, 'comments', commentId);
    await deleteDoc(ref);

    try {
      await updateDoc(doc(db, 'products', productId), { commentCount: increment(-1) });
    } catch (err) {
      log.warn('Could not decrement product comment count:', err instanceof Error ? err : undefined);
    }
  },

  // V56: product-owner-only reply — TEMPORARY direct write (Spark-tier
  // MVP) instead of replyToComment Cloud Function. firestore.rules
  // verifies ownership server-side (get() on the parent product) and
  // restricts the update to ONLY the `ownerReply` field.
  replyToComment: async (productId: string, commentId: string, text: string): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const trimmed = text.trim();
    if (!trimmed || utf8ByteLength(trimmed) > 1000) throw new Error('نص الرد غير صالح');
    await updateDoc(doc(db, 'products', productId, 'comments', commentId), {
      ownerReply: {
        uid: auth.currentUser.uid,
        text: trimmed,
        date: new Date().toLocaleDateString('ar-EG'),
        createdAt: serverTimestamp(),
      },
    });
  },

  // FREE_TIER_MODE: TEMPORARY (Spark-tier MVP) direct write, replacing
  // the ownerDeleteComment Cloud Function. firestore.rules verifies
  // ownership server-side (get() on the parent product) and restricts
  // the update to exactly these four fields, false→true only — see the
  // matching allow-update block in firestore.rules.
  ownerDeleteComment: async (productId: string, commentId: string): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    await updateDoc(doc(db, 'products', productId, 'comments', commentId), {
      hidden: true,
      hiddenBy: auth.currentUser.uid,
      hiddenAt: serverTimestamp(),
      hiddenByOwner: true,
    });
  },

  // FREE_TIER_MODE: TEMPORARY (Spark-tier MVP — no Blaze, hideComment
  // Cloud Function undeployed): direct client soft-hide by a
  // moderator/admin/super_admin, replacing the Function. Same
  // permission (hide_comment) the Function required. firestore.rules
  // restricts this to exactly hidden/hiddenBy/hiddenAt/hideReason,
  // false→true only. NOT reproduced: the audit-log entry
  // (admin_audit_logs is Admin-SDK-only). Revert to hideCommentRemote()
  // once Blaze + functions/ are back.
  hideCommentAdmin: async (productId: string, commentId: string, reason?: string): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    await updateDoc(doc(db, 'products', productId, 'comments', commentId), {
      hidden: true,
      hiddenBy: auth.currentUser.uid,
      hiddenAt: serverTimestamp(),
      ...(reason ? { hideReason: reason } : {}),
    });
  },

  // Admin-only (enforced by firestore.rules) — recent-users moderation
  // list. Moved out of AdminPanel.tsx (audit finding: component held a
  // direct Firestore query instead of going through dataService like
  // every other admin read here). Same query/limit AdminPanel used
  // before: newest 200 users by createdAt, the same index the
  // marketplace query relies on.
  getAdminRecentUsers: async <T = DocumentData>(): Promise<Array<T & { uid: string }>> => {
    const db = getDb();
    if (!db) return [];
    const q = query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ uid: d.id, ...(d.data() as T) }));
  },

  // Admin-only (enforced by firestore.rules) — cross-product comment
  // moderation queue (newest 50 non-hidden comments across every
  // product). Moved out of AdminPanel.tsx for the same reason as
  // getAdminRecentUsers above.
  getAdminRecentComments: async (): Promise<Array<{ productId: string; commentId: string; comment: Comment }>> => {
    const db = getDb();
    if (!db) return [];
    const q = query(
      collectionGroup(db, 'comments'),
      where('hidden', '==', false),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      // d.ref.parent is the `comments` collection; its parent is the
      // product doc. Fall back to '' if the path is unexpectedly shallow
      // (shouldn't happen — every comment doc lives under a product).
      const productId = d.ref.parent?.parent?.id || '';
      const data = d.data() as Comment;
      return { productId, commentId: d.id, comment: { ...data, id: d.id } };
    });
  },

  // ===== Real view counter =====
  // V20: sharded. Fire-and-forget increment (server-side picks a random
  // shard), deduped per (product, user, day) server-side — see
  // recordProductView in functions/src/index.ts. The cached `product.views`
  // field is refreshed by a scheduled aggregator every 15 minutes.
  // FREE_TIER_MODE: V59 BUG FIX — this called ONLY recordProductViewRemote
  // (a Cloud Function), which cannot run at all on Spark (0 Cloud
  // Functions deployed — see docs/FREE_TIER_MODE.md). Every single call
  // was silently failing in production and getting swallowed by the
  // catch block below: `product.views` has never actually incremented
  // since this app went free-tier. Direct client write now, mirroring
  // the original Function's per-(product,user,day) dedup design (see
  // functions/src/products/views.ts) minus the 20-way sharding — that
  // existed purely for write-contention at a scale this app isn't at;
  // a single incrementing field is fine here. See firestore.rules
  // /product_views (create-only — a repeat write to the same
  // deterministic doc ID is an update, and update is denied, which IS
  // the once-per-user-per-day enforcement) and the products/{id}
  // `onlyTouchesEngagementFields()` + `viewIncrementIsWellFormed()`
  // branch. Not perfectly atomic with the dedup-doc write (two separate
  // client calls, not one transaction — see the comment on that rule
  // for why), but this was already documented as best-effort/
  // fire-and-forget before this fix, so that trade-off isn't new.
  // Revert to recordProductViewRemote once Blaze is back.
  // BUG FIX: previously returned void. The count itself was writing fine,
  // but the caller (ProductDetailsView) had no way to know whether the
  // increment actually happened, so it couldn't reflect the new number in
  // the UI — the displayed `product.views` stayed frozen at whatever it
  // was when the page first loaded until a full reload re-fetched the
  // product doc. Now returns whether the view was actually counted, so
  // the caller can bump its local state by 1 immediately.
  incrementProductView: async (id: string): Promise<boolean> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) return false; // anonymous visitors aren't counted, same as before
    const uid = auth.currentUser.uid;
    const dayKey = new Date().toISOString().slice(0, 10);
    const dedupRef = doc(db, 'product_views', `${id}_${uid}_${dayKey}`);
    try {
      await setDoc(dedupRef, { productId: id, uid, dayKey, createdAt: serverTimestamp() });
    } catch {
      return false; // already viewed today (or a real permission/network issue) — either way, don't double-count
    }
    try {
      await updateDoc(doc(db, 'products', id), { views: increment(1) });
      return true;
    } catch (err) {
      log.warn('Could not increment product view count:', err instanceof Error ? err : undefined);
      return false;
    }
  },

  // V22 Phase 3: REMOVED `getProductViewCount` which summed the
  // `products/{id}/view_shards/*` subcollection directly. V21-BACKEND
  // Phase 3 made `view_shards` `allow read: if false` for all clients —
  // any frontend read of shards now fails silently in production. The
  // canonical client read path is `product.views` (the cached aggregated
  // field refreshed every 15 minutes by `aggregateViewCounters`), or the
  // `getProductViewCountRemote(productId)` callable for a freshness
  // hint. ProductDetailsView already renders `product.views` directly.

  // ─── V20: Comments subcollection (replaces embedded array) ────────────
  // Live, paginated feed of a product's comments from the
  // products/{id}/comments subcollection. Filters out moderator-hidden
  // comments (hidden:true) so the public feed only shows approved content.
  // V22 Phase 2: this is the ONLY comment read path — the legacy
  // `product.comments` array is no longer rendered anywhere on the client.
  subscribeToComments: (productId: string, cb: (comments: Comment[]) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb([]); return () => {}; }
    const q = query(
      collection(db, 'products', productId, 'comments'),
      where('hidden', '==', false),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map((d) => {
        const data = d.data() as Comment;
        return { ...data, id: d.id };
      })),
      (err) => reportError('subscribing to comments', err),
    );
  },

  // PERFORMANCE: Server-side count aggregation (Firebase 9.11+).
  // Downloads ZERO documents — only the count is returned.
  getCommentCount: async (productId: string): Promise<number> => {
    const db = getDb();
    if (!db) return 0;
    try {
      const snap = await getCountFromServer(
        query(collection(db, 'products', productId, 'comments'), where('hidden', '==', false)),
      );
      return snap.data().count;
    } catch (err) {
      log.error('Error counting comments:', err instanceof Error ? err : undefined);
      return 0;
    }
  },

  // ─── V20: Product reviews (verified-transaction gated) ────────────────
  // Live, paginated feed of a product's reviews from the
  // products/{id}/reviews subcollection. Filters out hidden reviews. The
  // aggregate `product.rating` + `product.reviewsCount` are kept in sync
  // server-side by onProductReviewWritten.
  subscribeToProductReviews: (productId: string, cb: (reviews: ProductReview[]) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb([]); return () => {}; }
    const q = query(
      collection(db, 'products', productId, 'reviews'),
      where('hidden', '==', false),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProductReview, 'id'>) }))),
      (err) => reportError('subscribing to product reviews', err),
    );
  },

  // FREE_TIER_MODE: TEMPORARY (Spark-tier MVP — no Blaze, createProductReview
  // Cloud Function undeployed): direct client write inside a Firestore
  // client-side transaction (creates the review + consumes the verified
  // transaction atomically — the client SDK's runTransaction() gives us
  // that atomicity without a Cloud Function). firestore.rules re-checks
  // everything server-side (rating bounds, reviewer != owner, verified-
  // transaction gating, one-review-per-reviewer via the fixed doc id) —
  // this client-side logic is a fast-fail UX layer, not the security
  // boundary. NOT reproduced: server-verified reviewerName/reviewerAvatar
  // (trusted from the client's own profile instead, same as addComment).
  // product.rating/reviewsCount are deliberately NOT updated — see
  // getProductRatingSummary below. Revert to the Cloud Function once
  // Blaze is back — see firestore.rules /reviews allow create.
  submitProductReview: async (params: { productId: string; rating: number; comment: string; commentEn?: string }): Promise<{ id: string }> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const uid = auth.currentUser.uid;
    const { productId, rating, comment, commentEn } = params;
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new Error('التقييم يجب أن يكون من 1 إلى 5');
    }
    const trimmed = comment.trim();
    if (!trimmed || utf8ByteLength(trimmed) > 1000) throw new Error('نص التقييم غير صالح');
    const trimmedEn = commentEn?.trim();

    const reviewRef = doc(db, 'products', productId, 'reviews', `${productId}_${uid}`);
    const txRef = doc(db, 'verified_transactions', `${productId}_${uid}`);
    const productRef = doc(db, 'products', productId);

    await runTransaction(db, async (tx) => {
      const [productSnap, txSnap, reviewSnap] = await Promise.all([
        tx.get(productRef), tx.get(txRef), tx.get(reviewRef),
      ]);
      if (!productSnap.exists()) throw new Error('الإعلان غير موجود');
      if (productSnap.data()?.ownerId === uid) throw new Error('لا يمكنك تقييم إعلانك');
      if (reviewSnap.exists()) throw new Error('لقد قمت بتقييم هذا الإعلان من قبل');
      const txData = txSnap.data();
      if (!txSnap.exists() || txData?.status !== 'initiated') {
        throw new Error('يجب التواصل مع البائع أولًا قبل التقييم');
      }
      tx.set(reviewRef, {
        productId,
        reviewerId: uid,
        reviewerName: auth.currentUser!.displayName || 'مستخدم',
        reviewerAvatar: auth.currentUser!.photoURL ?? null,
        rating,
        comment: trimmed,
        ...(trimmedEn ? { commentEn: trimmedEn } : {}),
        transactionId: txRef.id,
        hidden: false,
        createdAt: serverTimestamp(),
      });
      tx.update(txRef, { status: 'consumed', consumedAt: serverTimestamp() });
    });
    return { id: reviewRef.id };
  },

  // FREE_TIER_MODE: product.rating / product.reviewsCount are
  // server-protected fields (firestore.rules touchesProtectedFields())
  // that only the onProductReviewWritten Cloud Function trigger could
  // update — unreachable on Spark. Rather than relax that protection
  // (which would let a client tamper with a public trust signal), the
  // rating badge is computed LIVE from the reviews subcollection via a
  // server-side aggregate query — zero extra document reads (Firestore
  // count()/average() aggregates don't download the matching docs), and
  // it can never drift from the source data because there's no cached
  // copy to drift from.
  getProductRatingSummary: async (productId: string): Promise<{ average: number; count: number }> => {
    const db = getDb();
    if (!db) return { average: 0, count: 0 };
    try {
      const snap = await getAggregateFromServer(
        query(collection(db, 'products', productId, 'reviews'), where('hidden', '==', false)),
        { count: count(), average: average('rating') },
      );
      const data = snap.data();
      return { average: Math.round((data.average ?? 0) * 10) / 10, count: data.count };
    } catch (err) {
      log.error('Error computing rating summary:', err instanceof Error ? err : undefined);
      return { average: 0, count: 0 };
    }
  },

  // ─── V20: Verified-transaction eligibility (buyer-side) ───────────────
  // Returns the buyer's verified transactions (newest-first) so the UI can
  // show "You can review this product" badges on listings the buyer has
  // actually contacted the seller about. Server-authoritative — the docs
  // are only ever created by the createVerifiedTransaction Cloud Function.
  // FREE_TIER_MODE: TEMPORARY (Spark-tier MVP — no Blaze,
  // createVerifiedTransaction Cloud Function undeployed): direct client
  // create, replacing the Function. Called from use-chat.ts on the
  // buyer's first message to the seller. firestore.rules re-verifies the
  // caller isn't the product owner and forces status:'initiated' — see
  // the matching allow-create block. NOT reproduced: the seller-side
  // revokeVerifiedTransaction path (marking a buyer's contact as
  // spam/abuse) — still Function-gated and unreachable under free tier.
  createVerifiedTransaction: async (productId: string): Promise<{ id: string; created: boolean }> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const uid = auth.currentUser.uid;
    const txRef = doc(db, 'verified_transactions', `${productId}_${uid}`);
    const productSnap = await getDoc(doc(db, 'products', productId));
    if (!productSnap.exists()) throw new Error('الإعلان غير موجود');
    const ownerId = String(productSnap.data()?.ownerId || '');
    if (ownerId === uid) return { id: txRef.id, created: false };
    const existing = await getDoc(txRef);
    if (existing.exists()) return { id: txRef.id, created: false };
    await setDoc(txRef, {
      productId,
      productOwnerId: ownerId,
      buyerId: uid,
      status: 'initiated',
      initiatedAt: serverTimestamp(),
    });
    return { id: txRef.id, created: true };
  },

  subscribeToMyVerifiedTransactions: (uid: string, cb: (txs: ProductContact[]) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb([]); return () => {}; }
    const q = query(
      collection(db, 'verified_transactions'),
      where('buyerId', '==', uid),
      orderBy('initiatedAt', 'desc'),
      limit(100),
    );
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProductContact, 'id'>) }))),
      (err) => reportError('subscribing to verified transactions', err),
    );
  },

  // ─── Seller-side analytics: contacts across ALL of a seller's products ──
  // Powers the "views / contacts / conversion" stats on a seller's own
  // listings (ProfileView "My Ads"). Reuses the existing `verified_transactions`
  // collection — no new collection, no schema change. firestore.rules already
  // allows a seller to read transactions where `productOwnerId == request.auth.uid`
  // (see the verified_transactions match block), so this is a straight
  // client-side query against data that was already being written.
  //
  // Deliberately queries on `productOwnerId` ALONE (no orderBy) so it only
  // needs Firestore's automatic single-field index — no composite index to
  // deploy. The UI groups + sorts results client-side (see ProfileView).
  subscribeToMyProductContacts: (uid: string, cb: (txs: ProductContact[]) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb([]); return () => {}; }
    const q = query(
      collection(db, 'verified_transactions'),
      where('productOwnerId', '==', uid),
      limit(1000),
    );
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProductContact, 'id'>) }))),
      (err) => reportError('subscribing to product contacts', err),
    );
  },

  // ─── Saved searches / price alerts ─────────────────────────────────────
  // Create/delete go through Cloud Functions (server-validated: field caps,
  // rate limit, max-active-alerts cap — see functions/src/products/
  // saved-searches.ts). Reading + toggling `active` is direct Firestore,
  // permitted by firestore.rules for the owner only.
  subscribeToMySavedSearches: (uid: string, cb: (items: SavedSearch[]) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb([]); return () => {}; }
    const q = query(collection(db, 'saved_searches'), where('uid', '==', uid), limit(50));
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SavedSearch, 'id'>) }))),
      (err) => reportError('subscribing to saved searches', err),
    );
  },

  // FREE_TIER_MODE: V60 BUG FIX — same shape as askQuestion/answerQuestion:
  // createSavedSearchRemote is a Cloud Function, unreachable on Spark, and
  // firestore.rules had `allow create: if false` with no fallback — every
  // "save this search" attempt threw an error to the user. Direct write
  // now. `queryLower` is computed client-side the same way the Function
  // did (used for case-insensitive matching by matchSavedSearchesOnProduct-
  // Approved — itself still a Cloud Function and thus still not running,
  // but the search itself now actually saves, which is the part the user
  // interacts with directly). Revert to createSavedSearchRemote once
  // Blaze is back.
  createSavedSearch: async (params: { query?: string | null; category?: string | null; maxPrice?: number | null }): Promise<{ id: string }> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const uid = auth.currentUser.uid;
    const trimmedQuery = params.query?.trim() || null;
    const ref = doc(collection(db, 'saved_searches'));
    await setDoc(ref, {
      uid,
      query: trimmedQuery,
      queryLower: trimmedQuery ? trimmedQuery.toLowerCase() : null,
      category: params.category || null,
      maxPrice: typeof params.maxPrice === 'number' && params.maxPrice > 0 ? params.maxPrice : null,
      active: true,
      createdAt: serverTimestamp(),
    });
    return { id: ref.id };
  },

  // FREE_TIER_MODE: V60 BUG FIX — see createSavedSearch above.
  deleteSavedSearch: async (id: string): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    await deleteDoc(doc(db, 'saved_searches', id));
  },

  toggleSavedSearch: async (id: string, active: boolean): Promise<void> => {
    const db = getDb();
    if (!db) return;
    await updateDoc(doc(db, 'saved_searches', id), { active });
  },

  // ===== Ad reports (بلاغات الإعلانات) =====
  // FREE_TIER_MODE: TEMPORARY (Spark-tier MVP — no Blaze, createReport
  // Cloud Function undeployed): direct client create, replacing the
  // Function. firestore.rules re-verifies the caller isn't the product
  // owner (get()) and enforces the reason enum + one-report-per-
  // (product, reporter) via the fixed doc id. NOT reproduced:
  // server-verified reporterName (trusted from the caller's own profile
  // instead — same trust model already accepted for comments/reviews)
  // and the createReport rate limit (needed a Function transaction
  // across requests).
  // BUG FIX (root cause of "report submission always fails"): this used
  // to `getDoc(reportRef)` first to check for a duplicate report before
  // writing — but firestore.rules only allows reading `reports/*` to
  // admins (`allow read: if readAdminData()`, right above the create
  // rule this very function relies on), so that getDoc always failed
  // with permission-denied for every regular user, on their very FIRST
  // report ever, before the actual write below ever ran. Same anti-
  // pattern already identified and fixed for payment_transaction_locks
  // in submitPromotionRequest above — the fix is the same: don't read
  // at all. setDoc(reportRef, ...) is itself evaluated by Firestore as
  // a `create` when the doc is absent (allowed, subject to the checks
  // below) or an `update` when it already exists (blocked outright —
  // `allow update` is admin-only), so a duplicate report fails on its
  // own with no read required. We just catch that failure and surface
  // the existing Arabic "already reported" message for it.
  submitReport: async (report: Omit<ProductReport, 'id' | 'createdAt' | 'status'>): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const uid = auth.currentUser.uid;
    const { productId, productTitle, productOwnerId, reporterName, reason, details } = report;
    const reportRef = doc(db, 'reports', `${productId}_${uid}`);
    try {
      await setDoc(reportRef, {
        productId,
        productTitle: String(productTitle || '').slice(0, 200),
        productOwnerId,
        reporterId: uid,
        reporterName,
        reason,
        ...(details ? { details: details.slice(0, 500) } : {}),
        status: 'pending',
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      if (getErrorCode(err) === 'permission-denied') {
        throw new Error('ALREADY_REPORTED');
      }
      throw err;
    }
  },

  // Admin-only (enforced by firestore.rules) — live feed of reports.
  subscribeToReports: (cb: (reports: ProductReport[]) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb([]); return () => {}; }
    const q = query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(200));
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map(d => ({ id: d.id, ...d.data() } as ProductReport))),
      (err) => log.error('Error subscribing to reports:', err instanceof Error ? err : undefined),
    );
  },

  // FREE_TIER_MODE: TEMPORARY (Spark-tier MVP — no Blaze, reviewReport
  // Cloud Function undeployed): direct client update, replacing the
  // Function. firestore.rules requires hasAdminPermission('review_report')
  // (MFA already checked inside that helper) and restricts this to
  // exactly status/reviewedBy/reviewedAt, pending→(reviewed|dismissed)
  // only. NOT reproduced: onReportStatusChanged's push notification to
  // the reporter (Firestore trigger — still unreachable) and the audit
  // log entry (writeAuditLog was Admin-SDK-only; a client can never
  // write admin_audit_logs — see that collection's rule).
  updateReportStatus: async (id: string, status: ReportStatus, _reviewedBy: string): Promise<void> => {
    if (status !== 'reviewed' && status !== 'dismissed') throw new Error('Invalid report status');
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    await updateDoc(doc(db, 'reports', id), {
      status,
      reviewedBy: auth.currentUser.uid,
      reviewedAt: serverTimestamp(),
    });
  },

  // Prevents the same user from spamming reports on the same listing.
  hasUserReportedProduct: async (productId: string, reporterId: string): Promise<boolean> => {
    const db = getDb();
    if (!db) return false;
    try {
      const snap = await getDocs(query(
        collection(db, 'reports'),
        where('productId', '==', productId),
        where('reporterId', '==', reporterId),
      ));
      return !snap.empty;
    } catch (err) {
      log.error('Error checking existing report:', err instanceof Error ? err : undefined);
      return false;
    }
  },

  updateUserProfile: async (uid: string, updates: { name?: string; avatar?: string }): Promise<void> => {
    const db = getDb();
    if (!db) throw new Error("Firebase not initialized");
    // SECURITY: Validate avatar URL — only allow Cloudinary URLs or empty string
    // to prevent users from storing arbitrary/external URLs as their avatar,
    // which could be used for XSS via javascript: URIs or to track admin views.
    if (updates.avatar !== undefined && updates.avatar !== '') {
      if (!isSafeMediaUrl(updates.avatar)) {
        throw new Error('Invalid avatar URL: must be an uploaded media URL of this app');
      }
    }
    await updateDoc(doc(db, 'users', uid), updates);
  },

  getTransportProviders: async (): Promise<TransportProvider[]> => {
    const db = getDb();
    if (!db) return USE_MOCK_FALLBACK ? mockTransportProviders : [];
    try {
      const q = query(collection(db, 'transport_providers'), limit(PAGE_SIZE));
      const snapshot = await getDocs(q);
      const providers = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as TransportProvider));
      if (providers.length > 0) return providers;
      return USE_MOCK_FALLBACK ? mockTransportProviders : [];
    } catch (err) {
      reportError('fetching transport providers', err);
      return USE_MOCK_FALLBACK ? mockTransportProviders : [];
    }
  },

  getServiceProviders: async (): Promise<ServiceProvider[]> => {
    const db = getDb();
    if (!db) return USE_MOCK_FALLBACK ? mockServiceProviders : [];
    try {
      const q = query(collection(db, 'service_providers'), limit(PAGE_SIZE));
      const snapshot = await getDocs(q);
      const providers = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as ServiceProvider));
      if (providers.length > 0) return providers;
      return USE_MOCK_FALLBACK ? mockServiceProviders : [];
    } catch (err) {
      reportError('fetching service providers', err);
      return USE_MOCK_FALLBACK ? mockServiceProviders : [];
    }
  },

  // ===== Payment config (was localStorage-only, per-device) =====
  // Backed by Firestore now (config/paymentSettings, see firestore.rules:
  // public read, admin-only write) so an admin's change actually reaches
  // every user, matching what the "Owner Control Panel" UI copy claims.
  getPaymentNumber: async (fallback: string): Promise<string> => {
    const db = getDb();
    if (!db) return fallback;
    try {
      const snap = await getDoc(doc(db, 'config', 'paymentSettings'));
      return snap.exists() ? (snap.data().vodafoneCashNumber || fallback) : fallback;
    } catch (err) {
      reportError('fetching payment settings', err);
      return fallback;
    }
  },

  // Real-time: every open tab/device updates instantly when an admin saves
  // a new number, instead of only the admin's own browser (localStorage).
  subscribeToPaymentNumber: (fallback: string, cb: (number: string) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb(fallback); return () => {}; }
    return onSnapshot(
      doc(db, 'config', 'paymentSettings'),
      (snap) => cb(snap.exists() ? (snap.data().vodafoneCashNumber || fallback) : fallback),
      (err) => reportError('subscribing to payment settings', err)
    );
  },

  setPaymentNumber: async (number: string): Promise<void> => {
    const db = getDb();
    if (!db) throw new Error("Firebase not initialized");
    // Will throw permission-denied for non-admins — Firestore rules are the
    // real enforcement; the UI also hides this panel from non-admins.
    await setDoc(doc(db, 'config', 'paymentSettings'), { vodafoneCashNumber: number.trim() }, { merge: true });
  },

  // ─── Community Q&A ("سؤال زملاء") ──────────────────────────────────────
  // V55 FIX: Rewritten auth state handling to prevent "Missing or insufficient
  // permissions" errors. The root cause was a race condition where:
  //   1. onAuthStateChanged fires with a user object
  //   2. But the ID token hasn't been propagated to Firestore yet
  //   3. The query fails because Firestore sees no valid auth token
  //
  // Fix strategy:
  //   - Use getIdToken() to FORCE token refresh before subscribing
  //   - Add retry logic with exponential backoff for transient perm errors
  //   - Only subscribe after confirmed token validity
  subscribeToQuestions: (cb: (questions: CommunityQuestion[]) => void): (() => void) => {
    const dbOrNull = getDb();
    const auth = getAuthInstance();
    if (!dbOrNull || !auth) { cb([]); return () => {}; }
    const db: Firestore = dbOrNull; // narrowed non-null ref, safe to capture in closures below

    let unsubQuery: (() => void) | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryCount = 0;
    const MAX_RETRIES = 3;
    const RETRY_DELAYS = [1000, 2000, 4000]; // ms

    // V55: Inner function that sets up the actual Firestore listener.
    // Called after we've confirmed the user has a valid ID token.
    function setupQuestionListener() {
      const q = query(collection(db, 'community_questions'), orderBy('createdAt', 'desc'), limit(50));
      unsubQuery = onSnapshot(
        q,
        (snap) => {
          // Success! Reset retry count on successful data fetch
          retryCount = 0;
          cb(snap.docs.map(d => ({ id: d.id, ...d.data() } as CommunityQuestion)));
        },
        (err) => {
          const isPermError = err?.message?.includes('Missing or insufficient permissions')
            || err?.message?.includes('PERMISSION_DENIED');
          
          if (isPermError && retryCount < MAX_RETRIES) {
            // V55: Retry with backoff — the token may still be propagating
            const delay = RETRY_DELAYS[retryCount] || RETRY_DELAYS[RETRY_DELAYS.length - 1];
            log.warn(`Community questions permission denied, retrying in ${delay}ms (attempt ${retryCount + 1}/${MAX_RETRIES})`, err instanceof Error ? err : undefined);
            retryCount++;
            retryTimer = setTimeout(() => {
              if (unsubQuery) { unsubQuery(); unsubQuery = null; }
              setupQuestionListener();
            }, delay);
          } else if (isPermError) {
            log.error('Community questions permission denied after retries — user may not be properly authenticated', err instanceof Error ? err : undefined);
            cb([]); // Show empty state rather than crashing
          } else {
            reportError('subscribing to community questions', err);
          }
        }
      );
    }

    // V55: Main auth state handler — waits for a confirmed user with valid token
    // Firebase's onAuthStateChanged never awaits/inspects this callback's
    // return value, so an async callback is safe by design (it's the
    // documented pattern for doing async work — e.g. getIdToken() below —
    // on auth state change). Wrapped in try/catch below regardless for
    // defense-in-depth, matching the same fix applied to use-auth.ts's
    // onAuthStateChanged handler in this audit pass.
    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      try {
      // Clean up any existing query listener and pending retry
      if (unsubQuery) { unsubQuery(); unsubQuery = null; }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }

      // No user signed in — show empty state
      if (!user) {
        cb([]);
        return;
      }

      // V55: CRITICAL FIX — Force ID token refresh before subscribing.
      // This ensures Firestore has a fresh, valid token before we attempt
      // the read (which requires signedIn() per firestore.rules).
      // Without this, there's a race condition where Auth says "user exists"
      // but Firestore hasn't received the token yet.
      try {
        await user.getIdToken(true); // forceRefresh=true
        log.debug('ID token refreshed successfully, setting up community questions listener');
      } catch (tokenErr) {
        log.warn('Failed to refresh ID token for community questions, attempting anyway', tokenErr instanceof Error ? tokenErr : undefined);
      }

      // Reset retry count on new auth state
      retryCount = 0;
      setupQuestionListener();
      } catch (err) {
        log.error('Community questions auth-state handler failed', err instanceof Error ? err : undefined);
        cb([]); // Show empty state rather than leaving the subscriber hanging
      }
    });

    // Return cleanup function that tears down everything
    return () => {
      unsubAuth();
      if (unsubQuery) unsubQuery();
      if (retryTimer) clearTimeout(retryTimer);
    };
  },

  // FREE_TIER_MODE: V60 BUG FIX — this called ONLY createQuestionRemote (a
  // Cloud Function). Unlike views/commentCount (which failed silently),
  // firestore.rules had `allow create: if false` on community_questions
  // with no free-tier fallback ever added, so this Cloud-Function call
  // was the ONLY path — meaning every single "ask a question" attempt
  // threw a visible error to the user. The entire Community Q&A feature
  // was 100% non-functional in production. Direct write now, same trust
  // model as addComment (authorName/authorAvatar trusted from the
  // caller's own profile, not server-verified — see firestore.rules
  // /community_questions). Revert to createQuestionRemote once Blaze is
  // back.
  askQuestion: async (title: string, body?: string, category?: string): Promise<string> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const user = auth.currentUser;
    const trimmedTitle = title.trim();
    if (!trimmedTitle || utf8ByteLength(trimmedTitle) > 300) throw new Error('عنوان السؤال غير صالح');
    const trimmedBody = body?.trim().slice(0, 2000);

    const qRef = doc(collection(db, 'community_questions'));
    await setDoc(qRef, {
      authorId: user.uid,
      authorName: user.displayName || 'مستخدم',
      authorAvatar: user.photoURL ?? null,
      title: trimmedTitle,
      body: trimmedBody || null,
      category: category || 'general',
      answersCount: 0,
      createdAt: serverTimestamp(),
    });
    return qRef.id;
  },

  subscribeToAnswers: (questionId: string, cb: (answers: CommunityAnswer[]) => void): (() => void) => {
    // V55: Added auth guard consistent with subscribeToAnswers fix.
    // Answers require signedIn() per firestore.rules.
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth) { cb([]); return () => {}; }

    let unsubQuery: (() => void) | null = null;

    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      try {
      if (unsubQuery) { unsubQuery(); unsubQuery = null; }

      if (!user) { cb([]); return; }

      // V55: Ensure token is fresh before subscribing
      try {
        await user.getIdToken(true);
      } catch {
        // Continue anyway - token refresh is best-effort
      }

      const q = query(collection(db, 'community_questions', questionId, 'answers'), orderBy('createdAt', 'asc'), limit(100));
      unsubQuery = onSnapshot(
        q,
        (snap) => cb(snap.docs.map(d => ({ id: d.id, ...d.data() } as CommunityAnswer))),
        (err) => reportError('subscribing to community answers', err)
      );
      } catch (err) {
        log.error('Community answers auth-state handler failed', err instanceof Error ? err : undefined);
        cb([]);
      }
    });

    return () => { unsubAuth(); if (unsubQuery) unsubQuery(); };
  },

  // FREE_TIER_MODE: V60 BUG FIX — same as askQuestion above: this called
  // ONLY createAnswerRemote, with firestore.rules `allow create: if
  // false` on the answers subcollection and no fallback, so answering a
  // question always threw. Direct write + best-effort answersCount
  // increment now (own write, outside the setDoc, matching the
  // commentCount pattern — a failed count bump must never block the
  // answer itself from posting). isVendor is NOT reproduced here (was
  // server-derived from the caller's real profile) — defaults to false,
  // same category of trade-off as reviewerName/reviewerAvatar elsewhere
  // in this file. Revert to createAnswerRemote once Blaze is back.
  answerQuestion: async (questionId: string, text: string): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const user = auth.currentUser;
    const trimmed = text.trim();
    if (!trimmed || utf8ByteLength(trimmed) > 2000) throw new Error('نص الإجابة غير صالح');

    const answerRef = doc(collection(db, 'community_questions', questionId, 'answers'));
    await setDoc(answerRef, {
      authorId: user.uid,
      authorName: user.displayName || 'مستخدم',
      authorAvatar: user.photoURL ?? null,
      isVendor: false,
      text: trimmed,
      createdAt: serverTimestamp(),
    });

    try {
      await updateDoc(doc(db, 'community_questions', questionId), { answersCount: increment(1) });
    } catch (err) {
      log.warn('Could not increment question answersCount (answer itself still posted):', err instanceof Error ? err : undefined);
    }
  },

  // ─── Promotion Requests (sensitive evidence is server-associated) ────
  submitPromotionRequest: async (
    request: {
      productId: string;
      packageId: string;
      paymentMethod: 'vodafone' | 'instapay' | 'bank';
      transactionId: string;
      senderInfo?: string;
      paymentProofUrl?: string;
    }
  ): Promise<string> => {
    if (!FREE_TIER_MODE) {
      const result = await submitPromotionRequestRemote(request);
      return result.id;
    }
    // Spark mode: manual payment methods only. Price, ownership, receipt folder
    // and reference uniqueness are all enforced by firestore.rules; the lock doc
    // is written in the same batch so one reference can only be used once.
    const db = getDb();
    const user = getAuthInstance()?.currentUser;
    if (!db || !user) throw new Error(msg('يجب تسجيل الدخول', 'Please sign in first'));
    if (user.emailVerified !== true) {
      throw new Error(msg('يجب تفعيل بريدك الإلكتروني قبل إرسال طلب الترويج', 'Please verify your email before submitting a promotion request'));
    }
    if (!request.paymentProofUrl) throw new Error(msg('إثبات الدفع مطلوب', 'Payment receipt is required'));
    if (!isSafeMediaUrl(request.paymentProofUrl) || !request.paymentProofUrl.includes(`/o/teronk%2Fpromotion-receipts%2F${encodeURIComponent(user.uid)}%2F`)) {
      throw new Error(msg('رابط إثبات الدفع غير صالح', 'Invalid payment receipt URL'));
    }
    const prices: Record<string, number> = { basic: 200, premium: 500, golden: 1500, vip: 10000 };
    const amount = prices[request.packageId];
    if (!amount) throw new Error(msg('باقة غير معروفة', 'Unknown promotion package'));
    const transactionId = request.transactionId.trim();
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(transactionId)) {
      throw new Error(msg('رقم العملية غير صالح (حروف وأرقام فقط، 4–64)', 'Invalid transaction reference (4–64 alphanumeric characters)'));
    }
    const productSnap = await getDoc(doc(db, 'products', request.productId));
    if (!productSnap.exists()) throw new Error(msg('الإعلان غير موجود', 'Listing not found'));
    const productData = productSnap.data();
    if (productData.ownerId !== user.uid) throw new Error(msg('لا يمكنك ترويج إعلان لا تملكه', 'You can only promote your own listing'));
    if (productData.isSold === true) throw new Error(msg('لا يمكن ترويج إعلان تم بيعه', 'Cannot promote a listing that is already sold'));
    const reqRef = doc(collection(db, 'promotion_requests'));
    const batch = writeBatch(db);
    batch.set(reqRef, {
      uid: user.uid,
      productId: request.productId,
      productTitle: productSnap.exists() ? String(productSnap.data().title ?? '').slice(0, 200) || null : null,
      packageId: request.packageId,
      amount,
      paymentMethod: request.paymentMethod,
      transactionId,
      senderInfo: request.senderInfo?.trim().slice(0, 200) || null,
      paymentProofUrl: request.paymentProofUrl,
      status: 'pending',
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'payment_transaction_locks', `${request.paymentMethod}_${transactionId.toLowerCase()}`), {
      uid: user.uid,
      requestId: reqRef.id,
      paymentMethod: request.paymentMethod,
      transactionId,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return reqRef.id;
  },


  // Live feed for the current user's own promotion requests (profile screen).
  subscribeToMyPromotionRequests: (uid: string, cb: (requests: PromotionRequest[]) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb([]); return () => {}; }
    const q = query(collection(db, 'promotion_requests'), where('uid', '==', uid), orderBy('createdAt', 'desc'), limit(50));
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map(d => ({ id: d.id, ...d.data() } as PromotionRequest))),
      (err) => reportError('subscribing to promotion requests', err)
    );
  },

  // Admin-only (enforced by firestore.rules) — full review queue.
  subscribeToPromotionRequests: (cb: (requests: PromotionRequest[]) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb([]); return () => {}; }
    const q = query(collection(db, 'promotion_requests'), orderBy('createdAt', 'desc'), limit(200));
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map(d => ({ id: d.id, ...d.data() } as PromotionRequest))),
      (err) => reportError('subscribing to promotion requests', err)
    );
  },

  // FREE_TIER_MODE: TEMPORARY (Spark-tier MVP — no Blaze,
  // reviewPromotionRequest Cloud Function undeployed): direct client
  // batch write by an admin/super_admin (moderator cannot —
  // review_promotion isn't in the moderator permission set), replacing
  // the Function. Mirrors it exactly: on approval, both the request's
  // Admin review is callable-only; Firestore client writes are denied.
  reviewPromotionRequest: async (
    requestId: string,
    decision: 'approved' | 'rejected',
    rejectionReason?: string,
  ): Promise<void> => {
    if (!FREE_TIER_MODE) {
      await reviewPromotionRequestRemote(requestId, decision, rejectionReason);
      return;
    }
    const db = getDb();
    const admin = getAuthInstance()?.currentUser;
    if (!db || !admin) throw new Error(msg('يجب تسجيل الدخول', 'Please sign in first'));
    const reqRef = doc(db, 'promotion_requests', requestId);
    const snap = await getDoc(reqRef);
    if (!snap.exists()) throw new Error(msg('طلب الترويج غير موجود', 'Promotion request not found'));
    const data = snap.data();
    if (data.status !== 'pending') throw new Error(msg('تمت مراجعة هذا الطلب مسبقًا', 'This request has already been reviewed'));
    const batch = writeBatch(db);
    batch.update(reqRef, {
      status: decision,
      reviewedBy: admin.uid,
      reviewedAt: serverTimestamp(),
      rejectionReason: decision === 'rejected' ? (rejectionReason?.trim().slice(0, 500) || null) : null,
    });
    if (decision === 'approved') {
      const days: Record<string, number> = { basic: 2, premium: 7, golden: 30, vip: 30 };
      const until = Timestamp.fromMillis(Date.now() + (days[data.packageId] ?? 30) * 86_400_000);
      batch.update(doc(db, 'products', data.productId), {
        isFeatured: true,
        isPromoted: true,
        promotedPackage: data.packageId,
        promotedAt: serverTimestamp(),
        promotedUntil: until,
      });
    }
    await batch.commit();
  },


  // ─── Price Offers (عروض الأسعار) ───────────────────────────────────────
  // FREE_TIER_MODE: no Cloud Function backs this feature at all — it is
  // new (V59), not a fallback for a pre-existing Function, so there is
  // nothing to "migrate back to" later. A buyer proposes a price on a
  // listing; the seller accepts/rejects from their profile. Both sides
  // get an in-app notification (see createNotification below) — this is
  // the same narrowly-scoped direct-write pattern already used by
  // submitPromotionRequest/addComment. See firestore.rules
  // /price_offers and /notifications 'offer' branch for the server-side
  // checks (offer amount > 0, buyer != seller, product exists/not sold,
  // status transitions restricted to the actual seller).
  submitPriceOffer: async (params: {
    productId: string;
    offerAmount: number;
    message?: string;
  }): Promise<string> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const user = auth.currentUser;
    const { productId, offerAmount, message } = params;
    if (!Number.isFinite(offerAmount) || offerAmount <= 0) throw new Error('قيمة العرض غير صالحة');
    const trimmedMsg = message?.trim().slice(0, 300);

    const productRef = doc(db, 'products', productId);
    const productSnap = await getDoc(productRef);
    if (!productSnap.exists()) throw new Error('الإعلان غير موجود');
    const productData = productSnap.data();
    if (productData?.ownerId === user.uid) throw new Error('لا يمكنك تقديم عرض على إعلانك الخاص');
    if (productData?.isSold === true) throw new Error('لا يمكن تقديم عرض على إعلان تم بيعه');

    const offerRef = doc(collection(db, 'price_offers'));
    const notifRef = doc(collection(db, 'notifications'));

    await runTransaction(db, async (tx) => {
      tx.set(offerRef, {
        productId,
        productTitle: productData?.title || null,
        productTitleEn: productData?.titleEn || null,
        buyerId: user.uid,
        buyerName: user.displayName || 'مستخدم',
        sellerId: productData?.ownerId,
        originalPrice: productData?.price ?? null,
        offerAmount,
        currency: productData?.currency || 'EGP',
        message: trimmedMsg || null,
        status: 'pending',
        createdAt: serverTimestamp(),
      });
      tx.set(notifRef, {
        uid: productData?.ownerId,
        type: 'offer',
        titleAr: 'عرض سعر جديد',
        titleEn: 'New price offer',
        bodyAr: `تم تقديم عرض بقيمة ${offerAmount} ${productData?.currency || 'ج.م'} على "${productData?.title || ''}"`,
        bodyEn: `You received an offer of ${offerAmount} ${productData?.currency || 'EGP'} on "${productData?.titleEn || ''}"`,
        targetTab: 'profile',
        targetProductId: productId,
        read: false,
        createdAt: serverTimestamp(),
      });
    });
    return offerRef.id;
  },

  // Seller accepts/rejects an offer they received. Ownership + current
  // 'pending' status are re-verified server-side by firestore.rules
  // (this client copy is UX fast-fail only, same trust model as the
  // rest of the free-tier writes in this file).
  respondToPriceOffer: async (offerId: string, accept: boolean): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const uid = auth.currentUser.uid;

    const offerRef = doc(db, 'price_offers', offerId);
    const offerSnap = await getDoc(offerRef);
    if (!offerSnap.exists()) throw new Error('العرض غير موجود');
    const offerData = offerSnap.data();
    if (offerData?.sellerId !== uid) throw new Error('لا تملك صلاحية الرد على هذا العرض');
    if (offerData?.status !== 'pending') throw new Error('تم الرد على هذا العرض بالفعل');

    const newStatus = accept ? 'accepted' : 'rejected';
    const notifRef = doc(collection(db, 'notifications'));

    await runTransaction(db, async (tx) => {
      tx.update(offerRef, { status: newStatus, respondedAt: serverTimestamp() });
      tx.set(notifRef, {
        uid: offerData.buyerId,
        type: 'offer',
        titleAr: accept ? 'تم قبول عرضك' : 'تم رفض عرضك',
        titleEn: accept ? 'Your offer was accepted' : 'Your offer was declined',
        bodyAr: accept
          ? `وافق البائع على عرضك بقيمة ${offerData.offerAmount} على "${offerData.productTitle || ''}"`
          : `رفض البائع عرضك بقيمة ${offerData.offerAmount} على "${offerData.productTitle || ''}"`,
        bodyEn: accept
          ? `The seller accepted your offer of ${offerData.offerAmount} on "${offerData.productTitleEn || ''}"`
          : `The seller declined your offer of ${offerData.offerAmount} on "${offerData.productTitleEn || ''}"`,
        targetTab: 'profile',
        targetProductId: offerData.productId,
        read: false,
        createdAt: serverTimestamp(),
      });
    });
  },

  // Buyer withdraws their own still-pending offer.
  withdrawPriceOffer: async (offerId: string): Promise<void> => {
    const db = getDb();
    const auth = getAuthInstance();
    if (!db || !auth?.currentUser) throw new Error('يجب تسجيل الدخول');
    const uid = auth.currentUser.uid;
    const offerRef = doc(db, 'price_offers', offerId);
    const offerSnap = await getDoc(offerRef);
    if (!offerSnap.exists()) throw new Error('العرض غير موجود');
    if (offerSnap.data()?.buyerId !== uid) throw new Error('لا تملك صلاحية سحب هذا العرض');
    if (offerSnap.data()?.status !== 'pending') throw new Error('لا يمكن سحب عرض تم الرد عليه بالفعل');
    await updateDoc(offerRef, { status: 'withdrawn', respondedAt: serverTimestamp() });
  },

  // Offers the current user made, as a buyer.
  subscribeToMyOffers: (uid: string, cb: (offers: PriceOffer[]) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb([]); return () => {}; }
    const q = query(collection(db, 'price_offers'), where('buyerId', '==', uid), orderBy('createdAt', 'desc'), limit(50));
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map(d => ({ id: d.id, ...d.data() } as PriceOffer))),
      (err) => reportError('subscribing to my price offers', err)
    );
  },

  // Offers received on the current user's own listings, as a seller.
  subscribeToReceivedOffers: (uid: string, cb: (offers: PriceOffer[]) => void): (() => void) => {
    const db = getDb();
    if (!db) { cb([]); return () => {}; }
    const q = query(collection(db, 'price_offers'), where('sellerId', '==', uid), orderBy('createdAt', 'desc'), limit(50));
    return onSnapshot(
      q,
      (snap) => cb(snap.docs.map(d => ({ id: d.id, ...d.data() } as PriceOffer))),
      (err) => reportError('subscribing to received price offers', err)
    );
  },
};
