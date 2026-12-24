import type React from 'react';
import { ChevronRight } from 'lucide-react';
import { useLegalConfig, type LegalConfig } from '../lib/legal-config';
import { FREE_TIER_MODE, FREE_TIER_UNAVAILABLE } from '../lib/free-tier-flags';
import { erasurePolicyText } from '../lib/privacy-disclosure';

// V70.2 R11: date of the last substantive edit to THIS text. Bump it (and
// the privacyPolicyVersion in the live legal_config doc) whenever the
// wording changes.
const POLICY_REVISION = { ar: '٢٨ نوفمبر ٢٠٢٦', en: 'November 28, 2026' } as const; // R12: Spark disclosure now covers questions + answers

/**
 * V20.2 / V23-LEGAL-DR — GDPR/CCPA/LGPD public Privacy Policy.
 *
 * Rendered client-side at /privacy (the SSR shell from productPage
 * already injected the right <title> + <meta> for crawlers). Bilingual
 * Arabic + English (RTL-aware via the existing `lang === 'ar'` pattern).
 *
 * The text is legally-defensible boilerplate covering: what data is
 * collected, why, the legal basis (consent/contract/legitimate
 * interest), retention periods (pointing to the purge functions), user
 * rights (access/export/delete), cookies (link to consent), data
 * processors (Firebase, Cloudinary, Sentry — all with PII stripping),
 * and a contact email.
 *
 * V23-LEGAL-DR: the contact email + registered company + address are
 * now config-driven via `useLegalConfig()`. While the fetch is in
 * flight, the contact email renders as a non-clickable muted
 * "loading…" label. On success, the values from the `config/legal`
 * Firestore doc are rendered (mailto link). On error, the fallback
 * defaults (Egypt / support@teronk.com) are rendered — the page NEVER
 * shows a deploy-blocker string.
 */
