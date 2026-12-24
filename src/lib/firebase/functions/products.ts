// ============================================================
//  firebase/functions/products.ts — Product-related callables
// ============================================================
//
//  Split from the monolithic firebase/functions.ts.
//  Contains: createProductRemote, recordProductViewRemote,
//  searchProductsRemote, geoSearchProductsRemote,
//  reviewProductModerationRemote, getProductViewCountRemote.
// ============================================================

import { httpsCallable } from 'firebase/functions';
import { getFunctionsInstance } from '../app';

export const createProductRemote = async (product: Record<string, unknown>): Promise<{ id: string }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<Record<string, unknown>, { id: string }>(functions, 'createProduct');
  const res = await call(product);
  return res.data;
};

export const recordProductViewRemote = async (productId: string): Promise<{ recorded: boolean }> => {
  const functions = getFunctionsInstance();
  if (!functions) return { recorded: false };
  const call = httpsCallable<{ productId: string }, { recorded: boolean }>(functions, 'recordProductView');
  const res = await call({ productId });
  return res.data;
};

export const reviewProductModerationRemote = async (params: { productId: string; decision: 'approve' | 'reject'; reason?: string }): Promise<{ productId: string; moderationStatus: 'approved' | 'rejected' }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, { productId: string; moderationStatus: 'approved' | 'rejected' }>(functions, 'reviewProductModeration');
  const res = await call(params);
  return res.data;
};

export const getProductViewCountRemote = async (productId: string): Promise<{ productId: string; views: number; freshnessMs: number | null }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<{ productId: string }, { productId: string; views: number; freshnessMs: number | null }>(functions, 'getProductViewCount');
  const res = await call({ productId });
  return res.data;
};

export const searchProductsRemote = async (params: {
  q?: string;
  category?: string | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  country?: string | null;
  sort?: 'recent' | 'price_asc' | 'price_desc' | null;
  page?: number;
  pageSize?: number;
}): Promise<{
  items: Array<{ id: string } & Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
  source: 'algolia' | 'firestore';
}> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, {
    items: Array<{ id: string } & Record<string, unknown>>;
    total: number; page: number; pageSize: number;
    source: 'algolia' | 'firestore';
  }>(functions, 'searchProducts');
  const res = await call(params);
  return res.data;
};

export const geoSearchProductsRemote = async (params: {
  lat: number;
  lng: number;
  radiusKm: number;
  category?: string | null;
  page?: number;
  pageSize?: number;
}): Promise<{
  items: Array<{ id: string; distanceKm: number } & Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
}> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, {
    items: Array<{ id: string; distanceKm: number } & Record<string, unknown>>;
    total: number; page: number; pageSize: number;
  }>(functions, 'geoSearchProducts');
  const res = await call(params);
  return res.data;
};

// ─── Saved searches / price alerts ─────────────────────────────────────────
export const createSavedSearchRemote = async (params: {
  query?: string | null;
  category?: string | null;
  maxPrice?: number | null;
}): Promise<{ id: string }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<typeof params, { id: string }>(functions, 'createSavedSearch');
  const res = await call(params);
  return res.data;
};

export const deleteSavedSearchRemote = async (id: string): Promise<{ deleted: boolean }> => {
  const functions = getFunctionsInstance();
  if (!functions) throw new Error('تعذّر الاتصال بالسيرفر — تأكد من اتصالك بالإنترنت');
  const call = httpsCallable<{ id: string }, { deleted: boolean }>(functions, 'deleteSavedSearch');
  const res = await call({ id });
  return res.data;
};
