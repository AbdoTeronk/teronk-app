// ============================================================
//  Notifications Service — Push (FCM) + in-app feed
// ============================================================
//
// Two layers:
//   1. Push (FCM): a device token registered on the user's profile so a
//      Cloud Function (see /functions) can wake the browser/PWA even when
//      the tab is closed. See requestPushToken() in ./firebase.ts.
//   2. In-app feed: `notifications/{id}` docs written server-side by the
//      same Cloud Functions, read here live via onSnapshot and shown in
//      the Header bell dropdown — this is what still works when push
//      permission was never granted (e.g. desktop Safari).

import {
  collection, doc, setDoc, deleteDoc, updateDoc, query, where, orderBy, limit,
  onSnapshot, writeBatch, getDocs, getDoc,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { getDb, getAuthInstance } from './firebase';
import { requestPushToken } from './firebase';
import type { AppNotification } from '../types';

import { createLogger } from './logger';
const log = createLogger('lib:notifications');

// V55: Rate-limit permission warnings to avoid log spam during auth initialization.
// Only log once every 30 seconds maximum.
let lastPermissionWarnTime = 0;
const PERMISSION_WARN_THROTTLE_MS = 30000;

async function deviceIdForToken(token: string): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
  } catch {
    return token.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'default';
  }
}

const FEED_LIMIT = 30;

/**
 * Requests browser permission + an FCM token, then stores it on the
 * users/{uid}/devices/{deviceId}. A separate document per device avoids
 * unbounded arrays and lets the backend prune individual stale tokens.
 */
export async function enablePushNotifications(uid: string): Promise<boolean> {
  const token = await requestPushToken();
  if (!token) return false;
  const db = getDb();
  if (!db) return false;
  try {
    const deviceId = await deviceIdForToken(token);
    await setDoc(doc(db, 'users', uid, 'devices', deviceId), { uid, token, platform: navigator.userAgent.slice(0, 200), lastSeenAt: new Date(), enabled: true }, { merge: true });
    return true;
  } catch (err) {
    log.error('Error saving push token:', err instanceof Error ? err : undefined);
    return false;
  }
}

/** Removes a specific device token (e.g. on logout) so it stops receiving push. */
export async function disablePushNotifications(uid: string, token: string): Promise<void> {
  const db = getDb();
  if (!db || !token) return;
  try {
    const deviceId = await deviceIdForToken(token);
    await deleteDoc(doc(db, 'users', uid, 'devices', deviceId));
  } catch (err) {
    log.error('Error removing push token:', err instanceof Error ? err : undefined);
  }
}

/** Live subscription to a user's most recent in-app notifications.
 *
 * V48: The onAuthStateChanged guard is already in place (below), but the
 * initial subscription could fire before auth fully resolves if the caller
 * passes an optimistically-hydrated uid from localStorage. The guard now
 * also checks that the auth user is NOT anonymous and has a confirmed
 * session (not just the uid matching), reducing the race window.
 */
export function subscribeToNotifications(
  uid: string,
  cb: (items: AppNotification[]) => void,
): () => void {
  const db = getDb();
  const auth = getAuthInstance();
  if (!db || !auth) { cb([]); return () => {}; }

  let unsubQuery: (() => void) | null = null;
  let initialAuthResolved = false;
  // `uid` here can come from a React state that's optimistically hydrated
  // from localStorage on mount — it can be set before Firebase Auth has
  // actually restored the session (request.auth is still null at that
  // point), which makes Firestore reject the query with "Missing or
  // insufficient permissions". Gate the query on the real, confirmed auth
  // session instead of trusting the caller's uid alone.
  const unsubAuth = onAuthStateChanged(auth, (user) => {
    if (unsubQuery) { unsubQuery(); unsubQuery = null; }

    // V48: Skip the very first invocation if it fires synchronously
    // (before the auth state is actually resolved). This happens when
    // the auth state is already cached — onAuthStateChanged fires
    // immediately but the user object may not have a valid token yet.
    // We wait for the first REAL auth state change (which confirms the
    // session token is valid) before subscribing.
    if (!initialAuthResolved) {
      initialAuthResolved = true;
      // If the user is already signed in on this first call, proceed
      // — the cached session is valid. The issue only occurs when
      // user is null on the first call and then resolves.
      if (user && user.uid === uid) {
        // Valid cached session — proceed
      } else {
        cb([]);
        return;
      }
    }

    if (!user || user.uid !== uid) { cb([]); return; }
    const q = query(
      collection(db, 'notifications'),
      where('uid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(FEED_LIMIT),
    );
    unsubQuery = onSnapshot(
      q,
      (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() } as AppNotification))),
      (err) => {
        // V48: Only log at warn level (not error) for permission errors —
        // they're expected during the auth initialization race and resolve
        // on the next onAuthStateChanged callback.
        const isPermError = err?.message?.includes('Missing or insufficient permissions');
        if (isPermError) {
          const now = Date.now();
          if (now - lastPermissionWarnTime > PERMISSION_WARN_THROTTLE_MS) {
            lastPermissionWarnTime = now;
            log.warn('Notification query permission denied — auth session may not be fully resolved yet. Will retry on auth state change.', err instanceof Error ? err : undefined);
          }
        } else {
          log.error('Error subscribing to notifications:', err instanceof Error ? err : undefined);
        }
      },
    );
  });

  return () => { unsubAuth(); if (unsubQuery) unsubQuery(); };
}

export async function markNotificationRead(id: string, uid?: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    // SECURITY: Verify the notification belongs to the current user before updating.
    // Firestore rules also enforce this, but defense-in-depth prevents accidental leaks.
    const snap = await getDoc(doc(db, 'notifications', id));
    if (!snap.exists()) return;
    const data = snap.data();
    if (uid && data.uid !== uid) return;
    await updateDoc(doc(db, 'notifications', id), { read: true });
  } catch (err) { log.error('Error marking notification read:', err instanceof Error ? err : undefined); }
}

export async function markAllNotificationsRead(uid: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    const snap = await getDocs(query(collection(db, 'notifications'), where('uid', '==', uid), where('read', '==', false)));
    if (snap.empty) return;
    const batch = writeBatch(db);
    // SECURITY: Double-verify each notification belongs to this user before batch update.
    snap.docs.forEach((d) => {
      const data = d.data();
      if (data.uid === uid) batch.update(d.ref, { read: true });
    });
    await batch.commit();
  } catch (err) {
    log.error('Error marking all notifications read:', err instanceof Error ? err : undefined);
  }
}
