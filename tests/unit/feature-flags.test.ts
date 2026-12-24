// ============================================================
//  V21 Phase 8 — Unit tests for src/lib/feature-flags.ts
// ============================================================
//
//  isFeatureEnabledForUser(key, uid) implements per-user percentage
//  rollouts via a stable djb2 hash of (uid, key). The tests below
//  cover the three rollout boundaries (0% → always false, 100% →
//  always true, 50% → deterministic per (uid, key)) and the
//  determinism contract (same uid + key = same result across calls).
//
//  We mock `./remote-config` so the feature-flags module can be
//  imported in node without booting the Firebase SDK. The local
//  FEATURE_FLAGS record is mutated per-test to set the rollout value
//  under test, then restored in afterEach.
//
//  Run: `npx vitest run tests/unit/feature-flags.test.ts`
// ============================================================

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { vi } from 'vitest';
import React from 'react';
import { act, create } from 'react-test-renderer';

// Stub the remote-config module so feature-flags.ts can be imported
// in the node test env without pulling in firebase/app + firebase/remote-config
// (which assume a browser/DOM context for the analytics/messaging side-paths).
// Both are vi.fn() so individual tests can override their return value —
// the default (rcBoolArbitrary → null, initRemoteConfig → resolves) is what
// most tests want (falls back to the local FEATURE_FLAGS default).
vi.mock('../../src/lib/remote-config', () => ({
  rcBoolArbitrary: vi.fn(() => null),
  initRemoteConfig: vi.fn(() => Promise.resolve()),
}));

import {
  FEATURE_FLAGS,
  isFeatureEnabled,
  getLiveFeatureFlag,
  isFeatureEnabledForUser,
  useFeatureFlag,
  type FeatureFlagKey,
} from '../../src/lib/feature-flags';
import { rcBoolArbitrary, initRemoteConfig } from '../../src/lib/remote-config';

// Minimal renderHook harness (no @testing-library/react in this project) —
// react-test-renderer runs a real React reconciler (incl. useState/useEffect)
// without needing a DOM/jsdom environment.
function renderHook<T>(hook: () => T) {
  const result: { current: T } = { current: undefined as unknown as T };
  function TestComponent() {
    result.current = hook();
    return null;
  }
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(React.createElement(TestComponent));
  });
  return {
    result,
    unmount: () => act(() => renderer.unmount()),
  };
}

// A test-only flag key we mutate to drive the rollout value under test.
// We reuse 'enableSearch' (an existing V21 key) so the FeatureFlagKey
// union doesn't need to change.
const FLAG: FeatureFlagKey = 'enableSearch';

// Save/restore the original value so test ordering doesn't matter.
let original: boolean | number;

beforeEach(() => {
  original = FEATURE_FLAGS[FLAG];
});

afterEach(() => {
  FEATURE_FLAGS[FLAG] = original;
  vi.mocked(rcBoolArbitrary).mockReset().mockReturnValue(null);
  vi.mocked(initRemoteConfig).mockReset().mockReturnValue(Promise.resolve());
});

describe('isFeatureEnabledForUser — 0% rollout', () => {
  test('returns false for any uid when rollout is 0', () => {
    FEATURE_FLAGS[FLAG] = 0;
    expect(isFeatureEnabledForUser(FLAG, 'uid1')).toBe(false);
    expect(isFeatureEnabledForUser(FLAG, 'uid2')).toBe(false);
    expect(isFeatureEnabledForUser(FLAG, 'a-very-long-uid-string')).toBe(false);
  });

  test('returns false even when uid is empty (no uid → safe default off)', () => {
    FEATURE_FLAGS[FLAG] = 0;
    expect(isFeatureEnabledForUser(FLAG, '')).toBe(false);
  });
});

describe('isFeatureEnabledForUser — 100% rollout', () => {
  test('returns true for any uid when rollout is 100', () => {
    FEATURE_FLAGS[FLAG] = 100;
    expect(isFeatureEnabledForUser(FLAG, 'uid1')).toBe(true);
    expect(isFeatureEnabledForUser(FLAG, 'uid2')).toBe(true);
    expect(isFeatureEnabledForUser(FLAG, 'any-random-uid')).toBe(true);
  });

  test('returns true when rollout is 100 even if uid is empty (100% = all buckets, no hash needed)', () => {
    // Per the source: `if (v >= 100) return true;` short-circuits before
    // the `if (!uid) return false;` guard. This is intentional — at 100%
    // rollout every bucket is included, so no hash is needed and the
    // empty-uid safe-off path doesn't apply. The "safe off for empty uid"
    // semantics are covered by the 0% rollout test above (which passes).
    FEATURE_FLAGS[FLAG] = 100;
    expect(isFeatureEnabledForUser(FLAG, '')).toBe(true);
  });
});

