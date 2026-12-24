// ============================================================
//  firebase/functions/index.ts — Barrel re-export
// ============================================================
//
//  Re-exports every callable from the domain sub-modules
//  plus the auth wrappers from ../auth for convenience.
// ============================================================

// Products
export {
  createProductRemote,
  recordProductViewRemote,
  reviewProductModerationRemote,
  getProductViewCountRemote,
  searchProductsRemote,
  geoSearchProductsRemote,
  createSavedSearchRemote,
  deleteSavedSearchRemote,
} from './products';

// Comments / Q&A / Reviews
export {
  createCommentRemote,
  createAnswerRemote,
  createQuestionRemote,
  createProductReviewRemote,
  hideProductReviewRemote,
  hideCommentRemote,
  replyToCommentRemote,
  ownerDeleteCommentRemote,
  createVendorReviewRemote,
} from './comments';

// Admin / role management
export {
  updateUserRoleRemote,
  markMfaEnrolledRemote,
  createReportRemote,
  reviewReportRemote,
  submitVerificationRequestRemote,
  reviewVerificationRequestRemote,
  submitPromotionRequestRemote,
  reviewPromotionRequestRemote,
  createVerifiedTransactionRemote,
  revokeVerifiedTransactionRemote,
  refreshRiskScoreRemote,
  getSensitiveCloudinaryReadUrlRemote,
  uploadSensitiveCloudinaryAssetRemote,
} from './admin';

// Payments
export {
  createPaymobPaymentKeyRemote,
  refundPaymobPaymentRemote,
  createCloudinaryUploadSignatureRemote,
} from './payments';

// GDPR / consent
export {
  exportMyDataRemote,
  deleteMyAccountRemote,
  recordConsentRemote,
  getCurrentConsentVersionRemote,
  getLatestConsentRemote,
} from './gdpr';

// Push notifications
export {
  sendPushNotificationRemote,
  registerPushTokenRemote,
  unregisterPushTokenRemote,
  detectPushPlatform,
} from './notifications';

// Legal config
export {
  getLegalConfigRemote,
  seedLegalConfigRemote,
} from './legal';

// Auth wrappers (defined in auth.ts)
export {
  signUpWithEmailAndDetails,
  signInWithEmail,
  signInWithGoogleAccount,
  getGoogleRedirectResult,
  resetUserPassword,
  sendVerificationEmail,
  getPhoneRecaptchaVerifier,
  resetPhoneRecaptchaVerifier,
  sendPhoneVerificationCode,
  linkPhoneToCurrentUser,
  confirmPhoneVerificationCode,
} from '../auth';

// Type re-exports for backwards compat
export type { AppUserProfile } from '../firestore';
export type { ConfirmationResult } from 'firebase/auth';

export { emailAuthRemote, startMfaLoginRemote, finishMfaLoginRemote, type ServerEmailAuthParams, type ServerEmailAuthResult, type MfaFactor } from './email-auth';
