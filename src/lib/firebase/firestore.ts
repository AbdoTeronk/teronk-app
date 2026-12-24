// ============================================================
//  firebase/firestore.ts — Firestore profile + document helpers
// ============================================================
//
//  Splits out the user-profile CRUD + Firestore reference helpers
//  from the old monolithic firebase.ts. Lower-level Firestore SDK
//  helpers (getFirestore, doc, setDoc, getDoc) are re-exported here
//  so callers can import from one place.
//
//  Split out from the old monolithic firebase.ts (v35 → v36).
// ============================================================

import {
  doc,
  setDoc,
  getDoc,
  type Timestamp,
} from 'firebase/firestore';
import { getDb } from './app';
import { logAnalyticsEvent } from './analytics';

// ─── Re-exports so callers can import from one place ──────────────────────
export { doc, setDoc, getDoc } from 'firebase/firestore';
export type { Timestamp } from 'firebase/firestore';

// ─── User profile shape ────────────────────────────────────────────────────
export interface AppUserProfile {
  uid: string;
  name: string;
  email?: string;
  phone?: string;
  governorate?: string;
  role?: string;
  avatar?: string;
  provider?: string;
  verified?: boolean;
  vendorVerified?: boolean;
  vendorVerifiedAt?: Timestamp | Date | null;
  fcmTokens?: string[];
  createdAt: Timestamp | Date | null;
}

// V48 SECURITY: Field allowlist for saveUserProfile.
// Only these fields can be written by the client. Protected fields like
// role, adminRole, riskScore, mfaEnrolledAt, vendorVerified, etc. are
// managed server-side by Cloud Functions / triggers and must never be
// written directly from the client — even though Firestore rules also
// enforce this, defense-in-depth prevents accidental privilege escalation
// if a rule gap exists.
const SAFE_PROFILE_FIELDS = new Set<string>([
  'name',
  'email',
  'phone',
  'avatar',
  'provider',
  'governorate',
  'createdAt',
  'fcmTokens',
  'verified',
]);

/**
 * Merges `profile` into `users/{uid}`. Used by both the email + Google +
 * phone sign-in flows to upsert the Firestore profile after Auth creates
 * the user.
 *
 * V48: Added field allowlist — only fields in SAFE_PROFILE_FIELDS are
 * written. All other fields (role, adminRole, riskScore, mfaEnrolledAt,
 * vendorVerified, vendorVerifiedAt, etc.) are silently stripped. This
 * prevents a compromised or buggy client from injecting protected fields.
 */
export const saveUserProfile = async (
  profile: Partial<AppUserProfile> & { uid: string },
): Promise<void> => {
  const db = getDb();
  if (!db) throw new Error('Firestore is not initialized');
  const { uid, ...data } = profile;

  // V48 SECURITY: Filter to only safe fields
  const safeData: Record<string, unknown> = { uid };
  for (const [key, value] of Object.entries(data)) {
    if (SAFE_PROFILE_FIELDS.has(key) && value !== undefined) {
      safeData[key] = value;
    }
  }

  await setDoc(doc(db, 'users', uid), safeData, { merge: true });
};

/**
 * Reads the user's Firestore profile. Returns null if the doc doesn't
 * exist (which is the case for users created before the profile-write
 * step, or deleted users whose profile was anonymized).
 */
export const getUserProfile = async (uid: string): Promise<AppUserProfile | null> => {
  const db = getDb();
  if (!db) return null;
  const snap = await getDoc(doc(db, 'users', uid));
  if (!snap.exists()) return null;
  return { ...snap.data(), uid } as AppUserProfile;
};

// Re-export for callers that want both name + signature
export { logAnalyticsEvent };