describe('isFeatureEnabledForUser — 50% rollout determinism', () => {
  test('same (uid, flag) always returns the same result across calls', () => {
    FEATURE_FLAGS[FLAG] = 50;
    const first = isFeatureEnabledForUser(FLAG, 'uid1');
    // Call 100 times — must be identical every time.
    for (let i = 0; i < 100; i++) {
      expect(isFeatureEnabledForUser(FLAG, 'uid1')).toBe(first);
    }
  });

  test('result is independent of call order (no shared mutable state)', () => {
    FEATURE_FLAGS[FLAG] = 50;
    const a = isFeatureEnabledForUser(FLAG, 'uidA');
    const b = isFeatureEnabledForUser(FLAG, 'uidB');
    const a2 = isFeatureEnabledForUser(FLAG, 'uidA');
    const b2 = isFeatureEnabledForUser(FLAG, 'uidB');
    expect(a).toBe(a2);
    expect(b).toBe(b2);
  });

  test('a uid that hashes to a bucket < 50 returns true', () => {
    // Find at least one uid that lands in the included half. With 1000
    // sampled uids, the probability of all 1000 landing in the excluded
    // half is 0.5^1000 ≈ 0, so this loop is effectively guaranteed to
    // find one. We assert at least one inclusion to verify the gate
    // is not "always false" at 50%.
    FEATURE_FLAGS[FLAG] = 50;
    let anyTrue = false;
    for (let i = 0; i < 1000; i++) {
      if (isFeatureEnabledForUser(FLAG, `uid-${i}`)) { anyTrue = true; break; }
    }
    expect(anyTrue).toBe(true);
  });

  test('a uid that hashes to a bucket >= 50 returns false', () => {
    // Symmetric to the above — at least one uid out of 1000 must be
    // excluded. Asserts the gate is not "always true" at 50%.
    FEATURE_FLAGS[FLAG] = 50;
    let anyFalse = false;
    for (let i = 0; i < 1000; i++) {
      if (!isFeatureEnabledForUser(FLAG, `uid-${i}`)) { anyFalse = true; break; }
    }
    expect(anyFalse).toBe(true);
  });

  test('different flag keys for the same uid may produce different results', () => {
    // The hash input includes the key, so a single uid can be in the
    // included half for one flag and the excluded half for another.
    // This test asserts the key is part of the hash input — if a
    // future refactor dropped the key from the hash, this test fails.
    FEATURE_FLAGS[FLAG] = 50;
    // We need a second numeric flag; mutate another V21 key.
    const FLAG2: FeatureFlagKey = 'enableGeoSearch';
    const orig2 = FEATURE_FLAGS[FLAG2];
    FEATURE_FLAGS[FLAG2] = 50;
    try {
      // Find a uid where the two flags disagree (almost certainly
      // exists among the first few hundred uids).
      let foundDisagreement = false;
      for (let i = 0; i < 500; i++) {
        const uid = `uid-${i}`;
        if (isFeatureEnabledForUser(FLAG, uid) !== isFeatureEnabledForUser(FLAG2, uid)) {
          foundDisagreement = true;
          break;
        }
      }
      expect(foundDisagreement).toBe(true);
    } finally {
      FEATURE_FLAGS[FLAG2] = orig2;
    }
  });
});

describe('isFeatureEnabledForUser — boolean flag fallback', () => {
  test('when the flag value is a boolean true, returns true regardless of uid', () => {
    FEATURE_FLAGS[FLAG] = true;
    expect(isFeatureEnabledForUser(FLAG, 'uid1')).toBe(true);
    expect(isFeatureEnabledForUser(FLAG, '')).toBe(true);
  });

  test('when the flag value is a boolean false, returns false regardless of uid', () => {
    FEATURE_FLAGS[FLAG] = false;
    expect(isFeatureEnabledForUser(FLAG, 'uid1')).toBe(false);
    expect(isFeatureEnabledForUser(FLAG, '')).toBe(false);
  });
});

describe('isFeatureEnabledForUser — boundary values', () => {
  test('rollout of 1 includes ~1% of users (at least one in 1000)', () => {
    FEATURE_FLAGS[FLAG] = 1;
    let count = 0;
    for (let i = 0; i < 1000; i++) {
      if (isFeatureEnabledForUser(FLAG, `uid-${i}`)) count++;
    }
    // Don't assert exact distribution (statistics); just assert at
    // least 1 inclusion in 1000 (the gate is open at all).
    expect(count).toBeGreaterThan(0);
    // And the upper bound sanity — 1% of 1000 = 10, but allow wide
    // variance to avoid flakiness; just check it's not absurdly high.
    expect(count).toBeLessThan(100);
  });

  test('rollout of 99 excludes ~1% of users (at least one in 1000)', () => {
    FEATURE_FLAGS[FLAG] = 99;
    let excluded = 0;
    for (let i = 0; i < 1000; i++) {
      if (!isFeatureEnabledForUser(FLAG, `uid-${i}`)) excluded++;
    }
    expect(excluded).toBeGreaterThan(0);
    expect(excluded).toBeLessThan(100);
  });
});

