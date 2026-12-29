import type React from 'react';
import { useState, useEffect, useRef } from 'react';
import { useFocusTrap } from '../hooks/use-focus-trap';
import { 
  Phone, 
  Key, 
  ArrowRight, 
  ArrowLeft, 
  CheckCircle, 
  Smartphone, 
  AlertCircle, 
  User, 
  LogIn, 
  MapPin,
  Lock,
  Mail,
  ShieldCheck,
  Eye,
  EyeOff
} from 'lucide-react';
import TeronkLogo from './TeronkLogo';
import { 
  signUpWithEmailAndDetails, 
  signInWithEmail, 
  signInWithGoogleAccount, 
  resetUserPassword,
  sendPhoneVerificationCode,
  confirmPhoneVerificationCode,
  linkPhoneToCurrentUser,
  resetPhoneRecaptchaVerifier,
  startEmailMfaLogin,
  completeEmailMfaLogin,
  isMfaChallenge,
  type ConfirmationResult,
  type AppUserProfile,
} from '../lib/firebase';
import { FEATURE_FLAGS } from '../lib/feature-flags';
import { getErrorCode, getErrorMessage } from '../lib/error-utils';
// V70 — reCAPTCHA Enterprise bot-protection on the login + signup forms
// (replaces legacy CAPTCHA — see src/lib/recaptcha-enterprise.ts for the full
// rationale). useRecaptchaAction manages the assessment lifecycle
// (load SDK → execute → verify) and returns { verify, loading, error }.
// No visible widget/container needed — reCAPTCHA Enterprise's execute()
// is invisible by design, unlike legacy CAPTCHA which needed a DOM container.
// If VITE_RECAPTCHA_SITE_KEY is unset (dev), the hook is a no-op and
// login/signup work without captcha.
import { useRecaptchaAction } from '../lib/recaptcha-enterprise';
import type { UserData } from '../types';

import { createLogger } from '../lib/logger';

// TERONK_IN_APP_BROWSER_GUARD
const isInAppBrowser = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /WhatsApp|FBAN|FBAV|FB_IAB|Instagram|Messenger|Line\/|Snapchat|TikTok|BytedanceWebview|Twitter|MicroMessenger/i.test(ua);
};
const log = createLogger('TeronkLogin');

const RECAPTCHA_CONTAINER_ID = 'teronk-phone-recaptcha-container';

interface TeronkLoginProps {
  lang: 'ar' | 'en';
  onLogin: (user: UserData) => void;
  onClose?: () => void;
  canSkip?: boolean;
}

export const EGYPTIAN_GOVERNORATES = [
  'البحيرة',
  'القاهرة',
  'الجيزة',
  'الإسكندرية',
  'الدقهلية',
  'الشرقية',
  'المنوفية',
  'الغربية',
  'القليوبية',
  'كفر الشيخ',
  'الفيوم',
  'بني سويف',
  'المنيا',
  'أسيوط',
  'سوهاج',
  'قنا',
  'الأقصر',
  'أسوان',
  'دمياط',
  'بورسعيد',
  'الإسماعيلية',
  'السويس',
  'البحر الأحمر',
  'الوادي الجديد',
  'مطروح',
  'شمال سيناء',
  'جنوب سيناء',
  'خارج مصر / دولة أخرى (International)'
];

