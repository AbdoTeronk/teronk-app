// ============================================================
//  firebase/functions/payments.ts — Payment callables
// ============================================================
//
//  Split from the monolithic firebase/functions.ts.
//  Contains: createPaymobPaymentKeyRemote, refundPaymobPaymentRemote,
//  createCloudinaryUploadSignatureRemote.
// ============================================================

import { httpsCallable } from 'firebase/functions';
import { getFunctionsInstance } from '../app';

// V38 SECURITY FIX: createPaymobPaymentKey now derives amount/productId/
// packageId from the server-priced promotion_requests doc (via
// requestId) instead of trusting client input for those — see
// functions/src/payments/paymob.ts for the full exploit this closes.
export const createPaymobPaymentKeyRemote = async (params: {
  requestId: string;
}): Promise<{
  paymentKey: string;
  iframeUrl: string;
  transactionId: string;
  providerOrderId: string;
}> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, {
    paymentKey: string; iframeUrl: string; transactionId: string; providerOrderId: string;
  }>(functions, 'createPaymobPaymentKey');
  const res = await call(params);
  return res.data;
};

export const refundPaymobPaymentRemote = async (params: {
  transactionId: string;
  amount?: number;
  reason?: string;
}): Promise<{ refunded: boolean; refundId: string | null; amount?: number }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, {
    refunded: boolean; refundId: string | null; amount?: number;
  }>(functions, 'refundPaymobPayment');
  const res = await call(params);
  return res.data;
};

export const createCloudinaryUploadSignatureRemote = async (params: {
  folder: string;
  resourceType: 'image' | 'video';
}): Promise<{
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  resourceType: 'image' | 'video';
  policy: Record<string, string>;
}> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, {
    cloudName: string; apiKey: string; timestamp: number; signature: string;
    folder: string; resourceType: 'image' | 'video'; policy: Record<string, string>;
  }>(functions, 'createCloudinaryUploadSignature');
  const res = await call(params);
  return res.data;
};
