// ============================================================
//  V24-B — Push notifications: send primitive + extract
// ============================================================
//
//  This module hosts the FCM-sending primitive extracted from
//  config.ts's notifyUser(). The full notifyUser() in config.ts
//  still writes the in-app notification doc AND calls this
//  primitive to deliver the FCM push. Existing callers (verification,
//  comments, reports, promotions, moderation) keep importing
//  notifyUser from '../config.js' — no behavior change.
//
//  The new V24-B push triggers (onAnswerCreated,
//  onProductReviewCreated) and the new onCall (sendPushNotification)
//  in push.ts call sendNotificationToUser() directly when they
//  don't want a notification doc persisted (e.g. sendPushNotification
//  is for admin/operator-triggered one-off pushes that shouldn't
//  pollute the in-app feed).
//
//  Architecture (end-to-end push flow):
//
//    client (browser)
//      └─ Notification.requestPermission()
//      └─ getToken(messaging, {vapidKey}) -> FCM token
//      └─ registerPushToken onCall -> users/{uid}/devices/{deviceId}
//
//    backend (Cloud Functions, this file + push.ts)
//      └─ onAnswerCreated / onProductReviewCreated triggers fire
//         on the relevant Firestore writes
//      └─ sendNotificationToUser(uid, title, body, data)
//         └─ reads tokens from users/{uid}/devices (enabled=true)
//         └─ fallback: users/{uid}.fcmTokens (legacy array)
//         └─ messaging.sendEachForMulticast(...)
//         └─ prunes dead tokens (registration-token-not-registered)
//
//    client (browser, FCM delivery)
//      └─ Tab closed/background: firebase-messaging-sw.js handles
//         onBackgroundMessage + shows a system notification
//      └─ Tab open: onMessage fires -> useForegroundPush toast
//
//  All tokens are stored per-device in users/{uid}/devices/{deviceId}
//  (deviceId = SHA-256 of token, first 40 hex chars). The legacy
//  users/{uid}.fcmTokens array is read as a fallback (older code
//  paths still write to it) but never written to by V24-B.
// ============================================================

import { logger } from 'firebase-functions/v2';
import { db, messaging, FieldValue } from '../config.js';

export interface PushPayload {
  uid: string;
  title: string;
  body: string;
  data?: Record<string, string>;
  type?: string;
  tag?: string;
}

/**
 * Sends an FCM push notification to every enabled device token on
 * the user's profile. Tokens are read from
 * users/{uid}/devices/{deviceId} (enabled=true, max 100), with a
 * fallback to the legacy users/{uid}.fcmTokens array for backward
 * compatibility.
 *
 * Invalid/expired tokens are pruned: a token that returns
 * `messaging/registration-token-not-registered` or
 * `messaging/invalid-registration-token` is marked enabled=false on
 * its device doc (kept for audit) AND removed from the legacy
 * fcmTokens array.
 *
 * This is the FCM-only primitive — it does NOT write a notifications
 * doc. For the full in-app + push combo, use notifyUser() in
 * config.ts (which calls this function internally).
 *
 * Non-fatal: if no tokens exist, returns silently. If FCM send
 * fails, the error is logged + re-thrown so callers can decide
 * whether to retry (the onDocument triggers don't retry — a missed
 * push is acceptable; the in-app notification doc, if any, will
 * still surface in the bell feed).
 */
export async function sendNotificationToUser(input: PushPayload): Promise<void> {
  if (!input.uid || !input.title) {
    logger.warn('sendNotificationToUser: missing uid or title', { input });
    return;
  }

  // Read device tokens (preferred path).
  const deviceSnap = await db.collection('users').doc(input.uid).collection('devices')
    .where('enabled', '==', true)
    .limit(100)
    .get();
  let tokens: string[] = deviceSnap.docs
    .map((d) => String(d.data()?.token || ''))
    .filter(Boolean);

  // Legacy fallback: users/{uid}.fcmTokens array (older code paths
  // still write here; V24-B writes only to devices/).
  if (tokens.length === 0) {
    const userSnap = await db.collection('users').doc(input.uid).get();
    tokens = userSnap.exists ? (userSnap.data()?.fcmTokens || []) : [];
  }
  if (tokens.length === 0) return;

  try {
    const response = await messaging.sendEachForMulticast({
      tokens,
      notification: { title: input.title, body: input.body },
      data: {
        type: input.type || 'system',
        tag: input.tag || 'teronk-notification',
        url: input.data?.url || '/',
        ...(input.data || {}),
      },
    });

    // Prune dead tokens — keep the device doc (audit trail), just
    // flip enabled=false. The legacy array is hard-pruned (arrayRemove)
    // because an unbounded array on the user doc is a write-amp cost
    // on every notify.
    const deadTokens = response.responses
      .map((r, i) => (!r.success && (r.error?.code === 'messaging/registration-token-not-registered'
        || r.error?.code === 'messaging/invalid-registration-token') ? tokens[i] : null))
      .filter((t): t is string => !!t);

    if (deadTokens.length > 0) {
      const stale = deviceSnap.docs.filter((d) => deadTokens.includes(String(d.data()?.token || '')));
      await Promise.all(stale.map((d) =>
        d.ref.update({ enabled: false, lastSeenAt: FieldValue.serverTimestamp() }),
      ));
      await db.collection('users').doc(input.uid)
        .update({ fcmTokens: FieldValue.arrayRemove(...deadTokens) })
        .catch(() => { /* legacy array may not exist; non-fatal */ });
    }
  } catch (err) {
    logger.error('sendNotificationToUser: FCM send failed', { uid: input.uid, err });
    throw err;
  }
}
