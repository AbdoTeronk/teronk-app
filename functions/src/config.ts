// ============================================================
//  V22 Phase 15 — Shared config + helpers for Cloud Functions
// ============================================================
//
//  Single import surface for every domain module. Re-exports the
//  Firebase Admin singletons (db, auth, messaging, storage), the
//  Sentry client, the runtime secrets/params, the canonical RBAC
//  + rate-limit constants, and the cross-module helpers
//  (assertString, assertDocId, isCloudinaryOwnedUrl, writeAuditLog,
//  notifyUser, readRateLimit, writeRateLimit, getServerProfile,
//  normalizedTransactionKey, isValidHttpUrl, PRODUCT_CATEGORIES,
//  ALLOWED_CATEGORIES).
//
//  Every domain module imports from '../config' (or './config' for
//  top-level files) so there are NO circular dependencies — config
//  has no imports from any domain module.
//
//  The reference modules in functions/src/shared/ (types, validation,
//  security, errors) are kept as REFERENCE only — config.ts does NOT
//  import from them (they're used by tests, not by the runtime). The
//  helpers here are the production source-of-truth.
// ============================================================

import { initializeApp } from 'firebase-admin/app';
import { createHash } from 'node:crypto';
import { getFirestore, FieldValue, Timestamp, type Transaction } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';
import { getAuth } from 'firebase-admin/auth';
import { defineSecret, defineString } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import { HttpsError } from 'firebase-functions/v2/https';
import * as Sentry from '@sentry/node';
// V70 R3 — Sentry v11 upgrade: the separate @sentry/profiling-node package
// is gone. Continuous profiling is now native: profileSessionSampleRate +
// profileLifecycle:'trace' (below) replace the old integration function.

// ─── Firebase Admin singletons ─────────────────────────────────────────────
initializeApp();
export const db = getFirestore();
export const messaging = getMessaging();
export const storage = getStorage();
export const auth = getAuth();

// ─── V20: Sentry production monitoring (Cloud Functions side) ──────────────
// Set SENTRY_DSN with: firebase functions:secrets:set SENTRY_DSN
// If unset, Sentry is a no-op (dev/preview environments). The DSN is public
// by design (it only accepts ingest events, no auth) so it's safe to ship in
// function code, but we still keep it in Secret Manager to avoid hard-coding.
export const sentryDsn = defineSecret('SENTRY_DSN');
export const sentryEnv = defineString('SENTRY_ENV', { default: 'production' });

// ─── V70.2 R9: production origin for the SEO surfaces ─────────────────────
// The dynamic sitemap and the productPage SSR metadata previously
// hard-coded 'https://teronk.com' into every emitted URL. Any other
// production origin (rebrand, staging domain, regional domain) silently
// emitted wrong canonical / sitemap / og:url addresses. Plain String
// param — set it in functions/.env (NOT a secret):
//   SITE_URL="https://your-production-domain.com"
export const SITE_URL = defineString('SITE_URL', { default: 'https://teronk.com' });

// Initialize once per cold-start. Subsequent re-imports reuse the client.
try {
  if (process.env.SENTRY_DSN || sentryDsn) {
    Sentry.init({
      dsn: sentryDsn.value(),
      environment: sentryEnv.value(),
      tracesSampleRate: 0.1,    // 10% of transactions traced (cost-bounded)
      // V70 R3 (v11): continuous profiling tied to sampled traces —
      // replaces the removed nodeProfilingIntegration() from v8.
      profileSessionSampleRate: 0.1,
      profileLifecycle: 'trace',
      // V70 R3 (v11): `sendDefaultPii` option was REMOVED — v11 never
      // auto-attaches IP/user-agent/cookies by default. The beforeSend
      // scrubber below remains as defense-in-depth.
      // Strip Firestore/Auth tokens, Cloudinary signatures, and any header
      // that could carry PII from breadcrumbs + event payloads.
      beforeSend(event) {
        if (event.request?.headers) {
          delete event.request.headers['authorization'];
          delete event.request.headers['x-firebase-appcheck'];
          delete event.request.headers['cookie'];
          delete event.request.headers['x-forwarded-for'];
          delete event.request.headers['x-real-ip'];
        }
        if (event.user) {
          // V20.1: drop ALL user-identifying fields, not just email/ip.
          event.user.email = undefined;
          event.user.ip_address = undefined;
          event.user.username = undefined;
          event.user.name = undefined;
          event.user.id = undefined;
        }
        // Strip query strings from URLs (may carry tokens / PII).
        if (event.request?.url) {
          event.request.url = String(event.request.url).split('?')[0];
        }
        if (Array.isArray(event.breadcrumbs)) {
          const PII_RE = /(\+?\d[\d\s-]{8,}\d)|([\w.+-]+@[\w-]+\.[\w.-]+)/g;
          event.breadcrumbs = event.breadcrumbs.map((b) => {
            if (b && typeof b.message === 'string') {
              b.message = b.message.replace(PII_RE, '[REDACTED]');
            }
            if (b && typeof b.data?.url === 'string') {
              b.data.url = String(b.data.url).split('?')[0];
            }
            return b;
          });
        }
        return event;
      },
    });
  }
} catch (err) {
  logger.warn('Sentry init failed (non-fatal)', { err });
}

