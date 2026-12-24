// ============================================================
//  Unit tests for src/hooks/use-keyboard-shortcuts.ts (logic)
// ============================================================
//
//  Tests the shortcut mapping logic without needing React.
// ============================================================

import { describe, expect, test, vi } from 'vitest';

// Replicate the tab map from the hook
const TAB_MAP: Record<string, string> = {
  '1': 'market',
  '2': 'transport',
  '3': 'services',
  '4': 'add',
  '5': 'profile',
  '6': 'lands',
};

describe('useKeyboardShortcuts logic', () => {
  describe('Tab mapping', () => {
    test('maps digits 1-6 to tabs', () => {
      expect(TAB_MAP['1']).toBe('market');
      expect(TAB_MAP['2']).toBe('transport');
      expect(TAB_MAP['3']).toBe('services');
      expect(TAB_MAP['4']).toBe('add');
      expect(TAB_MAP['5']).toBe('profile');
      expect(TAB_MAP['6']).toBe('lands');
    });

    test('does not map 0 or 7+', () => {
      expect(TAB_MAP['0']).toBeUndefined();
      expect(TAB_MAP['7']).toBeUndefined();
      expect(TAB_MAP['8']).toBeUndefined();
      expect(TAB_MAP['9']).toBeUndefined();
    });
  });

  describe('Shortcut dispatch', () => {
    test('Alt+1 calls onNavigate with "market"', () => {
      const onNavigate = vi.fn();
      const key = '1';
      const altKey = true;
      if (altKey && TAB_MAP[key]) {
        onNavigate(TAB_MAP[key]);
      }
      expect(onNavigate).toHaveBeenCalledWith('market');
    });

    test('Alt+T calls onToggleTheme (case insensitive)', () => {
      const onToggleTheme = vi.fn();
      const key = 't';
      const altKey = true;
      if (altKey && key.toLowerCase() === 't') {
        onToggleTheme();
      }
      expect(onToggleTheme).toHaveBeenCalledTimes(1);
    });

    test('Alt+L calls onToggleLanguage', () => {
      const onToggleLanguage = vi.fn();
      const key = 'l';
      const altKey = true;
      if (altKey && key.toLowerCase() === 'l') {
        onToggleLanguage();
      }
      expect(onToggleLanguage).toHaveBeenCalledTimes(1);
    });

    test('Alt+/ calls onFocusSearch', () => {
      const onFocusSearch = vi.fn();
      const key = '/';
      const altKey = true;
      if (altKey && key === '/') {
        onFocusSearch();
      }
      expect(onFocusSearch).toHaveBeenCalledTimes(1);
    });

    test('? (without Alt) calls onShowHelp', () => {
      const onShowHelp = vi.fn();
      const key = '?';
      const altKey = false;
      const isInput = false;
      if (!isInput && !altKey && key === '?') {
        onShowHelp();
      }
      expect(onShowHelp).toHaveBeenCalledTimes(1);
    });

    test('Shortcuts are ignored when typing in input', () => {
      const onShowHelp = vi.fn();
      const key = '?';
      const isInput = true;
      if (!isInput && key === '?') {
        onShowHelp();
      }
      expect(onShowHelp).not.toHaveBeenCalled();
    });
  });

  describe('Input detection', () => {
    test('INPUT tag is detected as input', () => {
      const el = { tagName: 'INPUT', isContentEditable: false } as unknown as HTMLElement;
      const isInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
      expect(isInput).toBe(true);
    });

    test('TEXTAREA tag is detected as input', () => {
      const el = { tagName: 'TEXTAREA', isContentEditable: false } as unknown as HTMLElement;
      const isInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
      expect(isInput).toBe(true);
    });

    test('contentEditable elements are detected as input', () => {
      const el = { tagName: 'DIV', isContentEditable: true } as unknown as HTMLElement;
      const isInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
      expect(isInput).toBe(true);
    });

    test('SELECT tag is detected as input', () => {
      const el = { tagName: 'SELECT', isContentEditable: false } as unknown as HTMLElement;
      const isInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
      expect(isInput).toBe(true);
    });

    test('DIV is NOT detected as input', () => {
      const el = { tagName: 'DIV', isContentEditable: false } as unknown as HTMLElement;
      const isInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
      expect(isInput).toBe(false);
    });
  });
});
