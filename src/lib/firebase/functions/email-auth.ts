import { httpsCallable } from 'firebase/functions';
import { getFunctionsInstance } from '../app';

export type EmailAuthMode = 'login' | 'signup';
export interface ServerEmailAuthParams { mode: EmailAuthMode; email: string; password: string; verificationId: string; name?: string; phone?: string; governorate?: string; }
export interface MfaFactor { enrollmentId: string; displayName: string; phoneNumber?: string; type: 'phone' | 'totp' | 'unknown'; }
export interface ServerEmailAuthResult { customToken?: string; uid?: string; mfaRequired: boolean; challengeId?: string; factors?: MfaFactor[]; }

export const emailAuthRemote = async (params: ServerEmailAuthParams): Promise<ServerEmailAuthResult> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<ServerEmailAuthParams, ServerEmailAuthResult>(functions, 'emailAuth');
  return (await call(params)).data;
};

export const startMfaLoginRemote = async (challengeId: string, factorId: string): Promise<{started: boolean; type: string; phoneNumber?: string}> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر');
  const call = httpsCallable(functions, 'startMfaLogin');
  return (await call({ challengeId, factorId })).data as {started: boolean; type: string; phoneNumber?: string};
};

export const finishMfaLoginRemote = async (challengeId: string, factorId: string, code: string): Promise<{customToken: string; uid: string}> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر');
  const call = httpsCallable(functions, 'finishMfaLogin');
  return (await call({ challengeId, factorId, code })).data as {customToken: string; uid: string};
};
