import type { Firestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';

// ============================================================
//  V22 Phase 11 — Spam detection for user-generated text
// ============================================================
//
//  detectSpam(text) runs a lightweight, regex-based scan over a
//  user-supplied text (comment body, question body, answer body) and
//  returns { isSpam, score, flags }.
//
//  Scoring (cumulative):
//    +1/excess   Repeated characters (e.g. "ممممممممرحبا" — 4+ repeats of
//                the same glyph after the first 3 are noise).
//    +2          ALL CAPS Latin text (>= 20 chars, >= 60% uppercase).
//    +3          Excessive links (>2 URLs in a short text).
//    +5 each     Known spam patterns:
//                  - "ربح سريع", "كسب المال", "free money",
//                    "click here", "make money online", "WHATSAPP",
//                    "اتصل بي" with a phone number, etc.
//
//  score >= 8 → isSpam: true. The threshold is conservative: a single
//  spam keyword (+5) is NOT enough to block; the user has to trip at
//  least two distinct signals. This keeps false positives low (a
//  legitimate Arabic message that happens to mention "اتصل بي" but
//  contains no phone number passes), while still catching the obvious
//  bot patterns (all-caps + 3 links + "free money" = 5+3+5 = 13).
//
//  Wire-in: createComment + createQuestion call detectSpam(text) BEFORE
//  the Firestore transaction. If isSpam:true, the call is rejected with
//  HttpsError('invalid-argument', 'يبدو أن المحتوى مزعج. أعد الصياغة.').
//
//  No external deps — pure string/regex math. <1ms per call even on
//  1000-char inputs. No PII logged.
// ============================================================

export interface SpamCheckResult {
  isSpam: boolean;
  score: number;
  flags: string[];
}

// ─── Known spam patterns ──────────────────────────────────────────────────
//  Matched case-insensitively. Arabic patterns cover the common
//  spam/scam phrasings seen in regional marketplaces; English covers
//  the global spam lexicon. The "اتصل بي" pattern is paired with a
//  phone-number check (the phrase alone is legitimate; the phrase +
//  a phone number in a comment is almost always a scam attempt to
//  move the conversation off-platform where moderation can't reach).
const SPAM_PATTERNS: ReadonlyArray<{ pattern: RegExp; flag: string }> = [
  // Arabic — quick-money / off-platform contact.
  { pattern: /ربح\s*سريع/i, flag: 'spam_kw_rabh_sari3' },
  { pattern: /كسب\s*المال/i, flag: 'spam_kw_kasb_al_mal' },
  { pattern: /سحب\s*الأموال/i, flag: 'spam_kw_sahb_al_amwal' },
  { pattern: /ربح\s*مال/i, flag: 'spam_kw_rabh_mal' },
  { pattern: /اشتراك\s*مدفوع/i, flag: 'spam_kw_paid_subscription' },
  { pattern: /ربح\s*من\s*الإنترنت/i, flag: 'spam_kw_internet_earn' },
  // English — global spam lexicon.
  { pattern: /free\s*money/i, flag: 'spam_kw_free_money' },
  { pattern: /click\s*here/i, flag: 'spam_kw_click_here' },
  { pattern: /make\s*money\s*(online|fast)/i, flag: 'spam_kw_make_money' },
  { pattern: /earn\s*money\s*(online|fast|now)/i, flag: 'spam_kw_earn_money' },
  { pattern: /work\s*from\s*home/i, flag: 'spam_kw_wfh' },
  { pattern: /crypto\s*(giveaway|airdrop)/i, flag: 'spam_kw_crypto' },
  { pattern: /whatsapp/i, flag: 'spam_kw_whatsapp' },
  { pattern: /telegram\s*channel/i, flag: 'spam_kw_telegram' },
  // Off-platform contact attempts with phone numbers are handled separately
  // below (the phrase + a phone number is the spam signal; the phrase alone
  // is legitimate).
];

const PHONE_RE = /\+?\d[\d\s-]{8,}\d/g;
const URL_RE = /https?:\/\/\S+/gi;

/**
 * V22 Phase 11 — Detect spam in a user-supplied text.
 *
 * @param text  The raw user input (comment body, question body, answer body).
 * @returns     { isSpam, score, flags }. isSpam is true iff score >= 8.
 */
export function detectSpam(text: string): SpamCheckResult {
  const flags: string[] = [];
  let score = 0;

  if (typeof text !== 'string' || text.length === 0) {
    return { isSpam: false, score: 0, flags: [] };
  }

  // ─── 1. Repeated characters ──────────────────────────────────────────
  // "مممممممرحبا" or "aaaaaaaaa" — a character repeated > 3 times in a
  // row is almost always keyboard mashing or attention-seeking. +1 per
  // excess run (capped at +5 so a single 100-char run doesn't dominate).
  const repeatedMatches = text.match(/(.)\1{3,}/g);
  if (repeatedMatches) {
    const excess = repeatedMatches
      .map((run) => Math.max(0, run.length - 3))
      .reduce((sum, ex) => sum + ex, 0);
    const repeatScore = Math.min(5, excess);
    if (repeatScore > 0) {
      score += repeatScore;
      flags.push(`repeated_chars_${repeatedMatches.length}_runs`);
    }
  }

  // ─── 2. ALL CAPS Latin ───────────────────────────────────────────────
  // Only triggers on >= 20 chars of Latin text with >= 60% uppercase.
  // Arabic has no case so this factor never penalizes Arabic-only text.
  // A 5-char "HELLO" is fine; a 30-char "BUY NOW CHEAP PRICE CALL
  // NOW" is +2.
  const latinChars = text.match(/[A-Za-z]/g) || [];
  if (latinChars.length >= 20) {
    const upperCount = latinChars.filter((c) => c === c.toUpperCase() && c !== c.toLowerCase()).length;
    if (upperCount / latinChars.length >= 0.6) {
      score += 2;
      flags.push(`all_caps_${Math.round((upperCount / latinChars.length) * 100)}pct`);
    }
  }

  // ─── 3. Excessive links ──────────────────────────────────────────────
  // > 2 URLs in a short text (< 500 chars) is a strong spam signal.
  // 3+ links in a 50-char comment is almost never legitimate.
  const urls = text.match(URL_RE) || [];
  if (urls.length > 2 && text.length < 500) {
    score += 3;
    flags.push(`excessive_links_${urls.length}`);
  }

  // ─── 4. Known spam keyword patterns ──────────────────────────────────
  // Each match is +5. Multiple distinct keyword matches stack (so a
  // text hitting 2 keywords gets +10, which alone crosses the threshold).
  for (const { pattern, flag } of SPAM_PATTERNS) {
    if (pattern.test(text)) {
      score += 5;
      flags.push(flag);
    }
  }

  // ─── 5. Off-platform contact + phone number ──────────────────────────
  // "اتصل بي" / "call me" + a phone number in the same text is the
  // classic move-the-conversation-off-platform scam pattern. The phrase
  // alone is fine (legitimate users say "call me if interested"); the
  // phrase + a phone number is the spam signal.
  const hasPhone = PHONE_RE.test(text);
  if (hasPhone) {
    if (/اتصل\s*بي|call\s*me|راسلني|message\s*me/i.test(text)) {
      score += 5;
      flags.push('off_platform_contact_with_phone');
    }
  }

  // Threshold: >= 8 → spam. Conservative so a single false-positive
  // signal doesn't block legitimate text.
  const isSpam = score >= 8;
  return { isSpam, score, flags };
}

// ─── V46 P1 #17 — Duplicate content detection ────────────────────────────────
//
//  Character n-gram similarity comparison. Normalizes text (lowercase,
//  collapse whitespace, strip diacritics) then computes bigram overlap.
//  This catches near-identical re-posts that differ only in whitespace
//  or minor character tweaks.

/** Simple Arabic diacritic strip — removes tashkeel (fatha, damma, kasra, etc.) */
function stripDiacritics(text: string): string {
  // Arabic diacritics Unicode range: U+064B–U+065F, U+0670
  return text.replace(/[\u064B-\u065F\u0670]/g, '');
}

/** Normalize text for comparison: lowercase, strip diacritics, collapse whitespace. */
function normalizeForComparison(text: string): string {
  return stripDiacritics(text).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Extract character bigrams from a string. */
function bigrams(text: string): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i < text.length - 1; i++) {
    set.add(text.slice(i, i + 2));
  }
  return set;
}

