#!/usr/bin/env node

// ============================================================
//  V50 P1-7 — Counter Validation Script
// ============================================================
//
//  Compares stored counter values against actual subcollection/document
//  counts to detect drift. Safe for production (read-only by default).
//
//  Usage:
//    node scripts/validate-counters.mjs                    # Dry run (read-only)
//    node scripts/validate-counters.mjs --fix              # Auto-fix mismatches
//    node scripts/validate-counters.mjs --collection=products  # Specific collection
//    node scripts/validate-counters.mjs --productId=abc123   # Single product
//    node scripts/validate-counters.mjs --verbose           # Detailed output
//    node scripts/validate-counters.mjs --json              # JSON output
//
//  Counters validated:
//    - products.views        → sum(view_shards/*.count)
//    - products.reviewsCount → count(reviews where hidden!=true)
//    - products.commentCount → count(comments where hidden!=true)
//    - products.likes        → length(likedBy) array
//    - users.vendorReviewsCount → count(vendor_reviews where reviewerId==uid)
//
//  Exit codes:
//    0 — All counters match (or --fix repaired everything)
//    1 — Mismatches detected (not fixed)
//    2 — Usage error or initialization failure
// ============================================================

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

// ─── CLI argument parsing ────────────────────────────────────────────────

const args = process.argv.slice(2);
const flags = {
  fix: args.includes('--fix'),
  verbose: args.includes('--verbose'),
  json: args.includes('--json'),
  collection: args.find(a => a.startsWith('--collection='))?.split('=')[1],
  productId: args.find(a => a.startsWith('--productId='))?.split('=')[1],
  help: args.includes('--help') || args.includes('-h'),
};

if (flags.help) {
  console.log(`
V50 Counter Validation Script

Usage:
  node scripts/validate-counters.mjs [options]

Options:
  --fix              Auto-fix counter mismatches (default: dry-run)
  --collection=name  Validate only this collection (products, users)
  --productId=id     Validate only this product
  --verbose          Show detailed per-document output
  --json             Output results as JSON
  --help, -h         Show this help message

Counters validated:
  products.views          → sum of view_shards subcollection
  products.reviewsCount   → count of non-hidden reviews
  products.commentCount   → count of non-hidden comments
  products.likes          → length of likedBy array
  users.vendorReviewsCount → count of vendor_reviews

Exit codes:
  0 — All counters match (or --fix repaired everything)
  1 — Mismatches detected (not fixed)
  2 — Usage error or initialization failure
`);
  process.exit(0);
}

// ─── Firebase Initialization ─────────────────────────────────────────────

let db;
try {
  initializeApp({ credential: applicationDefault() });
  db = getFirestore();
} catch (err) {
  console.error('Failed to initialize Firebase Admin SDK:', err.message);
  console.error('Make sure GOOGLE_APPLICATION_CREDENTIALS is set or use default credentials.');
  process.exit(2);
}

// ─── Validation Results ──────────────────────────────────────────────────

const results = {
  timestamp: new Date().toISOString(),
  mode: flags.fix ? 'fix' : 'dry-run',
  summary: { totalChecked: 0, mismatches: 0, fixed: 0, errors: 0 },
  details: [],
};

// ─── Helper Functions ─────────────────────────────────────────────────────

/**
 * Log output respecting --verbose and --json flags.
 */
function log(message, data = null) {
  if (flags.json) return;
  if (data && flags.verbose) {
    console.log(message, data);
  } else if (!data || flags.verbose) {
    console.log(message);
  }
}

/**
 * Record a validation result.
 */
function recordResult(collection, docId, field, stored, actual, fixed = false) {
  const mismatch = stored !== actual;
  if (mismatch) results.summary.mismatches++;
  if (fixed) results.summary.fixed++;
  results.summary.totalChecked++;

  const detail = {
    collection,
    document: docId,
    field,
    stored,
    actual,
    mismatch,
    fixed,
  };
  results.details.push(detail);

  if (mismatch) {
    const status = fixed ? '✅ FIXED' : (flags.fix ? '❌ WILL FIX' : '⚠️  MISMATCH');
    log(`  ${status} ${collection}/${docId}.${field}: stored=${stored}, actual=${actual}`);
  } else if (flags.verbose) {
    log(`  ✅ OK ${collection}/${docId}.${field}: ${stored}`);
  }
}

// ─── Product Counter Validators ───────────────────────────────────────────

/**
 * Validate views counter against view_shards subcollection sum.
 */
