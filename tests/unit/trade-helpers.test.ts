import { describe, it, expect } from 'vitest';
import { computeTradeCost, pickSimilarProducts } from '../../src/lib/trade-helpers';
import type { Product } from '../../src/types';

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: 'p1',
    ownerId: 'seller-1',
    title: 'طماطم',
    titleEn: 'Tomato',
    description: '',
    descriptionEn: '',
    category: 'vegetables',
    price: 10,
    unit: 'كجم',
    unitEn: 'kg',
    currency: 'EGP',
    quantity: 100,
    location: 'المنيا',
    locationEn: 'Minya',
    farmerName: 'أحمد',
    image: '',
    images: [],
    rating: 4.5,
    reviewsCount: 3,
    isSold: false,
    isFeatured: false,
    isPromoted: false,
    ...overrides,
  } as Product;
}

describe('computeTradeCost', () => {
  it('calculates crop, transport, total, and delivered unit cost accurately', () => {
    const res = computeTradeCost({
      unitPrice: 12,
      quantity: 100,
      distanceKm: 50,
      ratePerKm: 10,
    });
    expect(res).toEqual({
      cropCost: 1200,
      transportCost: 500,
      totalCost: 1700,
      deliveredUnitCost: 17,
    });
  });

  it('returns null for non-positive price or quantity', () => {
    expect(computeTradeCost({ unitPrice: 0, quantity: 10, distanceKm: 20, ratePerKm: 5 })).toBeNull();
    expect(computeTradeCost({ unitPrice: 10, quantity: 0, distanceKm: 20, ratePerKm: 5 })).toBeNull();
  });
});

describe('pickSimilarProducts', () => {
  it('excludes current, sold, hidden, and different categories, prioritizing same location', () => {
    const current = makeProduct({ id: 'cur', category: 'vegetables', location: 'المنيا', ownerId: 's1' });
    const all = [
      current,
      makeProduct({ id: 'sold', category: 'vegetables', location: 'المنيا', isSold: true }),
      makeProduct({ id: 'hidden', category: 'vegetables', location: 'المنيا', hidden: true }),
      makeProduct({ id: 'diff-cat', category: 'fruits', location: 'المنيا' }),
      makeProduct({ id: 'other-loc', category: 'vegetables', location: 'البحيرة', ownerId: 's2', views: 99 }),
      makeProduct({ id: 'same-loc', category: 'vegetables', location: 'المنيا', ownerId: 's2', views: 10 }),
    ];
    const picked = pickSimilarProducts(current, all, 4);
    expect(picked.map((p) => p.id)).toEqual(['same-loc', 'other-loc']);
  });
});