// Re-export Sentry so domain modules can captureException/captureMessage
// without re-importing @sentry/node (keeps the dependency surface in one
// place — a future swap of monitoring provider is a single-file change).
export { Sentry };

// ─── Server-side-only secrets ──────────────────────────────────────────────
// Never add these to .env / VITE_* — those ship to the browser bundle.
// Set with: firebase functions:secrets:set GEMINI_API_KEY etc.
export const geminiApiKey = defineSecret('GEMINI_API_KEY');
export const cloudinaryApiSecret = defineSecret('CLOUDINARY_API_SECRET');
export const cloudinaryCloudName = defineString('CLOUDINARY_CLOUD_NAME');
export const cloudinaryApiKey = defineSecret('CLOUDINARY_API_KEY');
// Keep false until staging authorization tests and legacy migration are complete.
export const SENSITIVE_MEDIA_ENABLED = defineString('SENSITIVE_MEDIA_ENABLED', { default: 'false' });

// V22 Phase 12 — Stripe secrets. Set with:
//   firebase functions:secrets:set STRIPE_SECRET_KEY
//   firebase functions:secrets:set STRIPE_WEBHOOK_SECRET
// The Stripe SDK is NOT a dependency — payments/stripe.ts uses fetch.
export const stripeSecretKey = defineSecret('STRIPE_SECRET_KEY');
export const stripeWebhookSecret = defineSecret('STRIPE_WEBHOOK_SECRET');

// V54 — Algolia secrets. Set with:
//   firebase functions:secrets:set ALGOLIA_APPLICATION_ID
//   firebase functions:secrets:set ALGOLIA_API_KEY
//   firebase functions:secrets:set ALGOLIA_INDEX_NAME
// Read via .value() at call time (NOT process.env) — Secret Manager only
// injects env vars into containers for functions that declare the secret
// in their `secrets: [...]` options. All three are declared together
// since they're only useful as a set (see ALGOLIA_CONFIGURED in search.ts).
export const algoliaApplicationId = defineSecret('ALGOLIA_APPLICATION_ID');
export const algoliaApiKey = defineSecret('ALGOLIA_API_KEY');
export const algoliaIndexName = defineSecret('ALGOLIA_INDEX_NAME');

// ─── RBAC permission matrix ────────────────────────────────────────────────
// V50 P1-1: Imports from CANONICAL source at auth/rbac-definitions.ts.
//
// The single source of truth for RBAC is now:
//   functions/src/auth/rbac-definitions.ts
//
// This file re-exports from the canonical source for backward compatibility.
// All existing imports of AdminRole, ROLE_PERMISSIONS from './config' will
// continue to work without changes.
//
// DO NOT define ROLE_PERMISSIONS independently here — always import from
// the canonical source. See auth/rbac-definitions.ts for the full permission
// matrix and documentation.
// ─── RBAC permission matrix ────────────────────────────────────────────────
// V50 P1-1: Imports from CANONICAL source at auth/rbac-definitions.ts.
//
// The single source of truth for RBAC is now:
//   functions/src/auth/rbac-definitions.ts
//
// This file re-exports from the canonical source for backward compatibility.
// All existing imports of AdminRole, ROLE_PERMISSIONS from './config' will
// continue to work without changes.
//
// DO NOT define ROLE_PERMISSIONS independently here — always import from
// the canonical source. See auth/rbac-definitions.ts for the full permission
// matrix and documentation.
// Re-export canonical types
export type { AdminRole } from './auth/rbac-definitions.js';
export type { AdminPermission } from './auth/rbac-definitions.js';
export type { Role, Permission } from './auth/rbac-definitions.js';
export { ADMIN_ROLES, ALL_ROLES, ROLE_PERMISSIONS, isAdminRole, isValidRole, hasPermission, isRoleAtLeast } from './auth/rbac-definitions.js';
export { getPermissions as getRolePermissions, getAllPermissions, validateMonotonicEscalation } from './auth/rbac-definitions.js';

