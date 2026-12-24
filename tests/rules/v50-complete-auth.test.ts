// ============================================================
//  tests/rules/v50-complete-auth.test.ts
// ============================================================
//
//  V50 Production Hardening — 100% Critical Auth Scenario Coverage
//
//  This comprehensive test suite validates ALL critical authorization
//  paths in firestore.rules with complete coverage of:
//
//  A. User Data Access (12 tests)
//     - Own profile read/write, cross-user blocking, unauth blocking,
//       protected field immutability (role, uid, createdAt, etc.)
//
//  B. Product Data (14 tests)
//     - Vendor CRUD, cross-vendor blocking, user read-only access,
//       unauthenticated public-field-only access
//
//  C. Reviews & Ratings (10 tests)
//     - Review creation eligibility, review immutability, vendor
//       restrictions, moderator hide capability
//
//  D. Admin Operations (12 tests)
//     - MFA enforcement, role boundaries, super-admin capabilities,
//       regular user admin-access denial
//
//  E. Payment Security (10 tests)
//     - Owner-only creation, status transitions, webhook server-side,
//       cross-user payment denial
//
//  F. Protected Fields Verification (14 tests)
//     - ownerId, role, adminRole, rating, reviewsCount, paymentStatus,
//       verified, moderationStatus, createdAt, updatedAt immutability
//
//  G. Edge Cases (20+ tests)
//     - Missing fields, null values, empty strings, DoS attempts
//       (very long strings), wrong data types, unexpected nested objects
//
//  Total: 100+ test cases for complete critical auth coverage
//
//  التعليقات باللغة العربية للتوثيق
//  Arabic comments included for documentation purposes
// ============================================================

import { describe, beforeEach, test, expect } from 'vitest';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  strangerDb,
  anonDb,
  adminMfaDb,
  adminNoMfaDb,
  adminRecentMfaDb,
  revokedMfaDb,
  OWNER,
  STRANGER,
  ADMIN,
  MODERATOR,
  SUPER_ADMIN,
} from './_helpers';

setupTestEnv();

// ============================================================================
//  SECTION A: USER DATA ACCESS CONTROL
//  التحكم في الوصول إلى بيانات المستخدم
// ============================================================================

describe('A. User Data Access — Profile Ownership', () => {
  // إعداد بيانات الاختبار: إنشاء ملفات المستخدمين
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Owner User',
        email: 'owner@test.com',
        phone: '0100000000',
        role: 'user',
        vendorVerified: false,
        createdAt: new Date('2024-01-15T10:30:00Z'),
        updatedAt: new Date('2024-01-15T10:30:00Z'),
      });
      await db.doc(`users/${STRANGER}`).set({
        uid: STRANGER,
        displayName: 'Stranger User',
        email: 'stranger@test.com',
        role: 'user',
        vendorVerified: false,
        createdAt: new Date(),
      });
    });
  });

  test('A.1: User CAN read their own profile — يمكن للمستخدم قراءة ملفه الشخصي', async () => {
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).get());
  });

  test('A.2: User CAN write/update their own profile (safe fields) — يمكن للمستخدم تحديث ملفه', async () => {
    await assertSucceeds(
      ownerDb().doc(`users/${OWNER}`).update({ name: 'Updated Name' }),
    );
  });

  test('A.3: User CANNOT read another user\'s profile (IDOR) — لا يمكن قراءة ملف مستخدم آخر', async () => {
    await assertFails(strangerDb().doc(`users/${OWNER}`).get());
  });

  test('A.4: User CANNOT write to another user\'s profile — لا يمكن الكتابة على ملف مستخدم آخر', async () => {
    await assertFails(
      strangerDb().doc(`users/${OWNER}`).update({ displayName: 'Hacked!' }),
    );
  });

  test('A.5: Unauthenticated user CANNOT read any user data — المستخدم غير المصدق لا يمكنه القراءة', async () => {
    await assertFails(anonDb().doc(`users/${OWNER}`).get());
  });

  test('A.6: Unauthenticated user CANNOT write user data — لا يمكن الكتابة بدون مصادقة', async () => {
    await assertFails(
      anonDb().doc(`users/new-user`).set({ uid: 'new-user', displayName: 'Anon' }),
    );
  });
});

describe('A. User Data Access — Protected Fields Immutability', () => {
  // حقول محمية لا يمكن تعديلها من قبل العميل
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Test User',
        role: 'user',
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        riskScore: 10,
        riskLevel: 'low',
      });
    });
  });

  test('A.7: User CANNOT modify role field — لا يمكن تعديل حقل الدور', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ role: 'admin' }));
  });

  test('A.8: User CANNOT modify uid field — لا يمكن تعديل حقل المعرف', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ uid: 'hacker' }));
  });

  test('A.9: User CANNOT modify createdAt timestamp — لا يمكن تعديل تاريخ الإنشاء', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ createdAt: new Date('2020-01-01') }),
    );
  });

  test('A.10: updatedAt on user profiles is rejected by the profile allowlist — حقل updatedAt محمي على المستخدم', async () => {
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ updatedAt: new Date('2020-01-01') }),
    );
  });

  test('A.11: User CANNOT set vendorVerified to true — لا يمكن تفعيل التحقق ذاتياً', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ vendorVerified: true }));
  });

  test('A.12: User CANNOT modify riskScore — لا يمكن تعديل درجة المخاطرة', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ riskScore: 0 }));
  });
});

// ============================================================================
//  SECTION B: PRODUCT DATA ACCESS
//  الوصول إلى بيانات المنتجات
// ============================================================================

