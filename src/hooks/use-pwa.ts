// ============================================================
//  usePWA — PWA install + display mode + online status hook
// ============================================================
//
//  Encapsulates:
//    • beforeinstallprompt / appinstalled event tracking
//    • deferredPrompt state for the install CTA
//    • display-mode: standalone detection
//    • online/offline navigator state
//    • app-mode toggle (user can force app-mode UI even in browser)
//    • install progress state
// ============================================================

import { useState, useEffect, useCallback } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface UsePwaResult {
  isAppMode: boolean;
  isAppInstalled: boolean;
  deferredInstallPrompt: BeforeInstallPromptEvent | null;
  showInstallModal: boolean;
  installProgress: number;
  isInstalling: boolean;
  isOnline: boolean;
  setShowInstallModal: (show: boolean) => void;
  handleInstallApp: () => Promise<void>;
  handleToggleAppMode: () => void;
}

export function usePWA(): UsePwaResult {
  const isStandaloneNow =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true);
  const isSmallScreen =
    typeof window !== 'undefined' && window.innerWidth < 768;

  const [isAppMode, setIsAppMode] = useState<boolean>(() => {
    if (isStandaloneNow || isSmallScreen) {
      localStorage.removeItem('teronk_app_mode');
      return false;
    }
    return localStorage.getItem('teronk_app_mode') === 'true';
  });
  const [isAppInstalled, setIsAppInstalled] = useState<boolean>(() =>
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true,
  );
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showInstallModal, setShowInstallModal] = useState<boolean>(false);
  const [installProgress, setInstallProgress] = useState<number>(0);
  const [isInstalling, setIsInstalling] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState(() =>
    // Node 21+ exposes a global `navigator` object that does NOT implement
    // the browser-only `NavigatorOnLine` mixin (so `navigator.onLine` is
    // `undefined` instead of a boolean). Use `'onLine' in navigator` to
    // also cover that edge case (e.g. SSR / Node-based tests).
    typeof navigator !== 'undefined' && 'onLine' in navigator
      ? navigator.onLine
      : true,
  );

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsAppInstalled(true);
      setDeferredInstallPrompt(null);
      setIsAppMode(false);
      localStorage.removeItem('teronk_app_mode');
    };
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const handleInstallApp = useCallback(async () => {
    if (isAppInstalled) return;
    if (!deferredInstallPrompt) {
      setShowInstallModal(true);
      return;
    }
    setIsInstalling(true);
    setInstallProgress(20);
    await deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    setInstallProgress(100);
    setIsInstalling(false);
    setShowInstallModal(false);
    if (choice.outcome === 'accepted') {
      setIsAppInstalled(true);
      setIsAppMode(false);
      localStorage.removeItem('teronk_app_mode');
    }
    setDeferredInstallPrompt(null);
  }, [isAppInstalled, deferredInstallPrompt]);

  const handleToggleAppMode = useCallback(() => {
    setIsAppMode(prev => {
      const next = !prev;
      localStorage.setItem('teronk_app_mode', String(next));
      return next;
    });
  }, []);

  return {
    isAppMode,
    isAppInstalled,
    deferredInstallPrompt,
    showInstallModal,
    installProgress,
    isInstalling,
    isOnline,
    setShowInstallModal,
    handleInstallApp,
    handleToggleAppMode,
  };
}
