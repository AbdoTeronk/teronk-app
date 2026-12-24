// ============================================================
//  tests/rules/attack-matrix.test.ts — Security attack matrix
// ============================================================
//
//  v36 (2025-08): explicit attack-matrix test file that enumerates
//  every attack from the production security drill list + asserts
//  the rules DENY each one. This is the test-suite counterpart to
//  SECURITY_DRILL.md (the operational runbook for staging drills).
//
//  Attack list (mirrors the user-facing table):
//    A1  User → admin document              → DENY
//    A2  User → another user's product       → DENY
//    A3  Admin without MFA                   → DENY
//    A4  Revoked admin token                 → DENY
//    A5  Fake ownerId on product write       → DENY
//    A6  Fake verification self-approval     → DENY
//    A7  Fake promotion self-approval        → DENY
//    A8  Malicious URL in product field      → DENY
//    A9  SVG upload via direct Firestore     → DENY (rules block any
//                                                image URL field write
//                                                that doesn't match
//                                                the Cloudinary regex)
//   A10  Unsigned Cloudinary upload          → DENY (server-side:
//                                                createCloudinaryUploadSignature
//                                                enforces signed policy;
//                                                storage.rules deny all)
//   A11  Rate-limit abuse (burst writes)     → DENY (server-side:
//                                                callable rate-limits
//                                                tested in rate-limits.test.ts)
//   A12  Direct product creation             → DENY (firestore.rules
//                                                `allow create: if false`
//                                                on /products — only the
//                                                createProduct callable
//                                                can write)
// ============================================================

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { setupTestEnv, seed, ownerDb, strangerDb, anonDb,
         adminMfaDb, adminNoMfaDb, revokedMfaDb,
         OWNER, STRANGER, assertFails, assertSucceeds } from './_helpers';
import { doc, setDoc, getDoc, updateDoc, deleteDoc } from 'firebase/firestore';

setupTestEnv();

