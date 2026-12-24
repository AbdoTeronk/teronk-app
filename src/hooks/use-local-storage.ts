// ============================================================
//  useLocalStorage — Unified localStorage hook
// ============================================================
//
//  Provides a reactive wrapper around localStorage with:
//    • Type-safe state management (generic <T>)
//    • Automatic JSON serialization/deserialization
//    • SSR safety (falls back to initialValue on server)
//    • Error handling for corrupted/invalid data
//    • Functional updates (like useState's functional setter)
//    • Stable setValue reference via useCallback
//
//  Usage:
//    const [value, setValue] = useLocalStorage<'light' | 'dark'>(
//      'theme',
//      'dark'
//    );
//    setValue(prev => prev === 'dark' ? 'light' : 'dark');
// ============================================================

import { useState, useEffect, useCallback } from 'react';
import { createLogger } from '../lib/logger';

const log = createLogger('useLocalStorage');

export function useLocalStorage<T>(
  key: string,
  initialValue: T,
): [T, (value: T | ((prev: T) => T)) => void] {
  // Initialize state from localStorage or fall back to initial value
  const [storedValue, setStoredValue] = useState<T>(() => {
    // Check if we're in a browser environment (SSR safety)
    if (typeof window === 'undefined') {
      return initialValue;
    }

    try {
      const item = window.localStorage.getItem(key);
      return item ? (JSON.parse(item) as T) : initialValue;
    } catch (error) {
      log.error(`Error reading localStorage key "${key}":`, error);
      return initialValue;
    }
  });

  // Sync with other tabs/windows via storage event
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === key && e.newValue !== null) {
        try {
          setStoredValue(JSON.parse(e.newValue) as T);
        } catch (error) {
          log.error(`Error parsing storage event for key "${key}":`, error);
        }
      }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [key]);

  // Return a stabilized setter that updates both React state and localStorage
  const setValue = useCallback(
    (value: T | ((prev: T) => T)) => {
      try {
        // Allow functional updates like useState
        const valueToStore =
          value instanceof Function ? value(storedValue) : value;

        setStoredValue(valueToStore);

        if (typeof window !== 'undefined') {
          window.localStorage.setItem(key, JSON.stringify(valueToStore));
        }
      } catch (error) {
        log.error(`Error setting localStorage key "${key}":`, error);
      }
    },
    [key, storedValue],
  );

  return [storedValue, setValue];
}

// ============================================================
//  Utility: Remove a key from localStorage
// ============================================================
export function removeLocalStorageItem(key: string): void {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(key);
  }
}

// ============================================================
//  Utility: Check if a key exists in localStorage
// ============================================================
export function hasLocalStorageKey(key: string): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(key) !== null;
}
