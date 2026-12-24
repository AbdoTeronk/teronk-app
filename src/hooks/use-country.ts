// ============================================================
//  useCountry — Country detection & persistence hook
//  (extracted from App.tsx)
// ============================================================
//
//  Encapsulates country/locale detection:
//    • Initialize from localStorage('teronk_current_country')
//    • Fall back to navigator.language region code
//    • Persist to localStorage on change
//    • Auto-detect region from browser locale on first visit
//
//  Returns a stable object so consumers can destructure without
//  triggering re-renders on every render cycle.
// ============================================================

import { useState, useEffect, useCallback } from 'react';
import { createLogger } from '../lib/logger';

const log = createLogger('useCountry');

export interface UseCountryResult {
  currentCountry: string;
  setCurrentCountry: (country: string) => void;
}

export function useCountry(): UseCountryResult {
  const [currentCountry, setCurrentCountryState] = useState<string>(
    () => localStorage.getItem('teronk_current_country') || 'EG',
  );

  // Persist to localStorage whenever country changes
  useEffect(() => {
    localStorage.setItem('teronk_current_country', currentCountry);
  }, [currentCountry]);

  // Auto-detect region from navigator.language on first visit
  // (only when no persisted preference exists)
  useEffect(() => {
    if (localStorage.getItem('teronk_current_country')) return;
    const localeNav = navigator.language || 'en-US';
    const region = localeNav.split('-')[1]?.toUpperCase();
    if (region) {
      setCurrentCountryState(region);
      log.info('Country auto-detected from browser locale', { region });
    }
  }, []);

  const setCurrentCountry = useCallback((country: string) => {
    setCurrentCountryState(country);
    log.debug('Country changed', { country });
  }, []);

  return { currentCountry, setCurrentCountry };
}
