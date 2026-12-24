# Backup/Restore Drill — Workload Identity Federation Setup

This is the one-time GCP + GitHub setup needed before the `backup-drill`
job in `.github/workflows/ci-cd.yml` can authenticate and run. It uses
**Workload Identity Federation (WIF)** instead of a long-lived
service-account JSON key — GitHub Actions exchanges a short-lived OIDC
token for GCP credentials on every run; nothing is stored that could leak
or needs rotating.

Run the `gcloud` commands below once, as a user with `Owner` or
`roles/iam.workloadIdentityPoolAdmin` + `roles/iam.serviceAccountAdmin`
on the **staging** GCP project. Replace the placeholders:

- `<STAGING_PROJECT_ID>` — the staging Firebase/GCP project ID
- `<STAGING_PROJECT_NUMBER>` — its numeric project number (`gcloud projects describe <STAGING_PROJECT_ID> --format='value(projectNumber)'`)
- `<GITHUB_ORG>/<REPO_NAME>` — this repo's full name, e.g. `acme/teronk`

## 1. Create the Workload Identity Pool + Provider

```bash
gcloud iam workload-identity-pools create "github-actions-pool" \
  --project="<STAGING_PROJECT_ID>" \
  --location="global" \
  --display-name="GitHub Actions"

gcloud iam workload-identity-pools providers create-oidc "github-actions-provider" \
  --project="<STAGING_PROJECT_ID>" \
  --location="global" \
  --workload-identity-pool="github-actions-pool" \
  --display-name="GitHub Actions OIDC" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --issuer-uri="https://token.actions.githubusercontent.com"
```

## 2. Create the drill's service account

```bash
gcloud iam service-accounts create teronk-backup-drill-ci \
  --project="<STAGING_PROJECT_ID>" \
  --display-name="Teronk backup-drill CI (WIF)"
```

## 3. Bind the pool to the service account — scoped to THIS repo only

This is the critical least-privilege step: it restricts token exchange to
workflow runs originating from this exact repo, so no other repo (even
within the same GitHub org) can impersonate this service account.

```bash
gcloud iam service-accounts add-iam-policy-binding \
  "teronk-backup-drill-ci@<STAGING_PROJECT_ID>.iam.gserviceaccount.com" \
  --project="<STAGING_PROJECT_ID>" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/<STAGING_PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-actions-pool/attribute.repository/<GITHUB_ORG>/<REPO_NAME>"
```

Optionally narrow further to `main` only (blocks PR branches from ever
authenticating, even though the workflow's own `if:` condition already
restricts the job to `workflow_dispatch` or `main`):

```bash
  --member="principalSet://iam.googleapis.com/projects/<STAGING_PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-actions-pool/attribute.ref/refs/heads/main"
```

## 4. Grant least-privilege IAM roles

Grant these on **both** the staging project (source of the export) and
the dedicated scratch project (restore target, § 5 below) — never on
production:

| Role | Why |
|---|---|
| `roles/datastore.importExportAdmin` | Run `gcloud firestore export` / `firestore import` |
| `roles/storage.objectAdmin` (scoped to the backup GCS bucket only, not project-wide) | Write the export, read it back for restore, prune old drill exports |

Do **not** grant `Owner`, `Editor`, or `roles/resourcemanager.projects.create`
— the drill scripts restore into a fixed, pre-existing scratch project
(§ 5), so no project-creation permission is needed.

```bash
gcloud projects add-iam-policy-binding <STAGING_PROJECT_ID> \
  --member="serviceAccount:teronk-backup-drill-ci@<STAGING_PROJECT_ID>.iam.gserviceaccount.com" \
  --role="roles/datastore.importExportAdmin"

gsutil iam ch \
  "serviceAccount:teronk-backup-drill-ci@<STAGING_PROJECT_ID>.iam.gserviceaccount.com:roles/storage.objectAdmin" \
  gs://teronk-firestore-backup
```

## 5. Create the dedicated scratch (restore-target) project

A separate, empty GCP project used **only** as a restore target. Never the
staging or production project — the drill scripts refuse to run if the
restore target matches the source project, and refuse again if it matches
`PRODUCTION_PROJECT_ID` (§ 7).

```bash
gcloud projects create teronk-backup-drill-scratch --name="Teronk Backup Drill Scratch"
gcloud firestore databases create --project=teronk-backup-drill-scratch --location=europe-west1

gcloud projects add-iam-policy-binding teronk-backup-drill-scratch \
  --member="serviceAccount:teronk-backup-drill-ci@<STAGING_PROJECT_ID>.iam.gserviceaccount.com" \
  --role="roles/datastore.importExportAdmin"
```

The drill scripts wipe and reimport this project's Firestore on every run
(see `restore-verify-drill.sh`'s "clearing pre-existing data" step) — it's
disposable and never needs manual cleanup.

## 6. Enable required APIs (if not already on)

```bash
gcloud services enable iamcredentials.googleapis.com sts.googleapis.com \
  --project="<STAGING_PROJECT_ID>"
```

## 7. Add the repo Secrets and Variables

GitHub → **Settings → Secrets and variables → Actions**. Non-sensitive
resource identifiers go under **Variables**; the two project IDs match the
existing convention `ci.yml` already uses for its deploy jobs, so they go
under **Secrets** for consistency with that file (they aren't
security-sensitive by themselves, but keeping one storage location per
value avoids the same ID drifting between a Secret and a Variable copy).

| Name | Type | Value |
|---|---|---|
| `WIF_PROVIDER` | Variable | Full resource name: `projects/<STAGING_PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-actions-pool/providers/github-actions-provider` |
| `WIF_SERVICE_ACCOUNT` | Variable | `teronk-backup-drill-ci@<STAGING_PROJECT_ID>.iam.gserviceaccount.com` |
| `BACKUP_DRILL_RESTORE_PROJECT` | Variable | `teronk-backup-drill-scratch` (or whatever you named it in § 5) |
| `STAGING_PROJECT_ID` | Secret | Already required by `ci.yml`'s staging deploy job — reused here |
| `PRODUCTION_PROJECT_ID` | Secret | Already required by `ci.yml`'s production deploy job — reused here as the drill's production-safety check |

No `STAGING_GCP_SA_KEY` secret is needed anymore — delete it if it exists
from a prior setup attempt.

## Safety notes

- `restore-verify-drill.sh` and `backup-restore-drill.sh` both refuse to
  run (exit 2, no GCP calls made) if the restore target equals the source
  project, unconditionally — this doesn't depend on any of the config
  above.
- They refuse a second time if the restore target equals
  `PRODUCTION_PROJECT_ID`, when that variable is set — this is the guard
  that specifically protects against someone fat-fingering the scratch
  project ID into production's.
- The WIF binding in § 3 means only workflow runs from this exact repo
  (and, if you add the `attribute.ref` binding, only from `main`) can ever
  obtain this service account's credentials — a compromised token from a
  different repo or workflow cannot use it.