async function validateProductViews(productRef, productId) {
  try {
    const productSnap = await productRef.get();
    if (!productSnap.exists) return;

    const data = productSnap.data();
    const storedViews = typeof data?.views === 'number' ? data.views : 0;

    // Sum all view shards
    const shardsSnap = await productRef.collection('view_shards').get();
    const actualViews = shardsSnap.docs.reduce((sum, shard) => {
      return sum + (typeof shard.data()?.count === 'number' ? shard.data().count : 0);
    }, 0);

    // Fix if needed
    if (storedViews !== actualViews && flags.fix) {
      await productRef.update({
        views: actualViews,
        viewsUpdatedAt: FieldValue.serverTimestamp(),
      });
      recordResult('products', productId, 'views', storedViews, actualViews, true);
    } else {
      recordResult('products', productId, 'views', storedViews, actualViews);
    }
  } catch (err) {
    results.summary.errors++;
    results.summary.totalChecked++;
    log(`  ❌ ERROR validating views for ${productId}: ${err.message}`);
    results.details.push({
      collection: 'products',
      document: productId,
      field: 'views',
      error: err.message,
    });
  }
}

/**
 * Validate reviewsCount against actual reviews subcollection (non-hidden).
 */
async function validateProductReviewsCount(productRef, productId) {
  try {
    const productSnap = await productRef.get();
    if (!productSnap.exists) return;

    const data = productSnap.data();
    const storedCount = typeof data?.reviewsCount === 'number' ? data.reviewsCount : 0;

    // Count non-hidden reviews
    const reviewsSnap = await productRef.collection('reviews')
      .where('hidden', '==', false)
      .get();
    const actualCount = reviewsSnap.size;

    if (storedCount !== actualCount && flags.fix) {
      await productRef.update({ reviewsCount: actualCount });
      recordResult('products', productId, 'reviewsCount', storedCount, actualCount, true);
    } else {
      recordResult('products', productId, 'reviewsCount', storedCount, actualCount);
    }
  } catch (err) {
    results.summary.errors++;
    results.summary.totalChecked++;
    log(`  ❌ ERROR validating reviewsCount for ${productId}: ${err.message}`);
  }
}

/**
 * Validate commentCount against actual comments subcollection (non-hidden).
 */
async function validateProductCommentCount(productRef, productId) {
  try {
    const productSnap = await productRef.get();
    if (!productSnap.exists) return;

    const data = productSnap.data();
    const storedCount = typeof data?.commentCount === 'number' ? data.commentCount : 0;

    // Count non-hidden comments
    const commentsSnap = await productRef.collection('comments')
      .where('hidden', '==', false)
      .get();
    const actualCount = commentsSnap.size;

    if (storedCount !== actualCount && flags.fix) {
      await productRef.update({ commentCount: actualCount });
      recordResult('products', productId, 'commentCount', storedCount, actualCount, true);
    } else {
      recordResult('products', productId, 'commentCount', storedCount, actualCount);
    }
  } catch (err) {
    results.summary.errors++;
    results.summary.totalChecked++;
    log(`  ❌ ERROR validating commentCount for ${productId}: ${err.message}`);
  }
}

/**
 * Validate likes against likedBy array length.
 */
async function validateProductLikes(productRef, productId) {
  try {
    const productSnap = await productRef.get();
    if (!productSnap.exists) return;

    const data = productSnap.data();
    const storedLikes = typeof data?.likes === 'number' ? data.likes : 0;
    const likedBy = Array.isArray(data?.likedBy) ? data.likedBy : [];
    const actualLikes = likedBy.length;

    if (storedLikes !== actualLikes && flags.fix) {
      await productRef.update({ likes: actualLikes });
      recordResult('products', productId, 'likes', storedLikes, actualLikes, true);
    } else {
      recordResult('products', productId, 'likes', storedLikes, actualLikes);
    }
  } catch (err) {
    results.summary.errors++;
    results.summary.totalChecked++;
    log(`  ❌ ERROR validating likes for ${productId}: ${err.message}`);
  }
}

// ─── User Counter Validators ──────────────────────────────────────────────

/**
 * Validate vendorReviewsCount against actual vendor_reviews.
 */
async function validateUserVendorReviews(userRef, uid) {
  try {
    const userSnap = await userRef.get();
    if (!userSnap.exists) return;

    const data = userSnap.data();
    const storedCount = typeof data?.vendorReviewsCount === 'number' ? data.vendorReviewsCount : 0;

    // Count vendor reviews for this user
    const reviewsSnap = await db.collection('vendor_reviews')
      .where('reviewerId', '==', uid)
      .get();
    const actualCount = reviewsSnap.size;

    if (storedCount !== actualCount && flags.fix) {
      await userRef.update({ vendorReviewsCount: actualCount });
      recordResult('users', uid, 'vendorReviewsCount', storedCount, actualCount, true);
    } else {
      recordResult('users', uid, 'vendorReviewsCount', storedCount, actualCount);
    }
  } catch (err) {
    results.summary.errors++;
    results.summary.totalChecked++;
    log(`  ❌ ERROR validating vendorReviewsCount for ${uid}: ${err.message}`);
  }
}

