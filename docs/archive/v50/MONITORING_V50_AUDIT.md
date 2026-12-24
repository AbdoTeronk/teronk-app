# Teronk V50 — Monitoring Configuration Guide

**Generated:** P1-6 Audit  
**Scope:** Production monitoring setup for Cloud Functions, Firestore, Auth, Payments

---

## Table of Contents

1. [Dashboard Overview]((#dashboard-overview)
2. [Dashboard 1: Function Health](#dashboard-1-function-health)
3. [Dashboard 2: Firestore Performance](#dashboard-2-firestore-performance)
4. [Dashboard 3: Authentication & Security](#dashboard-3-authentication--security)
5. [Dashboard 4: Payment Processing](#dashboard-4-payment-processing)
6. [Dashboard 5: Rate Limiting & Abuse](#dashboard-5-rate-limiting--abuse)
7. [Dashboard 6: System Resources](#dashboard-6-system-resources)
8. [Alert Policies](#alert-policies)
9. [Structured Logging Format](#structured-logging-format)
10. [Google Cloud Monitoring Dashboard JSON]((#google-cloud-monitoring-dashboard-json)
11. [Sentry Dashboard Configuration](#sentry-dashboard-configuration)

---

## Dashboard Overview

### Required Dashboards

| Dashboard | Purpose | Key Metrics | Refresh Rate |
|----------|---------|-------------|--------------|
| **Function Health** | Cloud Function availability | invocations, errors, latency P50/P95/P99 | 30s |
| **Firestore** | Database performance | reads/sec, writes/sec, deletions/sec | 60s |
| **Auth** | Authentication health | signups, logins, failures, MFA enrollments | 60s |
| **Payments** | Revenue-critical payment flow | success rate, webhook latency, failure reasons | 15s |
| **Rate Limits** | Abuse prevention | blocks per endpoint, IP-based blocks | 30s |
| **System** | Infrastructure health | memory, CPU, cold starts | 60s |

---

## Dashboard 1: Function Health

### MQL Queries (Google Cloud Monitoring)

```javascript
// ─── Invocation Count (last hour) ───────────────────────────────
fetch cloud_functions_region_function_invocations
| metric.cloud_function_name !="healthCheck"
| sample.period_sec(300)

// ─── Error Rate (last hour) ───────────────────────────────────────
fetch cloud_functions_region_function_execution_count
| metric.cloud_function_name !="healthCheck"
| 
| filter
  (metric.status =~ "error")
  |
  sample.period_sec(300)
| align delta_rate(100%)

// ─── Latency Percentiles (last hour) ──────────────────────────
fetch cloud_functions_region_function_execution_time
| metric.cloud_function_name !="healthCheck"
|
| fields
  value = percentile(value, 50)
| align delta_rate(100%)
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|------------|
| Error rate > 1% | Any function | 🔴 CRITICAL | PagerDuty + Slack |
| Latency P99 > 10s | Any function | 🟡 WARNING | Slack only |
| Cold start rate > 20%/hour | Any function | 🟡 WARNING | Slack only |
| Memory > 80% | Any function | 🟠 INFO | Daily digest |

### Example Alert Policy JSON (GCM)

```json
{
  "displayName": "Teronk - Critical Function Errors",
  "condition": {
    "filter": "resource.type=\"cloud_function\" AND metric.type=\"cloudfunctions.googleapis.com/cloud_functions/function_invocations\"",
    "combiner": "or",
    "conditions": [
      {
        "filter": "metric.type=\"cloudfunctions.googleapis.com/cloud_functions/function_execution_count\"",
        "combiner": "and",
        "conditions": [
          { "filter": "metric.labels.\"cloud_function_name\"!=\"healthCheck\"" },
          { "filter": "metric.status=\"error\"" }
        ]
      }
    ]
  },
  "thresholdValue": "0.01", // 1%
  "duration": "300s",     // 5 minute window
  "aggregations": [
    { "aligner": "delta_rate", "alignmentPeriod": "300s", "perSeriesAligner": "delta_rate(100%)" }
  ],
  "notificationChannels": [
    { "type": "email", "channel": { "name": "ops-email" } },
    { "type": "slack", "channel": { "name": "#alerts" } }
  ]
}
```

---

## Dashboard 2: Firestore Performance

### MQL Queries

```javascript
// ─── Reads per Second ───────────────────────────────────────────────
fetch firestore.googleapis.com/firestore/read_count
| sample.duration("1m")

// ─── Writes per Second ───────────────────────────────────────────
fetch firestore.googleapis.com/firestore/write_count
| sample.duration("1m")

// ─── Deletions per Second ─────────────────────────────────────────
fetch firestore.googleapis.com/firestore/delete_count
| sample.duration("1m")

// ─── Active Connections ───────────────────────────────────────────
fetch firestore.googleapis.com/firestore/active_connections
| sample.duration("1m")
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|------------|
| Reads/sec > 1000 | Global | 🔴 CRITICAL | PagerDuty + Slack |
| Writes/sec > 500 | Global | 🟡 WARNING | Slack only |
| Deleted docs/min > 100 | Global | 🟡 WARNING | Slack only |

---

## Dashboard 3: Authentication & Security

### MQL Queries

```javascript
// ─── Successful Signups (hourly) ───────────────────────────────
fetch firebaseauth.googleapis.com/auth/signup_success_count
| sample.period_sec(3600)

// ─── Failed Login Attempts (per minute) ───────────────────────
fetch firebaseauth.googleapis.com/auth/login_failure_count
| sample.period_sec(60)

// ─── MFA Enrollments (daily) ───────────────────────────────────
fetch firebaseauth.googleapis.com/auth/mfa_enrollment_count
| sample.period_sec(86400)

// ─── Auth API Latency P99 ───────────────────────────────────────
fetch firebaseauth.googleapis.com/auth/api_request_latency
| fields value = percentile(value, 99)
| sample.period_sec(300)
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|------------|
| Failure rate > 5% | login endpoint | 🔴 CRITICAL | PagerDuty + Slack |
| Signup failure rate > 10% | signup endpoint | 🔴 CRITICAL | PagerDuty + Slack |
| Auth latency P99 > 5s | Any auth API | 🟡 WARNING | Slack only |
| Unusual MFA enrollment spike | >10/hour | 🟡 WARNING | Slack only |

---

## Dashboard 4: Payment Processing

### MQL Queries

```javascript
// ─── Stripe Success Rate ───────────────────────────────────────────
// Custom metric or derive from webhook processing logs
fetch logging.googleapis.com/user/log_entry_count
| resource.type="cloud_function"
| logName: "handleStripeWebhook"
| jsonPayload.success="true"
| sample.period_sec(300)

// ─── Paymob Webhook Latency ───────────────────────────────────────
fetch logging.googleapis.com/user/log_entry_count
| resource.type="cloud_function"
| logName: "handlePaymobWebhook"
| fields value = latencyMs
| align delta_rate(100%)
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|------------|
| Payment success < 95% | Hourly | 🔴 CRITICAL | PagerDuty + Slack + Email |
| Webhook latency P99 > 15s | Any webhook | 🔴 CRITICAL | PagerDuty |
| Refund rate > 5% | Hourly | 🟡 WARNING | Slack only |
| Idempotency conflict rate > 1% | Hourly | 🟡 WARNING | Slack only |

---

## Dashboard 5: Rate Limiting & Abuse

### MQL Queries

```javascript
// ─── Rate Limit Blocks per Endpoint (per minute) ─────────────
fetch logging.googleapis.com/user/log_entry_count
| resource.type="cloud_function"
| logName: "checkIpRateLimit" OR logName: "readRateLimit"
| jsonPayload.blocked="true"
| sample.period_sec(60)

// ─── IP-Based Block Rate (per hour) ───────────────────────────────
fetch logging.googleapis.com/user/log_entry_count
| resource.type="cloud_function"
| logName: "rateLimitAuthByIp"
| jsonPayload.action="ip_block"
| sample.period_sec(3600)

// ─── CAPTCHA Failure Rate ───────────────────────────────────────────
fetch logging.googleapis.com/user/log_entry_count
| resource.type="cloud_function"
| logName: "verifyCaptcha"
| jsonPayload.success="false"
| sample.period_sec(300)
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|------------|
| Blocks > 10/min (any endpoint) | Per minute | 🔴 CRITICAL | Slack + PagerDuty |
| IP blocks > 50/hour | Per hour | 🔴 CRITICAL | Slack + PagerDuty |
| Captcha failure rate > 20% | Per 5 min | 🟡 WARNING | Slack only |

---

## Dashboard 6: System Resources

### MQL Queries

```javascript
// ─── Memory Utilization (instance average) ──────────────────
fetch compute.googleapis.com/instance/memory/usage
| instance.name :starts_with "teronk-"
| align percentile(95)
| sample.period_sec(300)

// ─── CPU Utilization ───────────────────────────────────────────────
fetch compute.googleapis.com/instance/cpu/utilization
| instance.name :starts_with "teronk-"
| align percentile(95)
| sample.period_sec(300)

// ── Cold Start Rate ───────────────────────────────────────────────
fetch cloud_functions_region_function_execution_times
| metric.cloud_function_name !="healthCheck"
| metric.startup_reason_code != ""
| sample.period_sec(3600)
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|------------|
| Memory > 80% (P95) | Any instance | 🔴 CRITICAL | Slack + Auto-scale trigger |
| CPU > 70% (P95) | Any instance | 🟡 WARNING | Slack only |
| Cold start rate > 20%/hour | Global | 🟡 WARNING | Slack only |
| Instance uptime < 99.9% | Global | 🟡 WARNING | Slack only |

---

## Alert Policies

### Critical Alerts (Immediate Response Required)

| Alert Name | Trigger | Escalation | Runbook |
|-----------|--------|-----------|---------|
| `teronk-function-error-rate` | Error rate > 1% for 5 min | → PagerDuty → Slack → Email | RUNBOOK.md#incident-response |
| `teronk-payment-failure` | Payment success < 95% in 1h | → PagerDuty → Slack → Finance | RUNBOOK.md#payment-failure |
| `teronk-auth-breach` | Auth failure > 5% or MFA anomaly | → PagerDuty → Security Slack | RUNBOOK.md#security-incident |
| `teronk-data-exposure` | PII leak detected by Sentry | → PagerDuty → Privacy Slack | RUNBOOK.md#data-breach |
| `teronk-rate-limit-abuse` | > 50 blocks/min globally | → PagerDuty → Ops Slack | RUNBOOK.md#abuse-response |

### Warning Alerts (Investigate Within SLA)

| Alert Name | Trigger | Escalation | Response Time |
|-----------|--------|-----------|-------------|
| `teronk-high-latency` | P99 latency > 10s | → Slack | 4 hours |
| `teronk-firestore-load` | Reads > 800/sec | → Slack | 4 hours |
| `teronk-cold-start-spike` | Cold starts > 25%/hour | → Slack | Next business day |
| `teronk-captcha-failure` | Captcha fail > 20% | → Slack | 2 hours |
| `teronk-refund-spike` | Refunds > 5/hour | → Slack | 4 hours |

### Info Alerts (Scheduled Job Completion)

| Alert Name | Trigger | Notification |
|-----------|--------|-------------|
| `teronk-aggregateViewsComplete` | aggregateViewCounters succeeded | Slack (dev channel) |
| `teronk-riskScoringComplete` | enforceRiskScoring sweep finished | Slack (dev channel) |
| `teronk-marketPricesRefreshed` | Market prices updated | Slack (dev channel) |
| `teronk-expiredChallengeCleanup` | Expired MFA challenges purged | Silent (log only) |

---

## Structured Logging Format

### Recommended Log Structure

All Cloud Functions should use this structured format for consistent observability:

```typescript
// ============================================================
//  Teronk V50 — Structured Logging Specification
// ============================================================

import { logger } from 'firebase-functions/v2';

interface StructuredLogEntry {
  // ── Identity (always present) ──────────────────────────────────
  event: string;           // Event type (e.g., 'function_invocation', 'payment_processed')
  version: string;           // Log schema version ('v1')
  
  // ── Context (never include PII) ───────────────────────────────
  function: string;         // Function name
  uid?: string;            // User ID (hashed if external, raw if internal)
  appId?: string;          // App Check app ID (for abuse detection)
  requestId?: string;       // Correlation/request ID for tracing
  
  // ── Timing ───────────────────────────────────────────────────
  timestamp: string;        // ISO 8601 with timezone
  latencyMs: number;        // Execution time in milliseconds
  coldStart: boolean;      // Was this a cold start?
  
  // ── Result ───────────────────────────────────────────────────────
  result: 'success' | 'error' | 'blocked' | 'partial';
  errorCode?: string;      // HttpsError code if error
  errorMessage?: string;   // Human-readable message (no PII!)
  
  // ── Metrics ─────────────────────────────────────────────────────
  metrics?: Record<string, number | string>;
}

// ── Usage Example ───────────────────────────────────────────────

export function logFunctionInvocation(params: {
  event: string;
  function: string;
  uid?: string;
  appId?: string;
  latencyMs: number;
  coldStart: boolean;
  result: 'success' | 'error' | 'blocked' | 'partial';
  errorCode?: string;
  errorMessage?: string;
  metrics?: Record<string, number | string>;
}) {
  logger.info({
    event: params.event,
    version: 'v1',
    function: params.function,
    ...(params.uid && { uid: params.uid }),
    ...(params.appId && { appId: params.appId }),
    ...(params.requestId && { requestId: params.requestId }),
    timestamp: new Date().toISOString(),
    latencyMs: params.latencyMs,
    coldStart: params.coldStart ?? false,
    result: params.result,
    ...(params.errorCode && { errorCode: params.errorCode }),
    ...(params.errorMessage && { errorMessage: params.errorMessage }),
    ...(params.metrics && { metrics: params.metrics }),
  });
}
```

### Example: Payment Function Logging

```typescript
// In payments/stripe.ts:

const startTs = Date.now();

try {
  const result = await createStripePaymentIntentInternal({ ... });
  
  logFunctionInvocation({
    event: 'payment_intent_created',
    function: 'createStripePaymentIntent',
    uid,
    latencyMs: Date.now() - startTs,
    coldStart: false,
    result: 'success',
    metrics: {
      amount: amountPiastres / 100,
      currency,
      packageId,
    },
  });
  
  return result;
} catch (err) {
  logFunctionInvocation({
    event: 'payment_intent_failed',
    function: 'createStripePaymentIntent',
    uid,
    latencyMs: Date.now() - startTs,
    coldStart: false,
    result: 'error',
    errorCode: err instanceof HttpsError ? err.code : 'INTERNAL',
    errorMessage: err instanceof Error ? err.message : 'Unknown error',
  });
  
  throw err;
}
```

### Sensitive Data Redaction Rules

**NEVER log these fields:**
- Full email addresses
- Phone numbers
- Auth tokens or session IDs
- Raw IP addresses (use truncated hashes instead)
- Payment card details (last 4 digits max)
- User display names with PII concerns
- Request bodies containing passwords

**ALWAYS redact before logging:**
- Authorization headers
- Cookie headers
- Request query strings (may contain tokens)

---

## Google Cloud Monitoring Dashboard JSON

### Complete Dashboard Configuration

```json
{
  "displayName": "Teronk V50 - Production Monitoring",
  "description": "Comprehensive production monitoring for Teronk marketplace",
  "dashboardFilters": [
    {
      "filter": "resource.type=\"cloud_functions_project\""
    },
    {
      "filter": "resource.type=\"firestore_project\""
    },
    {
      "filter": "resource.type=\"auth_project\""
    },
    {
      "filter": "resource.type=\"compute_project\""
    }
  ],
  "charts": [
    {
      "title": "Function Invocations",
      "xyChart": {
        "xAxis": { "label": "Time" },
        "yAxis": { "label": "Invocations/min" },
        "series": [
          {
            "targetName": "Total Invocations",
            "measuredByType": "cloud_functions_project",
            "measuredName": "function_invocation_count",
            "yAxis": "invocations_per_min",
            "chartType": "LINE",
            "filters": []
          },
          {
            "targetName": "Error Invocations",
            "measuredByType": "cloud_functions_project",
            "measuredName": "function_execution_count",
            "yAxis": "errors_per_min",
            "chartType": "LINE",
            "filters": [{ "filter": "metric.status", "value": "error" }]
          }
        ]
      }
    },
    {
      "title": "Latency Distribution",
      "scorecard": {
        "charts": [
          {
            "title": "P50 Latency",
            "measuredByType": "cloud_functions_project",
            "measuredName": "function_execution_times",
            "chartType": "GAUGE",
            "metrics": ["percentile_05"],
            "thresholds": [{ "color": "green", "value": 500 }, { "color": "yellow", "value": 2000 }, { "red": "value": 10000 }]
          },
          {
            "title": "P95 Latency",
            "measuredByType": "cloud_functions_project",
            "measuredName": "function_execution_times",
            "chartType": "GAUGE",
            "metrics": ["percentile_095"],
            "thresholds": [{ "color": "green", "value": 2000 }, { "color": "yellow", "value": 8000 }, { "red": value": 15000 }]
          },
          {
            "title": "P99 Latency",
            "measuredByType": "cloud_functions_project",
            "measuredName": "function_execution_times",
            "chartType": "GAUGE",
            "metrics": ["percentile_999"],
            "thresholds": { "color": "green": "value": 5000 }, { "color": "yellow": value": 20000 }, { "red": value": 30000 }
          }
        ]
      }
    },
    {
      "title": "Firestore Throughput",
      "xyChart": {
        "xAxis": { "label": "Time" },
        "yAxis": "label": "Ops/sec" },
        "series": [
          {
            "targetName": "Reads",
            "measuredByType": "firestore_project",
            "measuredName": "read_count",
            "chartType": "LINE"
          },
          {
            "targetName": "Writes",
            "measuredByType": "firestore_project",
            "measuredName": "write_count",
            "chartType": "LINE"
          },
          {
            "targetName": "Deletes",
            "measuredByType": "firestore_project",
            "measuredName": "delete_count",
            "chartType": "LINE"
          }
        ]
      }
    },
    {
      "title": "Payment Success Rate",
      "gaugeChart": {
        "title": "Payment Success Rate (%)",
        "measuredByType": "custom_metric",
        "chartType": "GAUGE"
      }
    },
    {
      "title": "Rate Limit Blocks",
      "tableChart": {
        "columns": [
          { "field": "endpoint", "display": "Endpoint" },
          { "field": "blocks_1min", "display": "Blocks/min" },
          { "field": "blocks_1hr", "display": "Blocks/hr" }
        ]
      }
    }
  ]
}
```

---

## Sentry Dashboard Configuration

### Project Settings (Recommended)

```yaml
# sentry.properties (or equivalent dashboard config)

# ─── Organization Settings ───────────────────────────────────────
organization:
  slug: teronk-v50
  rate_limit: 100
  quotas:
    maximum_transactions: 100000
    maximum_spans: 10000

# ─── Issue Grouping ───────────────────────────────────────────
groups:
  - slug: critical
    filters:
      is: critical
    rules:
      - slug: pagerduty
        action: pagerduty
      - slug: slack-critical
        action: slack
        options:
          channel: '#critical-alerts'
          
  - slug: warnings
    filters:
      is: warning
    rules:
      - slug: slack-warnings
        action: slack
        options:
          channel: '#warnings'
          
  - slug: info
    filters:
      is: info
    rules:
      - slug: silent
        action: silent

# ── Inbound Filters ───────────────────────────────────────
inboundFilters:
  # Block known-bad IPs (update periodically)
  - name: block-tor-nodes
    match:
      network.address.ip_address: [194.168.1.1, 10.0.0.0/8]
    action: drop
    
  # Require App Check token validation
  - name: require-app-check
    match:
      http.headers.x-firebase-appcheck: absent
    action: challenge
    options:
      headerName: "X-Firebase-AppCheck"
      headerValue: "MISSING"

# ── Sensitive Data Scrubbing ──────────────────────────────────
sensitiveData:
  - fields:
      - email
      - phone
      - ip_address
      - cookies
      - authorization
      - x-firebase-appcheck
      - x-forwarded-for
      - x-real-ip
  scrubbers:
    - type: credit-card
      replaceWith: ************1234
    - type: ip
      replaceWith: ***.***.***
    - type: email
      replaceWith: u***@e***.***

# ── Data Sampling ───────────────────────────────────────────
sampleRate:
  traces: 0.1  # 10% of transactions traced (cost-bounded)
  profiles: 0.1
  errors: 1.0  # All errors captured
```

### Sentry Custom Dashboard Widgets

```javascript
// sentry/dashboard_config.js (pseudo-code)

const DASHBOARD_CONFIG = {
  widgets: [
    // Row 1: Key Health Metrics
    { id: 'invocations', type: 'statistic', title: 'Invocations (24h)', chart: 'line' },
    { id: 'errors', type: 'statistic', title: 'Error Rate (24h)', chart: 'line' },
    { id: 'latency-p99', type: 'statistic', title: 'Latency P99', chart: 'gauge', thresholds: [5000, 10000, 30000] },
    
    // Row 2: Domain-Specific
    { id: 'payment-success', type: 'statistic', title: 'Payment Success %', chart: 'number', thresholds: [95, 90, 85] },
    { id: 'auth-failures', type: 'statistic', title: 'Auth Failures/min', chart: 'number', thresholds: [5, 10, 20] },
    { id: 'rate-limit-blocks', type: 'statistic', title: 'Rate Limit Blocks/hr', chart: 'table' },
    
    // Row 3: System
    { id: 'cold-starts', type: 'statistic', title: 'Cold Starts/Hour', chart: 'number', thresholds: [20, 40, 60] },
    { id: 'memory-p95', type: 'statistic', title: 'Memory P95 (%)', chart: 'gauge', thresholds: [75, 85, 95] },
    
    // Row 4: Recent Errors (table)
    { id: 'recent-errors', type: 'issue-stream', title: 'Recent Errors', filters: { is: resolved: false } },
  ],
  timeRange: '24h',
};
```

---

## Quick Start Checklist

### Immediate Actions (Pre-Deployment)

- [ ] Create GCP Monitoring dashboards from JSON above
- [ ] Configure alert notification channels (PagerDuty, Slack)
- [ ] Set up Sentry project with above configuration
- [ ] Verify structured logging is implemented in all functions
- [ ] Test alert delivery with synthetic failure injection

### Post-Deployment Verification

- [ ] All 6 dashboards receiving data
- [ ] Critical alerts firing within expected SLA
- [ ] Sentry capturing errors without PII leakage
- [ ] Cold start rate below 20%/hour under normal load

---

*Document Version: V50.0*  
*Last Updated: P1-6 Audit*
