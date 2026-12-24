// ============================================================
//  firebase/index.ts — Public entry point for the firebase/ module
// ============================================================
//
//  Barrel export — callers can do either:
//    import { getAuthInstance, createProductRemote } from '@/lib/firebase';
//  or the more granular:
//    import { getAuthInstance } from '@/lib/firebase/app';
//    import { createProductRemote } from '@/lib/firebase/functions';
//
//  Both resolve to the same singleton instances.
//
//  Split out from the old monolithic firebase.ts (v35 → v36).
// ============================================================

// ─── App singleton + sub-service getters ──────────────────────────────────
export {
  getFirebaseApp,
  getDb,
  getAuthInstance,
  getFunctionsInstance,
  getAnalyticsInstance,
  getPerfInstance,
  getFirebaseConfig,
} from './app';

// ─── App Check ────────────────────────────────────────────────────────────
export {
  initAppCheck,
  getAppCheckTokenSafe,
  getAppCheckInstance,
} from './app-check';

// ─── Firestore profile + helpers ──────────────────────────────────────────
export {
  saveUserProfile,
  getUserProfile,
  type AppUserProfile,
} from './firestore';

// ─── Auth (email / Google / phone) ────────────────────────────────────────
export {
  signUpWithEmailAndDetails,
  signInWithEmail,
  signInWithGoogleAccount,
  getGoogleRedirectResult,
  resetUserPassword,
  sendVerificationEmail,
  getPhoneRecaptchaVerifier,
  resetPhoneRecaptchaVerifier,
  isMfaChallenge,
  type MfaChallengeResult,
  sendPhoneVerificationCode,
  linkPhoneToCurrentUser,
  confirmPhoneVerificationCode,
  startEmailMfaLogin,
  completeEmailMfaLogin,
  type ConfirmationResult,
} from './auth';

// ─── Analytics + Performance ──────────────────────────────────────────────
export { logAnalyticsEvent, startPerfTrace } from './analytics';

// ─── Messaging (FCM push) ─────────────────────────────────────────────────
export { requestPushToken, onForegroundPush } from './messaging';

// ─── Cloud Functions (onCall wrappers) ────────────────────────────────────
export {
  createProductRemote,
  recordProductViewRemote,
  createCommentRemote,
  createAnswerRemote,
  createQuestionRemote,
  createReportRemote,
  reviewReportRemote,
  submitPromotionRequestRemote,
  reviewPromotionRequestRemote,
  createVerifiedTransactionRemote,
  revokeVerifiedTransactionRemote,
  createProductReviewRemote,
  hideProductReviewRemote,
  hideCommentRemote,
  replyToCommentRemote,
  ownerDeleteCommentRemote,
  submitVerificationRequestRemote,
  reviewVerificationRequestRemote,
  createVendorReviewRemote,
  createCloudinaryUploadSignatureRemote,
  updateUserRoleRemote,
  markMfaEnrolledRemote,
  exportMyDataRemote,
  deleteMyAccountRemote,
  getProductViewCountRemote,
  refreshRiskScoreRemote,
  getSensitiveCloudinaryReadUrlRemote,
  uploadSensitiveCloudinaryAssetRemote,
  reviewProductModerationRemote,
  searchProductsRemote,
  geoSearchProductsRemote,
  createSavedSearchRemote,
  deleteSavedSearchRemote,
  createPaymobPaymentKeyRemote,
  refundPaymobPaymentRemote,
  getLegalConfigRemote,
  seedLegalConfigRemote,
  sendPushNotificationRemote,
  registerPushTokenRemote,
  unregisterPushTokenRemote,
  recordConsentRemote,
  getCurrentConsentVersionRemote,
  getLatestConsentRemote,
  emailAuthRemote,
  startMfaLoginRemote,
  finishMfaLoginRemote,
} from './functions';
