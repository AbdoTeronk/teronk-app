// Closes a real coverage gap: src/lib/free-tier-flags.ts was at 0%.
// This is the single source of truth gating which features are disabled
// in the UI under Spark-tier (FREE_TIER_MODE) — a regression here (e.g.
// a flag silently flipping back to `true` for a feature that now HAS a
// working fallback) would wrongly disable a working feature with no
// test to catch it.

import { describe, it, expect } from 'vitest';
import { FREE_TIER_MODE, FREE_TIER_UNAVAILABLE } from '../../src/lib/free-tier-flags';

describe('free-tier-flags', () => {
  it('exposes FREE_TIER_MODE as a boolean', () => {
    expect(typeof FREE_TIER_MODE).toBe('boolean');
  });

  // V60: communityQA and savedSearchCreate both gained real free-tier
  // direct-write fallbacks (askQuestion/answerQuestion/createSavedSearch/
  // deleteSavedSearch in data-service.ts) — they no longer track
  // FREE_TIER_MODE as a blanket "still Cloud-Function-only" flag. Each
  // gate is now independently hardcoded to whether ITS OWN fallback
  // exists, not to the overall free-tier mode.
  //
  // V63: riskScoreRefresh is the one PERMANENT exception — it has no
  // fallback and is never meant to get one (refreshRiskScore runs real
  // server-side fraud computation a client can't self-report; see the
  // comment on that flag). It's asserted `true` explicitly below instead
  // of being swept into the "should be false" loop, so a future PR can't
  // silently flip it to false and reopen that gap.
  //
  // V68: exportMyData and pushNotifications join the permanent list for
  // the same reason — each needs either data access the client shouldn't
  // have (exportMyData's cross-user collectionGroup query) or delivery
  // the client can't provide (pushNotifications' actual FCM delivery).
  // See the comments on each flag in free-tier-flags.ts.
  //
  // V70.2 R8 UNIFICATION: deleteMyAccount LEFT the permanent list —
  // deleteMyAccountFreeTier (src/lib/firebase/account-deletion.ts) is a
  // real fallback with the same business guards as the server flow, so
  // the flag is now false like communityQA/savedSearchCreate. ProfileView
  // routes on FREE_TIER_MODE (not this flag), so the Blaze migration
  // switches the flow automatically. Asserted `false` explicitly below so
  // a future PR can't silently re-gate a working Play-policy-required
  // feature.
  it('every fallback-eligible gate stays off now that a fallback exists for it', () => {
    const permanentlyGated = new Set([
      'riskScoreRefresh',
      'exportMyData',
      'pushNotifications',
    ]);
    for (const [feature, unavailable] of Object.entries(FREE_TIER_UNAVAILABLE)) {
      if (permanentlyGated.has(feature)) continue;
      expect(unavailable, `${feature} has a free-tier fallback and should not be gated`).toBe(false);
    }
  });

  it('keeps riskScoreRefresh permanently gated (no client fallback exists or should exist)', () => {
    expect(FREE_TIER_UNAVAILABLE.riskScoreRefresh).toBe(true);
  });

  it('keeps exportMyData and pushNotifications permanently gated', () => {
    expect(FREE_TIER_UNAVAILABLE.exportMyData).toBe(true);
    expect(FREE_TIER_UNAVAILABLE.pushNotifications).toBe(true);
  });

  it('keeps deleteMyAccount UNGATED (V70.2 R8: real client fallback exists — Play policy requires in-app deletion)', () => {
    // Re-gating this would re-create the original Google Play submission
    // blocker AND reintroduce the ProfileView routing trap (a literal that
    // never flips to the audited server flow after Blaze).
    expect(FREE_TIER_UNAVAILABLE.deleteMyAccount).toBe(false);
  });

  it('declares the expected set of gated features', () => {
    expect(Object.keys(FREE_TIER_UNAVAILABLE).sort()).toEqual(
      [
        'communityQA',
        'riskScoreRefresh',
        'savedSearchCreate',
        'exportMyData',
        'deleteMyAccount',
        'pushNotifications',
      ].sort()
    );
  });
});