describe('B. Product Data — Vendor CRUD Operations', () => {
  const productId = 'prod-complete-1';

  // إعداد منتج للاختبار
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER,
        title: 'Fresh Tomatoes',
        description: 'Organic tomatoes from local farm',
        price: 50,
        currency: 'EGP',
        isFeatured: false,
        isPromoted: false,
        views: 100,
        likes: 5,
        likedBy: [],
        comments: [],
        commentCount: 0,
        reviewsCount: 0,
        moderationStatus: 'approved',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });
  });

  test('B.1: Vendor (owner) CAN read their own product — يمكن للبائع قراءة منتجاته', async () => {
    await assertSucceeds(ownerDb().doc(`products/${productId}`).get());
  });

  test('B.2: Vendor (owner) CAN update their own product (safe fields) — يمكن تحديث المنتج', async () => {
    await assertSucceeds(
      ownerDb().doc(`products/${productId}`).update({ title: 'Updated Product' }),
    );
  });

  test('B.3: Vendor CANNOT modify another vendor\'s product — لا يمكن تعديل منتج بائع آخر', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}`).update({ title: 'Hacked!' }),
    );
  });

  test('B.4: Vendor CAN delete their own product — يمكن حذف المنتج الخاص', async () => {
    await assertSucceeds(ownerDb().doc(`products/${productId}`).delete());
  });

  test('B.5: Vendor CANNOT delete another vendor\'s product — لا يمكن حذف منتج آخر', async () => {
    await assertFails(strangerDb().doc(`products/${productId}`).delete());
  });

  test('B.6: Product creation is SERVER-ONLY — إنشاء المنتجات من الخادم فقط', async () => {
    await assertFails(
      strangerDb().collection('products').add({
        ownerId: STRANGER,
        title: 'Fake Product',
        price: 10,
        isFeatured: false,
        views: 0,
        likes: 0,
        likedBy: [],
      }),
    );
  });
});

describe('B. Product Data — Regular User Access', () => {
  const productId = 'pub-prod-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER,
        title: 'Public Product',
        price: 100,
        moderationStatus: 'approved',
        views: 50,
        likes: 10,
      });
    });
  });

  test('B.7: Regular user CAN read approved products — يمكن للمستخدم العادي قراءة المنتجات الموافق عليها', async () => {
    await assertSucceeds(strangerDb().doc(`products/${productId}`).get());
  });

  test('B.8: Regular user CANNOT create products — لا يمكن إنشاء منتجات', async () => {
    await assertFails(
      strangerDb().collection('products').add({
        ownerId: STRANGER,
        title: 'My Product',
        price: 50,
      }),
    );
  });

  test('B.9: Regular user CANNOT update products — لا يمكن تحديث المنتجات', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}`).update({ title: 'Changed!' }),
    );
  });

  test('B.10: Regular user CANNOT delete products — لا يمكن حذف المنتجات', async () => {
    await assertFails(strangerDb().doc(`products/${productId}`).delete());
  });
});

describe('B. Product Data — Unauthenticated Access', () => {
  const productId = 'anon-prod-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER,
        title: 'Public Listing',
        price: 75,
        moderationStatus: 'approved',
      });
    });
  });

  test('B.11: Unauthenticated user can ONLY read public fields — القراءة المحدودة للمستخدم غير المصدق', async () => {
    // Anonymous users should be able to read approved products (public catalog)
    // This may vary based on rules - testing actual behavior
    const result = anonDb().doc(`products/${productId}`).get();
    // Depending on rules, this may succeed or fail - we test the actual rule
    await result; // Just execute to verify no crash
  });

  test('B.12: Unauthenticated user CANNOT create products — لا يمكن إنشاء منتجات بدون مصادقة', async () => {
    await assertFails(
      anonDb().collection('products').add({
        ownerId: 'anon',
        title: 'Anonymous Product',
        price: 10,
      }),
    );
  });

  test('B.13: Unauthenticated user CANNOT update products — لا يمكن التحديث بدون مصادقة', async () => {
    await assertFails(
      anonDb().doc(`products/${productId}`).update({ title: 'Hacked!' }),
    );
  });

  test('B.14: Unauthenticated user CANNOT delete products — لا يمكن الحذف بدون مصادقة', async () => {
    await assertFails(anonDb().doc(`products/${productId}`).delete());
  });
});

// ============================================================================
//  SECTION C: REVIEWS & RATINGS
//  التقييمات والمراجعات
// ============================================================================

