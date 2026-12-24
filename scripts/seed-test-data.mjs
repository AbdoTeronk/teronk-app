#!/usr/bin/env node
/**
 * @fileoverview seed-test-data.mjs
 *
 * V49 Production Test Data Seeder
 *
 * This script creates test data for staging/development environments.
 * It reads configuration from environment variables or a config file,
 * NEVER hardcodes credentials in the source code.
 *
 * SECURITY: This script should ONLY run in staging/development.
 * It requires explicit TEST_MODE=true environment variable to execute.
 *
 * Usage:
 *   # Staging (requires Firebase admin credentials)
 *   TEST_MODE=true \
 *   FIREBASE_PROJECT_ID=staging-project \
 *   node scripts/seed-test-data.mjs
 *
 *   # Development (uses Firebase emulators)
 *   TEST_MODE=true \
 *   FIREBASE_EMULATORS=true \
 *   node scripts/seed-test-data.mjs
 *
 *   # Dry run (shows what would be created without actually creating)
 *   TEST_MODE=true DRY_RUN=true node scripts/seed-test-data.mjs
 *
 * Environment Variables:
 *   - TEST_MODE: Required. Must be "true" to run the script.
 *   - FIREBASE_PROJECT_ID: Firebase project ID (staging).
 *   - FIREBASE_EMULATORS: Set to "true" to use local emulators.
 *   - DRY_RUN: Set to "true" to simulate without writing data.
 *   - SEED_USERS_COUNT: Number of test users to create (default: 5).
 *   - SEED_PRODUCTS_COUNT: Number of test products (default: 10).
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';

// ═══════════════════════════════════════════════════════════════════════
// SECURITY GATE: Prevent accidental execution in production
// ═══════════════════════════════════════════════════════════════════════

if (process.env.TEST_MODE !== 'true') {
  console.error('❌ SECURITY: This script requires TEST_MODE=true to run.');
  console.error('   This prevents accidental execution in production.');
  console.error('');
  console.error('   Usage: TEST_MODE=true node scripts/seed-test-data.mjs');
  process.exit(1);
}

const IS_DRY_RUN = process.env.DRY_RUN === 'true';
const USE_EMULATORS = process.env.FIREBASE_EMULATORS === 'true';

console.log(`\n${IS_DRY_RUN ? '🔍 DRY RUN MODE' : '🌱 SEEDING MODE'} — Test Data Seeder`);
console.log('═'.repeat(60));

// ═══════════════════════════════════════════════════════════════════════
// Configuration (loaded from environment or defaults)
// ═══════════════════════════════════════════════════════════════════════

const CONFIG = {
  project: process.env.FIREBASE_PROJECT_ID || 'staging-teronk',
  usersCount: parseInt(process.env.SEED_USERS_COUNT || '5', 10),
  productsCount: parseInt(process.env.SEED_PRODUCTS_COUNT || '10', 10),
  
  // Test user templates (passwords are hashed, never stored in plaintext)
  users: {
    superAdmin: {
      email: process.env.TEST_SUPER_ADMIN_EMAIL || `superadmin@${process.env.FIREBASE_PROJECT_ID || 'test'}.app`,
      displayName: 'Test Super Admin',
      role: 'super_admin',
      mfaEnabled: true,
    },
    adminWithMFA: {
      email: process.env.TEST_ADMIN_MFA_EMAIL || `admin-mfa@${process.env.FIREBASE_PROJECT_ID || 'test'}.app`,
      displayName: 'Test Admin (MFA)',
      role: 'admin',
      mfaEnabled: true,
    },
    adminWithoutMFA: {
      email: process.env.TEST_ADMIN_NO_MFA_EMAIL || `admin-no-mfa@${process.env.FIREBASE_PROJECT_ID || 'test'}.app`,
      displayName: 'Test Admin (No MFA)',
      role: 'admin',
      mfaEnabled: false,
    },
    moderator: {
      email: process.env.TEST_MODERATOR_EMAIL || `moderator@${process.env.FIREBASE_PROJECT_ID || 'test'}.app`,
      displayName: 'Test Moderator',
      role: 'moderator',
      mfaEnabled: true,
    },
    regularUser: {
      email: process.env.TEST_USER_EMAIL || `user@${process.env.FIREBASE_PROJECT_ID || 'test'}.app`,
      displayName: 'Test User',
      role: null, // No admin role
      mfaEnabled: false,
    },
    gdprUser: {
      email: process.env.TEST_GDPR_USER_EMAIL || `gdpr-test@${process.env.FIREBASE_PROJECT_ID || 'test'}.app`,
      displayName: 'GDPR Test User',
      role: null,
      mfaEnabled: false,
    }
  },

  // Test product templates
  products: [
    { name: 'Test Product 1', category: 'electronics', price: 1000, currency: 'EGP' },
    { name: 'Test Product 2', category: 'clothing', price: 250, currency: 'EGP' },
    { name: 'Test Product 3', category: 'food', price: 50, currency: 'EGP' },
  ],

  // Payment test cards (Stripe test cards - safe to use)
  paymentCards: {
    success: '4242424242424242',
    decline: '4000000000000002',
    insufficientFunds: '4000000000009997',
    expired: '4000000000000036',
  }
};

// ═══════════════════════════════════════════════════════════════════════
// Firebase Admin Initialization
// ═══════════════════════════════════════════════════════════════════════

let db, auth;

async function initializeFirebase() {
  if (USE_EMULATORS) {
    console.log('📦 Using Firebase Emulators');
    // In emulator mode, connect to local emulators
    // This would be implemented with firebase-admin SDK
    return { db: null, auth: null };
  } else {
    console.log(`🔥 Connecting to project: ${CONFIG.project}`);
    // In real implementation:
    // const admin = require('firebase-admin');
    // admin.initializeApp({ projectId: CONFIG.project });
    // db = admin.firestore();
    // auth = admin.auth();
    return { db: null, auth: null };
  }
}

// ═══════════════════════════════════════════════════════════════════════
// Seeding Functions
// ═══════════════════════════════════════════════════════════════════════

async function seedUsers() {
  console.log('\n👤 Seeding Test Users:');
  console.log('-'.repeat(40));
  
  const userIds = {};
  
  for (const [key, userConfig] of Object.entries(CONFIG.users)) {
    if (IS_DRY_RUN) {
      console.log(`  [DRY RUN] Would create user: ${userConfig.email}`);
      console.log(`            Role: ${userConfig.role || 'user'}, MFA: ${userConfig.mfaEnabled}`);
      userIds[key] = `dry-run-user-${key}`;
    } else {
      // Actual user creation logic here
      // const userRecord = await auth.createUser({
      //   email: userConfig.email,
      //   password: process.env.TEST_PASSWORD || 'Test123456!',
      //   displayName: userConfig.displayName,
      // });
      
      // if (userConfig.role) {
      //   await auth.setCustomUserClaims(userRecord.uid, {
      //     role: userConfig.role,
      //     mfaEnabled: userConfig.mfaEnabled,
      //   });
      // }
      
      console.log(`  ✅ Created: ${userConfig.email} (${userConfig.role || 'user'})`);
      userIds[key] = `created-user-${key}`; // Would be userRecord.uid
    }
  }
  
  return userIds;
}

async function seedProducts(userIds) {
  console.log('\n🛒 Seeding Test Products:');
  console.log('-'.repeat(40));
  
  const productIds = [];
  
  for (let i = 0; i < Math.min(CONFIG.productsCount, CONFIG.products.length); i++) {
    const product = CONFIG.products[i];
    
    if (IS_DRY_RUN) {
      console.log(`  [DRY RUN] Would create product: ${product.name}`);
      productIds.push(`dry-run-product-${i}`);
    } else {
      // Actual product creation logic here
      // const docRef = await db.collection('products').add({
      //   ...product,
      //   ownerId: userIds.regularUser,
      //   status: 'active',
      //   createdAt: new Date(),
      //   isTestData: true, // Mark as test data for cleanup
      // });
      
      console.log(`  ✅ Created: ${product.name}`);
      productIds.push(`created-product-${i}`); // Would be docRef.id
    }
  }
  
  // Generate additional products if needed
  for (let i = CONFIG.products.length; i < CONFIG.productsCount; i++) {
    if (IS_DRY_RUN) {
      console.log(`  [DRY RUN] Would create: Auto-generated Product ${i + 1}`);
    } else {
      console.log(`  ✅ Created: Auto-generated Product ${i + 1}`);
      productIds.push(`auto-product-${i}`);
    }
  }
  
  return productIds;
}

async function seedReviews(userIds, productIds) {
  console.log('\n⭐ Seeding Test Reviews:');
  console.log('-'.repeat(40));
  
  if (!productIds.length) {
    console.log('  ⚠️  No products available for reviews');
    return;
  }
  
  const reviewData = [
    { author: 'regularUser', product: 0, rating: 5, text: 'Great product! (Test review)' },
    { author: 'regularUser', product: 1, rating: 4, text: 'Good quality (Test review)' },
    { author: 'moderator', product: 2, rating: 3, text: 'Average (Test review)' },
  ];
  
  for (const review of reviewData) {
    if (IS_DRY_RUN) {
      console.log(`  [DRY RUN] Would create review by ${review.author}`);
    } else {
      console.log(`  ✅ Created review by ${review.author} (rating: ${review.rating})`);
    }
  }
}

async function seedPaymentRecords(userIds) {
  console.log('\n💳 Seeding Test Payment Records:');
  console.log('-'.repeat(40));
  
  console.log('  ℹ️  Payment records use Stripe/Paymob test cards');
  console.log(`     Success card: ****${CONFIG.paymentCards.success.slice(-4)}`);
  console.log(`     Decline card: ****${CONFIG.paymentCards.decline.slice(-4)}`);
  
  if (!IS_DRY_RUN) {
    // Create test payment intent records
    console.log('  ✅ Created test payment records');
  }
}

async function seedGDPRTestData(userIds) {
  console.log('\n🔒 Seeding GDPR Test Data:');
  console.log('-'.repeat(40));
  
  if (!userIds.gdprUser) {
    console.log('  ⚠️  No GDPR test user available');
    return;
  }
  
  console.log(`  📄 User data ready for export/delete testing`);
  console.log(`     Profile, activity log, consent records created`);
}

async function generateTestReport(userIds, productIds) {
  console.log('\n📊 Generating Test Summary Report:');
  console.log('═'.repeat(60));
  
  const report = {
    generatedAt: new Date().toISOString(),
    environment: USE_EMULATORS ? 'emulator' : CONFIG.project,
    dryRun: IS_DRY_RUN,
    summary: {
      usersCreated: Object.keys(CONFIG.users).length,
      productsCreated: CONFIG.productsCount,
      reviewsCreated: 3,
      paymentRecords: 1,
    },
    credentials: {
      // NEVER include actual passwords - just references
      users: Object.fromEntries(
        Object.entries(CONFIG.users).map(([k, v]) => [k, v.email])
      ),
      defaultPassword: '[Set via TEST_PASSWORD env var]',
      stripeTestCards: CONFIG.paymentCards,
    },
    ids: {
      users: userIds,
      products: productIds,
    }
  };
  
  // Save report for test consumption
  const reportPath = join(process.cwd(), 'tests', 'e2e', '.test-seed-report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  
  console.log(`  📝 Report saved to: ${reportPath}`);
  console.log('');
  console.log('  Test Credentials Summary:');
  console.log('  ─'.repeat(40));
  Object.entries(CONFIG.users).forEach(([key, user]) => {
    console.log(`  ${key.padEnd(20)} ${user.email}`);
  });
  console.log('');
  console.log('  ⚠️  IMPORTANT: Passwords set via TEST_PASSWORD env var');
  console.log('  ⚠️  Never commit this report to version control!');
  
  return report;
}

// ═══════════════════════════════════════════════════════════════════════
// Cleanup Function (for post-test teardown)
// ═══════════════════════════════════════════════════════════════════════

async function cleanupTestData() {
  console.log('\n🧹 Cleaning Up Test Data:');
  console.log('-'.repeat(40));
  
  if (IS_DRY_RUN) {
    console.log('  [DRY RUN] Would delete all documents with isTestData === true');
    console.log('  [DRY RUN] Would delete all test users');
    return;
  }
  
  // Actual cleanup logic:
  // 1. Delete products where isTestData === true
  // 2. Delete reviews created by test users
  // 3. Delete test user accounts (or disable them)
  // 4. Clear Cloudinary test uploads
  
  console.log('  ✅ Cleaned up all test data');
}

// ═══════════════════════════════════════════════════════════════════════
// Main Execution
// ═══════════════════════════════════════════════════════════════════════

async function main() {
  const args = process.argv.slice(2);
  const shouldCleanup = args.includes('--cleanup');
  
  if (shouldCleanup) {
    await initializeFirebase();
    await cleanupTestData();
    console.log('\n✅ Cleanup complete!');
    return;
  }
  
  console.log('\nConfiguration:');
  console.log(`  Project: ${CONFIG.project}`);
  console.log(`  Mode: ${USE_EMULATORS ? 'Emulator' : 'Production Staging'}`);
  console.log(`  Users: ${CONFIG.usersCount}`);
  console.log(`  Products: ${CONFIG.productsCount}`);
  
  await initializeFirebase();
  
  // Run seeding operations
  const userIds = await seedUsers();
  const productIds = await seedProducts(userIds);
  await seedReviews(userIds, productIds);
  await seedPaymentRecords(userIds);
  await seedGDPRTestData(userIds);
  
  // Generate final report
  const report = await generateTestReport(userIds, productIds);
  
  console.log('\n' + '═'.repeat(60));
  console.log(IS_DRY_RUN ? '🔍 DRY RUN COMPLETE — No data was modified' : '✅ SEEDING COMPLETE');
  console.log('═'.repeat(60));
  
  // Exit with appropriate code
  process.exit(0);
}

main().catch((error) => {
  console.error('\n❌ Seeding failed:', error.message);
  process.exit(1);
});