// ─── Region + mutation-call options ─────────────────────────────────────────
export const FUNCTION_REGION = 'europe-west1' as const;
export const MUTATION_CALL_OPTIONS = { enforceAppCheck: true, region: FUNCTION_REGION } as const;

// V54 — same as MUTATION_CALL_OPTIONS, plus the Algolia secrets, for the
// three onCall functions that (directly or via syncProductToSearchIndexInternal)
// touch the Algolia REST API: searchProducts, createProduct, reviewProductModeration.
// NOTE: deliberately NOT `as const` — onCall's CallableOptions.secrets
// expects a mutable (string | SecretParam)[]; `as const` would freeze
// this into a readonly tuple type, which is a compile error at every
// onCall(SEARCH_CALL_OPTIONS, ...) call site (readonly tuple is not
// assignable to the mutable array type CallableOptions declares).
export const SEARCH_CALL_OPTIONS = {
  enforceAppCheck: true,
  region: FUNCTION_REGION,
  secrets: [algoliaApplicationId, algoliaApiKey, algoliaIndexName],
};

// ─── Per-(user, action) rate-limit windows ─────────────────────────────────
export const RATE_WINDOWS = {
  question: { windowMs: 60 * 60 * 1000, max: 5 },
  answer: { windowMs: 60 * 60 * 1000, max: 20 },
  report: { windowMs: 60 * 60 * 1000, max: 5 },
  vendorReview: { windowMs: 24 * 60 * 60 * 1000, max: 5 },
  // V20: product reviews are gated by verified-transaction eligibility AND a
  // per-day rate cap so a buyer who contacted 20 sellers can't spam all 20
  // reviews in 30 seconds.
  productReview: { windowMs: 24 * 60 * 60 * 1000, max: 10 },
  // V20: a buyer can initiate at most 30 verified transactions/day — enough
  // for a legitimate buyer browsing the market, far below what a botnet
  // seeding fake review eligibility would need.
  verifiedTransaction: { windowMs: 24 * 60 * 60 * 1000, max: 30 },
  promotion: { windowMs: 24 * 60 * 60 * 1000, max: 3 },
  verification: { windowMs: 24 * 60 * 60 * 1000, max: 2 },
  mediaUpload: { windowMs: 24 * 60 * 60 * 1000, max: 40 },
  sensitiveMediaRead: { windowMs: 60 * 60 * 1000, max: 30 },
  // V20.1: per-user rate caps on previously-uncapped callables. These
  // bound Firestore/Auth cost-abuse vectors identified in the V20 audit
  // (M-3/M-4/M-5) without affecting legitimate UX.
  //   - view: 60 views/min is well above any human rate; the per-(product,
  //     user, day) dedup doc still makes repeat views for the SAME product
  //     idempotent, so this only caps enumeration across many product IDs.
  //   - mfaCheck: 5/min is generous for a one-time enrollment marker.
  //   - revoke: 10/min bounds a seller revoking spam/abuse transactions.
  view: { windowMs: 60 * 1000, max: 60 },
  mfaCheck: { windowMs: 60 * 1000, max: 5 },
  revoke: { windowMs: 60 * 1000, max: 10 },
  // V20.2 — GDPR/CCPA right to portability + erasure. Tight caps so a
  // compromised account can't be data-mined or wiped repeatedly (each
  // export is a full Firestore scan, each delete is an Auth user delete +
  // multi-collection anonymization).
  //   - export: 1 per 24h — the user has no legitimate reason to pull
  //     their full dataset more than once a day.
  //   - deleteAccount: 3 per 24h — the callable is idempotent (re-runs
  //     skip already-anonymized fields), so 3 retries cover a transient
  //     Auth failure without opening an abuse vector.
  export: { windowMs: 24 * 60 * 60 * 1000, max: 1 },
  // R12 — the export is served in pages (see compliance/export-pages.ts).
  // `export` above is consumed once per COMPLETED export; this caps the
  // number of page calls (≤300 docs each) so the callable cannot be used
  // as a free full-scan oracle.
  exportPage: { windowMs: 24 * 60 * 60 * 1000, max: 400 },
  deleteAccount: { windowMs: 24 * 60 * 60 * 1000, max: 3 },
  emailLoginIp: { windowMs: 15 * 60 * 1000, max: 20 },
  emailLoginSubject: { windowMs: 15 * 60 * 1000, max: 8 },
  emailSignupIp: { windowMs: 60 * 60 * 1000, max: 8 },
  emailSignupSubject: { windowMs: 60 * 60 * 1000, max: 3 },
  // V21 Phase 17 — AI Gateway daily cap. 20 calls/day per user is
  // generous for legitimate use (askGemini is an assistant for product
  // descriptions, vendor help, etc.) and well below what a cost-abuse
  // attacker needs to burn the Gemini API budget. The cap is enforced
  // inside callAiGateway, which askGemini now wraps.
  aiGateway: { windowMs: 24 * 60 * 60 * 1000, max: 20 },
  // V46 P1 #16 — rate limits for previously-uncapped endpoints.
  //   - login: 10/min is well above legitimate attempts (user types
  //     password wrong a few times) but far below brute-force rates.
  //   - passwordReset: 3/hour limits password-reset-email spam (each
  //     reset sends an email — cost + potential account-takeover vector).
  //   - upload: 20/min per user for media uploads (the existing
  //     mediaUpload daily cap is 40/day; this per-minute cap prevents
  //     burst abuse within a single window).
  //   - message: 30/min for real-time messaging (generous for
  //     conversational use, far below bot-flood rates).
  login: { windowMs: 60 * 1000, max: 10 },
  passwordReset: { windowMs: 60 * 60 * 1000, max: 3 },
  upload: { windowMs: 60 * 1000, max: 20 },
  message: { windowMs: 60 * 1000, max: 30 },
  // Saved-search alerts ("notify me when wheat drops below X EGP").
  // 10 creates/hour is generous for a legitimate buyer setting up a few
  // alerts, far below what a script spinning up hundreds of saved
  // searches to enumerate every future listing would need. A separate
  // hard cap on the total number of ACTIVE saved searches per user (see
  // MAX_SAVED_SEARCHES_PER_USER in products/saved-searches.ts) bounds
  // the steady-state fan-out cost of the matching trigger.
  savedSearch: { windowMs: 60 * 60 * 1000, max: 10 },
} as const;

