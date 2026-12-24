// ============================================================
//  tests/unit/privacy-policy-spark-disclosure.test.tsx
// ============================================================
//  V70.2 R11 — the privacy policy must describe what the app ACTUALLY
//  does for the active tier (Arabic + English). On the free tier it
//  must disclose: lingering name/photo on old comments/reviews, no
//  self-service export, publicly visible seller phone, and that the
//  scheduled purge jobs may not run. When the free-tier flags are off
//  it must NOT carry those caveats.
// ============================================================
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const legal = {
  config: {
    contactEmail: 'privacy@example-test.invalid', supportEmail: 'privacy@example-test.invalid',
    registeredCompany: 'T Co', registeredCompanyAr: 'شركة', taxId: '1', companyAddress: 'a', companyAddressAr: 'ع',
    governingLaw: 'x', governingLawAr: 'x', jurisdiction: 'x', jurisdictionAr: 'x',
    lastUpdated: '', privacyPolicyVersion: '1.0.0', termsOfServiceVersion: '1.0.0',
  },
  loading: false,
};

async function render(lang: 'ar' | 'en', flags: { FREE_TIER_MODE: boolean; exportMyData: boolean }): Promise<string> {
  vi.resetModules();
  vi.doMock('../../src/lib/legal-config', () => ({ useLegalConfig: () => legal }));
  vi.doMock('../../src/lib/free-tier-flags', () => ({
    FREE_TIER_MODE: flags.FREE_TIER_MODE,
    FREE_TIER_UNAVAILABLE: { exportMyData: flags.exportMyData },
  }));
  const mod = await import('../../src/components/PrivacyPolicyView');
  return renderToStaticMarkup(React.createElement(mod.default, { lang }));
}

afterEach(() => { vi.resetModules(); vi.doUnmock('../../src/lib/legal-config'); vi.doUnmock('../../src/lib/free-tier-flags'); });

describe('PrivacyPolicyView — free-tier (Spark) deployment', () => {
  it('Arabic discloses lingering comment/review identity, manual export, public phone and purge-job caveat', async () => {
    const html = await render('ar', { FREE_TIER_MODE: true, exportMyData: true });
    expect(html).toContain('يبقى الاسم والصورة المعروضان على تعليقاتك وتقييماتك وأسئلتك وإجاباتك القديمة ظاهرَين');
    // R12: the limitations section names questions + answers too
    expect(html).toContain('والأسئلة والإجابات القديمة ظاهرَين');
    expect(html).toContain('غير متاح حاليًا في هذا الإصدار');
    expect(html).toContain('privacy@example-test.invalid');
    expect(html).toContain('رقم هاتفك المُدخل للإعلان لأي زائر');
    expect(html).toContain('حدود هذا الإصدار');
    expect(html).toContain('قد لا تعمل تلقائيًا');
  });
  it('English discloses the same', async () => {
    const html = await render('en', { FREE_TIER_MODE: true, exportMyData: true });
    expect(html).toContain('your past comments, reviews, questions and answers remain visible because automatic erasure of them is not yet available');
    expect(html).toContain('old comments, reviews, questions and answers stay visible');
    expect(html).toContain('not available in this release');
    expect(html).toContain('visible to any visitor');
    expect(html).toContain('Limitations of this release');
    expect(html).toContain('may not run automatically');
  });
});

describe('PrivacyPolicyView — full (Blaze) deployment', () => {
  it('carries no Spark caveats and promises the self-service export + anonymized comments', async () => {
    const ar = await render('ar', { FREE_TIER_MODE: false, exportMyData: false });
    expect(ar).not.toContain('حدود هذا الإصدار');
    expect(ar).not.toContain('غير متاح حاليًا في هذا الإصدار');
    expect(ar).toContain('تصدير بياناتي');
    expect(ar).toContain('بصيغة مجهولة');
    expect(ar).toContain('وأسئلتك وإجاباتك بصيغة مجهولة');
    const en = await render('en', { FREE_TIER_MODE: false, exportMyData: false });
    expect(en).not.toContain('Limitations of this release');
    expect(en).toContain('replaced with an anonymous label');
    expect(en).toContain('comments, reviews, questions and answers are also replaced');
  });
});
