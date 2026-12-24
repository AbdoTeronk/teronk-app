# TERONK V70 R13 — Security remediation report

Date: 2026-12-01
Scope: Firestore Rules, Firebase Storage Rules, profile creation, Cloudinary upload signing, and automated regression tests.

## Source changes in this package

1. Firestore `/config/{doc}` reads are restricted to `config/paymentSettings`; unknown config documents are denied. Writes remain permission- and recent-MFA-gated.
2. User profile creation rejects backend-owned deletion metadata and requires any supplied UID to match the document ID.
3. Firebase Storage remains deny-all because the application media architecture uses Cloudinary. Emulator tests cover anonymous/authenticated upload denial and authenticated read/delete denial.
4. **Unsigned Cloudinary upload code has been removed from the client.** There is no unsigned fallback. On Spark, uploads fail closed until the signed callable can be deployed.
5. `createCloudinaryUploadSignature` now binds both Cloudinary secrets to the callable, requires App Check and authentication, requires verified email, rejects missing/deleted profiles, restricts upload folders to the caller UID, and applies a per-user media-upload rate limit.
6. Static CI guards now enforce zero unsigned-upload references in client source. The Cloudinary preset management script no longer blocks conversion of legacy unsigned presets while on Spark.

## Important operational constraints

- Firebase Spark cannot deploy the Cloud Functions signer. Media uploads therefore remain unavailable on Spark; restoring upload functionality requires an eligible Functions deployment or another trusted server-side signing service. Do not reintroduce unsigned presets as a workaround. The signed direct-upload flow still needs a hard file-size enforcement design before launch; browser checks alone are bypassable.
- Vendor verification URL ownership must be confirmed against the server-side asset registry before accepting the verification request. A client-provided Cloudinary URL alone is not proof of ownership.
- The Cloudinary dashboard state cannot be changed from this source archive. Legacy unsigned presets must be converted to signed-only with the included Admin API script using private credentials.
- Firebase Emulator tests, TypeScript, lint, and production build were not executed in this environment because package installation did not complete. The source-level guards did run successfully.
- No production deployment was performed. Firestore/Storage rules and Functions were not published.

## Required verification on a machine with dependencies installed

```bash
npm ci
npm run test:guards
npm run test:rules
npm run test:storage-rules
npm run typecheck
npm run lint
npm run build
```

Then deploy Functions to staging, configure the three Cloudinary server values/secrets, test all upload contexts, convert legacy unsigned presets to signed-only, and run the full staging suite before production deployment.

## Release status

**Security-hardened source package; not yet production-certified.** The unsigned client fallback is removed and the server signer is stricter, but runtime Emulator/build verification and external Cloudinary/Firebase configuration remain outstanding.
