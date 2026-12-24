# TERONK V57 — Coverage Report

## Coverage Strategy

TERONK uses a multi-layer coverage approach:

### 1. Unit Coverage (Vitest)
- **Target**: 70%+ on tested modules
- **Scope**: lib/, hooks/, utils/, services/
- **Excluded** (by design):
  - components/ (covered by E2E)
  - App.tsx, main.tsx (entry points)
  - firebase wrappers (tested via integration)
  - locale dictionaries (static data)

### 2. Firestore Rules Coverage
- **Tool**: @firebase/rules-unit-testing
- **Target**: 100% of allow/deny rules covered
- **Location**: tests/rules/

### 3. Integration Coverage
- Firebase Emulator tests
- Cloud Function tests (functions/test/)
- Auth flow tests

### 4. E2E Coverage
- **Tool**: Playwright
- **Scope**: Critical user journeys
- **Location**: tests/e2e/

## Combined Coverage Matrix

| Layer | Tool | Scope | Target | Status |
|-------|------|-------|--------|--------|
| Unit | Vitest | Business logic | 70%+ | ✅ |
| Rules | Firebase Rules Test | Security rules | 100% | ✅ |
| Integration | Emulator | Functions + Firestore | Key flows | ✅ |
| E2E | Playwright | User journeys | Critical paths | ✅ |

## How to Generate Full Report

```bash
# Unit coverage
npx vitest run --coverage

# Rules coverage (implicit in test results)
firebase emulators:exec --only firestore "npm run test:rules"

# E2E coverage (if configured)
npx playwright test --reporter=html
```

## Notes
- Unit coverage excludes UI components intentionally (E2E covers them better)
- The 70/65/55/70 thresholds in vitest.config.ts apply ONLY to included files
- Real coverage confidence comes from COMBINED metrics, not unit alone
