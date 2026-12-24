// ============================================================
//  tests/rules/community.test.ts
// ============================================================
//
//  Coverage: /community_questions/{questionId} + /community_questions/{id}/answers/{answerId}.
//
//  FREE_TIER_MODE (V60): questions + answers were server-only created
//  (createQuestion + createAnswer Cloud Functions); with Functions
//  undeployed on Spark, both became direct client writes with a narrow
//  rules gate: caller posts as themselves, title/text are non-empty,
//  and a new question's answersCount starts at exactly 0. answersCount
//  can only move in exactly +1 steps (the "I just posted an answer"
//  bump — mirrors the commentCount pattern on /products); never
//  inflated, never decremented, never smuggled in alongside a title edit.
//  The author of a question CAN edit its title/body/category.
//
//  Moved from the legacy tests/firestore.rules.test.ts + extended,
//  then realigned with the V60/V70 FREE_TIER rules behavior.
//
//  Test cases:
//   - signed-in user CAN ask a question directly (well-formed)
//   - forged authorId / empty title / pre-inflated answersCount → FAIL
//   - signed-in user CAN post an answer directly (well-formed)
//   - forged answer authorId → FAIL
//   - answersCount +1 bump → PASS, inflation/decrement → FAIL
//   - question author CAN edit own title
//   - question author CANNOT edit answersCount
//   - question author CAN delete own (0-answer) question
//   - answer author CAN delete own answer
// ============================================================

import { describe, beforeEach, test } from 'vitest';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
const { FieldValue } = firebase.firestore;
import {
  setupTestEnv,
  assertFails,
  assertSucceeds,
  seed,
  ownerDb,
  strangerDb,
  OWNER,
  STRANGER,
} from './_helpers';

setupTestEnv();

// FREE_TIER_MODE (V60): direct client create replaced the createQuestion /
// createAnswer Cloud Functions (unreachable on Spark). Forgeries still FAIL.
describe('/community_questions — direct client create (V60 FREE_TIER fallback)', () => {
  test('a signed-in user CAN ask a question directly, posting as themselves', async () => {
    // Well-formed payload: authorId == caller, non-empty title,
    // answersCount starts at exactly 0 → allowed by the create rule.
    await assertSucceeds(
      strangerDb().collection('community_questions').add({
        authorId: STRANGER, authorName: 'Real Name', title: 'Question?', answersCount: 0, createdAt: FieldValue.serverTimestamp(),
      }),
    );
  });

  test('a signed-in user CANNOT ask a question claiming another authorId (forgery)', async () => {
    await assertFails(
      strangerDb().collection('community_questions').add({
        authorId: OWNER, authorName: 'Fake Name', title: 'Question?', answersCount: 0,
      }),
    );
  });

  test('a question CANNOT be created with an empty title or a pre-inflated answersCount', async () => {
    await assertFails(
      strangerDb().collection('community_questions').add({
        authorId: STRANGER, authorName: 'Real Name', title: '', answersCount: 0,
      }),
    );
    await assertFails(
      strangerDb().collection('community_questions').add({
        authorId: STRANGER, authorName: 'Real Name', title: 'Question?', answersCount: 5,
      }),
    );
  });

  test('a signed-in user CAN post an answer directly (V60 FREE_TIER fallback for createAnswer)', async () => {
    const qId = 'q-1';
    await seed(async (db) => {
      await db.doc(`community_questions/${qId}`).set({ authorId: OWNER, title: 'Q?', answersCount: 0 });
    });
    await assertSucceeds(
      strangerDb().collection(`community_questions/${qId}/answers`).add({
        authorId: STRANGER, authorName: 'Real Name', text: 'answer', isVendor: false, createdAt: FieldValue.serverTimestamp(),
      }),
    );
  });

  test('an answer CANNOT be posted under someone else\'s authorId (forgery)', async () => {
    const qId = 'q-forged';
    await seed(async (db) => {
      await db.doc(`community_questions/${qId}`).set({ authorId: OWNER, title: 'Q?', answersCount: 0 });
    });
    await assertFails(
      strangerDb().collection(`community_questions/${qId}/answers`).add({
        authorId: OWNER, authorName: 'Fake', text: 'answer', isVendor: true,
      }),
    );
  });

  test('answersCount CAN be bumped by exactly +1 by any signed-in user (the answer-posted path)', async () => {
    const qId = 'q-2';
    await seed(async (db) => {
      await db.doc(`community_questions/${qId}`).set({ authorId: OWNER, title: 'Q?', answersCount: 0 });
    });
    await assertSucceeds(
      strangerDb().doc(`community_questions/${qId}`).update({ answersCount: 1 }),
    );
  });

  test('answersCount cannot be inflated beyond +1 (or decremented) by any client', async () => {
    const qId = 'q-3';
    await seed(async (db) => {
      await db.doc(`community_questions/${qId}`).set({ authorId: OWNER, title: 'Q?', answersCount: 0 });
    });
    // Jump straight past the +1 step → deny.
    await assertFails(
      strangerDb().doc(`community_questions/${qId}`).update({ answersCount: 2 }),
    );
    // The counter is also never decremented (only +1 steps are allowed).
    await assertFails(
      strangerDb().doc(`community_questions/${qId}`).update({ answersCount: 0 }),
    );
  });
});

