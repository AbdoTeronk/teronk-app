import type { Product } from '../types';

export interface SellerSummary {
  ownerId: string;
  name: string;
  avatar?: string;
  verified?: boolean;
}

export interface TradeCostInput {
  unitPrice: number;
  quantity: number;
  distanceKm: number;
  ratePerKm: number;
}

export interface TradeCostResult {
  cropCost: number;
  transportCost: number;
  totalCost: number;
  deliveredUnitCost: number;
}

export function computeTradeCost(input: TradeCostInput): TradeCostResult | null {
  const { unitPrice, quantity, distanceKm, ratePerKm } = input;
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) return null;
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  const safeDistance = Number.isFinite(distanceKm) && distanceKm > 0 ? distanceKm : 0;
  const safeRate = Number.isFinite(ratePerKm) && ratePerKm > 0 ? ratePerKm : 0;

  const cropCost = Math.round(unitPrice * quantity * 100) / 100;
  const transportCost = Math.round(safeDistance * safeRate * 100) / 100;
  const totalCost = Math.round((cropCost + transportCost) * 100) / 100;
  const deliveredUnitCost = Math.round((totalCost / quantity) * 100) / 100;
  return { cropCost, transportCost, totalCost, deliveredUnitCost };
}

export function pickSimilarProducts(
  current: Product,
  allProducts: Product[],
  limit = 4,
): Product[] {
  if (!allProducts.length || limit <= 0) return [];
  const currentLoc = (current.location || '').trim().toLowerCase();

  const candidates = allProducts.filter((p) => {
    if (!p || p.id === current.id) return false;
    if ((p as { hidden?: boolean }).hidden || p.isSold) return false;
    if (p.moderationStatus && p.moderationStatus !== 'approved') return false;
    return p.category === current.category;
  });

  candidates.sort((a, b) => {
    const aSameLoc = currentLoc && (a.location || '').trim().toLowerCase() === currentLoc ? 1 : 0;
    const bSameLoc = currentLoc && (b.location || '').trim().toLowerCase() === currentLoc ? 1 : 0;
    if (aSameLoc !== bSameLoc) return bSameLoc - aSameLoc;
    const aSameSeller = a.ownerId === current.ownerId ? 0 : 1;
    const bSameSeller = b.ownerId === current.ownerId ? 0 : 1;
    if (aSameSeller !== bSameSeller) return bSameSeller - aSameSeller;
    return (b.views ?? 0) - (a.views ?? 0);
  });

  return candidates.slice(0, limit);
}

export function buildSellerStoreUrl(ownerId: string): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/?seller=${encodeURIComponent(ownerId)}`;
  }
  return `https://teronk.web.app/?seller=${encodeURIComponent(ownerId)}`;
}