export default function TeronkLogin({ lang, onLogin, onClose, canSkip = false }: TeronkLoginProps) {
  const loginRef = useRef<HTMLDivElement>(null);
  useFocusTrap(loginRef, true, canSkip ? onClose : undefined);
  const isRtl = lang === 'ar';

  // V70 — Two reCAPTCHA Enterprise assessment hooks: one for the login
  // form, one for the signup form. No shared DOM container needed
  // (invisible action assessment, not a rendered widget). When
  // VITE_RECAPTCHA_SITE_KEY is unset, both hooks are no-ops.
  const loginCaptcha = useRecaptchaAction('login');
  const signupCaptcha = useRecaptchaAction('signup');

  // Login Views: 'select' | 'signup_full' | 'login_email' | 'phone_otp' | 'otp_verify' | 'mfa_verify'
  const [method, setMethod] = useState<'select' | 'signup_full' | 'login_email' | 'phone_otp' | 'otp_verify' | 'mfa_verify'>('select');
  const [countryCode, setCountryCode] = useState('+20');
  
  // Registration Form State
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regGovernorate, setRegGovernorate] = useState('البحيرة');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');

  // Login Email Form State
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Enhanced Security & UX States
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [isForgotPassword, setIsForgotPassword] = useState(false);
  const [resetSuccessMsg, setResetSuccessMsg] = useState('');

  // Phone Form State
  const [phoneNumber, setPhoneNumber] = useState('');
  
  // Real Firebase Phone Auth state — 'signin' verifies via
  // confirmPhoneVerificationCode (standalone phone sign-in method);
  // 'link' verifies via linkPhoneToCurrentUser (part of email+password
  // signup, so it doesn't swap the already-authenticated session).
  const [otpCode, setOtpCode] = useState('');
  const [otpFlow, setOtpFlow] = useState<'signin' | 'link' | null>(null);
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [pendingUserToVerify, setPendingUserToVerify] = useState<Partial<UserData> | null>(null);
  const [mfaChallengeId, setMfaChallengeId] = useState('');
  const [mfaFactorId, setMfaFactorId] = useState('');
  const [mfaFactorType, setMfaFactorType] = useState<'phone' | 'totp' | 'unknown'>('phone');
  const [mfaFactorLabel, setMfaFactorLabel] = useState('');
  const [mfaCode, setMfaCode] = useState('');

  const [error, setError] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const inAppBrowser = isInAppBrowser();
  const [isLoading, setIsLoading] = useState(false);
  const [timer, setTimer] = useState(59);

  // Helper for Global Phone Number Cleaning & Validation — normalizes to
  // E.164 (e.g. "+201554665350") which Firebase Phone Auth requires exactly.
  // Strips a leading trunk "0" (e.g. Egyptian "01554665350") before
  // prefixing the country code, since "+20" + "01554665350" would otherwise
  // produce an invalid number with an extra digit.
  const validatePhoneGlobal = (rawPhone: string): { isValid: true; fullNumber: string; cleanDigits: string } | { isValid: false; errorMsg: string } => {
    const cleanDigits = rawPhone.replace(/[^0-9]/g, '');
    if (cleanDigits.length < 8) {
      return {
        isValid: false,
        errorMsg: isRtl 
          ? 'يرجى إدخال رقم هاتف صحيح مكون من 8 أرقام على الأقل' 
          : 'Please enter a valid phone number with at least 8 digits'
      };
    }
    if (rawPhone.startsWith('+')) {
      return { isValid: true, fullNumber: rawPhone, cleanDigits };
    }
    const digitsNoLeadingZero = cleanDigits.replace(/^0+/, '');
    const fullNumber = `${countryCode}${digitsNoLeadingZero}`;
    return { isValid: true, fullNumber, cleanDigits };
  };

  // Timer countdown for OTP resend cooldown
  useEffect(() => {
    if (method !== 'otp_verify' || timer <= 0) return;
    const interval = setInterval(() => {
      setTimer(prev => prev - 1);
    }, 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method]); // إزالة timer من Dependencies لتجنب إعادة التعيين المستمرة

  // Always tear down the reCAPTCHA verifier when the login modal unmounts,
  // so a fresh one is created next time it opens.
  useEffect(() => {
    return () => resetPhoneRecaptchaVerifier();
  }, []);

  const phoneErrorMessage = (code: string | undefined): string => {
    switch (code) {
      case 'auth/billing-not-enabled':
        return isRtl
          ? 'تسجيل الدخول برقم الهاتف غير مفعّل على السيرفر حاليًا، جرّب طريقة تانية من فضلك'
          : 'Phone sign-in is not enabled on the server yet — please use another method';
      case 'auth/invalid-phone-number':
        return isRtl ? 'رقم الهاتف غير صحيح' : 'Invalid phone number';
      case 'auth/too-many-requests':
        return isRtl ? 'تم إرسال محاولات كثيرة، حاول لاحقًا' : 'Too many attempts, please try again later';
      case 'auth/invalid-verification-code':
        return isRtl ? 'كود التحقق غير صحيح' : 'Incorrect verification code';
      case 'auth/code-expired':
        return isRtl ? 'انتهت صلاحية الكود، اطلب كود جديد' : 'Code expired, request a new one';
      case 'auth/credential-already-in-use':
        return isRtl ? 'رقم الهاتف ده مرتبط بحساب آخر بالفعل' : 'This phone number is already linked to another account';
      default:
        return isRtl ? 'حدث خطأ، حاول مرة أخرى' : 'Something went wrong, please try again';
    }
  };

  // Sends a REAL SMS code via Firebase Phone Auth (requires the "Phone"
  // provider enabled in Firebase Console + the project on the Blaze plan).
  const sendRealOtp = async (e164Phone: string, flow: 'signin' | 'link') => {
    setError('');
    setIsLoading(true);
    try {
      const confirmation = await sendPhoneVerificationCode(e164Phone, RECAPTCHA_CONTAINER_ID);
      setConfirmationResult(confirmation);
      setOtpFlow(flow);
      setPhoneNumber(e164Phone);
      setOtpCode('');
      setMethod('otp_verify');
      setTimer(59);
    } catch (err) {
      log.warn('Failed to send phone verification code:', getErrorCode(err) || err);
      resetPhoneRecaptchaVerifier();
      if (flow === 'link' && pendingUserToVerify) {
        // This is the post-signup verification step — the account was
        // already created for real via signUpWithEmailAndDetails(). SMS
        // just isn't available right now (e.g. phone provider disabled),
        // so let the person in instead of stranding them behind an error
        // on a screen with no way forward. Phone stays unverified.
        // V20.1: `verified` reflects the actual Firebase Auth emailVerified
        // state (false until the user clicks the email link), NOT a
        // hardcoded true. Previously this was `verified: true`, which let
        // a brand-new email/password account post listings during the
        // first session without ever verifying their email — defeating the
        // email-verification anti-abuse gate (App.tsx needsEmailVerification).
        onLogin({ ...(pendingUserToVerify as UserData), phone: e164Phone, verified: false });
        return;
      }
      setError(phoneErrorMessage(getErrorCode(err)));
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * 1️⃣ Full Registration Submit Handler (Name, Phone, Governorate, Email, Password + OTP)
   */
  const handleFullSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!regName.trim()) {
      setError(isRtl ? 'يرجى كتابة الاسم بالكامل' : 'Please enter your full name');
      return;
    }

    const phoneCheck = validatePhoneGlobal(regPhone);
    if (!phoneCheck.isValid) {
      setError(phoneCheck.errorMsg || '');
      return;
    }
    const cleanPhone = phoneCheck.fullNumber;

    if (!regPassword || regPassword.length < 12 || !/[A-Z]/.test(regPassword) || !/[a-z]/.test(regPassword) || !/[0-9]/.test(regPassword) || !/[^A-Za-z0-9]/.test(regPassword)) {
      setError(isRtl ? 'كلمة المرور يجب أن تكون 12 حرفًا على الأقل وتحتوي على حرف كبير وصغير ورقم ورمز' : 'Password must be 12+ characters with upper/lowercase, a number and a symbol');
      return;
    }

    // Auto generate email if empty
    const effectiveEmail = regEmail.trim() || `${phoneCheck.cleanDigits}@teronk.com`;

    // V70 — reCAPTCHA Enterprise bot-protection gate. When
    // VITE_RECAPTCHA_SITE_KEY is unset (dev), verify() returns
    // { success: true, mode: 'disabled' } and the form proceeds
    // normally. In production, this gates the submit on a successful
    // assessment — blocks bot-driven account creation.
    const captchaRes = await signupCaptcha.verify(effectiveEmail);
    if (!captchaRes.success) {
      setError(isRtl ? 'فشل التحقق من الكابتشا — يرجى المحاولة مرة أخرى' : 'Captcha verification failed — please try again');
      return;
    }

    setIsLoading(true);

    try {
      // Attempt Firebase Authentication Registration
      const firebaseProfile = await signUpWithEmailAndDetails({
        name: regName.trim(),
        phone: cleanPhone,
        governorate: regGovernorate,
        email: effectiveEmail,
        password: regPassword,
        verificationId: captchaRes.verificationId || '',
      });

      setIsLoading(false);
      // Proceed to a REAL phone-verification step: this links the phone
      // number to the account we just created via linkPhoneToCurrentUser
      // (not a fresh phone sign-in, which would swap the active session).
      setPendingUserToVerify({
        uid: firebaseProfile.uid,
        name: firebaseProfile.name,
        phone: firebaseProfile.phone,
        governorate: firebaseProfile.governorate,
        email: firebaseProfile.email,
        provider: 'email',
        // V20.1: verified=false — email verification has NOT happened yet
        // (the user hasn't clicked the link in the verification email).
        // App.tsx's needsEmailVerification gate stays active until
        // onAuthStateChanged fires with user.emailVerified=true.
        verified: false,
      });
      await sendRealOtp(cleanPhone, 'link');
    } catch (err) {
      log.warn('Firebase signup attempt failed:', getErrorCode(err) || getErrorMessage(err, ''));
      setIsLoading(false);
      // SECURITY: the previous fallback minted a random uid and wrote it to
      // The previous client-side Auth fallback has been removed; authentication is now server-enforced.
      // (e.g. email already in use) — that created an unauthenticated
      // "account" with no matching Firebase Auth user and no password check
      // at all. Surface the real error instead of silently granting access.
      const code = getErrorCode(err);
      if (code === 'auth/email-already-in-use') {
        setError(isRtl ? 'هذا البريد الإلكتروني مسجل بالفعل، جرّب تسجيل الدخول' : 'This email is already registered — try signing in instead');
      } else if (code === 'auth/weak-password') {
        setError(isRtl ? 'كلمة المرور ضعيفة جدًا' : 'Password is too weak');
      } else if (code === 'auth/invalid-email') {
        setError(isRtl ? 'صيغة البريد الإلكتروني غير صحيحة' : 'Invalid email address');
      } else {
        setError(isRtl ? 'تعذر إنشاء الحساب، حاول مرة أخرى' : 'Could not create account, please try again');
      }
    }
  };

  /**
   * Password Reset Handler
   */
  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setResetSuccessMsg('');

    if (!loginEmail.trim()) {
      setError(isRtl ? 'يرجى كتابة البريد الإلكتروني لإرسال رابط إعادة التعيين' : 'Please enter your email address to receive a password reset link');
      return;
    }

    setIsLoading(true);
    try {
      await resetUserPassword(loginEmail.trim());
      setIsLoading(false);
      setResetSuccessMsg(
        isRtl
          ? 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني بنجاح 📧'
          : 'Password reset link sent to your email successfully 📧'
      );
    } catch (err) {
      log.warn('Password reset attempt failed:', err instanceof Error ? err : undefined);
      setIsLoading(false);
      setError(
        isRtl
          ? 'حدث خطأ أثناء إرسال تعليمات إعادة التعيين'
          : 'Failed to send reset instructions'
      );
    }
  };

  /**
   * 2️⃣ Email & Password Login Handler
   */
  const handleEmailLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!loginEmail.trim() || !loginPassword) {
      setError(isRtl ? 'يرجى إدخال البريد الإلكتروني وكلمة المرور' : 'Please enter your email and password');
      return;
    }

    // V70 — reCAPTCHA Enterprise bot-protection gate. Same dev fallback
    // as signup: verify() returns { success: true, mode: 'disabled' }
    // when VITE_RECAPTCHA_SITE_KEY is unset. In production, blocks
    // credential-stuffing botnets from hammering the login endpoint.
    const captchaRes = await loginCaptcha.verify(loginEmail.trim());
    if (!captchaRes.success) {
      setError(isRtl ? 'فشل التحقق من الكابتشا — يرجى المحاولة مرة أخرى' : 'Captcha verification failed — please try again');
      return;
    }

    setIsLoading(true);

    try {
      const signInResult = await signInWithEmail(loginEmail.trim(), loginPassword, captchaRes.verificationId || '');
      if (isMfaChallenge(signInResult)) {
        const profile = signInResult;
        const factor = profile.factors.find((f) => f.type === 'phone' || f.type === 'totp') || profile.factors[0];
        if (!factor) throw new Error('MFA factor unavailable');
        setMfaChallengeId(profile.challengeId);
        setMfaFactorId(factor.enrollmentId);
        setMfaFactorType(factor.type);
        setMfaFactorLabel(factor.phoneNumber || factor.displayName);
        setMfaCode('');
        if (factor.type === 'phone') {
          await startEmailMfaLogin(profile.challengeId, factor.enrollmentId);
        }
        setMethod('mfa_verify');
        setTimer(59);
        setIsLoading(false);
        return;
      }
      const profile: AppUserProfile = signInResult;
      setIsLoading(false);
      onLogin({
        uid: profile.uid,
        name: profile.name,
        phone: profile.phone,
        governorate: profile.governorate,
        email: profile.email,
        provider: 'email',
        verified: true,
      });
    } catch (err) {
      log.warn('Firebase login attempt failed:', getErrorCode(err) || err);
      setIsLoading(false);
      // SECURITY: never authenticate on a failed Firebase call. The previous
      // fallback logged the user in as long as the typed password was >= 6
      // chars, regardless of whether it matched — a full authentication
      // bypass (anyone could "log in" as any existing email). Always surface
      // the real error instead.
      setError(isRtl ? 'بيانات الدخول غير صحيحة، يرجى التأكد من البريد وكلمة المرور' : 'Invalid login credentials. Please check your email and password.');
    }
  };

  const handleMfaLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallengeId || !mfaFactorId || !/^\d{6,8}$/.test(mfaCode)) {
      setError(isRtl ? 'أدخل رمز المصادقة الصحيح' : 'Enter the valid authentication code');
      return;
    }
    setError(''); setIsLoading(true);
    try {
      const profile = await completeEmailMfaLogin(mfaChallengeId, mfaFactorId, mfaCode);
      setIsLoading(false);
      onLogin({ uid: profile.uid, name: profile.name, phone: profile.phone, governorate: profile.governorate, email: profile.email, provider: 'email', verified: true });
    } catch (err) {
      log.warn('MFA login failed:', getErrorCode(err) || err);
      setIsLoading(false);
      setError(isRtl ? 'رمز المصادقة غير صحيح أو منتهي' : 'Invalid or expired MFA code');
    }
  };

  /**
   * 3️⃣ Google Sign In Handler
   */
  const handleGoogleSignIn = async () => {
    // TERONK_BLOCK_IN_APP_GOOGLE
    if (inAppBrowser) {
      setError(
        isRtl
          ? 'الدخول بحساب Google لا يعمل داخل متصفح واتساب/فيسبوك. اضغط "نسخ الرابط" وافتحه في Safari أو Chrome، أو سجّل بالبريد الإلكتروني.'
          : 'Google Sign-In does not work inside WhatsApp/Facebook browsers. Copy the link and open it in Safari or Chrome, or use email login.'
      );
      return;
    }
    setError('');
    setIsLoading(true);

    try {
      const profile = await signInWithGoogleAccount();
      // On mobile the browser navigates away for the redirect flow — there is
      // no profile yet; App's getGoogleRedirectResult() + onAuthStateChanged
      // finish the login after the page comes back.
      if (!profile) return;
      setIsLoading(false);
      onLogin({
        uid: profile.uid,
        name: profile.name,
        email: profile.email,
        avatar: profile.avatar,
        governorate: profile.governorate || 'القاهرة',
        phone: profile.phone,
        provider: 'google',
        verified: true,
      });
    } catch (err) {
      log.warn('Google Sign-In failed:', getErrorCode(err) || err);
      setIsLoading(false);
      // SECURITY: the previous fallback logged anyone in as a fixed,
      // real-looking Google account (teronkabdo@gmail.com) whenever the
      // real Google popup failed/was closed — full identity spoofing with
      // no Google authentication actually performed. Never fabricate a
      // session here.
      if (getErrorCode(err) !== 'auth/popup-closed-by-user' && getErrorCode(err) !== 'auth/cancelled-popup-request') {
        setError(isRtl ? 'تعذر تسجيل الدخول بحساب Google، حاول مرة أخرى' : 'Google sign-in failed, please try again');
      }
    }
  };

  /**
   * 4️⃣ Phone Sign-In: Send Real SMS Code Handler
   */
  const handleSendOtp = (e: React.FormEvent) => {
    if (e) e.preventDefault();
    setError('');

    const phoneCheck = validatePhoneGlobal(phoneNumber);
    if (!phoneCheck.isValid) {
      setError(phoneCheck.errorMsg || '');
      return;
    }
    setPendingUserToVerify(null); // standalone phone sign-in has no prior profile
    void sendRealOtp(phoneCheck.fullNumber as string, 'signin');
  };

  /**
   * 5️⃣ Verify OTP Handler — real Firebase confirmation, not a string compare.
   */
  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!confirmationResult || !otpFlow) {
      setError(isRtl ? 'انتهت صلاحية الجلسة، ابدأ من جديد' : 'Session expired, please start again');
      return;
    }

    setIsLoading(true);
    try {
      if (otpFlow === 'link') {
        // Email/password signup flow: link the phone to the already
        // authenticated user rather than starting a new session.
        await linkPhoneToCurrentUser(confirmationResult, otpCode.trim());
        setIsLoading(false);
        if (pendingUserToVerify) {
          // V20.1: don't override verified — the email link may not have
          // been clicked yet. Phone is verified at this point, but email
          // verification is independent and tracked separately.
          onLogin({ ...(pendingUserToVerify as UserData), phone: phoneNumber });
        }
      } else {
        // Standalone "Sign in with Mobile Phone" flow.
        const profile = await confirmPhoneVerificationCode(confirmationResult, otpCode.trim());
        setIsLoading(false);
        onLogin({
          uid: profile.uid,
          name: profile.name,
          phone: profile.phone,
          governorate: profile.governorate,
          email: profile.email,
          provider: 'phone',
          verified: true,
        });
      }
    } catch (err) {
      log.warn('OTP verification failed:', getErrorCode(err) || err);
      setIsLoading(false);
      setError(phoneErrorMessage(getErrorCode(err)));
    }
  };

  const handleResendOtp = () => {
    if (timer === 0 && phoneNumber && otpFlow) {
      resetPhoneRecaptchaVerifier();
      void sendRealOtp(phoneNumber, otpFlow);
    }
  };

  // Lets a user who just created a real email/password account continue
  // into the app even if real-time phone verification isn't available
  // right now (e.g. Blaze billing not yet enabled on the project) — the
  // account itself is fully real; only the phone badge stays unverified.
  // V20.1: don't force verified=true here either — App.tsx derives it
  // from user.emailVerified via onAuthStateChanged.
  const handleSkipPhoneVerification = () => {
    if (otpFlow === 'link' && pendingUserToVerify) {
      onLogin({ ...(pendingUserToVerify as UserData), phone: phoneNumber });
    }
  };


  return (
    <div ref={loginRef} role="dialog" aria-modal="true" aria-label={isRtl ? 'تسجيل الدخول' : 'Sign in'} className="fixed inset-0 z-[120] bg-on-surface/90 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto font-sans" dir={isRtl ? 'rtl' : 'ltr'}>

      {/* Invisible reCAPTCHA container required by Firebase before it will
          send a real SMS — must exist in the DOM, renders nothing visible. */}
      <div id={RECAPTCHA_CONTAINER_ID}></div>

      {/* Main Dialog Container */}
      <div className="relative w-full max-w-md bg-surface-container-lowest rounded-xl border border-outline-variant/50 shadow-[0_25px_60px_rgba(0,0,0,0.4)] overflow-hidden transition-all duration-300">

        {/* Signature — a thin gold seam under the header, the one place we
            spend the brand's "harvest gold" accent boldly instead of as a
            background tint. Ties every login variant back to the same mark. */}
        <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-primary via-secondary-light to-primary" />

        {/* Background shapes */}
        <div className="absolute top-0 right-0 w-32 h-32 bg-primary/5 rounded-full blur-2xl pointer-events-none"></div>
        <div className="absolute bottom-0 left-0 w-32 h-32 bg-secondary-light/10 rounded-full blur-2xl pointer-events-none"></div>

        {/* Header Block */}
        <div className="bg-gradient-to-b from-primary-container/60 via-primary/5 to-transparent pt-8 pb-4 px-6 text-center space-y-2.5 relative">
          {canSkip && onClose && (
            <button
              onClick={onClose}
              className="absolute top-4 left-4 p-2 bg-surface-container hover:bg-surface-container-high text-on-surface-variant rounded-full text-xs font-medium transition-all active:scale-95 cursor-pointer"
            >
              {isRtl ? 'إغلاق ✕' : 'Close ✕'}
            </button>
          )}

          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#0f5c2e] p-0.5 overflow-hidden mx-auto shadow-md">
            <img src="/icons/icon-192.png" alt="تيرونك" className="w-full h-full object-contain rounded-[14px]" />
          </div>

          <div className="space-y-1">
            <h2 className="font-display text-xl font-extrabold text-on-surface tracking-tight">
              {isRtl ? "تطبيق تيرونك الزراعي" : "Teronk Agritech"}
            </h2>
            <p className="text-xs text-on-surface-variant font-semibold">
              {isRtl 
                ? "السوق الزراعي الذكي" 
                : "Global Agricultural Trading Platform"}
            </p>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-5 max-h-[78vh] overflow-y-auto">
          {error && (
            <div
              role="alert"
              className="mb-4 bg-error/10 border border-error/30 text-error p-3 rounded-xl flex items-start gap-2 text-xs font-medium text-right"
              dir="rtl"
            >
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-error mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* SCREEN 1: Method Selection (Main Sign In Options) */}
          {method === 'select' && (
            <div className="space-y-3">
              {/* TERONK_IN_APP_BANNER */}
              {inAppBrowser && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/40 p-3 text-right space-y-2">
                  <p className="text-xs font-bold text-amber-900 dark:text-amber-200 leading-relaxed">
                    {isRtl
                      ? 'أنت فاتح التطبيق من داخل واتساب أو فيسبوك — الدخول بحساب Google يرجّعك للرئيسية هنا.'
                      : 'Opened inside WhatsApp/Facebook — Google Sign-In loops here.'}
                  </p>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                    {isRtl
                      ? 'انسخ الرابط وافتحه في متصفح Safari (آيفون) أو Chrome (أندرويد)، أو استخدم الدخول بالبريد الإلكتروني.'
                      : 'Copy the link and open it in Safari or Chrome, or use email sign-in.'}
                  </p>
                  <button
                    type="button"
                    onClick={async () => {
                      const url = typeof window !== 'undefined' ? window.location.origin : 'https://teronk.web.app';
                      try {
                        await navigator.clipboard.writeText(url);
                      } catch {
                        const ta = document.createElement('textarea');
                        ta.value = url;
                        document.body.appendChild(ta);
                        ta.select();
                        document.execCommand('copy');
                        document.body.removeChild(ta);
                      }
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 2500);
                    }}
                    className="w-full py-2 rounded-lg bg-[#0f5c2e] text-white text-xs font-bold active:scale-[.98] transition-transform"
                  >
                    {copiedLink
                      ? (isRtl ? 'تم نسخ الرابط ✓ افتحه في Safari/Chrome' : 'Link copied ✓ Open in Safari/Chrome')
                      : (isRtl ? 'نسخ الرابط وفتحه في المتصفح' : 'Copy link to open in browser')}
                  </button>
                </div>
              )}
              <p className="text-center text-xs text-on-surface-variant font-medium mb-3 leading-relaxed">
                {isRtl 
                  ? "اختر طريقة تسجيل الدخول المناسبة لك:" 
                  : "Choose your preferred login option:"}
              </p>

              {/* 1. Google Sign-In — promoted to the top: fastest, no typing,
                  and the one flow with the fewest failure modes. */}
              <button
                onClick={handleGoogleSignIn}
                disabled={isLoading}
                className="w-full py-3.5 bg-surface-container-lowest hover:bg-surface-container-low text-on-surface rounded-xl flex items-center justify-between px-4 font-bold transition-all duration-200 active:scale-[.98] shadow-lift cursor-pointer border-2 border-primary/15 disabled:opacity-60"
              >
                <div className="flex items-center gap-2.5">
                  <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                  </svg>
                  <span className="text-xs md:text-sm">{isRtl ? "متابعة بحساب Google" : "Continue with Google"}</span>
                </div>
                <span className="text-3xs bg-primary-container text-on-primary-container px-2 py-0.5 rounded-full font-semibold">{isRtl ? "الأسرع" : "Fastest"}</span>
              </button>

              <div className="flex items-center gap-3 py-1" aria-hidden="true">
                <div className="h-px flex-1 bg-outline-variant" />
                <span className="text-3xs font-medium text-outline uppercase tracking-wider">{isRtl ? "أو" : "or"}</span>
                <div className="h-px flex-1 bg-outline-variant" />
              </div>

              {/* 2. Phone OTP (SMS / WhatsApp) */}
              {FEATURE_FLAGS.ENABLE_PHONE_LOGIN && (
                <button
                  onClick={() => setMethod('phone_otp')}
                  className="w-full h-12 bg-primary hover:bg-primary-dark text-on-primary rounded-xl flex items-center justify-between px-4 font-bold transition-all duration-200 active:scale-[.98] shadow-soft cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <Smartphone className="w-5 h-5 flex-shrink-0 text-secondary-light" />
                    <span className="text-xs md:text-sm">{isRtl ? "تسجيل الدخول برقم الموبايل (كود SMS)" : "Sign in with Mobile Phone (SMS)"}</span>
                  </div>
                  <Key className="w-4 h-4 text-on-primary/80" />
                </button>
              )}

              {/* 3. Email & Password */}
              <button
                onClick={() => setMethod('login_email')}
                className="w-full h-12 bg-primary hover:bg-primary-dark text-white rounded-xl flex items-center justify-between px-4 font-bold transition-all duration-200 active:scale-[.98] shadow-soft cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <Mail className="w-5 h-5 flex-shrink-0 text-secondary-light" />
                  <span className="text-xs md:text-sm">{isRtl ? "الدخول بالبريد الإلكتروني" : "Sign in with Email & Password"}</span>
                </div>
                <LogIn className="w-4 h-4 text-outline-variant" />
              </button>

            </div>
          )}

          {/* SCREEN 2: Full Registration (الاسم، الموبايل، المحافظة، كلمة المرور) */}
          {method === 'signup_full' && (
            <form onSubmit={handleFullSignUpSubmit} className="space-y-3.5 animate-fade-in text-right">
              <div className="flex items-center gap-1.5 mb-1">
                <button 
                  type="button"
                  onClick={() => setMethod('select')}
                  className="p-1 hover:bg-surface-container rounded-lg text-outline"
                >
                  {isRtl ? <ArrowRight className="w-5 h-5" /> : <ArrowLeft className="w-5 h-5" />}
                </button>
                <span className="text-xs font-semibold text-outline">
                  {isRtl ? "العودة لتسجيل الدخول" : "Back to sign in options"}
                </span>
              </div>

              <div className="bg-primary/5 border border-primary/20 p-3 rounded-2xl text-center space-y-1">
                <h4 className="text-xs font-semibold text-on-surface">
                  {isRtl ? "إنشاء حساب مزارع / تاجر جديد" : "Create New Account Profile"}
                </h4>
                <p className="text-3xs text-on-surface-variant font-medium">
                  {isRtl ? "أدخل بياناتك وسيتم إرسال كود تحقق وتخزين بياناتك بأمان" : "Fill your details to register and verify your account in Firebase DB."}
                </p>
              </div>

              {/* 1. Full Name (الاسم) */}
              <div className="space-y-1 text-right">
                <label className="text-xs font-medium text-on-surface-variant block">
                  {isRtl ? "الاسم بالكامل (ثلاثي):" : "Full Name:"}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    className="w-full h-10 pl-3.5 pr-9 bg-surface-container-low border-2 border-outline-variant focus:border-primary rounded-xl text-xs font-medium text-on-surface focus:outline-none"
                    placeholder={isRtl ? "مثال: عبد الرحمن محمود علي" : "e.g. Abdelrahman Mahmoud"}
                  />
                  <User className="absolute right-3 top-3 w-4 h-4 text-outline" />
                </div>
              </div>

              {/* 2. Mobile Number + Country Code (رقم الموبايل والدولة) */}
              <div className="space-y-1 text-right">
                <label className="text-xs font-medium text-on-surface-variant block">
                  {isRtl ? "رقم الموبايل (المحلي أو الدولي):" : "Mobile Phone Number:"}
                </label>
                <div className="flex gap-2">
                  <select
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className="h-10 px-2 bg-surface-container-low border-2 border-outline-variant rounded-xl text-xs font-medium text-on-surface-variant focus:outline-none"
                  >
                    <option value="+20">🇪🇬 +20 (مصر)</option>
                    <option value="+966">🇸🇦 +966 (السعودية)</option>
                    <option value="+971">🇦🇪 +971 (الإمارات)</option>
                    <option value="+965">🇰🇼 +965 (الكويت)</option>
                    <option value="+968">🇴🇲 +968 (عمان)</option>
                    <option value="+974">🇶🇦 +974 (قطر)</option>
                    <option value="+962">🇯🇴 +962 (الأردن)</option>
                    <option value="+1">🇺🇸 +1 (US)</option>
                    <option value="+">🌐 رمز دولي آخَر</option>
                  </select>
                  <div className="relative flex-1">
                    <input
                      type="tel"
                      required
                      value={regPhone}
                      onChange={(e) => setRegPhone(e.target.value.replace(/[^0-9+]/g, ''))}
                      className="w-full h-10 pl-3.5 pr-9 bg-surface-container-low border-2 border-outline-variant focus:border-primary rounded-xl text-xs font-medium text-on-surface focus:outline-none text-left tracking-wider"
                      placeholder="01012345678"
                    />
                    <Smartphone className="absolute right-3 top-3 w-4 h-4 text-outline" />
                  </div>
                </div>
              </div>

              {/* 3. Governorate Dropdown (المحافظة / الدولة) */}
              <div className="space-y-1 text-right">
                <label className="text-xs font-medium text-on-surface-variant block">
                  {isRtl ? "المحافظة / المنطقة المقيم بها:" : "Governorate / Region:"}
                </label>
                <div className="relative">
                  <select
                    value={regGovernorate}
                    onChange={(e) => setRegGovernorate(e.target.value)}
                    className="w-full h-10 pl-3.5 pr-9 bg-surface-container-low border-2 border-outline-variant focus:border-primary rounded-xl text-xs font-medium text-on-surface focus:outline-none appearance-none"
                  >
                    {EGYPTIAN_GOVERNORATES.map((gov) => (
                      <option key={gov} value={gov}>
                        {gov}
                      </option>
                    ))}
                  </select>
                  <MapPin className="absolute right-3 top-3 w-4 h-4 text-outline pointer-events-none" />
                </div>
              </div>

              {/* 4. Optional Email */}
              <div className="space-y-1 text-right">
                <label className="text-xs font-medium text-on-surface-variant block">
                  {isRtl ? "البريد الإلكتروني (اختياري):" : "Email Address (Optional):"}
                </label>
                <div className="relative">
                  <input
                    type="email"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    className="w-full h-10 pl-3.5 pr-9 bg-surface-container-low border-2 border-outline-variant focus:border-primary rounded-xl text-xs font-medium text-on-surface focus:outline-none text-left"
                    placeholder="name@example.com"
                  />
                  <Mail className="absolute right-3 top-3 w-4 h-4 text-outline" />
                </div>
              </div>

              {/* 5. Password (كلمة المرور) */}
              <div className="space-y-1 text-right">
                <label htmlFor="reg-password" className="text-xs font-medium text-on-surface-variant block">
                  {isRtl ? "كلمة المرور (6 أرقام/أحرف على الأقل):" : "Password (min 6 chars):"}
                </label>
                <div className="relative">
                  <input
                    id="reg-password"
                    type={showRegPassword ? "text" : "password"}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    className="w-full h-10 pl-10 pr-9 bg-surface-container-low border-2 border-outline-variant focus:border-primary focus:ring-2 focus:ring-primary/20 rounded-xl text-xs font-medium text-on-surface focus:outline-none transition-all"
                    placeholder="••••••••"
                  />
                  <Lock className="absolute right-3 top-3 w-4 h-4 text-outline" />
                  <button
                    type="button"
                    onClick={() => setShowRegPassword(!showRegPassword)}
                    className="absolute left-3 top-2.5 text-outline hover:text-on-surface-variant p-0.5 rounded-md cursor-pointer transition-colors"
                    title={showRegPassword ? (isRtl ? "إخفاء كلمة المرور" : "Hide password") : (isRtl ? "إظهار كلمة المرور" : "Show password")}
                  >
                    {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {/* Password Strength Indicator Bar */}
                {regPassword.length > 0 && (
                  <div className="mt-1 space-y-1">
                    <div className="flex gap-1 h-1 w-full rounded-full bg-surface-container-high overflow-hidden">
                      <div className={`h-full transition-all duration-300 ${
                        regPassword.length < 6 ? 'w-1/3 bg-error' : regPassword.length < 9 ? 'w-2/3 bg-secondary' : 'w-full bg-primary'
                      }`} />
                    </div>
                    <span className="text-3xs text-outline font-medium block text-left">
                      {regPassword.length < 6 
                        ? (isRtl ? 'ضعيفة (اقل من 6 أحرف)' : 'Weak (< 6 chars)')
                        : regPassword.length < 9 
                        ? (isRtl ? 'متوسطة 🟡' : 'Medium 🟡')
                        : (isRtl ? 'قوية ممتازة 🟢' : 'Strong 🟢')}
                    </span>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full h-11 bg-primary hover:bg-primary-dark text-on-primary rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-2 shadow-lift cursor-pointer disabled:opacity-50 mt-2 active:scale-[.98]"
              >
                {isLoading ? (
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>{isRtl ? "إنشاء الحساب وإرسال كود التحقق (OTP) ⚡" : "Create Account & Send Verification OTP"}</span>
                  </>
                )}
              </button>

              {/* Toggle to Sign In */}
              <div className="pt-3 border-t border-outline-variant mt-3 text-center">
                <p className="text-xs text-on-surface-variant font-medium mb-1.5">
                  {isRtl ? "هل لديك حساب بالفعل على تيرونك؟" : "Already have an account?"}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setMethod('select');
                  }}
                  className="w-full h-10 border-2 border-outline-variant hover:bg-surface-container-low text-on-surface-variant rounded-xl flex items-center justify-center gap-2 font-semibold text-xs transition-all cursor-pointer"
                >
                  <LogIn className="w-4 h-4 text-primary" />
                  <span>{isRtl ? "تسجيل الدخول إلى حسابك الحالي 🔑" : "Sign In to Existing Account 🔑"}</span>
                </button>
              </div>
            </form>
          )}

          {/* SCREEN 3: Email & Password Login */}
          {method === 'login_email' && (
            <div className="space-y-4 animate-fade-in text-right">
              <div className="flex items-center gap-1.5 mb-1">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setResetSuccessMsg('');
                    setIsForgotPassword(false);
                    setMethod('select');
                  }}
                  className="p-1 hover:bg-surface-container rounded-lg text-outline cursor-pointer"
                >
                  {isRtl ? <ArrowRight className="w-5 h-5" /> : <ArrowLeft className="w-5 h-5" />}
                </button>
                <span className="text-xs font-semibold text-outline">
                  {isRtl ? "العودة للخيارات" : "Back to methods"}
                </span>
              </div>

              {/* FORGOT PASSWORD VIEW */}
              {isForgotPassword ? (
                <form onSubmit={handleForgotPasswordSubmit} className="space-y-3.5">
                  <div className="bg-secondary-container border border-secondary/30 p-3 rounded-2xl text-center space-y-1">
                    <h4 className="text-xs font-semibold text-on-secondary-container flex items-center justify-center gap-1.5">
                      <Lock className="w-4 h-4 text-secondary" />
                      <span>{isRtl ? "استعادة كلمة المرور المفقودة" : "Forgot Password Recovery"}</span>
                    </h4>
                    <p className="text-3xs text-secondary-text font-medium">
                      {isRtl 
                        ? "أدخل بريدك الإلكتروني المسجل وسيتم إرسال رابط آمن لإعادة التعيين" 
                        : "Enter your registered email address to receive a password reset link."}
                    </p>
                  </div>

                  {resetSuccessMsg && (
                    <div className="p-3 bg-primary-container border border-primary/30 text-on-primary-container text-xs font-medium rounded-xl flex items-center gap-2">
                      <CheckCircle className="w-4 h-4 text-primary flex-shrink-0" />
                      <span>{resetSuccessMsg}</span>
                    </div>
                  )}

                  <div className="space-y-1 text-right">
                    <label htmlFor="reset-email" className="text-xs font-medium text-on-surface-variant block">
                      {isRtl ? "البريد الإلكتروني المسجل:" : "Registered Email:"}
                    </label>
                    <div className="relative">
                      <input
                        id="reset-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        className="w-full h-10 pl-3.5 pr-9 bg-surface-container-low border-2 border-outline-variant focus:border-primary rounded-xl text-xs font-medium text-on-surface focus:outline-none text-left"
                        placeholder="name@example.com"
                      />
                      <Mail className="absolute right-3 top-3 w-4 h-4 text-outline" />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full h-11 bg-primary hover:bg-primary-dark text-on-primary rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-2 shadow-lift cursor-pointer disabled:opacity-50 active:scale-[.98]"
                  >
                    {isLoading ? (
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                    ) : (
                      <>
                        <Mail className="w-4 h-4" />
                        <span>{isRtl ? "إرسال رابط استعادة كلمة المرور 📩" : "Send Password Reset Link 📩"}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setIsForgotPassword(false);
                    }}
                    className="w-full py-2 text-center text-xs font-semibold text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
                  >
                    {isRtl ? "العودة لتسجيل الدخول ↩️" : "Return to Sign In ↩️"}
                  </button>
                </form>
              ) : (
                /* STANDARD EMAIL LOGIN FORM */
                <form onSubmit={handleEmailLoginSubmit} className="space-y-3.5">
                  <div className="bg-primary/5 border border-primary/20 p-3 rounded-2xl text-center space-y-1">
                    <h4 className="text-xs font-semibold text-on-surface">
                      {isRtl ? "تسجيل الدخول بالبريد وكلمة المرور" : "Sign In with Email & Password"}
                    </h4>
                  </div>

                  <div className="space-y-1 text-right">
                    <label htmlFor="login-email" className="text-xs font-medium text-on-surface-variant block">
                      {isRtl ? "البريد الإلكتروني:" : "Email Address:"}
                    </label>
                    <div className="relative">
                      <input
                        id="login-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        className="w-full h-10 pl-3.5 pr-9 bg-surface-container-low border-2 border-outline-variant focus:border-primary focus:ring-2 focus:ring-primary/20 rounded-xl text-xs font-medium text-on-surface focus:outline-none text-left transition-all"
                        placeholder="name@example.com"
                      />
                      <Mail className="absolute right-3 top-3 w-4 h-4 text-outline" />
                    </div>
                  </div>

                  <div className="space-y-1 text-right">
                    <div className="flex justify-between items-center">
                      <label htmlFor="login-password" className="text-xs font-medium text-on-surface-variant block">
                        {isRtl ? "كلمة المرور:" : "Password:"}
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setError('');
                          setIsForgotPassword(true);
                        }}
                        className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                      >
                        {isRtl ? "نسيت كلمة المرور؟" : "Forgot Password?"}
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        id="login-password"
                        type={showLoginPassword ? "text" : "password"}
                        required
                        autoComplete="current-password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        className="w-full h-10 pl-10 pr-9 bg-surface-container-low border-2 border-outline-variant focus:border-primary focus:ring-2 focus:ring-primary/20 rounded-xl text-xs font-medium text-on-surface focus:outline-none transition-all"
                        placeholder="••••••••"
                      />
                      <Lock className="absolute right-3 top-3 w-4 h-4 text-outline" />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword(!showLoginPassword)}
                        className="absolute left-3 top-2.5 text-outline hover:text-on-surface-variant p-0.5 rounded-md cursor-pointer transition-colors"
                        title={showLoginPassword ? (isRtl ? "إخفاء كلمة المرور" : "Hide password") : (isRtl ? "إظهار كلمة المرور" : "Show password")}
                      >
                        {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Remember Me Option */}
                  <div className="flex items-center justify-between text-xs pt-1">
                    <label className="flex items-center gap-2 text-on-surface-variant font-bold cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="w-4 h-4 rounded border-outline text-primary focus:ring-primary cursor-pointer"
                      />
                      <span>{isRtl ? "تذكر بيانات دخولي في هذا الجهاز" : "Remember me on this device"}</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full h-11 bg-primary hover:bg-primary-dark text-on-primary rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-2 shadow-lift cursor-pointer disabled:opacity-50 active:scale-[.98]"
                  >
                    {isLoading ? (
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                    ) : (
                      <>
                        <LogIn className="w-4 h-4" />
                        <span>{isRtl ? "تسجيل الدخول" : "Sign In"}</span>
                      </>
                    )}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* SCREEN 4: Phone Input View (real Firebase SMS) */}
          {method === 'phone_otp' && (
            <div className="space-y-4 animate-fade-in text-right">
              <div className="flex items-center gap-1.5 mb-2">
                <button 
                  type="button"
                  onClick={() => setMethod('select')}
                  className="p-1 hover:bg-surface-container rounded-lg text-outline"
                >
                  {isRtl ? <ArrowRight className="w-5 h-5" /> : <ArrowLeft className="w-5 h-5" />}
                </button>
                <span className="text-xs font-semibold text-outline">
                  {isRtl ? "العودة للخيارات" : "Back to methods"}
                </span>
              </div>

              <div className="p-4 rounded-2xl text-center space-y-2.5 border transition-all bg-primary/5 border-primary/20">
                <div className="w-12 h-12 rounded-full flex items-center justify-center mx-auto text-on-primary bg-primary">
                  <Phone className="w-5 h-5" />
                </div>
                <h4 className="text-xs font-semibold text-on-surface">
                  {isRtl ? "تأكيد الهوية برقم الهاتف المحمول" : "Phone Identity Verification"}
                </h4>
              </div>

              {/* Phone Input */}
              <form onSubmit={handleSendOtp} className="space-y-3">
                <div className="space-y-1 text-right">
                  <label className="text-xs font-medium text-on-surface-variant block">
                    {isRtl ? "رقم الهاتف المحمول المصري:" : "Egyptian Mobile Number:"}
                  </label>
                  <div className="relative">
                    <input
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value.replace(/[^0-9]/g, ''))}
                      maxLength={11}
                      className="w-full h-11 pl-16 pr-3.5 bg-surface-container-low border-2 border-outline-variant focus:border-primary rounded-xl text-sm font-medium text-on-surface focus:outline-none text-left tracking-wider"
                      placeholder="e.g., 01012345678"
                    />
                    <div className="absolute left-3 top-3 text-xs font-semibold text-outline select-none">
                      +20
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoading || phoneNumber.length < 11}
                  className="w-full h-11 bg-primary hover:bg-primary-dark text-on-primary rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-2 shadow-lift cursor-pointer disabled:opacity-50"
                >
                  {isLoading ? (
                    <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                  ) : (
                    <>
                      <Key className="w-4 h-4" />
                      <span>{isRtl ? "إرسال كود SMS" : "Send SMS Code"}</span>
                    </>
                  )}
                </button>
              </form>
            </div>
          )}

          {/* SCREEN: Server-verified MFA for email/password login */}
          {method === 'mfa_verify' && (
            <form onSubmit={handleMfaLoginSubmit} className="space-y-4 animate-fade-in text-right">
              <div className="text-center space-y-2">
                <div className="w-12 h-12 rounded-full flex items-center justify-center mx-auto text-on-primary bg-primary"><ShieldCheck className="w-6 h-6" /></div>
                <h4 className="text-sm font-semibold text-on-surface">{isRtl ? 'تأكيد المصادقة الثنائية' : 'Two-factor authentication'}</h4>
                <p className="text-xs text-on-surface-variant font-medium">
                  {mfaFactorType === 'phone'
                    ? (isRtl ? `تم إرسال رمز إلى ${mfaFactorLabel || 'هاتفك'}` : `A verification code was sent to ${mfaFactorLabel || 'your phone'}`)
                    : (isRtl ? 'أدخل رمز تطبيق المصادقة' : 'Enter the code from your authenticator app')}
                </p>
              </div>
              <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={mfaCode} onChange={(e) => setMfaCode(e.target.value.replace(/[^0-9]/g, ''))} className="w-full h-12 bg-surface-container-low border-2 border-outline-variant focus:border-primary rounded-xl text-center text-xl font-extrabold tracking-[0.4em]" placeholder="------" />
              <button type="submit" disabled={isLoading || !/^\d{6,8}$/.test(mfaCode)} className="w-full h-11 bg-primary hover:bg-primary-dark text-on-primary rounded-xl text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50">
                {isLoading ? <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <><CheckCircle className="w-4 h-4" /><span>{isRtl ? 'تأكيد وتسجيل الدخول' : 'Verify & Sign In'}</span></>}
              </button>
            </form>
          )}

          {/* SCREEN 5: OTP Verification Code View (real Firebase SMS code) */}
          {method === 'otp_verify' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4 animate-fade-in text-right">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <button 
                    type="button"
                    onClick={() => setMethod(otpFlow === 'link' ? 'signup_full' : 'phone_otp')}
                    className="p-1 hover:bg-surface-container rounded-lg text-outline"
                  >
                    {isRtl ? <ArrowRight className="w-5 h-5" /> : <ArrowLeft className="w-5 h-5" />}
                  </button>
                  <span className="text-xs font-semibold text-outline">
                    {isRtl ? "تعديل الرقم" : "Change number"}
                  </span>
                </div>
                <span className="text-3xs font-semibold px-2.5 py-1 rounded-full bg-primary-container text-on-primary-container">
                  {isRtl ? '📲 كود SMS' : '📲 SMS OTP'}
                </span>
              </div>

              <div className="text-center space-y-1 mb-2">
                <p className="text-xs text-on-surface-variant font-medium">
                  {isRtl 
                    ? `تم إرسال كود التحقق لرقم ${phoneNumber} عبر الرسائل النصية` 
                    : `Code sent to ${phoneNumber} via SMS`}
                </p>
                <p className="text-3xs text-outline font-medium">
                  {isRtl ? "أدخل الرمز المكون من 6 أرقام اللي وصلك في رسالة SMS" : "Enter the 6-digit code you received via SMS."}
                </p>
              </div>

              {/* OTP Code Input */}
              <div className="space-y-2 text-center">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-48 h-12 bg-surface-container-low border-2 border-outline-variant focus:border-primary rounded-xl text-center text-xl font-extrabold text-on-surface tracking-[0.4em] focus:outline-none shadow-inner"
                  placeholder="------"
                />
              </div>

              <button
                type="submit"
                disabled={isLoading || otpCode.length < 6}
                className="w-full h-11 bg-primary hover:bg-primary-dark text-on-primary rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-2 shadow-lift cursor-pointer disabled:opacity-50"
              >
                {isLoading ? (
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                ) : (
                  <>
                    <CheckCircle className="w-4 h-4" />
                    <span>{isRtl ? "تأكيد الكود" : "Verify Code"}</span>
                  </>
                )}
              </button>

              {/* Countdown timer & resend */}
              <div className="text-center text-xs font-semibold text-outline">
                {timer > 0 ? (
                  <span>
                    {isRtl 
                      ? `إعادة إرسال رمز التحقق خلال ${timer} ثانية` 
                      : `Resend code in ${timer}s`}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleResendOtp}
                    className="text-primary hover:underline font-bold"
                  >
                    {isRtl ? "إعادة إرسال كود التحقق الآن" : "Resend Security Code Now"}
                  </button>
                )}
              </div>

              {/* Only for the email-signup flow: the account already exists
                  and is fully authenticated — let the person continue even
                  if SMS delivery isn't available right now (e.g. billing not
                  enabled on the project yet). Phone just stays unverified. */}
              {otpFlow === 'link' && (
                <button
                  type="button"
                  onClick={handleSkipPhoneVerification}
                  className="w-full py-2 text-center text-xs font-semibold text-outline hover:text-on-surface transition-colors cursor-pointer"
                >
                  {isRtl ? "تخطي تأكيد الهاتف والمتابعة" : "Skip phone verification and continue"}
                </button>
              )}
            </form>
          )}

        </div>
      </div>
    </div>
  );
}
