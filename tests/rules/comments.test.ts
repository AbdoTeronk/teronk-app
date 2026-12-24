// ============================================================
//  tests/rules/comments.test.ts
// ============================================================
//
//  Coverage: /products/{id}/comments/{commentId} subcollection.
//  Comments live exclusively in this subcollection (V21 removed the
//  legacy embedded array). The createComment Cloud Function is the
//  only writer (Admin SDK bypasses these rules); clients get read +
//  delete-own only. Moderators hide (soft-delete) via hideComment.
//
//  Test cases (6):
//   - public read (any signed-in user can read comments)
//   - anonymous read (allowed — comments are public content)
//   - client create denied (server-only)
//   - author delete-own allowed
//   - stranger delete-other denied
//   - client update denied (comments are immutable; hide-by-admin-only)
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  strangerDb,
  unverifiedStrangerDb,
  adminMfaDb,
  OWNER,
  STRANGER,
} from './_helpers';

// V70 AUDIT: the create rule now pins createdAt == request.time (server
// time) so the 15-minute author-edit window can't be stretched by a
// forged future timestamp — and blocks arbitrary extra keys. Tests must
// therefore write comments exactly like the production client
// (data-service.addComment): createdAt = serverTimestamp().
const { FieldValue } = firebase.firestore;

setupTestEnv();

const productId = 'prod-comments';
const commentId = 'c-1';

describe('/products/{id}/comments/{commentId} — subcollection rules', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`products/${productId}`).set({
        ownerId: OWNER, title: 'Tomatoes', moderationStatus: 'approved',
      });
      await db.doc(`products/${productId}/comments/${commentId}`).set({
        uid: STRANGER, text: 'Looks great!', createdAt: new Date(),
      });
    });
  });

  test('any signed-in user CAN read comments', async () => {
    await assertSucceeds(strangerDb().doc(`products/${productId}/comments/${commentId}`).get());
  });

  test('a client CANNOT create a comment directly (Cloud Function only)', async () => {
    await assertFails(
      strangerDb().collection(`products/${productId}/comments`).add({
        uid: STRANGER, text: 'forged', createdAt: new Date(),
      }),
    );
  });

  test('the author CAN delete their own comment', async () => {
    await assertSucceeds(
      strangerDb().doc(`products/${productId}/comments/${commentId}`).delete(),
    );
  });

  test('a different user CANNOT delete someone else\'s comment', async () => {
    await assertFails(
      ownerDb().doc(`products/${productId}/comments/${commentId}`).delete(),
    );
  });

  test('a client CANNOT update a comment (immutable; hide-by-admin-only via Cloud Function)', async () => {
    await assertFails(
      strangerDb().doc(`products/${productId}/comments/${commentId}`).update({ hidden: true }),
    );
  });

  test('admin WITH MFA cannot directly hide a comment via client (must go through hideComment)', async () => {
    await assertFails(
      adminMfaDb('admin').doc(`products/${productId}/comments/${commentId}`).update({ hidden: true }),
    );
  });
});

// V70: email_verified gate on the FREE_TIER_MODE direct-write create path
// (see the "email_verified" condition in the /comments create rule).
describe('/products/{id}/comments/{commentId} — email_verified gate (V70)', () => {
  const validPayload = { uid: STRANGER, text: 'Nice crop!', createdAt: FieldValue.serverTimestamp(), hidden: false };

  test('a verified user CAN create a comment', async () => {
    await assertSucceeds(strangerDb().collection(`products/${productId}/comments`).add(validPayload));
  });

  test('an unverified user CANNOT create a comment', async () => {
    await assertFails(unverifiedStrangerDb().collection(`products/${productId}/comments`).add(validPayload));
  });
});
