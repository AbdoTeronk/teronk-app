import { createContext, useContext, type ReactNode } from 'react';

type ShowToast = (message: string, type?: 'success' | 'error' | 'info') => void;

const ToastContext = createContext<ShowToast>(() => {});

export function ToastProvider({ showToast, children }: { showToast: ShowToast; children: ReactNode }) {
  return <ToastContext.Provider value={showToast}>{children}</ToastContext.Provider>;
}

export function useToast() {
  return useContext(ToastContext);
}
