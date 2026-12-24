// ============================================================
//  firebase/functions/gdpr.ts — GDPR / consent callables
// ============================================================
//
//  Split from the monolithic firebase/functions.ts.
//  Contains: exportMyDataRemote, deleteMyAccountRemote,
//  recordConsentRemote, getCurrentConsentVersionRemote,
//  getLatestConsentRemote.
//  (legacyCaptchaVerificationRemote removed — called the now-deleted legacy CAPTCHA
//  legacyCaptchaVerification onCall; V70 replaced legacy CAPTCHA with reCAPTCHA Enterprise,
//  see ../../recaptcha-enterprise.ts, which calls assessRecaptchaEnterprise
//  directly rather than through this barrel.)
// ============================================================

import { httpsCallable } from 'firebase/functions';
import { getFunctionsInstance } from '../app';
import { collectExportPages, type ExportCursor, type ExportPageResponse } from '../../export-merge';

/**
 * Full data export (GDPR Art. 20). The server returns the export in pages;
 * this follows the cursor to the end and returns ONE merged document with
 * `complete: true` (see ../../export-merge.ts). A failure on any page
 * rejects — a partial file is never handed to the user as "complete".
 */
export const exportMyDataRemote = async (): Promise<Record<string, unknown>> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<{ cursor?: ExportCursor }, ExportPageResponse>(functions, 'exportMyData');
  return collectExportPages(async (cursor) => (await call(cursor ? { cursor } : {})).data);
};

export const deleteMyAccountRemote = async (params: { confirm: 'DELETE' }): Promise<{ success: boolean; anonymizedDocs: number; deletedAuthUser: boolean; alreadyDeleted?: boolean; hiddenProducts?: number }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<{ confirm: 'DELETE' }, { success: boolean; anonymizedDocs: number; deletedAuthUser: boolean; alreadyDeleted?: boolean; hiddenProducts?: number }>(functions, 'deleteMyAccount');
  const res = await call(params);
  return res.data;
};

export const recordConsentRemote = async (params: {
  policyType: 'privacy' | 'terms';
  version: string;
  action: 'accept' | 'reject';
}): Promise<{ recorded: true }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, { recorded: true }>(functions, 'recordConsent');
  const res = await call(params);
  return res.data;
};

export const getCurrentConsentVersionRemote = async (): Promise<{
  privacyVersion: string;
  termsVersion: string;
  lastUpdated: string;
}> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<Record<string, never>, {
    privacyVersion: string; termsVersion: string; lastUpdated: string;
  }>(functions, 'getCurrentConsentVersion');
  const res = await call({});
  return res.data;
};

export const getLatestConsentRemote = async (): Promise<{
  privacy: { version: string; action: 'accept' | 'reject'; timestamp: string } | null;
  terms: { version: string; action: 'accept' | 'reject'; timestamp: string } | null;
}> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<Record<string, never>, {
    privacy: { version: string; action: 'accept' | 'reject'; timestamp: string } | null;
    terms: { version: string; action: 'accept' | 'reject'; timestamp: string } | null;
  }>(functions, 'getLatestConsent');
  const res = await call({});
  return res.data;
};

