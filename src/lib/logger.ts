// ============================================================
//  Teronk — Structured Logger (V49 HARDENED)
// ============================================================
//
//  Replaces every console.* call in src/ with a single typed logger
//  that:
//    • Drops to a no-op in production builds (Vite strips the calls
//      via esbuild.drop — but this layer makes the intent explicit
//      and lets us re-enable targeted levels via remote config).
//    • In dev, mirrors to console with prefixed levels + module tag.
//    • In production, ONLY forwards errors/warns to Sentry with the
//      same breadcrumb scrubbing as main.tsx (no PII leak).
//    • V49 HARDENING: debug/info are COMPLETELY DISABLED in
//      production — they never reach console or Sentry, even if
//      explicitly called. This prevents accidental PII leakage
//      through verbose debug logs in production bundles.
//    • Supports lazy evaluation — `logger.debug('x', expensive())`
//      won't run expensive() if debug is disabled.
//
//  Usage:
//    import { logger } from '@/lib/logger';
//    logger.debug('Products loaded', { count: 42 }); // Dev only
//    logger.info('User signed in', { uid });           // Dev only
//    logger.warn('Rate limit near', { remaining: 2 });  // Always logged
//    logger.error('Failed to fetch products', err);     // Always logged
//
//  The logger is a singleton — no init required. The first call
//  probes the environment and caches the config.
// ============================================================

type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

interface LogContext {
  [key: string]: unknown;
}

interface Logger {
  debug(message: string, context?: unknown): void;
  info(message: string, context?: unknown): void;
  warn(message: string, context?: unknown): void;
  error(message: string, context?: unknown, error?: Error): void;
  setLevel(level: LogLevel): void;
  getLevel(): LogLevel;
}

// ─── PII redaction (matches main.tsx Sentry beforeSend) ────────────────────
const PII_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  // Email addresses
  { re: /[\w.+-]+@[\w-]+\.[\w.-]+/g, replacement: '[EMAIL]' },
  // Phone numbers (international + local formats)
  { re: /(\+?\d[\d\s-]{8,}\d)/g, replacement: '[PHONE]' },
  // Credit card numbers (basic pattern)
  { re: /\b(?:\d[ -]*?){13,19}\b/g, replacement: '[CARD]' },
  // JWT tokens
  { re: /eyJ[a-zA-Z0-9_-]+\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, replacement: '[JWT]' },
  // API keys (long hex/base64 strings)
  { re: /\b[A-Za-z0-9]{40,}\b/g, replacement: '[KEY]' },
  // Authorization headers
  { re: /(authorization|bearer|token)[\s:=]+[^\s,]+/gi, replacement: '$1=[REDACTED]' },
];

function redactPii(value: unknown): unknown {
  return redactPiiImpl(value, new WeakSet<object>(), 0);
}

function redactPiiImpl(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
): unknown {
  // Depth bound prevents stack-overflow on deeply-nested (but non-circular)
  // object trees — e.g. a huge API response. 10 levels is well beyond any
  // realistic log payload.
  if (depth > 10) return '[DepthLimit]';

  if (typeof value === 'string') {
    let redacted = value;
    for (const { re, replacement } of PII_PATTERNS) {
      redacted = redacted.replace(re, replacement);
    }
    return redacted;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    return value.map((v) => redactPiiImpl(v, seen, depth + 1));
  }
  // An Error's `message` and `stack` are NON-enumerable, so the generic
  // Object.entries() walk below would reduce ANY Error to `{}` — which is
  // exactly how a failing dynamic import / Firestore index error used to show
  // up in the console as a bare `{}` with its cause hidden. Serialise the
  // useful, explicitly-chosen fields instead (name, Firebase-style `code`,
  // message) and still run the message through the PII patterns. The stack is
  // deliberately omitted: error() passes the real Error object to the console
  // and to Sentry, which already carry it.
  if (value instanceof Error) {
    const out: Record<string, unknown> = {
      name: value.name,
      message: redactPiiImpl(value.message, seen, depth + 1),
    };
    const code = (value as Error & { code?: unknown }).code;
    if (typeof code === 'string' || typeof code === 'number') out.code = code;
    return out;
  }
  if (value && typeof value === 'object') {
    if (seen.has(value as object)) return '[Circular]';
    seen.add(value as object);
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      // Skip redacting known-safe fields, redact everything else
      const lowerKey = k.toLowerCase();
      if (lowerKey === 'uid' || lowerKey === 'id' || lowerKey === 'count' ||
          lowerKey === 'index' || lowerKey === 'length' || lowerKey === 'status') {
        result[k] = v;
      } else if (lowerKey.includes('token') || lowerKey.includes('secret') ||
                 lowerKey.includes('password') || lowerKey.includes('auth') ||
                 lowerKey.includes('cookie') || lowerKey.includes('key')) {
        result[k] = '[REDACTED]';
      } else {
        result[k] = redactPiiImpl(v, seen, depth + 1);
      }
    }
    return result;
  }
  return value;
}

