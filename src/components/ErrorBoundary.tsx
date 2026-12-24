import type { ReactNode } from 'react';
import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

import { createLogger } from '../lib/logger';
const log = createLogger('ErrorBoundary');

// V20: lazily reference Sentry so this module stays importable even if
// @sentry/react isn't installed (dev sandboxes without it). The
// captureException call is a no-op when Sentry isn't initialized.
let sentryCapture: ((err: Error, info?: Record<string, unknown>) => void) | null = null;
try {
  // Top-level await would block; a dynamic import is fine here because the
  // boundary is only constructed once at app bootstrap.
  import('@sentry/react').then((Sentry) => {
    sentryCapture = (err, info) => Sentry.captureException(err, { contexts: { react: info } });
  }).catch(() => { /* Sentry optional in dev */ });
} catch { /* ignore — module not installed */ }

// V48: Maximum consecutive resets before locking the error screen.
// Prevents infinite crash loops when a dynamic import (e.g. lazy-loaded
// ProductDetailsView) repeatedly fails (e.g. dev server disconnect).
const MAX_RESET_ATTEMPTS = 3;
const RESET_BACKOFF_MS = 2000;

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  /** Called when a reset is triggered — allows the parent to navigate away from the broken view. */
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
  resetCount: number;
  locked: boolean;
}

export class ErrorBoundary extends React.Component<Props, State> {
  private resetTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, resetCount: 0, locked: false };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    log.error('Error caught by boundary', { componentStack: errorInfo.componentStack }, error);
    // V48: Detect dynamic import failures specifically — these usually mean
    // the dev server disconnected or a module has a syntax error. Log extra
    // context to help debugging.
    if (error.message?.includes('Failed to fetch dynamically imported module')) {
      log.error('Dynamic import failure detected — likely dev server disconnect or network issue', undefined);
    }
    // V20: forward to Sentry if available. Complements
    // Sentry.withErrorBoundary in main.tsx — this catches errors that
    // bubble through nested boundaries the outer Sentry wrapper wouldn't
    // see, and carries the React component stack as context.
    if (sentryCapture) {
      sentryCapture(error, { componentStack: errorInfo.componentStack });
    }
  }

  reset = () => {
    if (this.resetTimer) {
      clearTimeout(this.resetTimer);
      this.resetTimer = null;
    }

    const newCount = this.state.resetCount + 1;

    // V48: If we've exceeded the max reset attempts, lock the error screen
    // to prevent an infinite crash loop. The user must do a full page reload.
    if (newCount > MAX_RESET_ATTEMPTS) {
      this.setState({ locked: true });
      return;
    }

    // Notify parent (e.g. App.tsx) so it can navigate to a safe view
    // before we clear the error state. This prevents immediately
    // re-rendering the same broken lazy-loaded component.
    this.props.onReset?.();

    // V48: Add backoff between resets to give the dev server time to
    // reconnect or the network to recover.
    const delay = Math.min(RESET_BACKOFF_MS * newCount, 8000);
    this.resetTimer = setTimeout(() => {
      this.setState({ hasError: false, error: null, resetCount: newCount });
    }, delay);
  };

  handleFullReload = () => {
    // V48: Full page reload as last resort — clears all React state,
    // re-fetches all modules, and re-establishes the Vite HMR connection.
    window.location.reload();
  };

  componentWillUnmount() {
    if (this.resetTimer) {
      clearTimeout(this.resetTimer);
      this.resetTimer = null;
    }
  }

  render() {
    const lang = (typeof window !== 'undefined' ? localStorage.getItem('teronk_lang') : null) || 'ar';
    const isEn = lang === 'en';

    if (this.state.hasError) {
      return (
        this.props.fallback || (
          <div className="min-h-screen bg-gradient-to-b from-surface to-surface-container flex flex-col items-center justify-center gap-6 p-4">
            <div className="text-center">
              <AlertTriangle className="w-16 h-16 text-error mx-auto mb-4" />
              <h1 className="text-2xl font-bold text-on-surface mb-2">
                {isEn ? 'An unexpected error occurred' : 'حدث خطأ غير متوقع'}
              </h1>
              <p className="text-sm text-on-surface-variant max-w-md mb-6">
                {this.state.error?.message || (isEn ? 'An error occurred while loading the app. Please try again.' : 'حدث خطأ أثناء تحميل التطبيق. يرجى إعادة المحاولة.')}
              </p>
            </div>

            {/* V48: Show different actions based on reset count and lock state */}
            {!this.state.locked ? (
              <>
                <button
                  onClick={this.reset}
                  className="flex items-center gap-2 px-6 py-3 bg-primary text-on-primary rounded-xl font-bold hover:bg-primary/90 transition-all"
                >
                  <RotateCcw className="w-4 h-4" />
                  {isEn ? 'Try again' : 'إعادة المحاولة'}
                </button>
                <button
                  onClick={this.handleFullReload}
                  className="text-xs text-on-surface-variant hover:text-on-surface underline transition-colors"
                >
                  {isEn ? 'Full page reload' : 'إعادة تحميل كاملة'}
                </button>
                {this.state.resetCount > 0 && (
                  <p className="text-3xs text-on-surface-variant">
                    {isEn
                      ? `Attempt ${this.state.resetCount} of ${MAX_RESET_ATTEMPTS}`
                      : `محاولة ${this.state.resetCount} من ${MAX_RESET_ATTEMPTS}`}
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-xs text-error font-semibold">
                  {isEn
                    ? 'Multiple recovery attempts failed. Please do a full page reload.'
                    : 'فشلت محاولات الاسترداد المتعددة. يرجى إعادة تحميل الصفحة بالكامل.'}
                </p>
                <button
                  onClick={this.handleFullReload}
                  className="flex items-center gap-2 px-6 py-3 bg-error text-on-error rounded-xl font-bold hover:bg-error/90 transition-all"
                >
                  <RotateCcw className="w-4 h-4" />
                  {isEn ? 'Reload page' : 'إعادة تحميل الصفحة'}
                </button>
              </>
            )}

            {import.meta.env?.DEV && (
              <details className="max-w-2xl text-start">
                <summary className="cursor-pointer text-xs text-on-surface-variant font-mono mb-2">
                  {isEn ? 'Technical details (dev only)' : 'تفاصيل الخطأ (تطوير فقط)'}
                </summary>
                <pre className="bg-surface-variant p-3 rounded text-3xs overflow-auto max-h-48 text-error">
                  {this.state.error?.stack}
                </pre>
              </details>
            )}
          </div>
        )
      );
    }

    return this.props.children;
  }
}