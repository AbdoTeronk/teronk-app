# V21 Phase 32 — Migration Guide: extract `functions/src/index.ts` into `shared/`

This guide documents how to incrementally refactor `functions/src/index.ts`
(~4100 lines, 27 onCall functions + 8 triggers/schedules) to import from the
new `functions/src/shared/` modules (types, validation, security, errors)
introduced in V21 Phase 32.

## Why refactor?

`functions/src/index.ts` is a single-file Cloud Functions entry point. It
works, but it has three costs that grow with every new callable:

1. **Duplication.** The RBAC matrix `ROLE_PERMISSIONS` is declared in
   `index.ts`, mirrored in `firestore.rules`, mirrored again in
   `src/types.ts`, and re-mirrored in `tests/unit/rbac.test.ts`. A change
   to any one site requires manually updating the other three. The
   `shared/` modules give ONE TypeScript source-of-truth that the rules
   test can parity-check against.

2. **Inconsistent error codes.** Each callable throws `HttpsError`
   directly with an Arabic message string. The same logical error (e.g.
   "user not found") is thrown as `not-found` in one callable and
   `invalid-argument` in another. The `shared/errors.ts` typed hierarchy
   maps each logical error to a canonical HttpsError code via
   `toHttpsError(error)`.

3. **No shared input-validation grammar.** Each callable re-implements
   the same `assertString` / `assertDocId` / `assertUrl` inline. The
   `shared/validation.ts` helpers extract these into a single importable
   surface, and the `src/lib/schemas/` Zod schemas (V21 Phase 33) mirror
   the same constraints for client-side forms.

## What `shared/` is and is NOT

- **IS** a reference module: it documents the canonical contract for the
  types, validators, RBAC matrix, and error classes that index.ts uses
  today.
- **IS** importable by new code (tests, future callables, the Zod
  schemas).
- **IS NOT** imported by index.ts today. That's the migration this guide
  describes.
- **IS NOT** a runtime dependency of any deployed callable today. The
  production bundle is unchanged.

## Migration strategy: callable-by-callable

The migration is designed to be **incremental and reversible**. Each step
lands a small, independently-testable diff. Do NOT attempt a single
"big-bang" rewrite of index.ts — the file is too large to review in one PR.

### Step 0: Add a parity test (already done in V21-QUALITY Phase 8)

`tests/unit/rbac.test.ts` already asserts the `ROLE_PERMISSIONS` matrix is
monotonic + matches the documented 13-permission set. The rules test
`tests/firestore.rules.test.ts` already asserts the firestore.rules
`hasAdminPermission` matches `ROLE_PERMISSIONS`. Before starting the
migration, run both:

```bash
npx vitest run tests/unit/rbac.test.ts
npm run test:rules   # boots the emulator, runs firestore.rules.test.ts
```

Both must pass. They're your safety net for the migration.

### Step 1: Replace the inline `ROLE_PERMISSIONS` declaration (lowest risk)

In `functions/src/index.ts:102-111`, the matrix is declared as a `const`.
Replace the declaration with an import:

```typescript
// Before:
type AdminRole = 'super_admin' | 'admin' | 'moderator';
const ROLE_PERMISSIONS: Record<AdminRole, readonly string[]> = { ... };

// After:
import { ROLE_PERMISSIONS, type AdminRole } from './shared';
```

Risk: low. The semantics are identical (the `shared/security.ts` copy is
byte-identical). The change is one import + one deletion.

Verification: `npx vitest run tests/unit/rbac.test.ts` must still pass
(it asserts the matrix shape, not the source location). The rules test
must still pass (it asserts firestore.rules parity, which is unchanged).

### Step 2: Replace the inline validation helpers (medium risk)

In `functions/src/index.ts:270-348`, the validators `assertString`,
`assertDocId`, `assertUrl` (as `isValidHttpUrl`), `isCloudinaryOwnedUrl`
are declared. Replace each declaration with an import:

```typescript
// Before:
function assertString(value: unknown, field: string, max: number, required = false): string | null { ... }
function assertDocId(value: unknown, field: string, max = 128, required = false): string | null { ... }
function isValidHttpUrl(value: string, allowedHosts?: string[]): boolean { ... }
function isCloudinaryOwnedUrl(value: string, uid: string, folder: string, resourceType: 'image' | 'video' = 'image'): boolean { ... }

// After:
import {
  assertString,
  assertDocId,
  assertUrl,
  isCloudinaryOwnedUrl,
} from './shared';
```

