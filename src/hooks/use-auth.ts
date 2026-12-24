// ============================================================
//  useAuth — Authentication state hook (extracted from App.tsx)
// ============================================================
//
//  Encapsulates the entire Firebase Auth state machine:
//    • onAuthStateChanged subscription
//    • Firestore profile fetch (role, vendorVerified, mfaEnrolledAt)
//    • Custom claim read (adminRole, mfaEnabled)
//    • localStorage hydration on cold start (with privilege stripping)
//    • Sign-out (FCM token removal + Auth signOut + state clear)
//    • Email verification resend
//
//  Returns a stable object so consumers can destructure without
//  triggering re-renders on every render cycle.
// ============================================================

import { useState, useEffect, useCallback, useRef } from 'react';
import type { UserData } from '../types';
import { getAuthInstance, getDb, sendVerificationEmail } from '../lib/firebase';
import { getExistingPushToken } from '../lib/firebase/messaging';
import { disablePushNotifications } from '../lib/notifications';
import { onAuthStateChanged, signOut, getIdTokenResult } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { createLogger } from '../lib/logger';

const log = createLogger('useAuth');

export interface UseAuthResult {
  currentUser: UserData | null;
  setCurrentUser: (user: UserData | null) => void;
  authLoading: boolean;
  showLoginModal: boolean;
  setShowLoginModal: (show: boolean) => void;
  needsEmailVerification: boolean;
  resendingVerification: boolean;
  handleResendVerification: () => Promise<void>;
  handleLogin: (user: UserData) => void;
  handleLogout: () => Promise<void>;
}

