// ============================================================
//  Contract test — composite indexes required by the app's queries
// ============================================================
//
//  A real dev console session showed two production queries failing with
//  `FirebaseError: The query requires an index` because the project had not
//  been deployed with firestore.indexes.json. This test pins the repo side
//  of that contract: the two query shapes below MUST stay declared, so a
//  future edit cannot silently drop them (and `firebase deploy --only
//  firestore:indexes` always has something to deploy).
//
//    1. data-service.getProducts()
//         where(moderationStatus ==) + where(hidden ==) + orderBy(createdAt desc)
//    2. vendor-service.getVendorRatingSummary()
//         where(vendorId ==) + where(hidden ==) + average(rating)
//
//  Run: `npx vitest run tests/unit/firestore-indexes-contract.test.ts`
// ============================================================

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

interface IndexField { fieldPath: string; order?: 'ASCENDING' | 'DESCENDING' }
interface CompositeIndex { collectionGroup: string; queryScope: string; fields: IndexField[] }

const indexes: CompositeIndex[] = (
  JSON.parse(readFileSync(resolve(__dirname, '../../firestore.indexes.json'), 'utf8')) as { indexes: CompositeIndex[] }
).indexes;

/** Equality fields may appear in any order; the trailing (ordered/aggregated) field must match exactly. */
function hasIndex(collection: string, equality: string[], tail: IndexField): boolean {
  return indexes.some((ix) => {
    if (ix.collectionGroup !== collection || ix.queryScope !== 'COLLECTION') return false;
    if (ix.fields.length !== equality.length + 1) return false;
    const head = ix.fields.slice(0, -1).map((f) => f.fieldPath).sort();
    const last = ix.fields[ix.fields.length - 1];
    return (
      JSON.stringify(head) === JSON.stringify([...equality].sort()) &&
      last.fieldPath === tail.fieldPath &&
      (last.order ?? 'ASCENDING') === (tail.order ?? 'ASCENDING')
    );
  });
}

describe('firestore.indexes.json — required composite indexes', () => {
  test('products feed: moderationStatus + hidden + createdAt DESC', () => {
    expect(hasIndex('products', ['moderationStatus', 'hidden'], { fieldPath: 'createdAt', order: 'DESCENDING' })).toBe(true);
  });

  test('vendor rating aggregate: vendorId + hidden + rating', () => {
    expect(hasIndex('vendor_reviews', ['vendorId', 'hidden'], { fieldPath: 'rating', order: 'ASCENDING' })).toBe(true);
  });

  test('no index is declared twice with identical fields (deploy would reject it)', () => {
    const keys = indexes.map((ix) => `${ix.collectionGroup}|${ix.queryScope}|${ix.fields.map((f) => `${f.fieldPath}:${f.order ?? 'ASC'}`).join(',')}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
