// ============================================================
//  firebase.ts — Backward-compat shim → src/lib/firebase/
// ============================================================
//
//  The original 1425-line firebase.ts has been split (v36) into:
//    src/lib/firebase/
//      ├── app.ts          — FirebaseApp + singleton getters
//      ├── app-check.ts    — App Check (reCAPTCHA v3)
//      ├── auth.ts         — email/Google/phone auth flows
//      ├── firestore.ts    — profile CRUD + Firestore helpers
//      ├── functions.ts    — all *Remote cloud function wrappers
//      ├── analytics.ts    — logAnalyticsEvent + startPerfTrace
//      ├── messaging.ts    — FCM push (requestPushToken, onForegroundPush)
//      └── index.ts        — barrel re-export
//
//  This shim re-exports everything from the new module so existing
//  imports (`import { x } from '../lib/firebase'`) keep working
//  without touching every file. New code SHOULD prefer the granular
//  paths (e.g. `import { x } from '../lib/firebase/auth'`) — they
//  produce smaller Vite chunks (the SDK tree-shakes per-service).
// ============================================================

export * from './firebase/index';