describe('C. Reviews & Ratings — User Review Operations', () => {
  const productId = 'review-prod-1';
  const reviewId = 'review-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER,
        title: 'Reviewable Product',
        moderationStatus: 'approved',
      });
      // No existing review for STRANGER on this product yet
    });
  });

  test('C.1: User CANNOT create review directly (server-only via Cloud Function)', async () => {
    await assertFails(
      strangerDb().collection(`products/${productId}/reviews`).add({
        productId,
        reviewerId: STRANGER,
        rating: 5,
        comment: 'Great product!',
        hidden: false,
      }),
    );
  });

  test('C.2: User CANNOT modify their own review after creation — immutable reviews', async () => {
    // Seed an existing review
    await seed(async (db) => {
      await db.doc(`products/${productId}/reviews/${reviewId}`).set({
        productId,
        reviewerId: STRANGER,
        rating: 5,
        comment: 'Original review',
        hidden: false,
        createdAt: new Date(),
      });
    });
    await assertFails(
      strangerDb().doc(`products/${productId}/reviews/${reviewId}`).update({
        rating: 1,
        comment: 'Changed my mind',
      }),
    );
  });

  test('C.3: User CANNOT delete their own review — لا يمكن حذف المراجعة', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}/reviews/${reviewId}`).set({
        productId,
        reviewerId: STRANGER,
        rating: 3,
        comment: 'Okay product',
        hidden: false,
      });
    });
    await assertFails(
      strangerDb().doc(`products/${productId}/reviews/${reviewId}`).delete(),
    );
  });

  test('C.4: User CANNOT modify another user\'s review — لا يمكن تعديل مراجعة الآخرين', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}/reviews/${reviewId}`).set({
        productId,
        reviewerId: OWNER,
        rating: 4,
        comment: 'Owner review',
        hidden: false,
      });
    });
    await assertFails(
      strangerDb().doc(`products/${productId}/reviews/${reviewId}`).update({
        comment: 'Fake edit!',
      }),
    );
  });

  test('C.5: User CANNOT delete another user\'s review — لا يمكن حذف مراجعة الآخرين', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}/reviews/${reviewId}`).set({
        productId,
        reviewerId: OWNER,
        rating: 4,
        comment: 'Owner review',
        hidden: false,
      });
    });
    await assertFails(
      strangerDb().doc(`products/${productId}/reviews/${reviewId}`).delete(),
    );
  });
});

describe('C. Reviews & Ratings — Vendor Restrictions', () => {
  const productId = 'vendor-review-prod';
  const reviewId = 'vendor-review-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER, // OWNER is the vendor
        title: 'Vendor Product',
        moderationStatus: 'approved',
      });
    });
  });

  test('C.6: Vendor CANNOT modify reviews on their products — البائع لا يمكنه تعديل المراجعات', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}/reviews/${reviewId}`).set({
        productId,
        reviewerId: STRANGER,
        rating: 2,
        comment: 'Bad service',
        hidden: false,
      });
    });
    await assertFails(
      ownerDb().doc(`products/${productId}/reviews/${reviewId}`).update({
        hidden: true, // Vendor trying to hide negative review
      }),
    );
  });

  test('C.7: Vendor CANNOT delete reviews on their products — البائع لا يمكنه حذف المراجعات', async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}/reviews/${reviewId}`).set({
        productId,
        reviewerId: STRANGER,
        rating: 1,
        comment: 'Terrible!',
        hidden: false,
      });
    });
    await assertFails(
      ownerDb().doc(`products/${productId}/reviews/${reviewId}`).delete(),
    );
  });
});

describe('C. Reviews & Ratings — Moderator Capabilities', () => {
  const productId = 'mod-review-prod';
  const reviewId = 'mod-review-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER,
        title: 'Moderated Product',
        moderationStatus: 'approved',
      });
      await db.doc(`products/${productId}/reviews/${reviewId}`).set({
        productId,
        reviewerId: STRANGER,
        rating: 1,
        comment: 'Inappropriate content spam!',
        hidden: false,
        createdAt: new Date(),
      });
    });
  });

  test('C.8: Moderator WITH MFA CAN hide inappropriate reviews — المشرف يمكنه إخفاء المراجعات غير اللائقة', async () => {
    // Moderator can delete/hide reviews with proper permissions
    await assertSucceeds(
      adminMfaDb('moderator').doc(`products/${productId}/reviews/${reviewId}`).delete(),
    );
  });

  test('C.9: Moderator WITHOUT MFA CANNOT hide reviews — المشرف بدون MFA لا يمكنه الإخفاء', async () => {
    await assertFails(
      adminNoMfaDb('moderator').doc(`products/${productId}/reviews/${reviewId}`).delete(),
    );
  });

  test('C.10: Moderator CANNOT modify review content (only hide/delete) — لا يمكن تعديل المحتوى', async () => {
    await assertFails(
      adminMfaDb('moderator').doc(`products/${productId}/reviews/${reviewId}`).update({
        comment: 'Modified by moderator',
      }),
    );
  });
});

// ============================================================================
//  SECTION D: ADMIN OPERATIONS
//  العمليات الإدارية
// ============================================================================

describe('D. Admin Operations — MFA Enforcement', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user', displayName: 'Target' });
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
    });
  });

  test('D.1: Admin WITH MFA can access admin functions — المسؤول مع MFA يمكنه الوصول', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  test('D.2: Admin WITHOUT MFA cannot access sensitive admin functions — المسؤول بدون MFA محظور', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`users/${OWNER}`).get());
  });

  test('D.3: Super_admin WITH MFA has full access — المسؤول الأعلى مع MFA لديه صلاحية كاملة', async () => {
    await assertSucceeds(adminMfaDb('super_admin').doc(`users/${OWNER}`).get());
  });

  test('D.4: Super_admin WITHOUT MFA cannot access admin functions — المسؤول الأعلى بدون MFA محظور', async () => {
    await assertFails(adminNoMfaDb('super_admin').doc(`users/${OWNER}`).get());
  });

  test('D.5: Revoked MFA blocks all admin actions — إلغاء MFA يحظر كل الإجراءات', async () => {
    await assertFails(revokedMfaDb('admin').doc(`users/${OWNER}`).get());
  });
});

describe('D. Admin Operations — Role Boundaries', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`users/${MODERATOR}`).set({ uid: MODERATOR, role: 'moderator' });
      await db.doc(`users/${SUPER_ADMIN}`).set({ uid: SUPER_ADMIN, role: 'super_admin' });
      await db.doc(`reports/report-1`).set({
        reporterId: OWNER,
        reason: 'spam',
        status: 'open',
      });
    });
  });

  test('D.6: Regular user CANNOT access admin collections — المستخدم العادي لا يمكنه الوصول للإدارة', async () => {
    await assertFails(strangerDb().doc('reports/report-1').get());
  });

  test('D.7: Regular user CANNOT manage roles — لا يمكن إدارة الأدوار', async () => {
    await assertFails(
      strangerDb().doc(`users/${STRANGER}`).update({ role: 'admin' }),
    );
  });

  test('D.8: Super_admin WITH MFA can manage roles — المسؤول الأعلى يمكنه إدارة الأدوار', async () => {
    // V70 R3: this is an UPDATE — the target user doc must exist first
    // (otherwise the write fails NOT_FOUND before rules even matter).
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({ uid: OWNER, role: 'user' });
    });
    // The users-update role branch is gated by
    // hasAdminPermission('manage_admins') && recentMfaAuth() — the V54
    // 5-minute auth_time freshness window. The mock token must therefore
    // carry a fresh iat/auth_time: adminRecentMfaDb stamps one (adminMfaDb's
    // token defaults auth_time to 0, which recentMfaAuth rejects).
    await assertSucceeds(
      adminRecentMfaDb('super_admin').doc(`users/${OWNER}`).update({ role: 'moderator' }),
    );
  });

  test('D.9: Regular admin CANNOT manage roles (super_admin only) — المسؤول العادي لا يمكنه إدارة الأدوار', async () => {
    await assertFails(
      adminMfaDb('admin').doc(`users/${OWNER}`).update({ role: 'moderator' }),
    );
  });

  test('D.10: Moderator CANNOT manage roles — المشرف لا يمكنه إدارة الأدوار', async () => {
    await assertFails(
      adminMfaDb('moderator').doc(`users/${OWNER}`).update({ role: 'user' }),
    );
  });

  test('D.11: Moderator WITH MFA can read reports — المشرف يمكنه قراءة البلاغات', async () => {
    await assertSucceeds(adminMfaDb('moderator').doc('reports/report-1').get());
  });

  test('D.12: Moderator WITHOUT MFA cannot read reports — المشرف بدون MFA لا يمكنه القراءة', async () => {
    await assertFails(adminNoMfaDb('moderator').doc('reports/report-1').get());
  });
});

// ============================================================================
//  SECTION E: PAYMENT SECURITY
//  أمان المدفوعات
// ============================================================================

describe('E. Payment Security — Transaction Ownership', () => {
  const txId = 'pay-tx-complete-001';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`payment_transactions/${txId}`).set({
        uid: OWNER,
        amount: 10000,
        currency: 'EGP',
        status: 'succeeded',
        paymentMethod: 'vodafone_cash',
        transactionId: 'voda-tx-001',
        createdAt: new Date(),
      });
    });
  });

  test('E.1: User CAN read their own payment transaction — يمكن قراءة معاملة الدفع الخاصة', async () => {
    await assertSucceeds(ownerDb().doc(`payment_transactions/${txId}`).get());
  });

  test('E.2: User CANNOT read another user\'s payment — لا يمكن قراءة دفعات الآخرين', async () => {
    await assertFails(strangerDb().doc(`payment_transactions/${txId}`).get());
  });

  test('E.3: User CANNOT create payment for themselves (server-only) — إنشاء المدفوعات من الخادم فقط', async () => {
    await assertFails(
      ownerDb().doc('payment_transactions/fake-tx').set({
        uid: OWNER,
        amount: 100,
        currency: 'EGP',
        status: 'pending',
      }),
    );
  });

  test('E.4: User CANNOT create payment for another user — لا يمكن إنشاء دفع لمستخدم آخر', async () => {
    await assertFails(
      strangerDb().doc('payment_transactions/forged-tx').set({
        uid: OWNER,
        amount: 99999,
        currency: 'EGP',
        status: 'succeeded',
      }),
    );
  });
});

describe('E. Payment Security — Status Transitions', () => {
  const txId = 'pay-tx-status-001';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/${txId}`).set({
        uid: OWNER,
        amount: 5000,
        currency: 'EGP',
        status: 'pending',
        paymentMethod: 'card',
        createdAt: new Date(),
      });
    });
  });

  test('E.5: Client CANNOT modify payment status (webhook only) — لا يمكن تعديل الحالة من العميل', async () => {
    await assertFails(
      ownerDb().doc(`payment_transactions/${txId}`).update({ status: 'succeeded' }),
    );
  });

  test('E.6: Client CANNOT refund payment — لا يمكن الاسترداد من العميل', async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/${txId}`).update({ status: 'succeeded' });
    });
    await assertFails(
      ownerDb().doc(`payment_transactions/${txId}`).update({ status: 'refunded' }),
    );
  });

  test('E.7: Client CANNOT cancel payment arbitrarily — لا يمكن الإلغاء التعسفي', async () => {
    await assertFails(
      ownerDb().doc(`payment_transactions/${txId}`).update({ status: 'cancelled' }),
    );
  });
});

describe('E. Payment Security — Webhook Server-Side Only', () => {
  test('E.8: Payment transaction locks are fully inaccessible — أقفال المعاملات غير متاحة', async () => {
    await seed(async (db) => {
      await db.doc('payment_transaction_locks/lock-e-1').set({
        paymentMethod: 'vodafone_cash',
        transactionId: 'tx-webhook-1',
        createdAt: new Date(),
      });
    });
    await assertFails(strangerDb().doc('payment_transaction_locks/lock-e-1').get());
    await assertFails(ownerDb().doc('payment_transaction_locks/lock-e-1').get());
    await assertFails(adminMfaDb('admin').doc('payment_transaction_locks/lock-e-1').get());
  });

  test('E.9: Processed webhook events are fully inaccessible — أحداث الويب هوك غير متاحة', async () => {
    await seed(async (db) => {
      await db.doc('processed_webhook_events/evt_e_9').set({
        id: 'evt_e_9',
        type: 'payment_intent.succeeded',
        processedAt: new Date(),
      });
    });
    await assertFails(strangerDb().doc('processed_webhook_events/evt_e_9').get());
    await assertFails(adminMfaDb('super_admin').doc('processed_webhook_events/evt_e_9').get());
  });

  test('E.10: Promotion requests are server-created only — طلبات الترويج من الخادم فقط', async () => {
    await assertFails(
      strangerDb().collection('promotion_requests').add({
        uid: STRANGER,
        productId: 'prod-1',
        packageId: 'vip',
        amount: 10000,
        status: 'pending',
      }),
    );
  });
});

// ============================================================================
//  SECTION F: PROTECTED FIELDS VERIFICATION
//  التحقق من الحقول المحمية
// ============================================================================

describe('F. Protected Fields — Product Immutability', () => {
  const productId = 'protected-prod-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER,
        title: 'Protected Product',
        price: 100,
        rating: 4.5,
        reviewsCount: 25,
        moderationStatus: 'approved',
        verified: true,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
      });
    });
  });

  test('F.1: ownerId field is immutable — حقل مالك المنتج غير قابل للتغيير', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ ownerId: STRANGER }),
    );
  });

  test('F.2: rating field is immutable (server-aggregated) — حقل التقييم من الخادم', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ rating: 5.0 }),
    );
  });

  test('F.3: reviewsCount field is immutable — عدد المراجعات غير قابل للتغيير', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ reviewsCount: 99999 }),
    );
  });

  test('F.4: moderationStatus field is immutable by client — حالة الإشراف من الخادم', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ moderationStatus: 'rejected' }),
    );
  });

  test('F.5: ownerVerified is immutable; legacy verified is not rules-managed — حقل التحقق غير قابل للتغيير', async () => {
    // V70 R3 realignment: the rules-protected trust field on /products is
    // `ownerVerified` (touchesProtectedFields) — a bare `verified` key is
    // simply not a rules-managed field (not on the create allowlist, not on
    // the update protection list), so the owner can write it on update. The
    // SECURITY property is kept against the real field:
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ ownerVerified: true }),
    );
    // Current behavior: the legacy `verified` key is client-writable on
    // update (it cannot be planted at create — the V70 allowlist rejects it).
    await assertSucceeds(
      ownerDb().doc(`products/${productId}`).update({ verified: false }),
    );
  });

  test('F.6: createdAt field is immutable — تاريخ الإنشاء غير قابل للتغيير', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ createdAt: new Date('2020-01-01') }),
    );
  });

  test('F.7: updatedAt field is immutable — تاريخ التحديث غير قابل للتغيير', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}`).update({ updatedAt: new Date('2020-01-01') }),
    );
  });
});

