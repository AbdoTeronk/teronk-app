// @ts-check
import tseslint from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'functions/lib/**', 'coverage/**'],
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'react-hooks': reactHooks,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'react-hooks/exhaustive-deps': 'warn',
      'react-hooks/rules-of-hooks': 'error',
      'eqeqeq': ['error', 'always', { null: 'ignore' }],
      'no-console': 'warn',
      'no-throw-literal': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-return-await': 'warn',
    },
  },
  {
    // AUDIT ADDITION: type-aware promise-safety pass. Requires
    // parserOptions.project (real type info, not just syntax), so it's
    // kept in its own block rather than merged into the block above —
    // that keeps the fast syntax-only lint the default for iteration
    // speed, with this stricter pass catching what it can't:
    //   - no-floating-promises: an async call with no await/.catch/void
    //     is either a silent-failure risk (unhandled rejection) or, worse,
    //     a UI state that never resolves if the promise rejects (several
    //     of both were found and fixed in this audit — see e.g.
    //     AddProductView.addMedia, VendorRatingModal, ProductDetailsView/
    //     ProfileView's clipboard-copy handlers, App.tsx's push-notification
    //     setup). Every genuinely-safe fire-and-forget call (the callee
    //     already catches its own errors) is marked with `void` rather
    //     than silenced project-wide, so this rule stays 'error' with zero
    //     exceptions and will catch the next one for real.
    //   - no-misused-promises: same idea, but for a Promise-returning
    //     function passed where a void-returning one is expected.
    //     `checksVoidReturn.attributes: false` deliberately excludes JSX
    //     event handlers (`onClick={async () => {...}}`) — React supports
    //     async handlers natively and this codebase uses that pattern
    //     ~100 times; flagging it would be pure noise, not a real risk.
    //     Everywhere else (non-JSX callback props, .forEach, etc.) still
    //     gets flagged, which is where a real bug would actually hide.
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
        project: './tsconfig.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      '@typescript-eslint': tseslint,
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
    },
  },
  {
    // src/lib/logger.ts is the app's ONE designated console sink — every
    // console.* call in it is behind an isDev/isProd guard by design (see
    // file header). Every other file must go through createLogger()
    // instead of calling console directly, so no-console stays 'warn'
    // (not disabled) everywhere else; this file alone is exempted.
    files: ['src/lib/logger.ts'],
    rules: {
      'no-console': 'off',
    },
  },
];