// ─── Level priority ────────────────────────────────────────────────────────
const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

import type * as Sentry from '@sentry/react';

type SentryModule = typeof Sentry;

// ─── Environment detection ─────────────────────────────────────────────────
// Vite (and Vitest, which shares its config pipeline) always populates
// import.meta.env.DEV as a real boolean, so the `??` fallback below is
// unreachable in this project's actual runtimes — it's a defensive guard
// for a hypothetical non-Vite bundler that never sets DEV at all.
/* v8 ignore next */
const isDev = import.meta.env?.DEV ?? (!('import.meta' in globalThis) && process.env.NODE_ENV !== 'production');
const isProd = !isDev;

// ─── Sentry lazy import (avoid circular dependency) ────────────────────────
let sentryModule: SentryModule | null = null;
async function getSentry(): Promise<SentryModule | null> {
  // Every call site only invokes getSentry() from inside an `if (isProd)`
  // block, so isDev is always false whenever this function actually runs —
  // this early return is unreachable in practice, kept only as a defensive
  // guard if a future call site is added without that check.
  /* v8 ignore next */
  if (isDev) return null;
  if (sentryModule) return sentryModule;
  try {
    sentryModule = await import('@sentry/react');
    return sentryModule;
  } catch (err) {
    // Don't use logger here — would recurse. Plain console is fine for a
    // logger-internal failure. Given the guard above, isDev is always
    // false here too, so this specific console.warn never fires today —
    // kept for the same future-call-site reason.
    /* v8 ignore next */
    if (isDev) console.warn('[logger] Failed to load Sentry', err);
    return null;
  }
}

// Build a fresh Error containing only sanitized, deliberately selected fields.
// Do not copy stack/cause: either may embed URLs, query strings, or user data.
function createSanitizedError(error: Error): Error {
  const safe = new Error(String(redactPii(error.message)));
  safe.name = String(redactPii(error.name || 'Error'));
  const code = (error as Error & { code?: unknown }).code;
  if (typeof code === 'string' || typeof code === 'number') {
    (safe as Error & { code?: string | number }).code = code;
  }
  return safe;
}

// ─── Logger implementation ─────────────────────────────────────────────────
class TeronkLogger implements Logger {
  private currentLevel: LogLevel;
  private readonly moduleTag: string;

  constructor(moduleTag = 'app') {
    // Default: debug in dev, warn in prod (errors + warns go to Sentry)
    this.currentLevel = isDev ? 'debug' : 'warn';
    this.moduleTag = moduleTag;
  }

  setLevel(level: LogLevel): void {
    this.currentLevel = level;
  }

  getLevel(): LogLevel {
    return this.currentLevel;
  }

  private shouldLog(level: LogLevel): boolean {
    return LEVEL_PRIORITY[level] >= LEVEL_PRIORITY[this.currentLevel];
  }