export default function PrivacyPolicyView({ lang, onBack }: { lang: 'ar' | 'en'; onBack?: () => void }): React.ReactElement {
  const isRtl = lang === 'ar';
  const { config, loading } = useLegalConfig();
  // The statements below depend on the deployment tier: on the free-tier
  // (Spark) deployment some server-side erasure/export jobs are not running.
  // Keeping the text keyed to the SAME flags the UI/gating uses means the
  // policy cannot drift from the behaviour it describes.
  const exportGated = FREE_TIER_MODE && FREE_TIER_UNAVAILABLE.exportMyData;
  const limitedErasure = FREE_TIER_MODE;
  return (
    <div className="max-w-3xl mx-auto px-4 py-8" dir={isRtl ? 'rtl' : 'ltr'}>
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1 text-xs font-medium text-primary hover:text-primary-deep mb-4 cursor-pointer"
      >
        {!isRtl && <ChevronRight className="w-4 h-4 rotate-180" />}
        {isRtl ? 'العودة للسوق' : 'Back to marketplace'}
        {isRtl && <ChevronRight className="w-4 h-4" />}
      </button>

      <h1 className="text-2xl sm:text-3xl font-extrabold text-on-surface mb-2">
        {isRtl ? 'سياسة الخصوصية' : 'Privacy Policy'}
      </h1>
      <p className="text-xs text-on-surface-variant mb-8">
        {isRtl ? `آخر تحديث: ${POLICY_REVISION.ar}` : `Last updated: ${POLICY_REVISION.en}`}
      </p>

      <Section title={isRtl ? '١. مقدمة' : '1. Introduction'}>
        <p>
          {isRtl
            ? `يحترم تطبيق ${config.registeredCompanyAr} ("${config.registeredCompanyAr}"، "نحن"، "لنا") خصوصية مستخدميه. توضح هذه السياسة البيانات التي نجمعها، لماذا، الأساس القانوني، فترات الاحتفاظ، وحقوقك بموجب القانون العام لحماية البيانات (GDPR) في الاتحاد الأوروبي، وقانون خصوصية المستهلك الكاليفورني (CCPA)، والقانون العام لحماية البيانات البرازيلي (LGPD).`
            : `${config.registeredCompany} ("Teronk", "we", "us") respects the privacy of its users. This policy explains what data we collect, why, the legal basis, retention periods, and your rights under the EU General Data Protection Regulation (GDPR), the California Consumer Privacy Act (CCPA), and the Brazilian General Data Protection Law (LGPD).`}
        </p>
      </Section>

      <Section title={isRtl ? '٢. البيانات التي نجمعها' : '2. Data We Collect'}>
        <ul className="list-disc ps-5 space-y-2">
          <li>
            <strong>{isRtl ? 'بيانات المصادقة:' : 'Authentication data:'}</strong>{' '}
            {isRtl
              ? 'البريد الإلكتروني ورقم الهاتف لتسجيل الدخول وتأكيد الحساب.'
              : 'Email address and phone number for sign-in and account verification.'}
          </li>
          <li>
            <strong>{isRtl ? 'الصور:' : 'Photos:'}</strong>{' '}
            {isRtl
              ? 'صور المنتجات، صور التحقق (البطاقة الشخصية + صورة شخصية)، وإيصالات الدفع. تُرفع عبر Cloudinary بسياسة أصول صارمة.'
              : 'Product images, verification photos (national ID + selfie), and payment receipts. Uploaded via Cloudinary with a strict asset policy.'}
          </li>
          <li>
            <strong>{isRtl ? 'بيانات تظهر علنًا:' : 'Data shown publicly:'}</strong>{' '}
            {isRtl
              ? 'عند نشر إعلان يظهر اسمك وصورتك ورقم هاتفك المُدخل للإعلان لأي زائر، حتى دون تسجيل دخول، ليتمكن المشترون من التواصل معك. وكذلك يظهر اسمك وصورتك مع كل تعليق أو سؤال أو إجابة أو تقييم تنشره. لا تنشر رقمًا لا ترغب في أن يراه الجميع.'
              : 'When you publish a listing, your name, photo and the phone number you enter for it are visible to any visitor — even without signing in — so buyers can contact you. Your name and photo are likewise shown with every comment, question, answer or review you post. Do not publish a number you do not want everyone to see.'}
          </li>
          <li>
            <strong>{isRtl ? 'الموقع:' : 'Location:'}</strong>{' '}
            {isRtl
              ? 'المحافظة/المنطقة التي يحددها المستخدم للإعلانات (ليس تتبع GPS مستمر).'
              : 'The governorate/region the user selects for their listings (not continuous GPS tracking).'}
          </li>
          <li>
            <strong>{isRtl ? 'رموز الإشعارات:' : 'Push notification tokens:'}</strong>{' '}
            {isRtl
              ? 'رموز FCM (Firebase Cloud Messaging) لتوصيل الإشعارات. تُحذف عند تسجيل الخروج أو حذف الحساب.'
              : 'FCM (Firebase Cloud Messaging) tokens for delivering notifications. Deleted on sign-out or account deletion.'}
          </li>
          <li>
            <strong>{isRtl ? 'عنوان IP:' : 'IP address:'}</strong>{' '}
            {isRtl
              ? 'يُعالَج مؤقتًا لأغراض أمنية (مكافحة الاحتيال، حظر المسيئين). لا يُخزَّن بشكل دائم.'
              : 'Processed transiently for security purposes (anti-fraud, banning abusers). Not stored permanently.'}
          </li>
          <li>
            <strong>{isRtl ? 'بيانات الاستخدام:' : 'Usage data:'}</strong>{' '}
            {isRtl
              ? 'إحصاءات مجهولة الهوية عبر Firebase Analytics — فقط إذا وافقت عبر بانر ملفات الارتباط.'
              : 'Anonymous statistics via Firebase Analytics — only if you opt in via the cookie banner.'}
          </li>
        </ul>
      </Section>

      <Section title={isRtl ? '٣. الأساس القانوني للمعالجة' : '3. Legal Basis for Processing'}>
        <p className="mb-2">
          {isRtl
            ? 'نُعالج بياناتك وفقًا للأسباب التالية (GDPR المادة 6):'
            : 'We process your data under the following lawful bases (GDPR Article 6):'}
        </p>
        <ul className="list-disc ps-5 space-y-1.5">
          <li><strong>{isRtl ? 'الموافقة:' : 'Consent:'}</strong> {isRtl ? 'ملفات تحليلات + إشعارات الدفع.' : 'Analytics cookies + push notifications.'}</li>
          <li><strong>{isRtl ? 'العقد:' : 'Contract:'}</strong> {isRtl ? 'بيانات المصادقة + الإعلانات لتشغيل السوق.' : 'Auth data + listings to operate the marketplace.'}</li>
          <li><strong>{isRtl ? 'الالتزام القانوني:' : 'Legal obligation:'}</strong> {isRtl ? 'سجلات المعاملات الموثقة (الضرائب + مكافحة الاحتيال).' : 'Verified transaction records (tax + anti-fraud).'}</li>
          <li><strong>{isRtl ? 'المصلحة المشروعة:' : 'Legitimate interest:'}</strong> {isRtl ? 'سجلات البلاغات + سجل التدقيق الإداري.' : 'Report records + admin audit logs.'}</li>
        </ul>
      </Section>

      <Section title={isRtl ? '٤. فترات الاحتفاظ' : '4. Retention Periods'}>
        <ul className="list-disc ps-5 space-y-1.5">
          <li>
            {isRtl
              ? 'وثائق التحقق (صور البطاقة الشخصية): تُحذف بعد 90 يومًا من المراجعة عبر دالة purgeExpiredSensitiveDocs.'
              : 'Verification documents (national ID photos): deleted 90 days after review via the purgeExpiredSensitiveDocs function.'}
          </li>
          <li>
            {isRtl
              ? 'إيصالات الدفع لطلبات الترويج: تُخفّف بياناتها الحساسة بعد 180 يومًا.'
              : 'Promotion request payment receipts: sensitive fields redacted after 180 days.'}
          </li>
          <li>
            {isRtl
              ? 'سجلات المعاملات الموثقة: تُحتفظ طوال عمر الحساب + 7 سنوات (متطلبات الضرائب).'
              : 'Verified transaction records: retained for account lifetime + 7 years (tax requirements).'}
          </li>
          <li>
            {isRtl
              ? 'سجل التدقيق الإداري: يُحتفظ indefinitely للتحقيقات التنظيمية.'
              : 'Admin audit log: retained indefinitely for regulatory inquiries.'}
          </li>
        </ul>
      </Section>

      <Section title={isRtl ? '٥. حقوقك' : '5. Your Rights'}>
        <p className="mb-2">
          {isRtl
            ? 'بموجب GDPR/CCPA/LGPD، تملك الحقوق التالية:'
            : 'Under GDPR/CCPA/LGPD, you have the following rights:'}
        </p>
        <ul className="list-disc ps-5 space-y-1.5">
          <li><strong>{isRtl ? 'حق الوصول:' : 'Right of access:'}</strong> {isRtl ? 'طلب نسخة من بياناتك.' : 'Request a copy of your data.'}</li>
          <li><strong>{isRtl ? 'حق قابلية النقل (GDPR المادة 20):' : 'Right to portability (GDPR Art. 20):'}</strong> {exportGated
            ? (isRtl
              ? `زر "تصدير بياناتي" غير متاح حاليًا في هذا الإصدار. لطلب نسخة من بياناتك راسلنا على ${config.contactEmail} وسنرد خلال 30 يومًا.`
              : `The "Export my data" button is not available in this release. To request a copy of your data, email ${config.contactEmail} and we will respond within 30 days.`)
            : (isRtl ? 'تصدير كل بياناتك بصيغة JSON عبر زر "تصدير بياناتي" في ملفك الشخصي.' : 'Export all your data as JSON via the "Export my data" button in your profile.')}</li>
          <li><strong>{isRtl ? 'حق المحو (GDPR المادة 17):' : 'Right to erasure (GDPR Art. 17):'}</strong> {erasurePolicyText(lang, limitedErasure, config.contactEmail)}</li>
          <li><strong>{isRtl ? 'حق الاعتراض:' : 'Right to object:'}</strong> {isRtl ? 'الاعتراض على المعالجة بناءً على المصلحة المشروعة.' : 'Object to processing based on legitimate interest.'}</li>
          <li><strong>{isRtl ? 'حق سحب الموافقة:' : 'Right to withdraw consent:'}</strong> {isRtl ? 'سحب موافقة التحليلات عبر إعادة فتح بانر ملفات الارتباط.' : 'Withdraw analytics consent via the cookie banner.'}</li>
        </ul>
      </Section>

      <Section title={isRtl ? '٦. ملفات الارتباط (Cookies)' : '6. Cookies'}>
        <p>
          {isRtl
            ? 'نستخدم ملفات ارتباط ضرورية (المصادقة + Firestore) لا يمكن تعطيلها، وملفات تحليلية اختيارية (Firebase Analytics) تتطلب موافقتك الصريحة عبر بانر الموافقة. يمكنك سحب موافقتك في أي وقت.'
            : 'We use strictly-necessary cookies (auth + Firestore) that cannot be disabled, and optional analytics cookies (Firebase Analytics) that require your explicit consent via the consent banner. You can withdraw consent at any time.'}
        </p>
      </Section>

      <Section title={isRtl ? '٧. معالجات البيانات' : '7. Data Processors'}>
        <p className="mb-2">
          {isRtl
            ? 'نستخدم معالجات بيانات خارجيين:'
            : 'We use the following third-party data processors:'}
        </p>
        <ul className="list-disc ps-5 space-y-1.5">
          <li><strong>Firebase</strong> {isRtl ? '(Google) — المصادقة، قاعدة البيانات، الاستضافة، الإشعارات، App Check.' : '(Google) — authentication, database, hosting, notifications, App Check.'}</li>
          <li><strong>Cloudinary</strong> {isRtl ? '— رفع وتخزين الصور والفيديو بسياسة أصول صارمة.' : '— image and video upload/storage with a strict asset policy.'}</li>
          <li><strong>Sentry</strong> {isRtl ? '— مراقبة الأخطاء. يتم تجريد كل PII (البريد، IP، اسم المستخدم، الهاتف) قبل الإرسال.' : '— error monitoring. All PII (email, IP, username, phone) is stripped before sending.'}</li>
        </ul>
      </Section>

      <Section title={isRtl ? '٨. تحكم البيانات (Data Controller)' : '8. Data Controller'}>
        <p className="mb-2">
          {isRtl
            ? `تحكم البيانات لهذا التطبيق هو ${config.registeredCompanyAr}، رقم التسجيل التجاري: ${config.taxId}، العنوان: ${config.companyAddressAr}.`
            : `The data controller for this app is ${config.registeredCompany}, commercial registration number: ${config.taxId}, address: ${config.companyAddress}.`}
        </p>
      </Section>

      <Section title={isRtl ? '٩. الاتصال بنا' : '9. Contact Us'}>
        <p>
          {isRtl
            ? 'للاستفسارات المتعلقة بالخصوصية، اتصل بنا على: '
            : 'For privacy inquiries, contact us at: '}
          {loading ? (
            <span className="text-on-surface-variant italic">
              {isRtl ? '…تحميل' : 'loading…'}
            </span>
          ) : (
            <a href={`mailto:${config.contactEmail}`} className="text-primary font-bold underline underline-offset-2">
              {config.contactEmail}
            </a>
          )}
        </p>
      </Section>

      {limitedErasure && (
        <Section title={isRtl ? '١٠. حدود هذا الإصدار' : '10. Limitations of this release'}>
          <p className="mb-2">
            {isRtl
              ? 'يعمل التطبيق حاليًا بإعدادات لا تُشغّل بعض المهام الآلية على الخادم. نذكر هنا بوضوح أثر ذلك على بياناتك:'
              : 'The app currently runs on a configuration in which some automated server-side jobs are not running. Here is, plainly, how that affects your data:'}
          </p>
          <ul className="list-disc ps-5 space-y-1.5">
            <li>
              {isRtl
                ? 'بعد حذف الحساب يبقى الاسم والصورة المعروضان على التعليقات والتقييمات والأسئلة والإجابات القديمة ظاهرَين إلى أن نزيلهما بناءً على طلبك أو يتوفر المحو التلقائي.'
                : 'After account deletion, the name and photo shown on old comments, reviews, questions and answers stay visible until we remove them on your request or automatic erasure becomes available.'}
            </li>
            <li>
              {isRtl
                ? 'المهام الدورية التي تحذف وثائق التحقق (90 يومًا) وتُخفّف إيصالات الدفع (180 يومًا) المذكورة في القسم ٤ قد لا تعمل تلقائيًا؛ يمكنك طلب حذفها فورًا بمراسلتنا.'
                : 'The scheduled jobs that delete verification documents (90 days) and redact payment receipts (180 days) described in section 4 may not run automatically; you can ask us to delete them immediately by emailing us.'}
            </li>
            {exportGated && (
              <li>
                {isRtl
                  ? 'التصدير الذاتي لبياناتك غير متاح؛ يتم تلبية طلبات الوصول والنقل يدويًا عبر البريد خلال 30 يومًا.'
                  : 'Self-service export of your data is unavailable; access and portability requests are fulfilled manually by email within 30 days.'}
              </li>
            )}
          </ul>
        </Section>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <section className="mb-6">
      <h2 className="text-base sm:text-lg font-bold text-on-surface mb-2">{title}</h2>
      <div className="text-sm text-on-surface-variant leading-relaxed space-y-2">
        {children}
      </div>
    </section>
  );
}

// Suppress the unused-import warning for LegalConfig (kept for the
// public type re-export — consumers can `import type { LegalConfig }`
// from this module without reaching into ../lib/legal-config directly).
export type { LegalConfig };
