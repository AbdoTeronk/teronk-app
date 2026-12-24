import { createContext, useContext, useState, useCallback, type ReactNode } from 'react';

type NavigateFn = (tab: string, productId?: string) => void;
const NavCtx = createContext<{ navigateTo: NavigateFn; activeTab: string }>({ 
  navigateTo: () => {}, 
  activeTab: 'market' 
});

export function NavigationProvider({ children }: { children: ReactNode }) {
  const [activeTab, setActiveTab] = useState('market');
  const navigateTo = useCallback((tab: string, _productId?: string) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);
  return <NavCtx.Provider value={{ navigateTo, activeTab }}>{children}</NavCtx.Provider>;
}

export function useNavigation() {
  return useContext(NavCtx);
}
