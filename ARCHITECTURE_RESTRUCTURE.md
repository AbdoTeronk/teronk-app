# 🏗️ Teronk Architecture Restructure Blueprint

**Version:** v36 (2025-08-15)
**Goal:** Migrate from the current "feature-flat" structure to a
"feature-folder" structure that colocates each feature's UI + hooks +
services + schemas + types.

This is a **planning document**. The actual migration is incremental
— each feature can be moved one at a time without breaking the rest
of the app. The v36 work already:

1. ✅ Split `src/lib/firebase.ts` (1425 lines) into 8 modular files
   under `src/lib/firebase/`.
2. ✅ Extracted auth/products/PWA/keyboard-shortcuts logic from
   `App.tsx` (1233 → 776 lines) into dedicated hooks.
3. ✅ Migrated every `console.*` call to the structured logger.
4. ✅ Tightened CSP to an explicit origin allowlist.
5. ✅ Redesigned FX fallback with TTL / freshness / last-known-good.
6. ✅ Added attack-matrix test suite + security drill runbook.

The remaining work (below) is the feature-folder migration itself.

---

## 🎯 Target Structure

```
src/
├── app/                          # App-shell-only code
│   ├── App.tsx                   # The 400-600 line shell (current: 776)
│   ├── main.tsx                  # Entry point (Sentry, SW register)
│   └── index.css                 # Global styles (Tailwind v4 @theme)
│
├── features/                     # One folder per business feature
│   ├── auth/
│   │   ├── components/
│   │   │   ├── TeronkLogin.tsx
│   │   │   ├── AccountSettings.tsx
│   │   │   └── ReConsentModal.tsx
│   │   ├── hooks/
│   │   │   └── useAuth.ts        # ← moved from src/hooks/
│   │   ├── services/
│   │   │   └── auth.service.ts   # ← extracted from src/lib/firebase/auth.ts
│   │   ├── schemas/
│   │   │   └── login.schema.ts
│   │   └── types.ts
│   │
│   ├── marketplace/              # Product browsing + search + geo
│   │   ├── components/
│   │   │   ├── MarketplaceView.tsx
│   │   │   ├── ProductCard.tsx
│   │   │   └── ProductDetailsView.tsx
│   │   ├── hooks/
│   │   │   └── useProducts.ts    # ← moved from src/hooks/
│   │   ├── services/
│   │   │   ├── products.service.ts
│   │   │   ├── search.service.ts
│   │   │   └── geo.service.ts
│   │   └── types.ts
│   │
│   ├── vendors/                  # Vendor verification + reviews
│   │   ├── components/
│   │   │   ├── VendorVerificationPanel.tsx
│   │   │   └── VendorRatingModal.tsx
│   │   ├── services/
│   │   │   └── vendor.service.ts
│   │   └── types.ts
│   │
│   ├── payments/                 # Promotion packages + Paymob + Stripe
│   │   ├── components/
│   │   │   └── PromotionPackages.tsx
│   │   ├── services/
│   │   │   └── payments.service.ts
│   │   └── schemas/
│   │       └── promotion.schema.ts
│   │
│   ├── notifications/            # Push (FCM) + in-app feed
│   │   ├── components/
│   │   │   ├── PushPermissionPrompt.tsx
│   │   │   └── PwaUpdateBanner.tsx
│   │   ├── hooks/
│   │   │   └── useForegroundPush.ts
│   │   └── services/
│   │       └── notifications.service.ts
│   │
│   ├── community/                # Q&A + chat
│   │   ├── components/
│   │   │   ├── CommunityQAModal.tsx
│   │   │   └── ChatModal.tsx
│   │   └── services/
│   │       └── community.service.ts
│   │
│   ├── admin/                    # Admin panel + MFA + role management
│   │   ├── components/
│   │   │   └── AdminPanel.tsx
│   │   ├── services/
│   │   │   └── admin.service.ts
│   │   └── types.ts
│   │
│   └── legal/                    # Privacy + Terms + Cookie consent
│       ├── components/
│       │   ├── PrivacyPolicyView.tsx
│       │   ├── TermsOfServiceView.tsx
│       │   └── CookieConsent.tsx
│       └── services/
│           └── legal-config.service.ts
│
├── components/                   # Cross-feature shared UI
│   ├── Header.tsx
│   ├── BottomNav.tsx
│   ├── ErrorBoundary.tsx
│   ├── TeronkLogo.tsx
│   ├── Skeleton.tsx
│   ├── Toast.tsx
│   ├── OptimizedImage.tsx
│   ├── MapPicker.tsx
│   ├── ReportModal.tsx
│   ├── InstallPromptBanner.tsx
│   ├── KeyboardShortcutsHelp.tsx
│   └── CaptchaWidget.tsx
│
├── hooks/                        # Cross-feature shared hooks
│   ├── useToast.ts
│   ├── useFocusTrap.ts
│   └── usePWA.ts
│
├── lib/                          # Cross-feature shared libs
│   ├── firebase/                 # ← already done in v36
│   │   ├── app.ts
│   │   ├── app-check.ts
│   │   ├── auth.ts
│   │   ├── firestore.ts
│   │   ├── functions.ts
│   │   ├── analytics.ts
│   │   ├── messaging.ts
│   │   └── index.ts
│   ├── i18n.ts
│   ├── logger.ts
│   ├── locale.ts
│   ├── cloudinary.ts
│   ├── consent.ts
│   ├── captcha.ts
│   ├── errors.ts
│   ├── format.ts
│   ├── feature-flags.ts
│   ├── image-optimization.ts
│   ├── price-service.ts
│   ├── push-notifications.ts
│   ├── pwa.ts
│   ├── remote-config.ts
│   ├── security.ts
│   └── url-safety.ts
│
├── locales/                      # i18n dictionaries (9 locales)
│   ├── ar.ts
│   ├── en.ts
│   ├── fr.ts
│   ├── tr.ts
│   ├── es.ts
│   ├── de.ts
│   ├── pt.ts
│   ├── hi.ts
│   └── zh.ts
│
├── schemas/                      # Cross-feature Zod schemas
│   └── product.schema.ts
│
├── utils/                        # Pure helpers
│   └── ...
│
├── types.ts                      # Cross-feature types (Product, etc.)
└── data.ts                       # DEV-only mock data
```