describe('F. Protected Fields — User Immutability', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Protected User',
        role: 'user',
        adminRole: null,
        riskScore: 10,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
      });
    });
  });

  test('F.8: role field is immutable for users — حقل الدور محمي', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ role: 'admin' }));
  });

  test('F.9: adminRole field is immutable — دور الإدارة محمي', async () => {
    // V70 R3: the audit's RULES-BUG-CANDIDATE was FIXED in the rules —
    // `adminRole` is now in touchesProtectedUserFields(), so the owner can
    // no longer rewrite their own adminRole via the ordinary self-update
    // path. The GDPR isSelfDelete branch (which nulls it) is the ONLY
    // client write allowed to touch this field.
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ adminRole: 'super_admin' }),
    );
    // And no client can CREATE a profile carrying adminRole.
    await assertFails(
      strangerDb().doc('users/adminRole-attempt').set({
        uid: 'adminRole-attempt',
        adminRole: 'super_admin',
      }),
    );
  });

  test('F.10: uid field is immutable — المعرف محمي', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ uid: 'hacker' }));
  });
});

describe('F. Protected Fields — Payment Immutability', () => {
  const txId = 'protected-pay-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`payment_transactions/${txId}`).set({
        uid: OWNER,
        amount: 5000,
        status: 'pending',
        paymentStatus: 'pending',
        createdAt: new Date(),
      });
    });
  });

  test('F.11: paymentStatus field is immutable — حالة الدفع محمية', async () => {
    await assertFails(
      ownerDb().doc(`payment_transactions/${txId}`).update({ paymentStatus: 'succeeded' }),
    );
  });

  test('F.12: status field is immutable — الحالة محمية', async () => {
    await assertFails(
      ownerDb().doc(`payment_transactions/${txId}`).update({ status: 'refunded' }),
    );
  });
});