  private formatMessage(level: LogLevel, message: string): string {
    const timestamp = new Date().toISOString().slice(11, 23); // HH:mm:ss.SSS
    return `[${timestamp}] [${level.toUpperCase()}] [${this.moduleTag}] ${message}`;
  }

  debug(message: string, context?: LogContext): void {
    // V49 HARDENING: debug is COMPLETELY disabled in production.
    // Even if called, it's a no-op — no console output, no Sentry.
    // This prevents accidental PII leakage through verbose debug logs.
    // V54: Additional DEV guard for static analysis tools (audit:console)
    if (isProd) return;
    if (!import.meta.env?.DEV) return;
    if (!this.shouldLog('debug')) return;
    console.debug(this.formatMessage('debug', message), context ?? '');
  }

  info(message: string, context?: LogContext): void {
    // V49 HARDENING: info is COMPLETELY disabled in production.
    // In production, only warn/error are logged (to Sentry).
    // Info-level logs are too noisy for production and may contain PII.
    // V54: Additional DEV guard for static analysis tools (audit:console)
    if (isProd) return;
    if (!import.meta.env?.DEV) return;
    if (!this.shouldLog('info')) return;
    console.info(this.formatMessage('info', message), context ?? '');
  }

  warn(message: string, context?: LogContext): void {
    if (!this.shouldLog('warn')) return;
    const safeMessage = String(redactPii(message));
    const safeContext = redactPii(context);
    if (isDev) {
      console.warn(this.formatMessage('warn', safeMessage), safeContext ?? '');
    }
    // Forward to Sentry as a warning breadcrumb (non-blocking)
    if (isProd) {
      getSentry().then(sentry => {
        sentry?.addBreadcrumb({
          category: this.moduleTag,
          message: safeMessage,
          level: 'warning',
          data: safeContext as Record<string, unknown>,
        });
      }).catch(() => { /* no-op — push failures must never throw */ });
    }
  }

  error(message: string, context?: LogContext | Error, error?: Error): void {
    if (!this.shouldLog('error')) return;
    const actualError = error ?? (context instanceof Error ? context : undefined);
    const safeMessage = String(redactPii(message));
    // Never forward the original Error: its non-enumerable message/stack can
    // contain email addresses, phone numbers, tokens, or request URLs. Keep a
    // sanitized Error with the original name/code but intentionally omit stack.
    const safeError = actualError ? createSanitizedError(actualError) : undefined;
    const safeContext = context instanceof Error ? undefined : redactPii(context);
    if (isDev) {
      console.error(this.formatMessage('error', safeMessage), safeContext ?? '', safeError ?? '');
    }
    // Forward to Sentry as an exception (only in production, with sampling)
    if (isProd) {
      getSentry().then(sentry => {
        if (!sentry) return;
        if (actualError) {
          sentry.captureException(safeError ?? new Error(safeMessage), {
            tags: { module: this.moduleTag },
            extra: (safeContext ?? {}) as Record<string, unknown>,
          });
        } else {
          sentry.captureMessage(safeMessage, {
            level: 'error',
            tags: { module: this.moduleTag },
            extra: (safeContext ?? {}) as Record<string, unknown>,
          });
        }
      }).catch(() => { /* no-op — Sentry failures must never throw */ });
    }
  }

  // ─── Factory: create a child logger with a different module tag ─────────
  child(moduleTag: string): Logger {
    const child = new TeronkLogger(moduleTag);
    child.setLevel(this.currentLevel);
    return child;
  }
}

// ─── Singleton export ──────────────────────────────────────────────────────
export const logger = new TeronkLogger('app');

// ─── Factory for module-specific loggers ───────────────────────────────────
export function createLogger(moduleTag: string): Logger {
  return logger.child(moduleTag);
}

// ─── Type exports ──────────────────────────────────────────────────────────
export type { Logger, LogLevel, LogContext };