Note: `isValidHttpUrl` is currently used as a boolean predicate (it returns
`boolean`), but the shared `assertUrl` THROWS instead. There are two
options:

- **Option A (recommended):** Keep `isValidHttpUrl` as a thin wrapper that
  calls `assertUrl` inside a try/catch and returns `false` on throw. This
  preserves the existing call sites that expect a boolean.
- **Option B:** Migrate every `isValidHttpUrl` call site to use `assertUrl`
  + try/catch. More invasive, but eliminates the wrapper.

Risk: medium. The validators are called from every input-validating
callable, so a behavior change would break many tests. Mitigation: the
shared copies are byte-identical to the inline versions (verified by
reading both side-by-side).

Verification: run the full rules test + e2e suite after this step. The
e2e CRUD-security spec exercises every callable's validation path.

### Step 3: Replace the inline rate-limit helpers (medium risk)

In `functions/src/index.ts:199-268`, `RATE_WINDOWS`, `readRateLimit`, and
`writeRateLimit` are declared. The shared module documents the SIGNATURE
but does NOT include the implementation (it depends on the `db` Firestore
singleton, which isn't importable without pulling in firebase-admin).

To migrate, you'd need to:

1. Move the `db` singleton into a separate `functions/src/shared/db.ts`
   module (initialized once at module load).
2. Move `readRateLimit` / `writeRateLimit` into
   `functions/src/shared/rate-limit.ts`, importing `db` from the new
   module.
3. Update index.ts to import them.

Risk: medium-high. The `db` singleton is used by ~80% of the file. The
move itself is mechanical, but a circular-import issue (index.ts imports
`db.ts`, which imports `firebase-admin`, which initializes the app) needs
careful testing.

### Step 4: Adopt the typed error classes (highest risk, highest value)

Today, every callable throws `HttpsError` directly. The migration:

1. Add a top-level try/catch in each callable that wraps the body and
   re-throws via `toHttpsError(err)`:

   ```typescript
   export const createProduct = onCall(MUTATION_CALL_OPTIONS, async (req) => {
     try {
       // ... existing body ...
     } catch (err) {
       throw toHttpsError(err);
     }
   });
   ```

2. Inside each callable, replace `throw new HttpsError('invalid-argument',
   '...')` with `throw new ValidationError('...')` (etc.).

Risk: high. The user-facing Arabic message strings MUST stay the same
(translations depend on them). Mitigation: do this one callable at a
time, with the e2e suite as the regression net.

### Step 5: Adopt the shared types (lowest risk, lowest value)

Today, index.ts uses `Record<string, unknown>` for callable inputs and
inline anonymous interfaces for outputs. The shared types
(`UserProfile`, `Product`, etc.) are documentation-grade; adopting them
is mechanical but only marginally improves type-safety (the inline
assertions already do the runtime validation).

Skip this step unless you're already in the file for another reason.

## Testing strategy per step

After each step, run the full test pyramid:

```bash
# 1. Static guards (instant):
bash tests/grep-no-legacy-admin.rules.sh firestore.rules
bash tests/grep-no-unsigned-preset.sh src
bash tests/grep-appcheck-enforced.sh functions/src/index.ts

# 2. Unit tests (seconds):
npx vitest run tests/unit/

# 3. Rules tests (emulator, ~30s):
npm run test:rules

# 4. E2E (Playwright, minutes):
npm run test:e2e

# 5. Type check:
npm run typecheck
(cd functions && npm run typecheck)
```

All five must pass before the next step begins.

## Rollback

Each step is a single PR. If a step regresses, revert the PR — the
shared modules are pure additions, so reverting an index.ts change
doesn't break them.

## Out of scope

- Refactoring `firestore.rules` to import from TypeScript (impossible —
  rules are a separate CEL-like language). The rules test is the parity
  check.
- Refactoring `src/types.ts` to import from `functions/src/shared/`. The
  client bundle can't import `firebase-admin` types, so the client-side
  types in `src/types.ts` stay where they are.
- Refactoring the React components to use the shared types. The
  components import from `src/types.ts`, which is unchanged.

## Migration completion criteria

The migration is "done" when:

1. `functions/src/index.ts` imports `ROLE_PERMISSIONS`, the validation
   helpers, the rate-limit helpers, and the typed error classes from
   `./shared`.
2. `functions/src/index.ts` no longer declares any of those inline.
3. Every callable wraps its body in a `try/catch` that re-throws via
   `toHttpsError(err)`.
4. The unit, rules, and e2e test suites all pass.
5. The line count of `functions/src/index.ts` has dropped by ~150-200
   lines (the deleted inline declarations).