describe('🔒 Security Attack Matrix', () => {

  // ─── A1: User → admin document ──────────────────────────────────────────────
  describe('A1: Regular user cannot read/write admin-only documents', () => {
    it('DENIES a regular user from reading admin_audit_logs', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'admin_audit_logs', 'log1'), { action: 'test' });
      });
      await assertFails(getDoc(doc(ownerDb(), 'admin_audit_logs', 'log1')));
    });

    it('DENIES a regular user from writing admin_audit_logs', async () => {
      await assertFails(
        setDoc(doc(ownerDb(), 'admin_audit_logs', 'log2'), { action: 'evil' }),
      );
    });

    it('DENIES a regular user from reading config/legal', async () => {
      // V70 test fix: the previous version passed the path 'config/legal'
      // as a COLLECTION segment ('config/legal/config' — 3 path segments),
      // which doc() rejects outright. The real doc is /config/legal
      // (collection 'config', doc 'legal').
      await seed(async (db) => {
        await setDoc(doc(db, 'config', 'legal'), { taxId: 'X' });
      });
      // getLegalConfig onCall is the only public path; direct Firestore read
      // of config/legal is admin-SDK-only (V63 fix: the wildcard /config rule
      // excludes 'legal' and the dedicated /config/legal block denies all).
      await assertFails(getDoc(doc(ownerDb(), 'config', 'legal')));
    });
  });

  // ─── A2: User → another user's product ────────────────────────────────────
  describe('A2: User cannot mutate another user\'s product', () => {
    it('DENIES a stranger from deleting another user\'s product', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'products', 'p1'), {
          ownerId: OWNER, title: 'Tomatoes', price: 10, currency: 'EGP',
          category: 'crops', moderationStatus: 'approved', createdAt: Date.now(),
        });
      });
      await assertFails(deleteDoc(doc(strangerDb(), 'products', 'p1')));
    });

    it('DENIES a stranger from updating another user\'s product', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'products', 'p1'), {
          ownerId: OWNER, title: 'Tomatoes', price: 10, currency: 'EGP',
          category: 'crops', moderationStatus: 'approved', createdAt: Date.now(),
        });
      });
      await assertFails(
        updateDoc(doc(strangerDb(), 'products', 'p1'), { title: 'Hacked' }),
      );
    });

    it('ALLOWs the owner to update their own product (sanity check)', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'products', 'p1'), {
          ownerId: OWNER, title: 'Tomatoes', price: 10, currency: 'EGP',
          category: 'crops', moderationStatus: 'approved', createdAt: Date.now(),
        });
      });
      await assertSucceeds(
        updateDoc(doc(ownerDb(), 'products', 'p1'), { title: 'Updated' }),
      );
    });
  });

  // ─── A3: Admin without MFA ─────────────────────────────────────────────────
  describe('A3: Admin without MFA cannot perform admin actions', () => {
    it('DENIES admin (no MFA claim) from reading admin_audit_logs', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'admin_audit_logs', 'log1'), { action: 'test' });
      });
      await assertFails(getDoc(doc(adminNoMfaDb(), 'admin_audit_logs', 'log1')));
    });

    it('DENIES admin (no MFA claim) from listing users collection', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'users', OWNER), { name: 'Owner' });
      });
      // Direct read of another user's profile by a non-MFA admin should fail.
      await assertFails(getDoc(doc(adminNoMfaDb('admin'), 'users', OWNER)));
    });

    // V70 test fix: /admin_audit_logs reads are gated by
    // hasAdminPermission('read_audit_logs') — and per the RBAC matrix
    // (src/lib/rbac.ts ROLE_PERMISSIONS, mirrored in the rules) that
    // permission is super_admin-only. A plain admin WITH MFA is denied
    // too; only a super_admin WITH MFA is the sanity-check happy path.
    it('DENIES a plain admin WITH MFA from reading admin_audit_logs (read_audit_logs is super_admin-only)', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'admin_audit_logs', 'log1'), { action: 'test' });
      });
      await assertFails(getDoc(doc(adminMfaDb('admin'), 'admin_audit_logs', 'log1')));
    });

    it('ALLOWs super_admin WITH MFA to read admin_audit_logs (sanity check)', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'admin_audit_logs', 'log1'), { action: 'test' });
      });
      await assertSucceeds(getDoc(doc(adminMfaDb('super_admin'), 'admin_audit_logs', 'log1')));
    });
  });

  // ─── A4: Revoked admin token ───────────────────────────────────────────────
  describe('A4: Admin with revoked MFA claim is treated as no-MFA', () => {
    it('DENIES revoked-MFA admin from reading admin_audit_logs', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'admin_audit_logs', 'log1'), { action: 'test' });
      });
      // revokedMfaDb has mfaEnabled: false in the token — simulating a
      // stolen token replayed after the second factor was revoked.
      await assertFails(getDoc(doc(revokedMfaDb(), 'admin_audit_logs', 'log1')));
    });
  });

  // ─── A5: Fake ownerId on product write ─────────────────────────────────────
  describe('A5: User cannot forge a different ownerId on a product write', () => {
    it('DENIES user from creating a product with another user\'s ownerId (direct write)', async () => {
      // Direct product creation is also blocked (see A12) — but this test
      // verifies that even IF a write were allowed, the ownerId must match.
      // Under FREE_TIER_MODE the rule requires ownerId == auth.uid (and a
      // complete, throttle-stamped payload), so the forged ownerId is denied.
      await assertFails(
        setDoc(doc(ownerDb(), 'products', 'p1'), {
          ownerId: STRANGER, // forged
          title: 'Stolen', price: 10, currency: 'EGP',
          category: 'crops', moderationStatus: 'approved',
        }),
      );
    });
  });

  // ─── A6: Fake verification self-approval ───────────────────────────────────
  describe('A6: User cannot self-approve their own verification', () => {
    it('DENIES user from writing vendorVerified=true on their own profile', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'users', OWNER), {
          name: 'Owner', vendorVerified: false,
        });
      });
      // vendorVerified is a server-only field (touchesProtectedUserFields).
      await assertFails(
        updateDoc(doc(ownerDb(), 'users', OWNER), { vendorVerified: true }),
      );
    });

    it('DENIES user from writing their own verification_requests decision', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'verification_requests', 'v1'), {
          userId: OWNER, status: 'pending',
        });
      });
      // Only admins can review verification requests.
      await assertFails(
        updateDoc(doc(ownerDb(), 'verification_requests', 'v1'), { status: 'approved' }),
      );
    });
  });

  // ─── A7: Fake promotion self-approval ──────────────────────────────────────
  describe('A7: User cannot self-approve their own promotion request', () => {
    it('DENIES user from approving their own promotion_request', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'promotion_requests', 'pr1'), {
          userId: OWNER, productId: 'p1', status: 'pending',
        });
      });
      await assertFails(
        updateDoc(doc(ownerDb(), 'promotion_requests', 'pr1'), { status: 'approved' }),
      );
    });

    it('DENIES user from directly setting isFeatured=true on their product', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'products', 'p1'), {
          ownerId: OWNER, title: 'T', price: 10, currency: 'EGP',
          category: 'crops', isFeatured: false, moderationStatus: 'approved',
        });
      });
      // isFeatured is a server-only field (touchesPaidFields).
      await assertFails(
        updateDoc(doc(ownerDb(), 'products', 'p1'), { isFeatured: true }),
      );
    });
  });

  // ─── A8: Malicious URL in product field ────────────────────────────────────
  describe('A8: Malicious URLs are blocked by url-safety allowlist (server-side)', () => {
    // The actual URL validation happens server-side in createProduct
    // (functions/src/products/create.ts → validateProductUrl). The rules
    // don't directly inspect URLs because callable wrappershop is the
    // only path. This test verifies that direct writes (which bypass the
    // callable) are blocked at the rules level — A8 itself is enforced
    // inside the callable.
    it('DENIES any direct product write (URL validation is server-side)', async () => {
      await assertFails(
        setDoc(doc(ownerDb(), 'products', 'p1'), {
          ownerId: OWNER,
          title: 'Evil',
          images: ['javascript:alert(1)'], // malicious URL
          price: 10, currency: 'EGP', category: 'crops',
        }),
      );
    });
  });

  // ─── A9: SVG upload via direct Firestore ────────────────────────────────────
  describe('A9: Image URL fields are validated against Cloudinary regex (server-side)', () => {
    // The actual SVG-block happens in two places:
    //   1. Cloudinary's upload preset (server-side: blocks SVG MIME)
    //   2. The product schema (functions/src/schemas/product.schema.ts:
    //      images URLs must match ^https://res\.cloudinary\.com/...)
    // The rules block direct writes entirely (see A12), so a direct
    // Firestore write of an SVG URL is denied at the rule level.
    it('DENIES direct product write with an SVG image URL', async () => {
      await assertFails(
        setDoc(doc(ownerDb(), 'products', 'p1'), {
          ownerId: OWNER,
          images: ['https://evil.com/x.svg'],
          title: 'X', price: 10, currency: 'EGP', category: 'crops',
        }),
      );
    });
  });

  // ─── A10: Unsigned Cloudinary upload ───────────────────────────────────────
  describe('A10: Unsigned Cloudinary uploads are disabled', () => {
    // The actual enforcement is layered:
    //   1. Cloudinary dashboard: unsigned preset is disabled (verified
    //      by `npm run cloudinary:disable-unsigned-presets`).
    //   2. createCloudinaryUploadSignature callable returns a signed
    //      policy that includes `allowed_formats: jpg,png,webp,gif,mp4`
    //      (no SVG).
    //   3. storage.rules denies ALL client uploads (Firebase Storage
    //      is unused — all media goes through Cloudinary).
    //
    // This test verifies (3) directly by reading storage.rules and
    // asserting it contains a deny-all match for /{allPaths=**}. The
    // other two layers are verified by separate scripts/tests.
    it('storage.rules contains a deny-all rule for every path', () => {
      const storageRulesPath = path.resolve(__dirname, '../../storage.rules');
      const content = fs.readFileSync(storageRulesPath, 'utf8');
      // The deny-all match pattern (Firebase Storage rules syntax).
      expect(content).toMatch(/match\s*\/\{allPaths=\*\*\}/);
      // And the rule body must deny both read and write.
      expect(content).toMatch(/allow\s+read,\s*write:\s*if\s*false/);
    });

    it('firestore.rules DENIES direct client writes to /assets (signed-upload registry)', async () => {
      // Even though Firebase Storage is unused, the /assets collection
      // (which records the metadata of every Cloudinary upload) is
      // protected by firestore.rules — `allow create: if false`. So a
      // client cannot inject a fake asset record (which would otherwise
      // let them claim "yes I uploaded this file" without going through
      // the signed-upload callable).
      await assertFails(
        setDoc(doc(ownerDb(), 'assets', 'a1'), {
          ownerId: OWNER,
          url: 'https://res.cloudinary.com/demo/image/upload/v1/fake.jpg',
          format: 'jpg', uploadedAt: Date.now(),
        }),
      );
    });
  });

  // ─── A11: Rate-limit abuse ─────────────────────────────────────────────────
  describe('A11: Rate-limit counters are protected from client tampering', () => {
    // Rate limits are enforced inside the callables (functions/src/rate-limits.ts).
    // The full rate-limit suite lives in tests/rules/rate-limits.test.ts
    // (which seeds the counter doc, exceeds the limit, then asserts the
    // callable returns `resource-exhausted`).
    //
    // This test verifies the rules-level precondition: the /rate_limits
    // and /global_quotas collections are deny-all to clients, so an
    // attacker cannot reset their own counter to bypass the limit.
    it('DENIES a regular user from reading their rate_limits counter', async () => {
      await seed(async (db) => {
        await setDoc(doc(db, 'rate_limits', `${OWNER}:comment`), {
          count: 19, windowStart: Date.now(),
        });
      });
      await assertFails(getDoc(doc(ownerDb(), 'rate_limits', `${OWNER}:comment`)));
    });

    it('DENIES a regular user from resetting their rate_limits counter (burst-abuse defense)', async () => {
      // If a user could write 0 to their counter, they'd bypass the limit.
      await assertFails(
        setDoc(doc(ownerDb(), 'rate_limits', `${OWNER}:comment`), { count: 0 }),
      );
    });

    it('DENIES a regular user from writing to global_quotas (would unblock the whole app)', async () => {
      await assertFails(
        setDoc(doc(ownerDb(), 'global_quotas', 'createProduct'), { count: 0 }),
      );
    });
  });

  // ─── A12: Direct product creation ──────────────────────────────────────────
  describe('A12: Direct product creation is DENIED — must go through callable', () => {
    it('DENIES owner from creating a product directly via Firestore', async () => {
      await assertFails(
        setDoc(doc(ownerDb(), 'products', 'p1'), {
          ownerId: OWNER, title: 'T', price: 10, currency: 'EGP',
          category: 'crops', moderationStatus: 'approved',
        }),
      );
    });

    it('DENIES anonymous user from creating a product', async () => {
      await assertFails(
        setDoc(doc(anonDb(), 'products', 'p1'), {
          ownerId: 'nobody', title: 'T', price: 10, currency: 'EGP',
          category: 'crops', moderationStatus: 'approved',
        }),
      );
    });

    it('DENIES admin (with MFA) from creating a product directly', async () => {
      // Even admins must use the createProduct callable — the rules
      // block ALL direct writes to /products, period.
      await assertFails(
        setDoc(doc(adminMfaDb(), 'products', 'p1'), {
          ownerId: OWNER, title: 'T', price: 10, currency: 'EGP',
          category: 'crops', moderationStatus: 'approved',
        }),
      );
    });
  });

  // ─── Summary: every attack scenario A1–A12 is covered by the describe
  //    blocks above. Success of the individual tests IS the proof — no
  //    separate `expect(true)` assertion is needed. If a future scenario
  //    is added to the matrix, add a new describe block (A13, A14, …);
  //    do NOT extend a placeholder summary test. ───────────────────────
});