describe('isFeatureEnabledForUser — mid-rollout with empty uid', () => {
  test('returns false (safe default) when uid is empty and rollout is between 0 and 100', () => {
    FEATURE_FLAGS[FLAG] = 50;
    expect(isFeatureEnabledForUser(FLAG, '')).toBe(false);
  });
});

describe('isFeatureEnabled', () => {
  test('returns the raw boolean for a boolean-typed flag', () => {
    FEATURE_FLAGS[FLAG] = true;
    expect(isFeatureEnabled(FLAG)).toBe(true);
    FEATURE_FLAGS[FLAG] = false;
    expect(isFeatureEnabled(FLAG)).toBe(false);
  });

  test('treats a numeric flag as enabled iff > 0', () => {
    FEATURE_FLAGS[FLAG] = 50;
    expect(isFeatureEnabled(FLAG)).toBe(true);
    FEATURE_FLAGS[FLAG] = 0;
    expect(isFeatureEnabled(FLAG)).toBe(false);
  });
});

describe('getLiveFeatureFlag', () => {
  test('uses the local default when the key has no Remote Config mapping', () => {
    // ENABLE_PHONE_LOGIN is deliberately local-only (not in REMOTE_CONFIG_KEYS).
    expect(getLiveFeatureFlag('ENABLE_PHONE_LOGIN')).toBe(false);
    expect(rcBoolArbitrary).not.toHaveBeenCalled();
  });

  test('prefers a published Remote Config value (true) over the local default', () => {
    FEATURE_FLAGS[FLAG] = false;
    vi.mocked(rcBoolArbitrary).mockReturnValue(true);
    expect(getLiveFeatureFlag(FLAG)).toBe(true);
  });

  test('prefers a published Remote Config value (false) over the local default', () => {
    FEATURE_FLAGS[FLAG] = true;
    vi.mocked(rcBoolArbitrary).mockReturnValue(false);
    expect(getLiveFeatureFlag(FLAG)).toBe(false);
  });

  test('falls back to the local default when Remote Config has no published value (null)', () => {
    FEATURE_FLAGS[FLAG] = true;
    vi.mocked(rcBoolArbitrary).mockReturnValue(null);
    expect(getLiveFeatureFlag(FLAG)).toBe(true);
  });

  test('falls back to the local default when rcBoolArbitrary throws', () => {
    FEATURE_FLAGS[FLAG] = true;
    vi.mocked(rcBoolArbitrary).mockImplementation(() => {
      throw new Error('remote config not initialized');
    });
    expect(getLiveFeatureFlag(FLAG)).toBe(true);
  });
});

describe('useFeatureFlag (React hook)', () => {
  test('returns the live default synchronously on first render', () => {
    FEATURE_FLAGS[FLAG] = true;
    const { result, unmount } = renderHook(() => useFeatureFlag(FLAG));
    expect(result.current).toBe(true);
    unmount();
  });

  test('re-renders with the Remote-Config-resolved value once the async fetch settles', async () => {
    FEATURE_FLAGS[FLAG] = false;
    // First call (initial useState) sees the local default; after
    // initRemoteConfig() resolves, the hook re-checks and should pick up
    // the now-published override.
    vi.mocked(rcBoolArbitrary).mockReturnValue(null);
    const { result, unmount } = renderHook(() => useFeatureFlag(FLAG));
    expect(result.current).toBe(false);

    vi.mocked(rcBoolArbitrary).mockReturnValue(true);
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe(true);
    unmount();
  });

  test('does not update state after unmount (cancelled guard)', async () => {
    FEATURE_FLAGS[FLAG] = false;
    let resolveInit!: () => void;
    vi.mocked(initRemoteConfig).mockReturnValue(
      new Promise<void>((resolve) => { resolveInit = resolve; }),
    );
    const { result, unmount } = renderHook(() => useFeatureFlag(FLAG));
    unmount();
    // Resolve after unmount — the `cancelled` flag must prevent setEnabled
    // from firing on an unmounted component (would otherwise warn/throw).
    await act(async () => {
      resolveInit();
      await Promise.resolve();
    });
    expect(result.current).toBe(false);
  });

  test('silently keeps the local default when initRemoteConfig() rejects', async () => {
    FEATURE_FLAGS[FLAG] = true;
    vi.mocked(initRemoteConfig).mockReturnValue(Promise.reject(new Error('offline')));
    const { result, unmount } = renderHook(() => useFeatureFlag(FLAG));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current).toBe(true);
    unmount();
  });
});