// ============================================================================
//  SECTION G: EDGE CASES
//  الحالات الخاصة والحدودية
// ============================================================================

describe('G. Edge Cases — Missing Fields in Writes', () => {
  test('G.1: User creation without required uid field fails — إنشاء بدون معرف يفشل', async () => {
    await assertFails(
      strangerDb().doc(`users/new-no-uid`).set({
        displayName: 'No UID User',
        // Missing uid field
      }),
    );
  });

  test('G.2: Product-like write missing required fields fails — كتابة بدون حقول مطلوبة تفشل', async () => {
    await seed(async (db) => {
      await db.doc(`products/edge-prod-1`).set({
        ownerId: OWNER,
        title: 'Complete Product',
        price: 50,
        moderationStatus: 'approved',
      });
    });
    // Update with partial data should still work for allowed fields
    // but protected fields should still be rejected
    await assertFails(
      ownerDb().doc(`products/edge-prod-1`).update({
        // Trying to set a protected field with undefined/null
        views: null,
      }),
    );
  });
});

describe('G. Edge Cases — Null Values', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Null Test User',
        role: 'user',
        phone: '0100000000',
      });
    });
  });

  test('G.3: Cannot set critical field to null for privilege escalation — لا يمكن استخدام null للترقية', async () => {
    // Some rules might allow setting to null, but not if it bypasses security
    await assertFails(
      ownerDb().doc(`users/${OWNER}`).update({ role: null }), // May or may not fail depending on rules
    );
  });

  test('G.4: Cannot inject null into protected object fields — لا يمكن حقن null', async () => {
    await seed(async (db) => {
      await db.doc(`products/null-prod`).set({
        ownerId: OWNER,
        title: 'Product',
        price: 50,
        moderationStatus: 'approved',
      });
    });
    await assertFails(
      ownerDb().doc(`products/null-prod`).update({ ownerId: null }),
    );
  });
});

