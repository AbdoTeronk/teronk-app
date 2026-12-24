# TERONK Cloudinary Asset Policy — R18

This document describes the behavior implemented in the current source tree. It deliberately separates controls enforced by the server from browser-only checks and from account settings that still require an operator.

## 1. Upload trust boundary

- The browser never receives `CLOUDINARY_API_SECRET` or `CLOUDINARY_API_KEY`.
- Upload authorization is issued by `createCloudinaryUploadSignature`, protected by Firebase App Check, Firebase authentication, verified email/phone identity, an active user profile, UID-scoped folders, and a per-user rate limit.
- The server signs the exact folder, allowed formats, overwrite policy, timestamp, and incoming metadata-stripping transformation.
- The browser uploads product/avatar media directly to Cloudinary using the returned signed fields. Sensitive identity/payment media never uses this direct path.
- Product images/videos and avatar images use public delivery by design. Their URLs are validated against HTTPS, the configured Cloudinary cloud name, the exact resource type, the exact owner folder, and an allowlisted extension.

## 2. Sensitive media: authenticated server proxy + private read

Cloudinary ordinary `upload` delivery is public. Sensitive files therefore use a separate server-side path:

- `uploadSensitiveCloudinaryAsset` is App-Check/auth protected, checks verified email/phone, active account, 5MB maximum, MIME and magic bytes, and uploads through the server to `image/authenticated` using Cloudinary secrets.
- Each upload creates an unlinked `assets` record. Verification/promotion submission checks the exact owner, folder, URL and authenticated delivery, then links the record atomically to the Firestore request. Unlinked assets expire through the orphan sweep.
- `getSensitiveCloudinaryReadUrl` accepts only a Firestore document ID and an allowlisted field. It enforces admin RBAC/MFA, App Check, role freshness, owner folder, and the `assets` registry link, then returns a 120-second private download URL and writes an audit event.
- Admin UI previews never use the stored Firestore URL directly.
- `SENSITIVE_MEDIA_ENABLED` defaults to `false`. Keep it false until staging authorization tests and legacy migration are complete.

Legacy files remain public until the operator runs the Cloudinary authenticated-delivery migration and applies the exact Firestore mapping. This source change does not modify the live Cloudinary account or Firestore database.

## 3. File size and content validation

- Sensitive image uploads are hard-capped server-side at 5 MB. Public product/avatar image and video checks remain browser UX controls.
- Public direct browser-to-Cloudinary uploads do not provide a hard per-file byte limit in the signed policy. A modified client can bypass browser checks. Sensitive uploads use the trusted server proxy.
- Allowed formats are restricted by the signed upload policy: images `jpg,jpeg,png,webp,gif`; videos `mp4,webm,mov`.
- MIME type and extension checks in the browser are not proof of file contents. Cloudinary validates the uploaded format; the application validates the returned URL and resource type before association.
- Product image content scanning is not currently integrated. Text/duplicate/owner-risk moderation now fails closed: any moderation flag sends the listing to `pending` rather than approving it.

## 4. Asset registry and lifecycle

- Registry IDs are SHA-256 hashes of `resourceType:publicId`; this avoids collisions caused by replacing `/` with `_`.
- Product documents and their asset-registry records are committed in the same Firestore transaction. Sensitive upload records are created before association and linked to verification/promotion requests in the same transaction as the request.
- Registry records are server-only (`firestore.rules` denies client reads and writes).
- Deletion triggers mark linked product, verification, and promotion assets as orphaned. Trigger retries are enabled.
- Scheduled cleanup functions explicitly bind Cloudinary API secrets. Failed provider deletions retain the registry record and are retried; the registry is not deleted merely because the first delete attempt failed.
- GDPR redaction clears `idImageUrl` as well as legacy identity URL fields and queues verification assets for cleanup.
- Verification retention cleanup is folder-scoped; it must not delete a user's unrelated product photos or avatar.

## 5. Deployment and operations still required

1. Deploy the Cloud Functions on a supported Firebase plan and set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in the correct server-side configuration/Secret Manager locations.
2. Deploy Firestore rules and indexes.
3. Inventory pre-R18 sensitive Cloudinary assets; restrict/delete them in Cloudinary and reconcile their Firestore records. Do not assume the new source code changes existing assets.
4. If identity verification/payment evidence is required, implement and test authenticated delivery plus a short-lived read endpoint with role/ownership checks before re-enabling those upload paths.
5. Add a trusted upload proxy or account-level quota controls if strict byte-size enforcement is required.
6. Run Emulator rules tests, Functions tests, TypeScript, lint, production build, and staging E2E tests in an environment with dependencies installed and Java available.

## 6. Relevant implementation

- Client upload: `src/lib/cloudinary.ts`
- Server signing, URL validation, asset registry and cleanup: `functions/src/media/cloudinary.ts`
- Shared Cloudinary URL ownership validation: `functions/src/config.ts`
- Product moderation and atomic asset registration: `functions/src/products/create.ts`
- Sensitive verification/payment fail-closed behavior: `functions/src/verification/verification.ts`, `functions/src/promotions/promotions.ts`
- GDPR and retention cleanup: `functions/src/compliance/gdpr.ts`, `functions/src/compliance/retention.ts`

## 7. Legacy asset inventory and controlled migration

R18 now includes `scripts/migrate-sensitive-cloudinary-assets.mjs`.

- Default execution is read-only and inventories `image`, `raw`, and `video` assets in both `upload`, `private`, and `authenticated` delivery types under the two sensitive prefixes.
- Mutation requires both `--apply` and an exact `--confirm-cloud=<cloud-name>` argument.
- The mutation path uses Cloudinary Rename API `to_type=authenticated` with CDN invalidation and writes a local JSON mapping report with mode `0600`.
- The script does not modify Firestore. The report must be reconciled with `vendor_verifications`, `promotion_requests`, and any additional collection/field discovered in the audit.
- Do not run mutation until a backend short-lived read URL service and every UI consumer have been implemented and tested. Otherwise legitimate review screens will lose access after the asset delivery type changes.

See `docs/CLOUDINARY_SENSITIVE_ASSET_MIGRATION_AR.md` for the operator procedure.


## Sensitive documents (R20)
Verification images and manual payment receipts are uploaded server-side through a callable to the `image/authenticated` endpoint. The browser never renders their stored Firestore URL. Admin previews call `getSensitiveCloudinaryReadUrl`, which enforces App Check, authenticated admin role, MFA, the relevant review permission, the exact Firestore document/field, owner-scoped folder, and a 120-second expiry. Existing public assets remain public until the separate Cloudinary migration is applied and verified.