/**
 * V20: Read the per-(user, action) rate-limit counter inside a Firestore
 * transaction. Returns the state object that writeRateLimit() consumes to
 * bump the counter. Throws `resource-exhausted` if the caller has already
 * exceeded the cap for the window.
 */
export async function readRateLimit(tx: Transaction, uid: string, key: keyof typeof RATE_WINDOWS) {
  const cfg = RATE_WINDOWS[key];
  const ref = db.collection('rate_limits').doc(uid);
  const snap = await tx.get(ref);
  const data = snap.exists ? snap.data() || {} : {};
  const now = Date.now();
  const startField = `${key}WindowStart`;
  const countField = `${key}Count`;
  const start = typeof data[startField] === 'number' ? data[startField] : 0;
  const count = now - start < cfg.windowMs && typeof data[countField] === 'number' ? data[countField] : 0;
  if (count >= cfg.max) throw new HttpsError('resource-exhausted', 'تم تجاوز الحد المسموح، حاول مرة أخرى لاحقًا');
  return { ref, now, startField, countField, start, count };
}

/**
 * V20: Write the incremented counter back to the rate_limits doc inside
 * the same transaction as the actual mutation (so a race between two
 * concurrent calls can't double-decrement the budget).
 */
export function writeRateLimit(
  tx: Transaction,
  state: Awaited<ReturnType<typeof readRateLimit>>,
) {
  tx.set(state.ref, {
    [state.startField]: state.now,
    [state.countField]: state.count + 1,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

// ─── Input validators ───────────────────────────────────────────────────────
//
//  Mirrored in functions/src/shared/validation.ts (the reference module
//  used by tests). Keep both in sync — the production source of truth is
//  THIS copy (config.ts), not the reference module.
export function assertString(value: unknown, field: string, max: number, required = false): string | null {
  if (value === undefined || value === null) {
    if (required) throw new HttpsError('invalid-argument', `${field} مطلوب`);
    return null;
  }
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  return value.trim();
}

/**
 * V20.1: Document-ID validator — same as assertString but also rejects any
 * character outside [A-Za-z0-9_-]. This prevents path-traversal through
 * Admin SDK calls like `db.collection('x').doc(id)` where a `id` containing
 * `/` would be interpreted as multiple path segments (e.g. "foo/bar"
 * resolves to `x/foo/bar`, an unexpected subcollection). The composite IDs
 * like `${productId}_${uid}` produced from already-validated parts are
 * still safe because `_` is allowed.
 */
export function assertDocId(value: unknown, field: string, max = 128, required = false): string | null {
  const s = assertString(value, field, max, required);
  if (s && !/^[A-Za-z0-9_-]+$/.test(s)) {
    throw new HttpsError('invalid-argument', `${field} غير صالح`);
  }
  return s;
}

export const PRODUCT_CATEGORIES = new Set([
  'fruits', 'vegetables', 'grains', 'equipment', 'irrigation', 'fertilizers',
  'lands', 'transport', 'services', 'others',
]);
export const ALLOWED_CATEGORIES = new Set([...PRODUCT_CATEGORIES, 'general']);

export function isValidHttpUrl(value: string, allowedHosts?: string[]): boolean {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:') return false;
    return !allowedHosts || allowedHosts.some((host) => u.hostname === host || u.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

/** Validate Cloudinary media URLs against the configured cloud, exact
 * resource type and owner folder. No foreign tenant, raw resource, query,
 * fragment, credentials, path traversal or alternate delivery host is accepted. */
export function isCloudinaryOwnedUrl(
  value: string,
  uid: string,
  folder: string,
  resourceType: 'image' | 'video' = 'image',
): boolean {
  if (typeof value !== 'string' || value.length > 1024 || !uid || !folder.endsWith(`/${uid}`)) return false;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com' || u.port ||
        u.username || u.password || u.search || u.hash) return false;
    const parts = u.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
    if (parts.some((part) => part === '.' || part === '..' || part.includes('/') || part.includes('\\'))) return false;
    if (!cloudinaryCloudName.value() || parts[0] !== cloudinaryCloudName.value()) return false;
    if (parts[1] !== resourceType || parts[2] !== 'upload') return false;
    const content = parts.slice(3);
    if (/^v\d+$/.test(content[0] || '')) content.shift();
    const expectedFolder = folder.split('/');
    if (expectedFolder.length !== 3 || content.length !== expectedFolder.length + 1) return false;
    if (!expectedFolder.every((segment, index) => content[index] === segment)) return false;
    const filename = content[content.length - 1] || '';
    const extension = filename.split('.').pop()?.toLowerCase() || '';
    const allowed = resourceType === 'image'
      ? ['jpg', 'jpeg', 'png', 'webp', 'gif']
      : ['mp4', 'webm', 'mov'];
    return allowed.includes(extension) && filename.length > extension.length + 1;
  } catch {
    return false;
  }
}

/**
 * V20.1: SHA-256 hash of `paymentMethod:transactionId` (lowercased, trimmed).
 * Used as the doc id for payment_transaction_locks — prevents duplicate
 * promotion requests using the same Vodafone Cash transaction reference.
 */
export function normalizedTransactionKey(paymentMethod: string, transactionId: string): string {
  return createHash('sha256')
    .update(`${paymentMethod}:${transactionId.trim().toLowerCase()}`)
    .digest('hex');
}

// ─── Audit log helper ───────────────────────────────────────────────────────
/**
 * V20: Writes a single admin_audit_logs/{logId} entry. Used by every
 * admin callable + the scheduled sweeps to leave a tamper-evident trace
 * (clients can NEVER write to admin_audit_logs per firestore.rules).
 * 
 * V54: Now accepts optional correlationId for request tracing.
 */
export async function writeAuditLog(input: {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
  correlationId?: string; // V54: Request tracing
}) {
  await db.collection('admin_audit_logs').add({
    actorId: input.actorId,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    ...(input.before ? { before: input.before } : {}),
    ...(input.after ? { after: input.after } : {}),
    ...(input.reason ? { reason: input.reason.slice(0, 500) } : {}),
    ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    createdAt: FieldValue.serverTimestamp(),
  });
}

// ─── Notification helper ────────────────────────────────────────────────────
//
//  V24-B: the FCM-sending primitive has been EXTRACTED into
//  functions/src/notifications/send.ts as sendNotificationToUser().
//  notifyUser() here is the full in-app + push combo (persists a
//  notifications/{id} doc, then calls sendNotificationToUser() to
//  deliver the push). Existing callers (verification, comments,
//  reports, promotions, moderation) keep importing notifyUser from
//  this file — no behavior change. The extract is re-exported below
//  so domain modules can use the primitive directly when they don't
//  want an in-app doc (e.g. push.ts's sendPushNotification onCall).
//
//  See functions/src/notifications/send.ts for the architecture
//  diagram (client permission -> FCM token -> registerPushToken ->
//  onDocument triggers -> sendNotificationToUser -> FCM ->
//  firebase-messaging-sw.js background / onMessage foreground).
export interface NotificationInput {
  uid: string;
  type: 'comment' | 'like' | 'report_update' | 'vendor_verification' | 'promotion' | 'system' | 'saved_search_match';
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  targetTab?: string;
  targetProductId?: string;
}

/**
 * Writes the in-app notification doc AND sends an FCM push to every
 * device token registered on that user's profile. Invalid/expired tokens
 * are pruned from the user doc so the array doesn't grow unbounded.
 *
 * V24-B: now delegates the FCM send to sendNotificationToUser() in
 * functions/src/notifications/send.ts (extracted from this file).
 * Behavior is identical; the extract is shared with push.ts's
 * onDocument triggers + sendPushNotification onCall.
 */
export async function notifyUser(input: NotificationInput): Promise<void> {
  const notifRef = db.collection('notifications').doc();
  await notifRef.set({
    ...input,
    read: false,
    createdAt: FieldValue.serverTimestamp(),
  });

  // BUG FIX: this used to hardcode `url: '/'` regardless of what the
  // notification was actually about — every push notification (comment,
  // report update, promotion, etc.), once tapped from the OS notification
  // tray with the app closed/backgrounded, opened the site root instead
  // of the relevant product. The client-side deep-link parser already
  // understands /products/{id} (see the initial-route handling in
  // use-products.ts) and the in-app notification bell now scrolls a
  // 'comment' notification straight to the comments section (see
  // ProductDetailsView's #comments handling) — mirror both here so the
  // OS-level push takes the user to the same place the in-app bell does.
  const productPath = input.targetProductId ? `/products/${encodeURIComponent(input.targetProductId)}` : '/';
  const url = input.type === 'comment' && input.targetProductId ? `${productPath}#comments` : productPath;

  // Delegate to the extracted FCM primitive. Title/body use the
  // Arabic strings (the app's default locale); the English versions
  // are persisted in the notification doc for the in-app feed to
  // render based on the user's locale.
  try {
    const { sendNotificationToUser } = await import('./notifications/send.js');
    await sendNotificationToUser({
      uid: input.uid,
      title: input.titleAr,
      body: input.bodyAr,
      type: input.type,
      data: {
        targetTab: input.targetTab || '',
        targetProductId: input.targetProductId || '',
        url,
      },
    });
  } catch (err) {
    logger.error('Failed sending push notification', { uid: input.uid, err });
  }
}

// Re-export the extracted primitive so domain modules can import it
// directly from '../config.js' without breaking. The function
// signature is unchanged from when it lived inline here.
export { sendNotificationToUser } from './notifications/send.js';

// ─── Server-trusted profile lookup ──────────────────────────────────────────
/**
 * V20: Server-side profile lookup. Reads name/avatar/isVendor from
 * users/{uid} (with Auth fallback for displayName/photoURL). Used by
 * createComment, createQuestion, createAnswer, createProductReview,
 * createVendorReview to prevent impersonation — the client CANNOT
 * supply their own name/avatar/isVendor, because they could lie.
 *
 * Failures are non-fatal: the callable proceeds with the defaults
 * ('مستخدم' / null avatar / not vendor).
 */
export async function getServerProfile(uid: string): Promise<{ name: string; avatar: string | null; isVendor: boolean }> {
  let name = 'مستخدم';
  let avatar: string | null = null;
  let isVendor = false;
  let hasName = false;
  let hasAvatar = false;
  let accountDeleted = false;
  try {
    const userSnap = await db.collection('users').doc(uid).get();
    const d = userSnap.exists ? userSnap.data() : undefined;
    // V70.2 R11: an account mid-deletion (profile wiped, Auth user not yet
    // gone, ID token still valid ~1h) must not create new content. The
    // Firestore rules already block this for client writes
    // (ownerAccountActive()); every content-creating callable goes through
    // THIS function, and Admin-SDK writes bypass the rules — so enforce it
    // here too. (Also stops the Auth-displayName fallback below from
    // re-attaching the erased identity to fresh content.)
    if (d?.deletedAt) accountDeleted = true;
    if (d?.name) { name = d.name; hasName = true; }
    if (d?.avatar) { avatar = d.avatar; hasAvatar = true; }
    isVendor = d?.vendorVerified === true;
  } catch (err) {
    logger.warn('getServerProfile: users doc read failed', { uid, err });
  }
  if (accountDeleted) {
    throw new HttpsError('permission-denied', 'هذا الحساب قيد الحذف ولا يمكنه إنشاء محتوى جديد.');
  }
  if (!hasName || !hasAvatar) {
    try {
      const authUser = await auth.getUser(uid);
      if (!hasName && authUser.displayName) name = authUser.displayName;
      if (!hasAvatar && authUser.photoURL) avatar = authUser.photoURL;
    } catch (err) {
      logger.warn('getServerProfile: auth user read failed', { uid, err });
    }
  }
  return { name, avatar, isVendor };
}

// ─── V54: Correlation ID System ─────────────────────────────────────────────
//
//  Request tracing from client → Function → Firestore → Stripe/Paymob → Sentry.
//  Every callable should extract the correlation ID from request data and
//  pass it to all logging calls, error responses, and audit log entries.

/**
 * Generate a new correlation ID (v4-like UUID format).
 * Used server-side when client doesn't provide one.
 */
export function generateCorrelationId(): string {
  const chars = 'abcdef0123456789';
  const segments = [8, 4, 4, 4, 12];
  return segments.map(len => 
    Array.from({length: len}, () => chars[Math.floor(Math.random() * 16)]).join('')
  ).join('-');
}

/**
 * Extract correlation ID from cloud function request data.
 * Generates a new one if not present.
 * 
 * @param data - The raw request data from the callable
 * @returns Tuple of [correlationId, cleanedData]
 * 
 * @example
 * ```typescript
 * export const myFunction = onCall(async (req) => {
 *   const [corrId, data] = extractCorrelationId(req.data);
 *   logger.info('Processing', { correlationId: corrId });
 *   // ... use data for business logic ...
 * });
 * ```
 */
export function extractCorrelationId(
  data: Record<string, unknown> | undefined
): [string, Record<string, unknown>] {
  const corrId = data?._correlationId as string | undefined;
  
  // Remove _correlationId from data to avoid processing it as business data
  const { _correlationId: _, ...cleanData } = (data || {}) as Record<string, unknown>;
  
  return [corrId || generateCorrelationId(), cleanData];
}

/**
 * Create a logging context object with correlation ID.
 * Use this to ensure all log entries include tracing information.
 * 
 * @param correlationId - The current request's correlation ID
 * @param extra - Additional context fields to include
 * @returns Context object ready for logger.info/warn/error
 * 
 * @example
 * ```typescript
 * const [corrId, data] = extractCorrelationId(req.data);
 * logger.info('Processing payment', logContext(corrId, { amount: 100 }));
 * // Logs: { correlationId: 'abc-123', amount: 100 }
 * ```
 */
export function logContext(
  correlationId: string,
  extra?: Record<string, unknown>
): Record<string, unknown> {
  return {
    correlationId,
    ...extra,
  };
}

// Re-export FieldValue + Timestamp so domain modules don't have to import
// from firebase-admin/firestore separately (one less import line each).
export { FieldValue, Timestamp };
