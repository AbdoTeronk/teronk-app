# Teronk SLO/SLI Dashboard

This directory holds the Google Cloud Monitoring dashboard definition for
Teronk's production SLO/SLI observability surface (V24-C2). The dashboard
visualizes the 6 production SLOs so the on-call engineer can answer "is
the platform healthy right now?" at a glance.

## Deploy

```bash
# First-time deploy (creates a new dashboard):
gcloud monitoring dashboards create \
  --config-from-file=dashboards/teronk-slo-dashboard.json \
  --project=teronk-prod

# Re-deploy after editing the JSON (update — needs the dashboard ID from `list`):
gcloud monitoring dashboards list --project=teronk-prod
gcloud monitoring dashboards update \
  --config-from-file=dashboards/teronk-slo-dashboard.json \
  --project=teronk-prod \
  projects/teronk-prod/dashboards/<DASHBOARD_ID>
```

After `create`, the dashboard appears in Cloud Console under
**Monitoring → Dashboards → Teronk SLO/SLI Dashboard**.

## The 6 SLOs

| #   | SLO                              | Target            | SLI metric                                                       | Alert threshold        |
|-----|----------------------------------|-------------------|------------------------------------------------------------------|------------------------|
| 1   | Availability                     | >= 99.9%          | `cloudfunctions.googleapis.com/function/execution_count` (ok/total) | success ratio < 0.999  |
| 2   | Latency p95                      | < 2s              | `cloudfunctions.googleapis.com/function/execution_times` (ALIGN_PERCENTILE_95) | p95 > 2000ms           |
| 3   | Error rate                       | < 1%              | `cloudfunctions.googleapis.com/function/execution_count` (status!=ok / total) | error ratio > 0.01     |
| 4   | Firestore read quota             | < 80% daily       | `firestore.googleapis.com/document_read_count` (daily cumulative) | > 80% of quota         |
| 5   | Cloudinary bandwidth             | < 80% monthly     | `external.googleapis.com/cloudinary/bandwidth` (monthly cumulative) | > 80% of quota         |
| 6   | Push notification delivery       | > 95%             | `firebasecloudmessaging.googleapis.com/notification_send_*_count` (success / total) | success ratio < 0.95   |

The dashboard paints a target-line threshold on each widget (where the
Cloud Monitoring API supports `thresholds` — xyChart + stackedAreaChart).
The pieChart (SLO 6) does not support a target line; the on-call engineer
reads the ratio off the legend.

## Setting up alerting policies

Cloud Monitoring dashboards are **visualization-only** — they do not fire
alerts. To turn each SLO into a pageable alert:

1. Cloud Console → **Monitoring → Alerting → Create Policy**.
2. **Add condition** → pick the same metric the dashboard widget plots
   (see the `filter` field in the JSON for the exact `metric.type` +
   `resource.type` + label filter).
3. Set the trigger threshold to the alert-threshold column above
   (e.g. SLO 1: trigger when success ratio < 0.999 for 5 consecutive
   minutes — use a rolling-window aligner to dampen flapping).
4. Attach a **notification channel** — email for low-severity,
   PagerDuty/Slack for the high-severity SLOs (1, 2, 3). The
   `docs/DISASTER_RECOVERY.md` runbook maps each SLO breach to its
   incident-response step.
5. Save the policy. Each policy gets a stable name like
   `Teronk SLO 1 — Availability` so the alert notification is
   self-describing.
6. Document the policy URL in `docs/DISASTER_RECOVERY.md` (Monitoring
   & Alerting section) so the on-call engineer can jump straight to the
   failing policy from the runbook.

## Relationship to docs/DISASTER_RECOVERY.md

The DR runbook's **Monitoring & Alerting** section lists each SLO with
its alert policy link, its severity, and the incident-response steps
(rollback, scale-out, vendor status check). The dashboard here is the
real-time view of those SLOs — when a policy fires, the on-call
engineer opens this dashboard first to confirm the breach + see the
trend, then opens the DR runbook for the response steps.

The dashboard is the "what is happening now" view; the DR runbook is
the "what to do about it" view. They are designed to be used together.

## Layout

The mosaic layout is a 12-column grid, 2 columns × 3 rows of widgets:

```
+---------------------+---------------------+
| SLO 1 Availability  | SLO 2 Latency p95   |
+---------------------+---------------------+
| SLO 3 Error rate    | SLO 4 Firestore     |
+---------------------+---------------------+
| SLO 5 Cloudinary    | SLO 6 FCM delivery  |
+---------------------+---------------------+
```

Each widget is `width=6 height=4`. xPos alternates `0`/`6`, yPos
increments by `4` per row. To add a new SLO widget, append a tile to
`mosaicLayout.tiles` with the next `yPos` (12, then 16, etc.).
