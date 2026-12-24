// ============================================================
//  firebase/functions/notifications.ts — Push / FCM callables
// ============================================================
//
//  Split from the monolithic firebase/functions.ts.
//  Contains: sendPushNotificationRemote, registerPushTokenRemote,
//  unregisterPushTokenRemote, plus the detectPushPlatform helper.
// ============================================================

import { httpsCallable } from 'firebase/functions';
import { getFunctionsInstance } from '../app';

export const sendPushNotificationRemote = async (params: {
  targetUid: string;
  title: string;
  body: string;
  type: 'message' | 'answer' | 'review' | 'report_update' | 'promotion';
  data?: Record<string, string>;
}): Promise<{ sent: boolean }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, { sent: boolean }>(functions, 'sendPushNotification');
  const res = await call(params);
  return res.data;
};

export function detectPushPlatform(): 'web' | 'android' | 'ios' {
  if (typeof navigator === 'undefined') return 'web';
  const ua = navigator.userAgent.toLowerCase();
  if (/android/.test(ua)) return 'android';
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  return 'web';
}

export const registerPushTokenRemote = async (params: {
  token: string;
  platform?: 'web' | 'android' | 'ios';
}): Promise<{ registered: true }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<{ token: string; platform: 'web' | 'android' | 'ios' }, { registered: true }>(functions, 'registerPushToken');
  const platform = params.platform || detectPushPlatform();
  const res = await call({ token: params.token, platform });
  return res.data;
};

export const unregisterPushTokenRemote = async (params: {
  token: string;
}): Promise<{ unregistered: true }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<{ token: string }, { unregistered: true }>(functions, 'unregisterPushToken');
  const res = await call(params);
  return res.data;
};