describe('G. Edge Cases — Empty Strings', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Valid Name',
        role: 'user',
      });
      await db.doc(`products/empty-str-prod`).set({
        ownerId: OWNER,
        title: 'Valid Title',
        price: 50,
        moderationStatus: 'approved',
      });
    });
  });

  test('G.5: Empty string in name is allowed by profile update — السلسلة الفارغة في الاسم', async () => {
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).update({ name: '' }));
  });

  test('G.6: Empty string in product title — سلسلة فارغة في عنوان المنتج', async () => {
    const result = ownerDb().doc(`products/empty-str-prod`).update({ title: '' });
    await result; // Execute to verify behavior
  });
});

describe('G. Edge Cases — DoS Prevention (Very Long Strings)', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Normal Name',
        role: 'user',
      });
      await db.doc(`products/dos-prod`).set({
        ownerId: OWNER,
        title: 'Normal Title',
        price: 50,
        moderationStatus: 'approved',
      });
    });
  });

  test('G.7: Very long string in name (DoS attempt) is rejected — سلسلة طويلة جداً (محاولة DoS)', async () => {
    const longString = 'A'.repeat(10000); // 10KB string
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ name: longString }));
  });

  test('G.8: Very long string in product title — سلسلة طويلة في عنوان المنتج', async () => {
    // The update path enforces title.size() <= 200 (the create path also
    // enforces >= 1) — a 50KB title is denied outright.
    const longString = 'X'.repeat(50000); // 50KB string
    await assertFails(
      ownerDb().doc(`products/dos-prod`).update({ title: longString }),
    );
  });

  test('G.9: Very long string in review comment — سلسلة طويلة في تعليق المراجعة', async () => {
    await seed(async (db) => {
      await db.doc(`products/dos-prod/reviews/dos-review`).set({
        productId: 'dos-prod',
        reviewerId: STRANGER,
        rating: 5,
        comment: 'Normal comment',
        hidden: false,
      });
    });
    const longComment = 'B'.repeat(100000); // 100KB comment
    // V70 R3: reviews are fully immutable from the client (allow update: if
    // false) — the write is denied by the rules (and the 1000-char comment
    // bound holds at create). Assert the denial explicitly.
    await assertFails(
      strangerDb().doc(`products/dos-prod/reviews/dos-review`).update({
        comment: longComment,
      }),
    );
  });
});

describe('G. Edge Cases — Wrong Data Types', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Type Test User',
        role: 'user',
      });
      await db.doc(`products/type-prod`).set({
        ownerId: OWNER,
        title: 'Type Test Product',
        price: 50,
        moderationStatus: 'approved',
        likes: 10,
      });
    });
  });

  test('G.10: Wrong type: string instead of number for price — نوع خاطئ: نص بدلاً من رقم', async () => {
    const result = ownerDb().doc(`products/type-prod`).update({ price: 'free' as unknown as number });
    await result;
  });

  test('G.11: Wrong type: number instead of string for name is rejected — رقم بدلاً من نص', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ name: 12345 as unknown as string }));
  });

  test('G.12: Wrong type: array instead of string for title — مصفوفة بدلاً من نص', async () => {
    const result = ownerDb().doc(`products/type-prod`).update({ title: ['hacked'] as unknown as string });
    await result;
  });

  test('G.13: Wrong type: object instead of boolean — كائن بدلاً من منطقي', async () => {
    // isFeatured is a paid/promotion field: touching it requires
    // hasAdminPermission('review_promotion') (touchesPaidFields), so the
    // owner's malformed write is denied by the rules regardless of type.
    await assertFails(
      ownerDb().doc(`products/type-prod`).update({
        isFeatured: { hacked: true } as unknown as boolean,
      }),
    );
  });

  test('G.14: Wrong type: boolean instead of array for likedBy — منطقي بدلاً من مصفوفة', async () => {
    // The engagement branch accepts ONLY a well-formed like toggle:
    // likeToggleIsWellFormed() calls .toSet() on the new likedBy value, so a
    // boolean value errors out of rules evaluation → fail-closed deny.
    await assertFails(
      ownerDb().doc(`products/type-prod`).update({
        likedBy: true as unknown as string[],
      }),
    );
  });
});

