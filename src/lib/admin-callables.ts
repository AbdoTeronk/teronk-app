// ============================================================
//  V21 Phase 38 — admin callable wrappers
// ============================================================
//
//  The actual callable wrappers (`reviewProductModerationRemote`,
//  `refreshRiskScoreRemote`, `getProductViewCountRemote`) already
//  exist in `./firebase` (added by V21-BACKEND at lines 544–598).
//  This module re-exports them under a single admin-facing surface
//  so AdminPanel.tsx has a single import point + small convenience
//  helpers for the moderation queue + risk-score refresh flows.
//
//  We deliberately DO NOT re-implement the Firebase callable wiring
//  here — that would risk divergence from the canonical wrappers in
//  firebase.ts (and the getFunctionsInstance null-check + Arabic
//  friendly-error pattern that lives there). Delegating keeps a
//  single source of truth for the wire format.
// ============================================================

import {
  reviewProductModerationRemote,
  refreshRiskScoreRemote,
  getProductViewCountRemote,
} from './firebase';

// ── Re-exports for ergonomic import from AdminPanel ────────────────────────

export {
  reviewProductModerationRemote,
  refreshRiskScoreRemote,
  getProductViewCountRemote,
};

// ── Convenience domain types + helpers ─────────────────────────────────────

export type ModerationStatus = 'approved' | 'pending' | 'rejected';
export type RiskLevel = 'low' | 'medium' | 'high';

export interface ModerationQueueEntry {
  id: string;
  title: string;
  titleEn: string;
  ownerId: string;
  farmerName: string;
  category: string;
  createdAt?: { toDate: () => Date } | number | null;
  moderationStatus?: ModerationStatus;
  moderationFlags?: string[];
  images?: string[];
}

export interface RiskScoreBadge {
  level: RiskLevel | 'unknown';
  score: number | null;
  color: 'green' | 'yellow' | 'red' | 'gray';
  label: string;
}

/**
 * Maps a (riskScore, riskLevel) pair to a color-coded badge spec for the
 * admin users-table. Color bands per V21 spec:
 *   - green  : score < 40
 *   - yellow : 40 ≤ score < 70
 *   - red    : score ≥ 70
 *   - gray   : not yet scored
 */
export function getRiskScoreBadge(
  score: number | null | undefined,
  level: RiskLevel | null | undefined,
  isRtl: boolean,
): RiskScoreBadge {
  if (score === null || score === undefined) {
    return {
      level: 'unknown',
      score: null,
      color: 'gray',
      label: isRtl ? 'غير مُقيّم' : 'Not scored',
    };
  }
  if (score < 40) {
    return {
      level: 'low',
      score,
      color: 'green',
      label: isRtl ? `منخفض (${score})` : `Low (${score})`,
    };
  }
  if (score < 70) {
    return {
      level: 'medium',
      score,
      color: 'yellow',
      label: isRtl ? `متوسط (${score})` : `Medium (${score})`,
    };
  }
  return {
    level: level ?? 'high',
    score,
    color: 'red',
    label: isRtl ? `مرتفع (${score})` : `High (${score})`,
  };
}

/**
 * Tailwind class string for a risk-score badge — kept here so the
 * AdminPanel doesn't have to repeat the color→class mapping.
 */
export function riskScoreBadgeClass(color: RiskScoreBadge['color']): string {
  switch (color) {
    case 'green':
      return 'bg-secondary-container text-on-secondary-container border-secondary/40';
    case 'yellow':
      return 'bg-tertiary-container text-on-tertiary-container border-tertiary/40';
    case 'red':
      return 'bg-error-container text-on-error-container border-error/40';
    case 'gray':
    default:
      return 'bg-surface-container-high text-on-surface-variant border-outline-variant';
  }
}

// ── Health-check probe ─────────────────────────────────────────────────────

export interface SystemHealthSnapshot {
  ok: boolean;
  apiStatus: 'up' | 'down' | 'unknown';
  region: string | null;
  version: string | null;
  error?: string;
}

/**
 * Lightweight health probe. Reads `VITE_HEALTH_CHECK_URL` (set by the
 * operator at deploy time). If unset, the snapshot reports
 * `apiStatus: 'unknown'` and the caller can render the "URL not
 * configured" placeholder. We do NOT call the `healthCheck` onRequest
 * Cloud Function directly because cross-origin GETs from the browser
 * to a Firebase Function URL are blocked unless the operator adds a
 * CORS rewrite — operators typically front the function with a
 * Firebase Hosting rewrite at `/api/health`, which is what this URL
 * should point to.
 */
export async function fetchSystemHealth(): Promise<SystemHealthSnapshot> {
  // V21 Phase 38 — `VITE_HEALTH_CHECK_URL` is a per-deploy operator override
  // (typically a Firebase Hosting rewrite to the `healthCheck` onRequest
  // function). Cast through Record<string, unknown> so TypeScript doesn't
  // require an entry in ImportMetaEnv (we'd otherwise have to edit
  // src/vite-env.d.ts — owned by another flow).
  const env = import.meta.env as unknown as Record<string, string | undefined>;
  const url = env.VITE_HEALTH_CHECK_URL;
  if (!url) {
    return {
      ok: false,
      apiStatus: 'unknown',
      region: null,
      version: null,
      error: 'NOT_CONFIGURED',
    };
  }
  // Security: refuse to fetch health over plain HTTP — prevents
  // MITM / credential leakage if the operator accidentally sets an
  // http:// URL in VITE_HEALTH_CHECK_URL.
  if (!url.startsWith('https://')) {
    return {
      ok: false,
      apiStatus: 'down',
      region: null,
      version: null,
      error: 'REJECTED_INSECURE_URL',
    };
  }
  try {
    const res = await fetch(url, {
      method: 'GET',
      // Health probes should never be cached — a stale 200 hides a
      // current outage.
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return {
        ok: false,
        apiStatus: 'down',
        region: null,
        version: null,
        error: `HTTP ${res.status}`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as {
      status?: string;
      ok?: boolean;
      region?: string;
      version?: string;
    };
    const ok = data.ok !== false && data.status !== 'down';
    return {
      ok,
      apiStatus: ok ? 'up' : 'down',
      region: data.region ?? null,
      version: data.version ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      apiStatus: 'down',
      region: null,
      version: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
