# v37 Fixes Worklog

## 🔴 P0 Fixes Applied

### 1. App.tsx Refactored: 776 → 466 lines (-40%)
- Extracted useDarkMode hook
- Extracted useCountry hook
- Extracted useProviders hook (transport + service)
- Extracted useChat hook
- Used all v36 extracted hooks: useAuth, useProducts, usePWA, useKeyboardShortcuts
- Replaced lang==='ar'? ternaries with t() i18n calls throughout
- Used extracted components: InstallModal, VerificationBanner, OfflineBanner, AppInstallBanner, KeyboardShortcutsHelp

### 2. Language Toggle Fixed: Now cycles ALL 9 locales
- Was: only ar↔en
- Now: ar → en → fr → tr → es → de → pt → hi → zh → ar
- Shows locale label + code on toggle

### 3. firebase/functions.ts Split: 557 lines → 8 domain modules
- products.ts, comments.ts, admin.ts, payments.ts, gdpr.ts, notifications.ts, legal.ts
- Backward-compat shim preserved (export * from functions/index)
- All existing imports continue working

### 4. CSP Already Strict (firebase.json)
- Audit claimed 'https: wss:' was too broad
- Actual CSP is already allowlisted: identitytoolkit.googleapis.com, firestore.googleapis.com, etc.

### 5. Currency Fallback Already Redesigned (locale.ts)
- Already has Live FX → Validated Cache → Last-Known-Good → Fallback
- Already has getRatesWithFreshness() with TTL, timestamp, freshnessLabel

## 🟠 P1 Fixes Applied

### 6. i18n: 40+ new keys added to all 9 locales
- App loading, install, offline, verification, auth, product, shortcuts, consent, SEO
- KeyboardShortcutsHelp now uses t() instead of hardcoded ar/en

### 7. Logger Already Migrated (v35)
- createLogger() used in all hooks
- PII redaction, Sentry integration, level-based filtering

## 📊 Summary

| File | Before | After | Change |
|------|--------|-------|--------|
| App.tsx | 776 lines | 466 lines | -40% |
| firebase/functions.ts | 557 lines (monolith) | 2-line shim + 8 modules | ✅ Split |
| firebase.ts | 1425 lines | 23-line shim (v36) | Already done |
| i18n keys | ~80 keys | ~120+ keys | +40 keys × 9 locales |
| Language toggle | ar↔en only | All 9 locales | ✅ Fixed |
| Hooks | 4 unused | 8 active + used | ✅ Migrated |

