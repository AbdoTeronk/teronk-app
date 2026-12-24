// ============================================================
//  backfill-product-visibility.mjs — one-time legacy-doc backfill
// ============================================================
//  V70.2 R9 QUERY CONTRACT (see firestore.rules /products read):
//
//  The public products feed query now carries the equality
//  constraints `moderationStatus == 'approved'` and `hidden == false`
//  (required for the query to be rules-provable — rules are not
//  filters). Firestore equality filters NEVER match documents missing
//  the field, so any pre-R9 product document that lacks `hidden` or
//  `moderationStatus` is INVISIBLE to the feed until it is backfilled.
//
//  This script writes the safe defaults onto every legacy product doc:
//      moderationStatus: 'approved'   (the value the read rule defaulted
//                                      missing fields to)
//      hidden: false                  (visible, matching the same default)
//
//  Docs that already carry either field are left EXACTLY as they are
//  (a pending/rejected/hidden product is never force-published).
//
//  Run ONCE per environment before/after deploying the R9 rules,
//  with a service account that has Firestore write access:
//
//    cd functions
//    GOOGLE_APPLICATION_CREDENTIALS=/path/service-account.json \
//      node scripts/backfill-product-visibility.mjs            # apply
//    GOOGLE_APPLICATION_CREDENTIALS=/path/service-account.json \
//      node scripts/backfill-product-visibility.mjs --dry-run  # count only
//
//  Pre-launch this touches only dev-era data; the script is idempotent
//  and safe to re-run.
// ============================================================

import * as admin from 'firebase-admin';

const DRY_RUN = process.argv.includes('--dry-run');

const app = admin.initializeApp();
const db = app.firestore();

const backfilled = { moderationStatus: 0, hidden: 0 };
let scanned = 0;
let batchCount = 0;

async function commitBatch(batch, ops) {
  if (ops.length === 0) return;
  batchCount += 1;
  if (DRY_RUN) {
    for (const { ref, data } of ops) {
      for (const k of Object.keys(data)) backfilled[k] += 1;
      console.log(`[dry-run] would update ${ref.path}: ${JSON.stringify(data)}`);
    }
    return;
  }
  await batch.commit();
  for (const { data } of ops) {
    for (const k of Object.keys(data)) backfilled[k] += 1;
  }
}

let cursor = null;
for (;;) {
  let q = db.collection('products').orderBy('__name__').limit(500);
  if (cursor) q = q.startAfter(cursor);
  const snap = await q.get();
  if (snap.empty) break;

  const ops = [];
  const batch = db.batch();
  for (const doc of snap.docs) {
    scanned += 1;
    const data = doc.data() ?? {};
    const patch = {};
    if (!('moderationStatus' in data)) patch.moderationStatus = 'approved';
    if (!('hidden' in data)) patch.hidden = false;
    if (Object.keys(patch).length > 0) {
      ops.push({ ref: doc.ref, data: patch });
      batch.update(doc.ref, patch);
    }
  }
  await commitBatch(batch, ops);
  cursor = snap.docs[snap.docs.length - 1];
  if (snap.size < 500) break;
}

console.log(`\nScanned ${scanned} product docs in ${batchCount} batch(es).`);
console.log(`Backfill summary${DRY_RUN ? ' (DRY RUN — nothing written)' : ''}:`);
console.log(`  moderationStatus='approved' on ${backfilled.moderationStatus} doc(s)`);
console.log(`  hidden=false on ${backfilled.hidden} doc(s)`);
process.exit(0);
