// ============================================================
//  V24-C1 — OpenTelemetry tracing utilities for Cloud Functions
// ============================================================
//
//  This module exposes a thin wrapper over the @opentelemetry/api surface
//  so domain modules (search, payments, etc.) can wrap their hot paths in
//  named spans WITHOUT taking a hard dependency on a specific SDK.
//
//  ── How this gets wired to a real backend ─────────────────────────────────
//  @sentry/node v11 (upgraded from v8 in V70 R3) has BUILT-IN OpenTelemetry support: when Sentry.init()
//  runs (functions/src/config.ts line 53-97), it registers an OTel
//  tracer provider that auto-exports spans as Sentry Performance
//  transactions. So when SENTRY_DSN is set, every span created via
//  `withSpan` / `withSpanAsync` here automatically appears in the Sentry
//  Performance UI — NO additional SDK setup, NO OTLP collector needed.
//
//  For Google Cloud Trace export (separate from Sentry), operators set
//  the OTEL_EXPORTER_OTLP_ENDPOINT env var + deploy a NodeSDK preload
//  that registers a TracerProvider sending to Cloud Trace. That is a
//  deployment-time decision (env vars + a --require flag on the Node
//  process), NOT a code change here. Documented in docs/RUNBOOK.md as
//  a deployment follow-up.
//
//  ── Dev mode (no SDK initialized) ─────────────────────────────────────────
//  When no SDK is registered (local emulator, tests, SENTRY_DSN unset),
//  `trace.getTracer(...)` returns a no-op tracer whose .startSpan() returns
//  a NonRecordingSpan. All the helpers below degrade to zero-overhead
//  pass-throughs — no exception, no console spam, no perf cost. This is
//  the official OTel API contract for unconfigured environments.
//
//  ── Usage ─────────────────────────────────────────────────────────────────
//  Sync:
//    import { withSpan } from '../system/telemetry.js';
//    const result = withSpan('cache.lookup', () => cache.get(key), {
//      'cache.key': key,
//    });
//
//  Async:
//    import { withSpanAsync } from '../system/telemetry.js';
//    const items = await withSpanAsync('search.execute', async () => {
//      return await fetchFromAlgolia(query);
//    }, { 'search.query': query, 'search.source': 'algolia' });
//
//  Inside a wrapped callback, use addSpanAttribute() to attach extra
//  fields mid-flight (e.g. the actual row count returned), and
//  recordException() to flag a handled error on the current span without
//  throwing.
//
//  ── Why a single named tracer? ───────────────────────────────────────────
//  All Teronk spans share one tracer name ('teronk-functions') so a query
//  like `service.name:teronk-functions` in Sentry/Cloud Trace surfaces
//  the full set. Modules that need a sub-namespace can prefix their span
//  names (e.g. 'search.execute', 'stripe.createIntent', 'captcha.verify').
// ============================================================

import { trace, context, SpanStatusCode, SpanKind } from '@opentelemetry/api';

/**
 * The single named tracer for all Teronk Cloud Function spans. Callers
 * should NOT use this directly — use `withSpan` / `withSpanAsync` instead,
 * which handle span lifecycle (start, attributes, exception, end). This
 * export exists for the rare case where a caller needs to start a span
 * manually with a custom kind or end-time (e.g. wrapping a stream).
 */
export const tracer = trace.getTracer('teronk-functions');

/**
 * Attributes accepted by the span helpers. OTel attribute values are
 * restricted to primitives (string / number / boolean) + arrays of those
 * — we keep the surface to the primitive subset because arrays of PII
 * (e.g. user ids) are easy to leak by accident.
 */
export type SpanAttributes = Record<string, string | number | boolean>;

/**
 * Wrap a SYNCHRONOUS function in an OpenTelemetry span. The span starts
 * immediately, the function runs, and the span ends before returning.
 *
 * On a thrown exception, the span is marked ERROR (SpanStatusCode.ERROR),
 * the exception is recorded on the span (so it shows up in the trace UI
 * with a stack), and the exception is RE-THROWN so callers see the same
 * error they would without the wrapper. The span's end() is called in a
 * `finally` so it always closes even on unexpected throws.
 *
 * When no SDK is configured (dev), this is a zero-overhead pass-through
 * — the no-op tracer's startSpan returns a NonRecordingSpan whose
 * setAttributes / recordException / end are all no-ops.
 *
 * @param name       Dot-separated span name, e.g. 'cache.lookup'.
 * @param fn         The sync function to wrap.
 * @param attributes Optional initial span attributes (key → primitive).
 * @returns          Whatever `fn` returns.
 */
