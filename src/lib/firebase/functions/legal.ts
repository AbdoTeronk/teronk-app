// ============================================================
//  firebase/functions/legal.ts — Legal config callables
// ============================================================
//
//  Split from the monolithic firebase/functions.ts.
//  Contains: getLegalConfigRemote, seedLegalConfigRemote.
// ============================================================

import { httpsCallable } from 'firebase/functions';
import { getFunctionsInstance } from '../app';

type LegalConfig = {
  contactEmail: string; supportEmail: string;
  governingLaw: string; governingLawAr: string;
  jurisdiction: string; jurisdictionAr: string;
  registeredCompany: string; registeredCompanyAr: string;
  companyAddress: string; companyAddressAr: string;
  taxId: string; lastUpdated: string;
  privacyPolicyVersion: string; termsOfServiceVersion: string;
};

export const getLegalConfigRemote = async (): Promise<LegalConfig> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<Record<string, never>, LegalConfig>(functions, 'getLegalConfig');
  const res = await call({});
  return res.data;
};

export const seedLegalConfigRemote = async (params: {
  contactEmail?: string; supportEmail?: string;
  governingLaw?: string; governingLawAr?: string;
  jurisdiction?: string; jurisdictionAr?: string;
  registeredCompany?: string; registeredCompanyAr?: string;
  companyAddress?: string; companyAddressAr?: string;
  taxId?: string;
  privacyPolicyVersion?: string; termsOfServiceVersion?: string;
}): Promise<{ config: LegalConfig }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, { config: LegalConfig }>(functions, 'seedLegalConfig');
  const res = await call(params);
  return res.data;
};
