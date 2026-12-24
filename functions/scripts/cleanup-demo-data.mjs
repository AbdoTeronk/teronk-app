// R13 — remove demo-seed data from a LIVE project.
// Usage (from functions/):  node scripts/cleanup-demo-data.mjs --project teronkabdo-org          # dry run
//                           node scripts/cleanup-demo-data.mjs --project teronkabdo-org --apply  # delete
// Auth: `gcloud auth application-default login` (or GOOGLE_APPLICATION_CREDENTIALS).
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const args = process.argv.slice(2);
const project = args[args.indexOf('--project') + 1];
const apply = args.includes('--apply');
if (!project || project.startsWith('--')) { console.error('--project <id> required'); process.exit(1); }
initializeApp({ credential: applicationDefault(), projectId: project });
const db = getFirestore();
const ID = 'demo-seed';

const targets = [
  ['products', 'ownerId'], ['vendor_reviews', 'vendorId'], ['vendor_reviews', 'reviewerId'],
  ['vendor_verifications', 'uid'], ['notifications', 'uid'], ['promotion_requests', 'uid'],
  ['verified_transactions', 'productOwnerId'], ['verified_transactions', 'buyerId'],
];
let total = 0;
for (const [col, field] of targets) {
  const snap = await db.collection(col).where(field, '==', ID).get();
  for (const d of snap.docs) {
    // products: also remove subcollections (comments, reviews, answers)
    const subs = await d.ref.listCollections();
    console.log(`${apply ? 'DELETE' : 'would delete'} ${d.ref.path}${subs.length ? ` (+${subs.length} subcollections)` : ''}`);
    total++;
    if (apply) await db.recursiveDelete(d.ref);
  }
}
const u = await db.collection('users').doc(ID).get();
if (u.exists) { console.log(`${apply ? 'DELETE' : 'would delete'} users/${ID}`); total++; if (apply) await u.ref.delete(); }
console.log(`${apply ? 'Deleted' : 'Would delete'} ${total} document(s).`);