export function withSpan<T>(
  name: string,
  fn: () => T,
  attributes?: SpanAttributes,
): T {
  const span = tracer.startSpan(name, { kind: SpanKind.INTERNAL });
  try {
    if (attributes) {
      span.setAttributes(attributes);
    }
    const result = fn();
    span.setStatus({ code: SpanStatusCode.OK });
    return result;
  } catch (err) {
    span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
    span.recordException(err instanceof Error ? err : new Error(String(err)));
    throw err;
  } finally {
    span.end();
  }
}

/**
 * Wrap an ASYNCHRONOUS function in an OpenTelemetry span. Identical
 * semantics to `withSpan` but for `Promise<T>` return values — the span
 * ends only after the awaited promise resolves or rejects.
 *
 * Use this for any I/O-bound path (Firestore getDocs, fetch to Stripe /
 * Algolia / legacy CAPTCHA). The span name should describe the operation, not
 * the implementation (e.g. 'stripe.createIntent', not 'stripe.fetchPost').
 *
 * @param name       Dot-separated span name.
 * @param fn         Async function to wrap.
 * @param attributes Optional initial span attributes.
 * @returns          Resolves with whatever `fn` resolves to; rejects with
 *                   whatever `fn` rejects with (the span is marked ERROR
 *                   before the rejection propagates).
 */
export async function withSpanAsync<T>(
  name: string,
  fn: () => Promise<T>,
  attributes?: SpanAttributes,
): Promise<T> {
  const span = tracer.startSpan(name, { kind: SpanKind.INTERNAL });
  // Run the async callback inside the span's context so nested OTel
  // instrumentation (e.g. fetch auto-instrumentation if a NodeSDK is
  // registered later) picks up this span as the parent.
  return context.with(trace.setSpan(context.active(), span), async () => {
    try {
      if (attributes) {
        span.setAttributes(attributes);
      }
      const result = await fn();
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
      span.recordException(err instanceof Error ? err : new Error(String(err)));
      throw err;
    } finally {
      span.end();
    }
  });
}

/**
 * Attach an attribute to the CURRENTLY ACTIVE span (the nearest one on
 * the OTel context stack — typically the span created by the enclosing
 * `withSpan` / `withSpanAsync` call).
 *
 * Use this to record mid-flight information that wasn't known when the
 * span started (e.g. the actual row count returned by a query, or the
 * cache-hit/miss decision after a lookup).
 *
 * No-op if there's no active span (e.g. called outside a withSpan block,
 * or in dev where the no-op tracer is in use). Never throws.
 *
 * @param key   Attribute key (string, dot-separated by convention).
 * @param value Primitive value (string / number / boolean).
 */
export function addSpanAttribute(key: string, value: string | number | boolean): void {
  const span = trace.getSpan(context.active());
  if (!span) return;
  try {
    span.setAttribute(key, value);
  } catch {
    // Defensive: some no-op spans may not implement setAttribute.
    // Swallowing here keeps the caller's hot path safe.
  }
}

/**
 * Record an exception on the CURRENTLY ACTIVE span without throwing.
 *
 * Use this for handled errors where you want the trace to surface that
 * something went wrong (e.g. a retry that eventually succeeded, or a
 * fallback path that fired) WITHOUT disrupting the control flow. For
 * UNHANDLED errors, prefer letting `withSpan` / `withSpanAsync` record
 * the exception automatically on the throw.
 *
 * No-op if there's no active span. Never throws.
 *
 * @param error  The Error object, or a string message (wrapped in a new
 *               Error internally so a stack is attached to the span).
 */
export function recordException(error: Error | string): void {
  const span = trace.getSpan(context.active());
  if (!span) return;
  try {
    const err = error instanceof Error ? error : new Error(String(error));
    span.recordException(err);
    span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
  } catch {
    // Defensive — never let tracing itself crash the function.
  }
}