export function useAuth(
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void,
  lang: 'ar' | 'en',
): UseAuthResult {
  const [currentUser, setCurrentUser] = useState<UserData | null>(() => {
    const stored = localStorage.getItem('teronk_current_user');
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as UserData;
        // SECURITY: never trust ANY privileged role/flag straight from
        // localStorage on cold start. All privileged fields are dropped
        // and only trusted once they come back from a fresh Firestore
        // + custom-claim read.
        return {
          ...parsed,
          role: undefined,
          adminRole: undefined,
          mfaEnabled: false,
          vendorVerified: false,
        };
      } catch {
        return null;
      }
    }
    return null;
  });
  const [showLoginModal, setShowLoginModal] = useState<boolean>(false);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [resendingVerification, setResendingVerification] = useState<boolean>(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  useEffect(() => {
    const auth = getAuthInstance();
    if (!auth) {
      // BUG FIX: previously this returned here with no cleanup of
      // authLoading — if Firebase failed to initialize (missing/invalid
      // VITE_FIREBASE_API_KEY, blocked network, misconfigured project),
      // authLoading stayed `true` forever and the app was stuck on the
      // splash screen permanently with no error shown to the user. Now
      // we fail safe: treat it as "signed out" and let the app render
      // (any Firebase-backed feature will surface its own error instead
      // of hanging the entire UI at the loading screen).
      log.warn('Firebase Auth unavailable — rendering as signed-out.');
      if (isMountedRef.current) setAuthLoading(false);
      return;
    }
    // WATCHDOG: onAuthStateChanged should fire within milliseconds (it
    // reads cached local state first), but if the network to Google's
    // identity endpoints is fully blocked (corporate firewall, ad-blocker,
    // DNS issue) it can go quiet with no error and no callback — which
    // would otherwise leave authLoading stuck at `true` forever, i.e. the
    // exact same permanent-splash-screen failure mode as the `!auth` case
    // above. This forces the app to render (signed-out) after 8s so the
    // user always sees *something* actionable instead of an infinite
    // loading animation.
    const watchdog = window.setTimeout(() => {
      if (isMountedRef.current) {
        log.warn('Auth state watchdog fired — no response after 8s, rendering as signed-out.');
        setAuthLoading(false);
      }
    }, 8000);

    // Firebase's onAuthStateChanged never awaits/inspects this callback's
    // return value, so an async callback is safe by design. The
    // try/catch/finally below (added in this same audit pass) is what
    // actually guarantees safety at runtime.
    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      window.clearTimeout(watchdog);
      if (!isMountedRef.current) return;
      // AUDIT FIX (critical): everything below used to run unguarded after
      // the two inner try/catch blocks. localStorage.setItem() genuinely
      // throws in Safari Private Browsing (and when storage quota/site
      // permissions block it) — if it did, setAuthLoading(false) on the
      // next line never ran, and since this whole callback runs inside
      // Firebase's onAuthStateChanged (outside React's render/event
      // cycle, so no ErrorBoundary/Sentry catches it), the app was left
      // on a stuck auth-loading screen with zero error report, for real
      // users, silently. try/catch/finally guarantees setAuthLoading(false)
      // always fires and the failure is at least logged.
      try {
      if (user) {
        let role: UserData['role'] | undefined;
        let adminRole: UserData['adminRole'];
        let mfaEnabled = false;
        let vendorVerified = false;
        let storedName = user.displayName || 'User';
        let storedAvatar = user.photoURL || undefined;
        const authProviderId = user.providerData[0]?.providerId;
        let storedProvider: UserData['provider'] =
          authProviderId === 'google.com' ? 'google' :
          authProviderId === 'phone' ? 'phone' : 'email';
        const db = getDb();
        if (db) {
          try {
            const snap = await getDoc(doc(db, 'users', user.uid));
            if (snap.exists()) {
              const d = snap.data();
              role = d.role as UserData['role'];
              // V70 AUDIT FIX (claim-first): adminRole is now derived from
              // the Firestore profile only as a UI hint — the AUTHORITATIVE
              // source (custom claim, set by the trusted syncAdminClaim
              // trigger and enforced by firestore.rules) is applied first
              // below. Previously the Firestore field took precedence and
              // the claim was only a fallback, inverting the rules' own
              // stated model ("users/{uid}.role is profile metadata, not
              // an authorization credential"). Not exploitable while the
              // rules block client writes to `role`, but the drift invited
              // future bugs. Enforcement always lived in rules/callables.
              if (d.mfaEnrolledAt) mfaEnabled = true;
              vendorVerified = d.vendorVerified ?? false;
              if (d.name) storedName = d.name;
              if (d.avatar) storedAvatar = d.avatar;
              if (d.provider) storedProvider = d.provider as UserData['provider'];
            }
          } catch (err) {
            log.warn('Firestore profile fetch failed, falling back to Auth-only fields', { uid: user.uid, error: err instanceof Error ? err : undefined });
          }
        }
        try {
          const tokenResult = await getIdTokenResult(user);
          const claimRole = (tokenResult.claims as { role?: unknown }).role;
          // V70 AUDIT FIX (claim-first): the custom claim now takes
          // PRECEDENCE over the Firestore profile field. NOTE: the profile
          // `role` field is the legacy marketplace role (grower/merchant/
          // buyer/admin) — the RBAC tiers live in `adminRole`/claims, so
          // the fallback below only considers the legacy 'admin' value.
          if (claimRole === 'super_admin' || claimRole === 'admin' || claimRole === 'moderator') {
            adminRole = claimRole;
          } else if (!adminRole && role === 'admin') {
            // Claim missing (fresh token not yet propagated after a role
            // change) — fall back to the profile field for the UI, exactly
            // as before, but only as a fallback.
            adminRole = role;
          }
          if ((tokenResult.claims as { mfaEnabled?: unknown }).mfaEnabled === true) mfaEnabled = true;
        } catch {
          log.debug('Token refresh will retry', { uid: user.uid });
        }
        const userData: UserData = {
          uid: user.uid,
          name: storedName,
          email: user.email || undefined,
          avatar: storedAvatar,
          verified: user.emailVerified,
          provider: storedProvider,
          role,
          adminRole,
          mfaEnabled,
          vendorVerified,
        };
        if (!isMountedRef.current) return;
        setCurrentUser(userData);
        // V48 SECURITY: Strip ALL sensitive/PII fields before persisting to localStorage.
        // Email is PII — it's re-fetched from onAuthStateChanged on every cold start
        // anyway, so it doesn't need to survive a refresh. Admin fields must
        // never be trusted from localStorage (they come from Firestore + custom claims).
        const { adminRole: _ar, mfaEnabled: _mfa, vendorVerified: _vv, email: _em, ...safeUser } = userData;
        try {
          localStorage.setItem('teronk_current_user', JSON.stringify(safeUser));
        } catch (err) {
          // Safari Private Browsing (and storage-quota/permission edge
          // cases) throw here. Non-fatal — the user is still signed in
          // for this session via Firebase Auth's own persistence; they
          // just won't see the cached profile on the very next cold
          // start before onAuthStateChanged re-fires. Must not block
          // setAuthLoading(false) below.
          log.warn('Could not persist user to localStorage (private browsing / storage blocked?)', err instanceof Error ? err : undefined);
        }
        log.info('User signed in', { uid: user.uid, provider: storedProvider });
      } else {
        if (!isMountedRef.current) return;
        setCurrentUser(null);
        try {
          localStorage.removeItem('teronk_current_user');
        } catch (err) {
          log.warn('Could not clear localStorage on sign-out', err instanceof Error ? err : undefined);
        }
      }
      } catch (err) {
        log.error('onAuthStateChanged handler failed', err instanceof Error ? err : undefined);
      } finally {
        if (isMountedRef.current) setAuthLoading(false);
      }
    });
    return () => { window.clearTimeout(watchdog); unsubscribe(); };
  }, []);

  const needsEmailVerification = !!currentUser
    && currentUser.provider === 'email'
    && !currentUser.verified;

  const handleResendVerification = useCallback(async () => {
    setResendingVerification(true);
    try {
      await sendVerificationEmail();
      showToast(
        lang === 'ar' ? 'تم إرسال رابط التفعيل — تحقق من بريدك 📧' : 'Verification link sent — check your inbox 📧',
        'success',
      );
    } catch (err) {
      log.error('Failed to resend verification email', err instanceof Error ? err : undefined);
      showToast(
        lang === 'ar' ? 'تعذّر إرسال الرابط، حاول تاني بعد شوية' : 'Could not send the link, please try again',
        'error',
      );
    } finally {
      setResendingVerification(false);
    }
  }, [showToast, lang]);

  const handleLogin = useCallback((user: UserData) => {
    setCurrentUser(user);
    // V48 SECURITY: Also strip email from localStorage on login
    const { adminRole: _ar, mfaEnabled: _mfa, vendorVerified: _vv, email: _em, ...safeUser } = user;
    // V70 AUDIT FIX: guard localStorage like the sibling write above —
    // Safari Private Browsing / blocked storage throws here, which would
    // abort handleLogin BEFORE setShowLoginModal(false), leaving the user
    // trapped on the login modal despite a successful sign-in.
    try {
      localStorage.setItem('teronk_current_user', JSON.stringify(safeUser));
    } catch (err) {
      log.warn('Could not persist user to localStorage (private browsing / storage blocked?)', err instanceof Error ? err : undefined);
    }
    setShowLoginModal(false);
    showToast(lang === 'ar' ? `أهلاً بك يا ${user.name}! 🌾` : `Welcome, ${user.name}! 🌾`, 'success');
    log.info('User login handled', { uid: user.uid });
  }, [showToast, lang]);

  const handleLogout = useCallback(async () => {
    if (currentUser?.uid) {
      try {
        const token = await getExistingPushToken();
        if (token) await disablePushNotifications(currentUser.uid, token);
      } catch (err) {
        log.warn('Failed to remove FCM token on logout', { uid: currentUser.uid, error: err instanceof Error ? err : undefined });
      }
    }
    localStorage.removeItem('teronk_current_user');
    localStorage.removeItem('teronk_favorites');
    const auth = getAuthInstance();
    if (auth) await signOut(auth).catch((err: unknown) => log.warn('SignOut failed', err));
    setCurrentUser(null);
    setShowLoginModal(true);
    log.info('User logged out');
  }, [currentUser?.uid]);

  return {
    currentUser,
    setCurrentUser,
    authLoading,
    showLoginModal,
    setShowLoginModal,
    needsEmailVerification,
    resendingVerification,
    handleResendVerification,
    handleLogin,
    handleLogout,
  };
}