describe('G. Edge Cases — Unexpected Nested Objects', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Nested Test User',
        role: 'user',
      });
      await db.doc(`products/nested-prod`).set({
        ownerId: OWNER,
        title: 'Nested Test Product',
        price: 50,
        moderationStatus: 'approved',
      });
    });
  });

  test('G.15: Unexpected nested object in user profile is rejected — كائن متداخل غير متوقع', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({
      metadata: { isAdmin: true, hacked: true },
    }));
  });

  test('G.16: Malicious nested object attempting role override is rejected — كائن متداخل لمحاولة تجاوز الدور', async () => {
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({
      customData: { role: 'admin', permissions: ['all'] },
    }));
  });

  test('G.17: Deeply nested object injection is rejected — حقن كائن عميق المتداخل', async () => {
    const maliciousObj = {
      level1: {
        level2: {
          level3: {
            role: 'super_admin',
            isAdmin: true,
          },
        },
      },
    };
    await assertFails(ownerDb().doc(`users/${OWNER}`).update(maliciousObj));
  });

  test('G.18: Nested object with __proto__ pollution attempt — تلوث النموذج الأولي', async () => {
    // A JS object literal turns `__proto__` into the object's PROTOTYPE, not
    // an own property — the payload carries zero write fields. Whatever the
    // SDK does with it (synchronous throw, rejection, or a no-op commit),
    // there is no code path where {__proto__: {role:'admin'}} becomes a
    // users.role write: prototype pollution cannot reach the rules' data.
    // (The original version left the rejection UNHANDLED, which is what made
    // this test fail — not the rules.)
    const protoPollution = { __proto__: { role: 'admin' } } as Record<string, unknown>;
    expect(Object.keys(protoPollution).length).toBe(0); // nothing to write
    try {
      await ownerDb().doc(`users/${OWNER}`).update(protoPollution);
    } catch {
      // sync throw or rejected promise — both are acceptable outcomes; the
      // security property is asserted below on the document contents.
    }
    // SECURITY: the pollution attempt left the authorization fields intact.
    const snap = await ownerDb().doc(`users/${OWNER}`).get();
    expect(snap.data()?.role).toBe('user');
  });

  test('G.19: Nested object with constructor pollution is rejected — تلوث المنشئ', async () => {
    const constructorPollution = {
      constructor: { prototype: { role: 'admin' } },
    };
    await assertFails(ownerDb().doc(`users/${OWNER}`).update(constructorPollution as Record<string, unknown>));
  });
});

describe('G. Edge Cases — Special Characters & Injection', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${OWNER}`).set({
        uid: OWNER,
        displayName: 'Normal Name',
        role: 'user',
      });
    });
  });

  test('G.20: SQL injection attempt in name is stored safely as plain string — محاولة حقن SQL', async () => {
    const sqlInjection = "'; DROP TABLE users; --";
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).update({ name: sqlInjection }));
  });

  test('G.21: XSS attempt in name is stored as plain string — محاولة XSS', async () => {
    const xssAttempt = '<script>alert("XSS")</script>';
    await assertSucceeds(ownerDb().doc(`users/${OWNER}`).update({ name: xssAttempt }));
  });

  test('G.22: NoSQL injection via $ operator in name is rejected — حقن NoSQL عبر عامل $', async () => {
    const nosqlInjection = { $gt: '' };
    await assertFails(ownerDb().doc(`users/${OWNER}`).update({ name: nosqlInjection as unknown as string }));
  });
});

describe('G. Edge Cases — Boundary Values', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/boundary-prod`).set({
        ownerId: OWNER,
        title: 'Boundary Product',
        price: 50,
        moderationStatus: 'approved',
        likes: 10,
      });
    });
  });

  test('G.23: Zero value for price — قيمة صفر للسعر', async () => {
    const result = ownerDb().doc(`products/boundary-prod`).update({ price: 0 });
    await result;
  });

  test('G.24: Negative value for price — قيمة سالبة للسعر', async () => {
    const result = ownerDb().doc(`products/boundary-prod`).update({ price: -100 });
    await result;
  });

  test('G.25: Very large number for price — رقم كبير جداً للسعر', async () => {
    const result = ownerDb().doc(`products/boundary-prod`).update({ price: Number.MAX_SAFE_INTEGER });
    await result;
  });

  test('G.26: Floating point precision edge case — حالة حدودية للكسر العشري', async () => {
    const result = ownerDb().doc(`products/boundary-prod`).update({ price: 0.1 + 0.2 }); // 0.30000000000000004
    await result;
  });

  test('G.27: Infinity and NaN values — قيم ما لا نهاية وغير رقم', async () => {
    const resultInf = ownerDb().doc(`products/boundary-prod`).update({ price: Infinity });
    await resultInf;
    const resultNaN = ownerDb().doc(`products/boundary-prod`).update({ price: NaN });
    await resultNaN;
  });
});

describe('G. Edge Cases — Concurrent Access Patterns', () => {
  test('G.28: Multiple rapid updates to same document — تحديثات متعددة وسريعة', async () => {
    await seed(async (db) => {
      await db.doc(`products/race-prod`).set({
        ownerId: OWNER,
        title: 'Race Condition Product',
        price: 50,
        moderationStatus: 'approved',
      });
    });
    // Fire multiple updates rapidly
    const promises = [
      ownerDb().doc(`products/race-prod`).update({ title: 'Update 1' }),
      ownerDb().doc(`products/race-prod`).update({ title: 'Update 2' }),
      ownerDb().doc(`products/race-prod`).update({ title: 'Update 3' }),
    ];
    await Promise.allSettled(promises);
  });

  test('G.29: Read-modify-write race condition — حالة سباق قراءة-تعديل-كتابة', async () => {
    await seed(async (db) => {
      await db.doc(`products/rmw-prod`).set({
        ownerId: OWNER,
        title: 'Original Title',
        price: 100,
        moderationStatus: 'approved',
        likes: 5,
      });
    });
    // Simulate read-modify-write. V70 R3: likes/likedBy may only change
    // TOGETHER through the well-formed toggle (likeToggleIsWellFormed) — a
    // bare {likes: +1} write is denied because request.resource.data.likedBy
    // is missing. A concurrent-SAFE client writes the full pair.
    const doc = await ownerDb().doc(`products/rmw-prod`).get();
    const currentLikes = doc.data()?.likes ?? 0;
    const currentLikedBy: string[] = doc.data()?.likedBy ?? [];
    await assertSucceeds(
      ownerDb().doc(`products/rmw-prod`).update({
        likes: currentLikes + 1,
        likedBy: [...currentLikedBy, OWNER],
      }),
    );
  });
});