// ─── Main Validation Logic ───────────────────────────────────────────────

async function validateProducts() {
  log('\n📊 Validating Product Counters...');
  
  let query = db.collection('products').orderBy('createdAt', 'desc').limit(400);
  
  if (flags.productId) {
    query = db.collection('products').doc(flags.productId);
    const ref = query;
    log(`\n  Validating single product: ${flags.productId}`);
    
    await Promise.all([
      validateProductViews(ref, flags.productId),
      validateProductReviewsCount(ref, flags.productId),
      validateProductCommentCount(ref, flags.productId),
      validateProductLikes(ref, flags.productId),
    ]);
    return;
  }

  const productsSnap = await query.get();
  log(`  Found ${productsSnap.size} products to validate`);

  // Process in batches to avoid overwhelming Firestore
  const batchSize = 20;
  for (let i = 0; i < productsSnap.docs.length; i += batchSize) {
    const batch = productsSnap.docs.slice(i, i + batchSize);
    await Promise.all(batch.map(doc => 
      Promise.all([
        validateProductViews(doc.ref, doc.id),
        validateProductReviewsCount(doc.ref, doc.id),
        validateProductCommentCount(doc.ref, doc.id),
        validateProductLikes(doc.ref, doc.id),
      ])
    ));
    
    if (flags.verbose && i % 100 === 0) {
      log(`  Progress: ${Math.min(i + batchSize, productsSnap.size)} / ${productsSnap.size}`);
    }
  }
}

async function validateUsers() {
  if (flags.collection && flags.collection !== 'users') return;
  
  log('\n👤 Validating User Counters...');

  const usersSnap = await db.collection('users')
    .where('vendorVerified', '==', true)
    .limit(200)
    .get();
  
  log(`  Found ${usersSnap.size} verified vendors to validate`);

  const batchSize = 20;
  for (let i = 0; i < usersSnap.docs.length; i += batchSize) {
    const batch = usersSnap.docs.slice(i, i + batchSize);
    await Promise.all(batch.map(doc => 
      validateUserVendorReviews(doc.ref, doc.id)
    ));
  }
}

// ─── Execution ────────────────────────────────────────────────────────────

async function main() {
  const startTime = Date.now();
  
  log(`\n${'═'.repeat(60)}`);
  log('V50 Counter Validation Script');
  log(`Mode: ${flags.fix ? '🔧 FIX (will write corrections)' : '👁️  DRY-RUN (read-only)'}`);
  log(`Time: ${new Date().toISOString()}`);
  log(`${'═'.repeat(60)}`);

  try {
    // Validate based on collection filter
    if (!flags.collection || flags.collection === 'products') {
      await validateProducts();
    }
    
    if (!flags.collection || flags.collection === 'users') {
      await validateUsers();
    }

    // Output summary
    const elapsed = Date.now() - startTime;
    
    if (flags.json) {
      console.log(JSON.stringify(results, null, 2));
    } else {
      log(`\n${'─'.repeat(60)}`);
      log('SUMMARY');
      log(`${'─'.repeat(60)}`);
      log(`  Total checked:  ${results.summary.totalChecked}`);
      log(`  Mismatches:     ${results.summary.mismatches}`);
      log(`  Fixed:          ${results.summary.fixed}`);
      log(`  Errors:         ${results.summary.errors}`);
      log(`  Elapsed:        ${elapsed}ms`);
      
      if (results.summary.mismatches > results.summary.fixed) {
        log(`\n⚠️  ${results.summary.mismatches - results.summary.fixed} unresolved mismatches remain.`);
        log('   Run with --fix to auto-correct, or investigate manually.');
      } else if (results.summary.mismatches > 0) {
        log('\n✅ All mismatches were resolved.');
      } else {
        log('\n✅ All counters are consistent.');
      }
    }

    // Exit code
    process.exit(
      results.summary.errors > 0 ? 2 :
      (results.summary.mismatches > results.summary.fixed) ? 1 : 0
    );

  } catch (err) {
    console.error('\n❌ Fatal error during validation:', err);
    if (flags.json) {
      console.log(JSON.stringify({ ...results, fatalError: err.message }));
    }
    process.exit(2);
  }
}

main();