---

## 📋 Migration Plan (Incremental)

Each step is a self-contained PR. No step breaks the build.

### Step 1: Create the new directory skeleton (no moves)

Create empty `src/app/`, `src/features/{auth,marketplace,vendors,payments,
notifications,community,admin,legal}/` directories. Add a `.gitkeep`
file to each. Update `tsconfig.json` `paths` to add aliases:

```json
"paths": {
  "@/*": ["src/*"],
  "@app/*": ["src/app/*"],
  "@features/*": ["src/features/*"]
}
```

**Estimated effort:** 1 hour.
**Risk:** None — additive only.

### Step 2: Move the auth feature (smallest, safest first)

Move:
- `src/components/TeronkLogin.tsx` → `src/features/auth/components/`
- `src/components/AccountSettings.tsx` → `src/features/auth/components/`
- `src/components/ReConsentModal.tsx` → `src/features/auth/components/`
- `src/hooks/useAuth.ts` → `src/features/auth/hooks/`
- The auth-related callables from `src/lib/firebase/auth.ts` →
  `src/features/auth/services/auth.service.ts`

Update imports across the codebase. The firebase/auth.ts shim stays
in place for any consumer that still imports from `'../lib/firebase/auth'`.

**Estimated effort:** 4 hours.
**Risk:** Low — auth is well-isolated.

### Step 3: Move the marketplace feature

Move:
- `src/components/MarketplaceView.tsx` → `src/features/marketplace/components/`
- `src/components/ProductCard.tsx` → `src/features/marketplace/components/`
- `src/components/ProductDetailsView.tsx` → `src/features/marketplace/components/`
- `src/components/ProductEngagement.tsx` → `src/features/marketplace/components/`
- `src/components/LandsView.tsx` → `src/features/marketplace/components/`
- `src/components/AddProductView.tsx` → `src/features/marketplace/components/`
- `src/hooks/useProducts.ts` → `src/features/marketplace/hooks/`
- `src/lib/search.ts` → `src/features/marketplace/services/search.service.ts`
- `src/lib/geo.ts` → `src/features/marketplace/services/geo.service.ts`
- The product-related callables from `src/lib/firebase/functions.ts` →
  `src/features/marketplace/services/products.service.ts`

**Estimated effort:** 8 hours (largest feature).
**Risk:** Medium — many cross-feature imports.

### Step 4-8: Move the remaining features (vendors, payments, notifications, community, admin, legal)

Each follows the same pattern as Steps 2-3. Estimated 4-6 hours per
feature.

### Step 9: Move the app-shell

Move `src/App.tsx` → `src/app/App.tsx` and `src/main.tsx` →
`src/app/main.tsx`. Update `index.html` to point at the new
`src/app/main.tsx`.

**Estimated effort:** 1 hour.
**Risk:** Low.

### Step 10: Delete the old `src/hooks/` directory

After all features are moved, `src/hooks/` should only contain
cross-feature hooks (`useToast`, `useFocusTrap`, `usePWA`). Confirm
and delete any stragglers.

**Estimated effort:** 1 hour.

---

## ✅ Acceptance Criteria

The migration is complete when:

1. `src/App.tsx` (now `src/app/App.tsx`) is < 500 lines.
2. Every feature folder has its own `components/`, `hooks/`,
   `services/` subdirectories.
3. `src/lib/firebase/` remains the central Firebase layer (no
   feature imports the SDK directly).
4. Cross-feature imports go through `@app/`, `@features/`, `@lib/`
   aliases (no relative `../../../` paths).
5. `npm run typecheck && npm run lint && npm run build` all pass.
6. `npm run test:rules` passes (no test file paths changed).
7. `npm run test:e2e` passes (E2E selectors unchanged).
8. Bundle size unchanged or smaller (each feature folder enables
   better tree-shaking).

---

## 🚫 Anti-Goals

This migration does NOT:

- Change any user-facing behavior.
- Change any Cloud Function.
- Change any Firestore rule.
- Change any env var.
- Introduce any new dependency.
- Refactor any component's internal logic (only moves files +
  updates imports).

If any of those need to happen, they go in a separate PR.

---

## 📚 Why Feature-Folders?

The current "feature-flat" structure (all components in `src/components/`,
all hooks in `src/hooks/`, all libs in `src/lib/`) worked for the first
20 versions but is now showing strain:

- `src/components/` has 32 files — finding the right one is hard.
- `src/lib/` has 28 files — same problem.
- A change to "vendor verification" touches files in 4 different
  directories (component, hook, lib, schema) — easy to miss one.
- New contributors can't tell which files belong together.

Feature folders fix all of these: open `src/features/vendors/` and
see everything related to vendor verification in one place.
