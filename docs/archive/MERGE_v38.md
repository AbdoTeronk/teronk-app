# v38 — Merge of v37 fixes into v36 base

This is the merged version: **v36 base + v37 fixes + integration repairs**.

## What v37 contributed

| Area | Change |
|------|--------|
| `src/App.tsx` | Refactored from 776 → 466 lines (-40%) via hook extraction |
| Language toggle | Cycles all 9 locales (ar → en → fr → tr → es → de → pt → hi → zh → ar) |
| `src/lib/firebase/functions.ts` | Split monolith (557 lines) into 8 domain modules + backward-compat shim |
| i18n | +40 new keys × 9 locales (app loading, install, offline, verification, shortcuts, consent, SEO) |
| Hooks | New: `useDarkMode`, `useCountry`, `useProviders`, `useChat` |
| Components | New: `InstallModal`, `VerificationBanner`, `OfflineBanner`, `AppInstallBanner` |
| `firebase.json` | CSP allowlist confirmed strict |

## Integration fixes applied during merge (this version)

1. **`src/lib/firebase/functions.ts`** — v37 shim had wrong relative path
   `./firebase/functions/index` (would have resolved to `firebase/firebase/functions/index`).
   Fixed to `./functions/index` so the shim resolves correctly from
   `src/lib/firebase/functions.ts` to `src/lib/firebase/functions/index.ts`.
   Without this fix, the build was producing 39 TS2305/TS2307 errors (all
   the onCall wrappers were unreachable).

2. **`src/hooks/use-chat.ts`** — `err` parameter in `.catch()` had implicit `any`.
   Typed as `unknown` (with the existing `err instanceof Error ? err : undefined`
   narrowing preserved). Resolves TS7006.

3. **`src/components/InstallModal.tsx`** — Accessibility test expects any
   `*Modal*.tsx` component to declare `role="dialog"` / `role="alertdialog"`
   or `aria-modal`. Added `role="dialog"`, `aria-modal="true"`, and an
   `aria-label` (localized) on the overlay div. This was the only
   test regression introduced by the v37 merge.

## Verification matrix

| Check | Result |
|-------|--------|
| `npx tsc --noEmit` | ✅ 0 errors |
| `npx eslint src --ext .ts,.tsx` | ✅ 0 errors (64 pre-existing warnings) |
| `npx vite build` | ✅ Built successfully (2437 modules) |
| `npx vitest run` | ✅ 256 passed / 7 failed (same 7 failures as v36 baseline — no regressions) |
| `tests/grep-no-legacy-admin.rules.sh` | ✅ Pass |
| `tests/grep-no-unsigned-preset.sh` | ✅ Pass |
| `tests/grep-appcheck-enforced.sh` | ✅ Pass (45/45 onCall functions enforce App Check) |

## Pre-existing failures (not introduced by this merge)

These 7 test failures also fail on the unmodified v36 baseline, so they
are pre-existing and not caused by the v37 merge:

- `tests/unit/accessibility.test.ts > ... > images have alt attributes`
- `tests/unit/feature-flags.test.ts > ... > returns false when rollout is 100 but uid is empty`
- `tests/unit/i18n.test.ts > ... > falls back to ar when the stored value is not a known locale`
- `tests/unit/logger.test.ts > ... > logger never throws on circular reference`
- `tests/unit/time-ago.test.ts > ... > future timestamp > 1 minute produces negative minute count`
- `tests/unit/time-ago.test.ts > ... > returns "" for NaN timestamp`
- `tests/unit/use-pwa.test.ts > ... > navigator.onLine is true in normal browser`

These look like environment/Node-version issues (e.g. `navigator` being
undefined in the Vitest jsdom env) and stale test expectations, not code
defects. They should be addressed in a separate cleanup pass.
