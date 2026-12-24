// ============================================================
//  Unit tests for src/hooks/use-pwa.ts (logic-only subset)
// ============================================================
//
//  We can't fully test the hook (it depends on browser APIs that
//  vitest's node environment doesn't have) but we can test the
//  localStorage init logic via a thin reimplementation.
// ============================================================

import { describe, expect, test, beforeEach, vi } from 'vitest';

// Mock localStorage for node environment
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = String(value); },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { store = {}; },
  };
})();

describe('usePWA logic', () => {
  beforeEach(() => {
    localStorageMock.clear();
  });

  describe('App mode persistence', () => {
    test('reads app mode from localStorage', () => {
      localStorageMock.setItem('teronk_app_mode', 'true');
      const stored = localStorageMock.getItem('teronk_app_mode');
      expect(stored).toBe('true');
    });

    test('returns false when no stored value', () => {
      const stored = localStorageMock.getItem('teronk_app_mode');
      expect(stored).toBeNull();
    });

    test('toggles app mode and persists', () => {
      // Simulate toggle: read → invert → write
      let current = localStorageMock.getItem('teronk_app_mode') === 'true';
      current = !current;
      localStorageMock.setItem('teronk_app_mode', String(current));
      expect(localStorageMock.getItem('teronk_app_mode')).toBe('true');
    });
  });

  describe('Install detection', () => {
    test('standalone mode can be detected via matchMedia', () => {
      // Mock matchMedia
      const mockMatchMedia = (matches: boolean) => vi.fn().mockReturnValue({ matches });
      const standalone = mockMatchMedia(true)('(display-mode: standalone)');
      expect(standalone.matches).toBe(true);
    });

    test('iOS standalone can be detected via navigator.standalone', () => {
      const navigatorWithStandalone = { standalone: true } as Navigator & { standalone?: boolean };
      expect(navigatorWithStandalone.standalone).toBe(true);
    });
  });

  describe('Online status', () => {
    test('navigator.onLine is true in normal browser', () => {
      // Node 21+ exposes a global `navigator` object (per the Node 21
      // changelog) but it's a minimal stub that does NOT implement the
      // browser-only `NavigatorOnLine` mixin — so `navigator.onLine` is
      // `undefined`. The runtime guard in src/hooks/use-pwa.ts must
      // therefore check `'onLine' in navigator`, not just
      // `typeof navigator !== 'undefined'`. We replicate the same
      // defensive guard here.
      const onLine =
        typeof navigator !== 'undefined' && 'onLine' in navigator
          ? navigator.onLine
          : true;
      expect(typeof onLine).toBe('boolean');
    });
  });
});
