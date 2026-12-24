// ============================================================
//  V50 — vitest configuration for Firebase Rules tests
// ============================================================
//
//  This config is specifically for tests/rules/ which require
//  the Firestore emulator to be running. The main vitest.config.ts
//  is for unit tests (tests/unit/) that don't need emulators.
//
//  Usage:
//    firebase emulators:exec --only firestore "vitest run --config vitest.rules.config.ts"
//    npm run test:rules
// ============================================================

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Only include rules test files
    include: ['tests/rules/**/*.test.ts'],
    environment: 'node',
    globals: false,
    // Rules tests can take longer (emulator communication)
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // All rules test files share a single Firestore emulator instance and call clearFirestore()
    fileParallelism: false,
    // Isolate each test for clean Firestore state
    isolate: true,
    // Setup file for emulator connection
    setupFiles: ['./tests/rules/_helpers.ts'],
  },
});