/** Compute Jaccard similarity between two bigram sets. */
function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const bigram of a) {
    if (b.has(bigram)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  similarity: number;
}

/**
 * V46 P1 #17 — Detect duplicate content posted by the same user.
 *
 * Queries the last 5 documents from that user in the given collection,
 * normalizes + compares the new text against each using character
 * bigram Jaccard similarity. Returns isDuplicate=true if the
 * similarity exceeds 80% (0.8) against any recent text.
 *
 * @param uid        The author's user ID.
 * @param text       The new text to check.
 * @param collection The Firestore collection path (e.g. 'products/{pid}/comments').
 * @param db         The Firestore instance (injected to avoid circular imports).
 */
export async function detectDuplicateContent(
  uid: string,
  text: string,
  collection: string,
  dbInstance: Firestore,
): Promise<DuplicateCheckResult> {
  const normalizedNew = normalizeForComparison(text);
  const newBigrams = bigrams(normalizedNew);

  // Empty or very short texts can't meaningfully be duplicates.
  if (normalizedNew.length < 10 || newBigrams.size === 0) {
    return { isDuplicate: false, similarity: 0 };
  }

  try {
    const snap = await dbInstance
      .collection(collection)
      .where('uid', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(5)
      .get();

    let maxSimilarity = 0;
    for (const doc of snap.docs) {
      const existingText = doc.data().text;
      if (typeof existingText !== 'string' || existingText.length < 10) continue;
      const normalizedExisting = normalizeForComparison(existingText);
      const existingBigrams = bigrams(normalizedExisting);
      const sim = jaccardSimilarity(newBigrams, existingBigrams);
      if (sim > maxSimilarity) maxSimilarity = sim;
    }

    // 80% similarity threshold — catches re-posts with minor edits
    // while allowing genuinely different content.
    const isDuplicate = maxSimilarity >= 0.8;
    return { isDuplicate, similarity: Math.round(maxSimilarity * 100) / 100 };
  } catch (err) {
    // Non-fatal: if the query fails (e.g. missing composite index),
    // don't block the user's comment.
    logger.warn('Duplicate detection failed', { error: String(err) });
    return { isDuplicate: false, similarity: 0 };
  }
}
