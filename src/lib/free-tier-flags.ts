// FREE_TIER_MODE: single source of truth for which features have NO
// direct-write fallback yet and are still fully Cloud-Function-only
// (see docs/FREE_TIER_MODE.md, "Still fully broken under Spark").
//
// These features are gated in the UI (button disabled + explanatory note)
// instead of being left clickable-but-broken, so a real user never hits a
// functions-not-found error. Nothing here deletes or removes the feature —
// flip FREE_TIER_MODE to false (once Blaze is enabled and functions/src is
// deployed) and every gate below stops applying automatically.
export const FREE_TIER_MODE = true;

export const FREE_TIER_UNAVAILABLE = {
  // V60: askQuestion/answerQuestion now have a real free-tier direct-write
  // fallback (see data-service.ts) — this used to gate the UI because the
  // only path was createQuestionRemote/createAnswerRemote (Cloud
  // Functions, unreachable on Spark). No longer gated.
  communityQA: false,
  // V60: createSavedSearch/deleteSavedSearch now have a real free-tier
  // direct-write fallback too (see data-service.ts). No longer gated.
  savedSearchCreate: false,
  // V63: refreshRiskScore has NO free-tier fallback and never will get
  // one — unlike the admin actions above, it isn't a simple validated
  // field write. It runs real server-side fraud-signal computation
  // (functions/src/moderation/fraud.ts: calculateUserRiskScore) that a
  // client cannot be trusted to self-report; firestore.rules deliberately
  // keeps riskScore/riskLevel/riskScoredAt in touchesProtectedUserFields()
  // with NO admin-direct-write exception (see that block's comment).
  // Giving this one a client fallback would defeat the anti-fraud
  // pipeline, not fix a gap — so the admin panel disables the button
  // and explains why, instead of pretending it works.
  riskScoreRefresh: true,
  // V68: exportMyData (GDPR Art. 20) has no free-tier fallback. A
  // trustworthy export has to enumerate EVERY collection the user
  // authored content in, including comments/reviews stored as
  // subcollections under other users' products/{id}/comments —
  // those require a collectionGroup query filtered by authorId, which
  // firestore.rules does not currently expose to a plain client (and
  // opening it up just for this would let any signed-in user run the
  // same query against everyone's authored content, not just their
  // own). A client-side export that silently omits those collections
  // would look complete while actually being partial — worse for a
  // legal right than a clear "not available yet." Gated, not faked.
  exportMyData: true,
  // V70.2 R8 UNIFICATION (code ↔ docs ↔ tests): deleteMyAccount HAS a
  // real free-tier fallback now — deleteMyAccountFreeTier
  // (src/lib/firebase/account-deletion.ts): the same business guards the
  // server flow enforces (refuses admins outright, refuses while active
  // listings or pending seller transactions exist, any read failure =
  // refusal), then atomic PII anonymization through the rules' isSelfDelete
  // path and hard removal of the Auth user. The old V68 comment claimed no
  // fallback existed and gated the whole feature — that stopped being true
  // the moment account-deletion.ts shipped, and the stale `true` value had
  // a worse side effect: ProfileView routed on this flag, so even after
  // Blaze + FREE_TIER_MODE=false the app would have kept using the Spark
  // client path forever instead of switching to the audited server flow.
  // Now: the flag is false (fallback exists — same treatment as
  // communityQA/savedSearchCreate), and ProfileView routes purely on
  // FREE_TIER_MODE, so flipping to Blaze switches the flow automatically.
  // The one check the client genuinely cannot replicate (pending admin
  // actions tied to the uid) is enforced by the server flow the moment
  // Blaze returns.
  deleteMyAccount: false,
  // V68: sendPushNotification / registerPushToken have no free-tier
  // fallback — there is no client-writable path that makes a push
  // notification actually arrive on a device without a Cloud Function
  // to call FCM's send API. The permission prompt itself is fully
  // suppressed under FREE_TIER_MODE (see PushPermissionPrompt.tsx) so
  // this flag isn't read by that component, but it's recorded here so
  // any future push-related UI checks this list first.
  pushNotifications: true,
} as const;
