import type React from 'react';
import { ChevronRight } from 'lucide-react';
import { useLegalConfig } from '../lib/legal-config';

/**
 * V20.2 / V23-LEGAL-DR — Public Terms of Service.
 *
 * Rendered client-side at /terms (the SSR shell from productPage
 * already injected the right <title> + <meta> for crawlers). Bilingual
 * Arabic + English.
 *
 * Covers: account responsibilities, prohibited listings, marketplace-
 * only disclaimer (we're not a party to transactions), verified-
 * transaction opt-in, rating-system integrity, IP license grant,
 * termination, governing law, dispute resolution, limitation of
 * liability, changes to terms.
 *
 * V23-LEGAL-DR: the governing law + jurisdiction + registered
 * company + address + contact email are now config-driven via
 * `useLegalConfig()`. On error, the fallback defaults (Egypt /
 * Cairo, Egypt / support@teronk.com) are rendered — the page NEVER
 * shows a deploy-blocker string.
 */
export default function TermsOfServiceView({ lang, onBack }: { lang: 'ar' | 'en'; onBack?: () => void }): React.ReactElement {
  const isRtl = lang === 'ar';
  const { config, loading } = useLegalConfig();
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
        {isRtl ? 'الشروط والأحكام' : 'Terms of Service'}
      </h1>
      <p className="text-xs text-on-surface-variant mb-8">
        {isRtl ? 'آخر تحديث: إصدار V20.2' : 'Last updated: V20.2 release'}
      </p>

      <Section title={isRtl ? '١. قبول الشروط' : '1. Acceptance of Terms'}>
        <p>
          {isRtl
            ? 'باستخدامك تطبيق تيرونك، فإنك توافق على هذه الشروط. إذا لم توافق، لا تستخدم التطبيق.'
            : 'By using Teronk, you agree to these terms. If you do not agree, do not use the app.'}
        </p>
      </Section>

      <Section title={isRtl ? '٢. مسؤوليات الحساب' : '2. Account Responsibilities'}>
        <ul className="list-disc ps-5 space-y-1.5">
          <li>{isRtl ? 'يجب أن تكون 18 عامًا أو أكبر لإنشاء حساب.' : 'You must be 18 years or older to create an account.'}</li>
          <li>{isRtl ? 'أنت مسؤول عن الحفاظ على سرية كلمة المرور وعن كل نشاط تحت حسابك.' : 'You are responsible for keeping your password confidential and for all activity under your account.'}</li>
          <li>{isRtl ? 'يجب تفعيل المصادقة الثنائية (MFA) للحسابات الإدارية.' : 'Multi-factor authentication (MFA) is required for admin accounts.'}</li>
          <li>{isRtl ? 'لا يجوز إنشاء أكثر من حساب لكل شخص.' : 'Only one account per person is permitted.'}</li>
        </ul>
      </Section>

      <Section title={isRtl ? '٣. الإعلانات الممنوعة' : '3. Prohibited Listings'}>
        <p className="mb-2">
          {isRtl
            ? 'يُحظر نشر الإعلانات التالية. المخالفة تؤدي إلى حذف الإعلان + إيقاف الحساب:'
            : 'The following listings are prohibited. Violation results in listing removal + account suspension:'}
        </p>
        <ul className="list-disc ps-5 space-y-1.5">
          <li>{isRtl ? 'المنتجات المقلدة (الماركات المسروقة).' : 'Counterfeit products (stolen brands).'}</li>
          <li>{isRtl ? 'المحاصيل غير القانونية أو الممنوعة قانونًا في بلدك.' : 'Illegal or legally-prohibited crops in your jurisdiction.'}</li>
          <li>{isRtl ? 'الأسلحة والذخيرة والمتفجرات.' : 'Weapons, ammunition, and explosives.'}</li>
          <li>{isRtl ? 'المواد الإباحية أو المسيئة.' : 'Pornographic or offensive materials.'}</li>
          <li>{isRtl ? 'الإعلانات المضللة أو الاحتيالية (سعر وهمي، صور مسروقة).' : 'Misleading or fraudulent listings (fake prices, stolen photos).'}</li>
          <li>{isRtl ? 'المنتجات المنتهية الصلاحية أو غير الصالحة للاستهلاك.' : 'Expired or unfit-for-consumption products.'}</li>
        </ul>
      </Section>

      <Section title={isRtl ? '٤. السوق فقط — لسنا طرفًا في المعاملات' : '4. Marketplace Only — We Are Not a Party to Transactions'}>
        <p>
          {isRtl
            ? 'تيرونك منصة سوق فقط. نحن لسنا طرفًا في أي معاملة بين البائع والمشتري. لا نضمن جودة المنتجات، ولا نتولى المدفوعات (ما عدا رسوم الترويج الاختيارية)، ولا نتحمل مسؤولية النزاعات. المعاملات الموثقة اختيارية وتُستخدم فقط لتمكين نظام التقييم — لا تُلزم قانونيًا.'
            : 'Teronk is a marketplace platform only. We are not a party to any transaction between buyer and seller. We do not guarantee product quality, do not process payments (except optional promotion fees), and do not assume liability for disputes. Verified transactions are optional and used solely to enable the review system — they are not legally binding.'}
        </p>
      </Section>

      <Section title={isRtl ? '٥. المعاملات الموثقة' : '5. Verified Transactions'}>
        <p>
          {isRtl
            ? 'المعاملات الموثقة هي ميزة اختيارية: عندما تتواصل مع بائع لأول مرة عبر المحادثة داخل التطبيق، يتم إنشاء سجل معاملة موثقة. هذا السجل يمنحك الحق في تقييم المنتج بعد الشراء. يمكنك إلغاء المعاملة إذا لم تكتمل. الهدف منع التقييمات المزيفة وضمان أن المراجعات تأتي من مشترين حقيقيين.'
            : 'Verified transactions are an opt-in feature: when you first contact a seller via in-app chat, a verified-transaction record is created. This record grants you the right to review the product after purchase. You can revoke the transaction if it does not complete. The goal is to prevent fake reviews and ensure reviews come from real buyers.'}
        </p>
      </Section>

      <Section title={isRtl ? '٦. سلامة نظام التقييم' : '6. Rating System Integrity'}>
        <p>
          {isRtl
            ? 'يُحظر التلاعب بنظام التقييم: لا يجوز إنشاء تقييمات مزيفة، أو شراء/بيع التقييمات، أو تهديد المستخدمين لإزالة تقييمات سلبية. المخالفة تؤدي إلى حذف التقييمات + إيقاف الحساب. التقييمات تخضع للإخفاء من قبل المشرفين فقط عبر دالة مُدقَّقة (hideProductReview).'
            : 'Rating system manipulation is prohibited: no fake reviews, no buying/selling reviews, no threatening users to remove negative reviews. Violation results in review deletion + account suspension. Reviews can only be hidden by moderators via the audited hideProductReview function.'}
        </p>
      </Section>

      <Section title={isRtl ? '٧. ترخيص الملكية الفكرية' : '7. Intellectual Property License'}>
        <p>
          {isRtl
            ? 'تبقى كل المحتويات التي تنشرها (إعلانات، صور، تعليقات) ملكك. بمنحنا ترخيصًا محدودًا غير حصري لعرضها داخل التطبيق لأغراض تشغيل الخدمة فقط. لا نستخدم محتواك لأي غرض آخر دون إذنك.'
            : 'All content you post (listings, images, comments) remains yours. You grant us a limited, non-exclusive license to display it within the app for the sole purpose of operating the service. We do not use your content for any other purpose without your permission.'}
        </p>
      </Section>

      <Section title={isRtl ? '٨. إنهاء الحساب' : '8. Account Termination'}>
        <p>
          {isRtl
            ? 'يمكنك حذف حسابك في أي وقت عبر زر "حذف حسابي" في ملفك الشخصي. يمكننا إنهاء حسابك أو تعليقه إذا انتهكت هذه الشروط. عند الإنهاء: يتم إخفاء بياناتك الشخصية، حذف حساب المصادقة، الاحتفاظ بسجلات المعاملات للأسباب القانونية.'
            : 'You can delete your account at any time via the "Delete my account" button in your profile. We may terminate or suspend your account if you violate these terms. On termination: your PII is anonymized, your Auth account is deleted, and transaction records are retained for legal reasons.'}
        </p>
      </Section>

      <Section title={isRtl ? '٩. القانون الحاكم' : '9. Governing Law'}>
        <p>
          {loading ? (
            <span className="text-on-surface-variant italic">
              {isRtl ? '…تحميل' : 'loading…'}
            </span>
          ) : (
            isRtl
              ? `تخضع هذه الشروط لقوانين ${config.governingLawAr}. الاختصاص القضائي: ${config.jurisdictionAr}.`
              : `These terms are governed by the laws of ${config.governingLaw}. Jurisdiction: ${config.jurisdiction}.`
          )}
        </p>
      </Section>

      <Section title={isRtl ? '١٠. حل النزاعات' : '10. Dispute Resolution'}>
        <p>
          {isRtl
            ? 'في حالة نشوء نزاع: (1) حاول الحل وديًا أولًا عبر البريد الإلكتروني. (2) إذا تعذّر، يتم التحكيم عبر جهة محايدة في بلد التشغيل. (3) لا يجوز رفع دعوى جماعية.'
            : 'In case of a dispute: (1) attempt amicable resolution via email first. (2) If that fails, arbitration via a neutral body in the operating jurisdiction. (3) No class actions permitted.'}
        </p>
      </Section>

      <Section title={isRtl ? '١١. حدود المسؤولية' : '11. Limitation of Liability'}>
        <p>
          {isRtl
            ? 'تيرونك يُقدَّم "كما هو" دون ضمانات. لا نتحمل مسؤولية: (1) جودة أو سلامة المنتجات المُعلَن عنها، (2) خسائر ناتجة عن معاملات بين المستخدمين، (3) أضرار غير مباشرة أو عرضية. مسؤوليتنا القصوى محدودة بمبلغ الرسوم التي دفعتها لنا خلال آخر 12 شهرًا.'
            : 'Teronk is provided "as is" without warranties. We are not liable for: (1) the quality or safety of advertised products, (2) losses from transactions between users, (3) indirect or incidental damages. Our maximum liability is limited to the fees you paid us in the last 12 months.'}
        </p>
      </Section>

      <Section title={isRtl ? '١٢. تغييرات الشروط' : '12. Changes to Terms'}>
        <p>
          {isRtl
            ? 'قد نُحدِّث هذه الشروط من حين لآخر. سنُعلمك بالتغييرات الجوهرية عبر إشعار داخل التطبيق أو بريد إلكتروني قبل 30 يومًا من سريانها. استمرارك في استخدام التطبيق بعد التغييرات يعني موافقتك عليها.'
            : 'We may update these terms from time to time. We will notify you of material changes via in-app notification or email 30 days before they take effect. Your continued use of the app after changes indicates your agreement.'}
        </p>
      </Section>

      <Section title={isRtl ? '١٣. الكيان القانوني' : '13. Legal Entity'}>
        <p>
          {loading ? (
            <span className="text-on-surface-variant italic">
              {isRtl ? '…تحميل' : 'loading…'}
            </span>
          ) : (
            isRtl
              ? `هذه الشروط مقدمة من ${config.registeredCompanyAr}، رقم التسجيل التجاري: ${config.taxId}، العنوان: ${config.companyAddressAr}.`
              : `These terms are provided by ${config.registeredCompany}, commercial registration number: ${config.taxId}, address: ${config.companyAddress}.`
          )}
        </p>
      </Section>

      <Section title={isRtl ? '١٤. الاتصال بنا' : '14. Contact Us'}>
        <p>
          {isRtl
            ? 'للاستفسارات المتعلقة بالشروط، اتصل بنا على: '
            : 'For terms inquiries, contact us at: '}
          {loading ? (
            <span className="text-on-surface-variant italic">
              {isRtl ? '…تحميل' : 'loading…'}
            </span>
          ) : (
            <a href={`mailto:${config.supportEmail}`} className="text-primary font-bold underline underline-offset-2">
              {config.supportEmail}
            </a>
          )}
        </p>
      </Section>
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
