// ============================================================
//  V22 Phase 15 — Community: Q&A (questions + answers + onDelete)
// ============================================================
//
//  createQuestion — onCall. Server-trusted authorName/Avatar.
//  V22 Phase 11: now also runs detectSpam() on the title + body.
//
//  createAnswer — onCall. Server-trusted authorName/Avatar/isVendor
//  (the client cannot fake the verified-vendor badge). Atomic
//  increment of the parent question's answersCount.
//
//  onAnswerDeleted — onDocumentDeleted('community_questions/
//  {questionId}/answers/{answerId}'). Decrements the parent's
//  answersCount atomically (fixes the pre-V20 race where a deleted
//  answer left the count permanently inflated).
// ============================================================

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import {
  db, FieldValue, MUTATION_CALL_OPTIONS, ALLOWED_CATEGORIES, assertDocId,
  readRateLimit, writeRateLimit, getServerProfile,
} from '../config.js';
import { detectSpam } from '../moderation/spam-detect.js';

export const createQuestion = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const title = req.data?.title;
  const body = req.data?.body;
  const category = req.data?.category;

  if (typeof title !== 'string' || title.trim().length === 0 || title.length > 300) {
    throw new HttpsError('invalid-argument', 'عنوان السؤال غير صالح');
  }
  if (body !== undefined && body !== null && (typeof body !== 'string' || body.length > 2000)) {
    throw new HttpsError('invalid-argument', 'نص السؤال طويل جدًا');
  }

  // V22 Phase 11 — spam detection on title + body (combined). Reject
  // before the transaction so we don't burn a rate-limit slot.
  const combinedText = `${title} ${typeof body === 'string' ? body : ''}`;
  const spamCheck = detectSpam(combinedText);
  if (spamCheck.isSpam) {
    throw new HttpsError('invalid-argument', 'يبدو أن المحتوى مزعج. أعد الصياغة.');
  }

  const normalizedCategory = typeof category === 'string' && ALLOWED_CATEGORIES.has(category) ? category : 'general';
  const profile = await getServerProfile(uid);
  const docRef = db.collection('community_questions').doc();
  await db.runTransaction(async (tx) => {
    const rateState = await readRateLimit(tx, uid, 'question');
    writeRateLimit(tx, rateState);
    tx.set(docRef, {
      authorId: uid,
      authorName: profile.name,
      authorAvatar: profile.avatar,
      title: title.trim(),
      body: typeof body === 'string' ? body.trim() : null,
      category: normalizedCategory,
      answersCount: 0,
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  return { id: docRef.id };
});

/**
 * إضافة إجابة (Community Q&A) — Atomic Cloud Function (P1 fix)
 *
 * كانت: addDoc(answer) ثم updateDoc(question, {answersCount: increment(1)})
 * كخطوتين منفصلتين من الـclient — لو الخطوة التانية فشلت (شبكة، إلخ)
 * answersCount يفضل أقل من عدد الإجابات الفعلي، وكمان الـrules كانت
 * بتسمح بزيادة answersCount مباشرة من أي مستخدم موقّع دخول (بشرط +1 بالظبط)
 * من غير ما تتأكد إن إجابة فعلية اتكتبت. دلوقتي الاتنين في نفس الـ
 * transaction، وfirestore.rules بترفض تعديل answersCount من الـclient
 * نهائيًا وترفض create مباشر على /answers.
 */
export const createAnswer = onCall(MUTATION_CALL_OPTIONS, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'تسجيل الدخول مطلوب');
  const uid = req.auth.uid;
  const questionId = assertDocId(req.data?.questionId, 'questionId', 128, true)!;
  const text = req.data?.text;

  if (typeof text !== 'string' || text.trim().length === 0 || text.length > 2000) {
    throw new HttpsError('invalid-argument', 'نص الإجابة غير صالح');
  }

  // V22 Phase 11 — spam detection on the answer text.
  const spamCheck = detectSpam(text);
  if (spamCheck.isSpam) {
    throw new HttpsError('invalid-argument', 'يبدو أن المحتوى مزعج. أعد الصياغة.');
  }

  // FIX #5: authorName/authorAvatar/isVendor are read from the server-
  // trusted profile — previously the client sent `isVendor` itself, so
  // ANY signed-in user could tag their own answer with a fake "verified
  // vendor" badge with zero server-side check.
  const profile = await getServerProfile(uid);

  const questionRef = db.collection('community_questions').doc(questionId);
  const answerRef = questionRef.collection('answers').doc();

  await db.runTransaction(async (tx) => {
    const [rateState, questionSnap] = await Promise.all([
      readRateLimit(tx, uid, 'answer'),
      tx.get(questionRef),
    ]);
    if (!questionSnap.exists) throw new HttpsError('not-found', 'السؤال غير موجود');
    writeRateLimit(tx, rateState);

    tx.set(answerRef, {
      authorId: uid,
      authorName: profile.name,
      authorAvatar: profile.avatar,
      isVendor: profile.isVendor,
      text: text.trim(),
      createdAt: FieldValue.serverTimestamp(),
      upvotes: 0,
    });
    tx.update(questionRef, { answersCount: FieldValue.increment(1) });
  });

  return { id: answerRef.id };
});

/**
 * Gap fix (found while addressing the answersCount race condition): the
 * client can delete their own answer (firestore.rules allows it), but
 * nothing ever decremented the parent question's answersCount — so a
 * deleted answer left a permanently inflated count. Mirrors the same
 * atomic-increment pattern as createAnswer, just in the -1 direction.
 */
export const onAnswerDeleted = onDocumentDeleted('community_questions/{questionId}/answers/{answerId}', async (event) => {
  const questionId = event.params.questionId;
  await db.collection('community_questions').doc(questionId)
    .update({ answersCount: FieldValue.increment(-1) })
    .catch((err) => logger.warn('Failed to decrement answersCount', { questionId, err }));
});