describe('/community_questions — author self-service', () => {
  const qId = 'q-author';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`community_questions/${qId}`).set({
        authorId: OWNER, title: 'Original Q?', body: 'body', category: 'general', answersCount: 0,
      });
    });
  });

  test('the author CAN edit their own question\'s title', async () => {
    await assertSucceeds(
      ownerDb().doc(`community_questions/${qId}`).update({ title: 'Edited Q?' }),
    );
  });

  test('a stranger CANNOT edit someone else\'s question', async () => {
    await assertFails(
      strangerDb().doc(`community_questions/${qId}`).update({ title: 'Hacked' }),
    );
  });

  test('the author CANNOT inject answersCount via the title-edit path', async () => {
    await assertFails(
      ownerDb().doc(`community_questions/${qId}`).update({ title: 'X', answersCount: 999 }),
    );
  });

  test('the author CAN delete their own question (0 answers)', async () => {
    await assertSucceeds(
      ownerDb().doc(`community_questions/${qId}`).delete(),
    );
  });

  test('the author CANNOT delete their question if it has answers', async () => {
    await seed(async (db) => {
      await db.doc(`community_questions/${qId}`).set({
        authorId: OWNER, title: 'Q?', answersCount: 1,
      });
    });
    await assertFails(
      ownerDb().doc(`community_questions/${qId}`).delete(),
    );
  });
});

describe('/community_questions/{id}/answers — author self-service', () => {
  const qId = 'q-ans';
  const aId = 'a-1';

  beforeEach(async () => {
    await seed(async (db) => {
      await db.doc(`community_questions/${qId}`).set({
        authorId: OWNER, title: 'Q?', answersCount: 1,
      });
      await db.doc(`community_questions/${qId}/answers/${aId}`).set({
        authorId: STRANGER, authorName: 'Real', text: 'answer', isVendor: false,
      });
    });
  });

  test('any signed-in user CAN read answers', async () => {
    await assertSucceeds(strangerDb().doc(`community_questions/${qId}/answers/${aId}`).get());
  });

  test('the answer author CAN delete their own answer', async () => {
    await assertSucceeds(
      strangerDb().doc(`community_questions/${qId}/answers/${aId}`).delete(),
    );
  });

  test('a stranger CANNOT delete someone else\'s answer', async () => {
    // OWNER is the question author, but not the answer author — delete must FAIL.
    await assertFails(
      ownerDb().doc(`community_questions/${qId}/answers/${aId}`).delete(),
    );
  });

  test('a client CANNOT update an answer (immutable — edit window closed by design)', async () => {
    await assertFails(
      strangerDb().doc(`community_questions/${qId}/answers/${aId}`).update({ text: 'edited' }),
    );
  });
});
