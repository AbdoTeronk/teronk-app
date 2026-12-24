import { createContext, useContext, type ReactNode } from 'react';

type LocaleContextType = { lang: 'ar' | 'en'; isRtl: boolean };

const LocaleCtx = createContext<LocaleContextType>({ lang: 'ar', isRtl: true });

export function LocaleProvider({ lang, children }: { lang: 'ar' | 'en'; children: ReactNode }) {
  const isRtl = lang === 'ar';
  return <LocaleCtx.Provider value={{ lang, isRtl }}>{children}</LocaleCtx.Provider>;
}

export function useLocaleContext() {
  return useContext(LocaleCtx);
}
