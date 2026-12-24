// ============================================================
//  firebase/functions/admin.ts — Admin / role management callables
// ============================================================
//
//  Split from the monolithic firebase/functions.ts.
//  Contains: updateUserRoleRemote, markMfaEnrolledRemote,
//  createReportRemote, reviewReportRemote,
//  submitVerificationRequestRemote, reviewVerificationRequestRemote,
//  submitPromotionRequestRemote, reviewPromotionRequestRemote,
//  createVerifiedTransactionRemote, revokeVerifiedTransactionRemote,
//  refreshRiskScoreRemote.
// ============================================================

import { httpsCallable } from 'firebase/functions';
import { getFunctionsInstance } from '../app';

export const updateUserRoleRemote = async (params: { targetUid: string; role: 'super_admin' | 'admin' | 'moderator' | null }): Promise<{ targetUid: string; role: 'super_admin' | 'admin' | 'moderator' | null }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, { targetUid: string; role: 'super_admin' | 'admin' | 'moderator' | null }>(functions, 'updateUserRole');
  const res = await call(params);
  return res.data;
};

export const markMfaEnrolledRemote = async (): Promise<{ enrolled: boolean; factors: number }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<Record<string, never>, { enrolled: boolean; factors: number }>(functions, 'markMfaEnrolled');
  const res = await call({});
  return res.data;
};

export const createReportRemote = async (params: {
  productId: string;
  reason: string;
  details?: string;
}): Promise<{ id: string }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, { id: string }>(functions, 'createReport');
  const res = await call(params);
  return res.data;
};

export const reviewReportRemote = async (params: { reportId: string; status: 'reviewed' | 'dismissed' }): Promise<{ status: string }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر');
  const call = httpsCallable<typeof params, { status: string }>(functions, 'reviewReport');
  const res = await call(params);
  return res.data;
};

export const submitVerificationRequestRemote = async (params: {
  idImageUrl: string;
  selfieUrl?: string;
}): Promise<{ id: string }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, { id: string }>(functions, 'submitVerificationRequest');
  const res = await call(params);
  return res.data;
};

export const reviewVerificationRequestRemote = async (params: { userId: string; decision: 'approved' | 'rejected'; rejectionReason?: string }): Promise<{ status: string }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر');
  const call = httpsCallable<typeof params, { status: string }>(functions, 'reviewVerificationRequest');
  const res = await call(params);
  return res.data;
};

export const submitPromotionRequestRemote = async (params: {
  productId: string;
  packageId: string;
  paymentMethod: 'vodafone' | 'instapay' | 'bank' | 'card' | 'paymob';
  transactionId?: string;
  senderInfo?: string;
  paymentProofUrl?: string;
}): Promise<{ id: string; clientSecret?: string; paymentIntentId?: string }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, { id: string; clientSecret?: string; paymentIntentId?: string }>(functions, 'submitPromotionRequest');
  const res = await call(params);
  return res.data;
};

export const reviewPromotionRequestRemote = async (
  requestId: string,
  decision: 'approved' | 'rejected',
  rejectionReason?: string,
): Promise<void> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable(functions, 'reviewPromotionRequest');
  await call({ requestId, decision, rejectionReason });
};

export const createVerifiedTransactionRemote = async (productId: string): Promise<{ id: string; created: boolean }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<{ productId: string }, { id: string; created: boolean }>(functions, 'createVerifiedTransaction');
  const res = await call({ productId });
  return res.data;
};

export const revokeVerifiedTransactionRemote = async (transactionId: string, reason?: string): Promise<{ revoked: boolean }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<{ transactionId: string; reason?: string }, { revoked: boolean }>(functions, 'revokeVerifiedTransaction');
  const res = await call({ transactionId, reason });
  return res.data;
};

export const refreshRiskScoreRemote = async (params: { targetUid?: string }): Promise<{ refreshed: number; targetUid?: string; riskScore?: number; riskLevel?: 'low' | 'medium' | 'high'; totalScanned?: number }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<{ targetUid?: string }, { refreshed: number; targetUid?: string; riskScore?: number; riskLevel?: 'low' | 'medium' | 'high'; totalScanned?: number }>(functions, 'refreshRiskScore');
  const res = await call(params);
  return res.data;
};


/** Fetch a 120-second, server-authorized Cloudinary URL for an admin review. */
export const getSensitiveCloudinaryReadUrlRemote = async (params: {
  kind: 'verification' | 'promotion';
  documentId: string;
  field: 'idImageUrl' | 'idBackUrl' | 'selfieUrl' | 'paymentProofUrl';
}): Promise<{ url: string; expiresAt: number; expiresInSeconds: number; format: string }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('خدمة عرض المستندات الخاصة غير متاحة — يلزم نشر Cloud Functions');
  const call = httpsCallable<typeof params, { url: string; expiresAt: number; expiresInSeconds: number; format: string }>(functions, 'getSensitiveCloudinaryReadUrl');
  const res = await call(params);
  return res.data;
};


export const uploadSensitiveCloudinaryAssetRemote = async (params: {
  kind: 'verification' | 'promotion';
  fileBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}): Promise<{ url: string; format: string; assetId: string }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('خدمة الرفع الخاص غير متاحة — يلزم نشر Cloud Functions');
  const call = httpsCallable<typeof params, { url: string; format: string; assetId: string }>(functions, 'uploadSensitiveCloudinaryAsset');
  const res = await call(params);
  return res.data;
};
