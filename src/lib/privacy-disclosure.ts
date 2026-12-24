// ============================================================
//  privacy-disclosure.ts — ONE source for the account-deletion wording
// ============================================================
//  R12. The privacy policy page and the account-settings card used to
//  describe account deletion with two independently written sentences, and
//  the card never mentioned the free-tier (Spark) exceptions the policy
//  discloses. Both now render from these functions, so the in-app card can
//  never promise more than the policy says.
//
//  Pure on purpose (no flags / hooks imported): callers pass `limited`
//  (= FREE_TIER_MODE) so tests can exercise both tiers without mocks.
//
//  What actually differs on the free tier (see lib/firebase/account-
//  deletion.ts): Firestore rules make comments, product reviews, vendor
//  reviews, questions and answers immutable for their author and a plain
//  client cannot enumerate them across other users' pages, so the Spark
//  path CANNOT replace the author's name/photo on them. The Blaze server
//  flow (functions/src/compliance/gdpr.ts) can, and does.
// ============================================================

export type Lang = 'ar' | 'en';

/** Content types whose author name + photo survive deletion on the free tier. */
export const SPARK_RETAINED_IDENTITY_CONTENT = {
  ar: 'تعليقاتك وتقييماتك وأسئلتك وإجاباتك القديمة',
  en: 'your past comments, reviews, questions and answers',
} as const;

/** What deletion does on every tier. */
export function erasureBase(lang: Lang): string {
  return lang === 'ar'
    ? 'يتم محو بيانات ملفك الشخصي وإخفاء إعلاناتك ومسح رقم الهاتف منها وحذف حساب المصادقة، مع الاحتفاظ بسجلات المعاملات للأسباب القانونية.'
    : 'Your profile data is erased, your listings are hidden and the phone number is removed from them, and your Auth account is deleted; transaction records are retained for legal reasons.';
}

/** Free-tier exception (full text, used in the privacy policy). */
export function sparkErasureException(lang: Lang, contactEmail: string): string {
  return lang === 'ar'
    ? ` استثناء في هذا الإصدار: يبقى الاسم والصورة المعروضان على ${SPARK_RETAINED_IDENTITY_CONTENT.ar} ظاهرَين، لأن إخفاءها تلقائيًا غير متاح بعد؛ يمكنك طلب إزالتها بمراسلتنا على ${contactEmail}. كما تُخفى إعلاناتك (بما فيها المباعة) بدل تحويلها إلى إعلانات مجهولة.`
    : ` Exception in this release: the name and photo shown on ${SPARK_RETAINED_IDENTITY_CONTENT.en} remain visible because automatic erasure of them is not yet available; you can ask for their removal by emailing ${contactEmail}. Your listings (including sold ones) are hidden rather than converted to anonymous listings.`;
}

/** Full-tier addendum (identity on authored content is replaced). */
export function fullErasureAddendum(lang: Lang): string {
  return lang === 'ar'
    ? ' يتم أيضًا استبدال اسمك وصورتك على تعليقاتك وتقييماتك وأسئلتك وإجاباتك بصيغة مجهولة.'
    : ' Your name and photo on your comments, reviews, questions and answers are also replaced with an anonymous label.';
}

/** Complete erasure paragraph for the privacy policy. */
export function erasurePolicyText(lang: Lang, limited: boolean, contactEmail: string): string {
  const lead = lang === 'ar'
    ? 'حذف حسابك عبر زر "حذف حسابي" في ملفك الشخصي. '
    : 'Delete your account via the "Delete my account" button in your profile. ';
  return lead + erasureBase(lang) + (limited ? sparkErasureException(lang, contactEmail) : fullErasureAddendum(lang));
}

/** Short summary for the account-settings card (links to the policy for detail). */
export function erasureCardText(lang: Lang, limited: boolean): string {
  const lead = lang === 'ar'
    ? 'يمنحك GDPR و CCPA الحق في تصدير كل بياناتك أو حذف حسابك. الحذف لا رجعة فيه. '
    : 'GDPR + CCPA give you the right to export all your data or delete your account. Deletion is irreversible. ';
  const tail = limited
    ? (lang === 'ar'
      ? `تنبيه: في هذا الإصدار يبقى اسمك وصورتك ظاهرَين على ${SPARK_RETAINED_IDENTITY_CONTENT.ar} — التفاصيل وطريقة طلب إزالتها في سياسة الخصوصية.`
      : `Note: in this release your name and photo stay visible on ${SPARK_RETAINED_IDENTITY_CONTENT.en} — see the Privacy Policy for details and how to request removal.`)
    : '';
  return lead + erasureBase(lang) + (limited ? ' ' + tail : fullErasureAddendum(lang));
}