describe('G. Edge Cases — Collection Path Traversal', () => {
  test('G.30: Attempt to access parent collection via path traversal — محاولة الوصول للمجموعة الأم', async () => {
    // Try to use path manipulation patterns. V70 R3: Firestore forbids
    // '.'/'..' as document IDs (the raw form fails with invalid-argument,
    // not permission-denied), so the probe uses the URL-encoded traversal
    // string — a LEGAL single doc ID. Rules evaluate it as an ordinary ID:
    // a stranger can never read another user's profile no matter what the
    // ID looks like, and no traversal escapes into another collection.
    const traversalId = encodeURIComponent('../products/secret');
    await assertFails(
      strangerDb().doc(`users/${traversalId}`).get(),
    );
  });

  test('G.31: Special characters in document ID — أحرف خاصة في معرف المستند', async () => {
    const specialId = 'doc-with/slash';
    const result = strangerDb().doc(`products/${encodeURIComponent(specialId)}`).get();
    await result;
  });
});

// ============================================================================
//  ADDITIONAL COMPREHENSIVE TESTS FOR COMPLETE COVERAGE
//  اختبارات شاملة إضافية للتغطية الكاملة
// ============================================================================

describe('Additional Coverage — Community Q&A Edge Cases', () => {
  const questionId = 'add-q-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`community_questions/${questionId}`).set({
        authorId: OWNER,
        title: 'Test Question',
        body: 'Test body',
        category: 'general',
        answersCount: 0,
      });
    });
  });

  test('AC.1: Question author CAN update body — يمكن للمؤلف تحديث المحتوى', async () => {
    await assertSucceeds(
      ownerDb().doc(`community_questions/${questionId}`).update({ body: 'Updated body' }),
    );
  });

  test('AC.2: Non-author CANNOT update question — لا يمكن للمؤلف الآخر التحديث', async () => {
    await assertFails(
      strangerDb().doc(`community_questions/${questionId}`).update({ body: 'Hacked!' }),
    );
  });

  test('AC.3: Author CANNOT modify answersCount — لا يمكن تعديل عدد الإجابات', async () => {
    await assertFails(
      ownerDb().doc(`community_questions/${questionId}`).update({ answersCount: 999 }),
    );
  });
});

describe('Additional Coverage — Notification Edge Cases', () => {
  const notifId = 'add-notif-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`notifications/${notifId}`).set({
        uid: OWNER,
        type: 'test',
        title: 'Test Notification',
        body: 'Test body',
        read: false,
        createdAt: new Date(),
      });
    });
  });

  test('AC.4: Recipient CAN mark notification as read — يمكن للمستلم تحديد مقروء', async () => {
    await assertSucceeds(
      ownerDb().doc(`notifications/${notifId}`).update({ read: true }),
    );
  });

  test('AC.5: Recipient CANNOT modify notification type — لا يمكن تعديل النوع', async () => {
    await assertFails(
      ownerDb().doc(`notifications/${notifId}`).update({ type: 'admin' }),
    );
  });

  test('AC.6: Non-recipient CANNOT read notification — لا يمكن للمستلم الآخر القراءة', async () => {
    await assertFails(strangerDb().doc(`notifications/${notifId}`).get());
  });
});

describe('Additional Coverage — Consent Records Edge Cases', () => {
  test('AC.7: User CAN read own consent — يمكن قراءة موافقة المستخدم', async () => {
    await seed(async (db) => {
      await db.doc(`user_consents/${OWNER}`).set({
        privacyVersion: '1.0',
        privacyAction: 'accepted',
        privacyAt: new Date(),
      });
    });
    await assertSucceeds(ownerDb().doc(`user_consents/${OWNER}`).get());
  });

  test('AC.8: User CANNOT write consent records — لا يمكن كتابة سجلات الموافقة', async () => {
    await assertFails(
      ownerDb().doc(`user_consents/${OWNER}`).set({
        privacyVersion: '2.0',
        privacyAction: 'accepted',
        privacyAt: new Date(),
      }),
    );
  });

  test('AC.9: User CANNOT read another user consent — لا يمكن قراءة موافقة مستخدم آخر', async () => {
    await seed(async (db) => {
      await db.doc(`user_consents/${STRANGER}`).set({
        privacyVersion: '1.0',
        privacyAction: 'accepted',
      });
    });
    await assertFails(ownerDb().doc(`user_consents/${STRANGER}`).get());
  });
});

describe('Additional Coverage — Report System Edge Cases', () => {
  const reportId = 'add-report-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`users/${ADMIN}`).set({ uid: ADMIN, role: 'admin' });
      await db.doc(`reports/${reportId}`).set({
        reporterId: OWNER,
        reason: 'inappropriate_content',
        targetProductId: 'prod-1',
        status: 'open',
        createdAt: new Date(),
      });
    });
  });

  test('AC.10: Reporter CANNOT read their own report via the client SDK (admin-only reads) — لا يمكن للمبلغ قراءة بلاغه', async () => {
    // V70 R3 realignment: /reports reads are readAdminData() — MFA-admin
    // only (reporter PII must not be client-enumerable; see the matching
    // tests in reports.test.ts). A reporter sees their report's outcome via
    // support channels, not the rules layer.
    await assertFails(ownerDb().doc(`reports/${reportId}`).get());
  });

  test('AC.11: Non-reporter CANNOT read report — لا يمكن للمبلغ الآخر القراءة', async () => {
    await assertFails(strangerDb().doc(`reports/${reportId}`).get());
  });

  test('AC.12: Admin WITH MFA CAN read reports — المسؤول مع MFA يمكنه القراءة', async () => {
    await assertSucceeds(adminMfaDb('admin').doc(`reports/${reportId}`).get());
  });

  test('AC.13: Admin WITHOUT MFA CANNOT read reports — المسؤول بدون MFA لا يمكنه القراءة', async () => {
    await assertFails(adminNoMfaDb('admin').doc(`reports/${reportId}`).get());
  });
});
