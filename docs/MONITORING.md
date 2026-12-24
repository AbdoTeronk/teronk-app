# Monitoring — V57

> **Last Updated: V57**
>
> Metrics collection, dashboards (Grafana/Sentry), alerting rules,
> SLO definitions, and log aggregation for Teronk V57.

---

## Overview

Teronk implements comprehensive monitoring across all system layers. The goal is to detect anomalies quickly, understand system health at a glance, and respond to incidents before users are significantly impacted.

**Security Posture:** Security controls implemented and subject to formal assessment.

---

## Dashboard Overview

### Required Dashboards

| Dashboard | Purpose | Key Metrics | Refresh Rate |
|----------|---------|-------------|--------------|
| **Function Health** | Cloud Function availability | Invocations, errors, latency P50/P95/P99 | 30s |
| **Firestore Performance** | Database performance | Reads/sec, writes/sec, connections | 60s |
| **Authentication & Security** | Auth health + security events | Signups, logins, failures, MFA status | 60s |
| **Payment Processing** | Revenue-critical payment flow | Success rate, webhook latency, failure reasons | 15s |
| **Rate Limiting & Abuse** | Abuse prevention | Blocks per endpoint, IP blocks, CAPTCHA fails | 30s |
| **System Resources** | Infrastructure health | Memory, CPU, cold starts, uptime | 60s |

---

## Dashboard 1: Function Health

### Key Metrics

```javascript
// Google Cloud Monitoring MQL

// Invocation count (last hour)
fetch cloud_functions_region_function_invocations
| metric.cloud_function_name !="healthCheck"
| sample.period_sec(300)

// Error rate
fetch cloud_functions_region_function_execution_count
| metric.status =~ "error"
| align delta_rate(100%)

// Latency percentiles
fetch cloud_functions_region_function_execution_time
| fields value = percentile(value, 99)  // P99
| align delta_rate(100%)
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|-------------|
| Error rate > 1% | Any function | 🔴 CRITICAL | PagerDuty + Slack |
| Latency P99 > 10s | Any function | 🟡 WARNING | Slack only |
| Cold start rate > 20%/hour | Any function | 🟡 WARNING | Slack only |
| Memory > 80% | Any instance | 🟠 INFO | Daily digest |

---

## Dashboard 2: Firestore Performance

### Key Metrics

```javascript
// Reads per second
fetch firestore.googleapis.com/firestore/read_count
| sample.duration("1m")

// Writes per second
fetch firestore.googleapis.com/firestore/write_count
| sample.duration("1m")

// Active connections
fetch firestore.googleapis.com/firestore/active_connections
| sample.duration("1m")
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|-------------|
| Reads/sec > 1000 | Global | 🔴 CRITICAL | PagerDuty + Slack |
| Writes/sec > 500 | Global | 🟡 WARNING | Slack only |
| Deleted docs/min > 100 | Global | 🟡 WARNING | Slack only |

---

## Dashboard 3: Authentication & Security

### Key Metrics

```javascript
// Successful signups (hourly)
fetch firebaseauth.googleapis.com/auth/signup_success_count
| sample.period_sec(3600)

// Failed login attempts (per minute)
fetch firebaseauth.googleapis.com/auth/login_failure_count
| sample.period_sec(60)

// MFA enrollments (daily)
fetch firebaseauth.googleapis.com/auth/mfa_enrollment_count
| sample.period_sec(86400)

// Auth API latency P99
fetch firebaseauth.googleapis.com/auth/api_request_latency
| fields value = percentile(value, 99)
| sample.period_sec(300)
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|-------------|
| Login failure rate > 5% | Login endpoint | 🔴 CRITICAL | PagerDuty + Slack |
| Signup failure rate > 10% | Signup endpoint | 🔴 CRITICAL | PagerDuty + Slack |
| Auth latency P99 > 5s | Any auth API | 🟡 WARNING | Slack only |
| Unusual MFA enrollment spike | >10/hour | 🟡 WARNING | Slack only |

---

## Dashboard 4: Payment Processing

### Key Metrics

```javascript
// Stripe success rate (custom metric from logs)
fetch logging.googleapis.com/user/log_entry_count
| resource.type="cloud_function"
| logName: "handleStripeWebhook"
| jsonPayload.success="true"
| sample.period_sec(300)

// Paymob webhook latency
fetch logging.googleapis.com/user/log_entry_count
| resource.type="cloud_function"
| logName: "handlePaymobWebhook"
| fields value = latencyMs
| align delta_rate(100%)
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|-------------|
| Payment success < 95% | Hourly | 🔴 CRITICAL | PagerDuty + Slack + Email |
| Webhook latency P99 > 15s | Any webhook | 🔴 CRITICAL | PagerDuty |
| Refund rate > 5% | Hourly | 🟡 WARNING | Slack only |
| Idempotency conflict > 1% | Hourly | 🟡 WARNING | Slack only |

---

## Dashboard 5: Rate Limiting & Abuse

### Key Metrics

```javascript
// Rate limit blocks per endpoint (per minute)
fetch logging.googleapis.com/user/log_entry_count
| resource.type="cloud_function"
| jsonPayload.blocked="true"
| sample.period_sec(60)

// CAPTCHA failure rate
fetch logging.googleapis.com/user/log_entry_count
| jsonPayload.success="false"
| logName: "assessRecaptchaEnterprise"
| sample.period_sec(300)
```

### Alert Conditions

| Condition | Threshold | Severity | Notification |
|-----------|-----------|----------|-------------|
| Blocks > 10/min | Any endpoint | 🔴 CRITICAL | Slack + PagerDuty |
| IP blocks > 50/hour | Per hour | 🔴 CRITICAL | Slack + PagerDuty |
| CAPTCHA failure > 20% | Per 5 min | 🟡 WARNING | Slack only |

---

## Alert Policies

### Critical Alerts (Immediate Response Required)

| Alert Name | Trigger | Escalation | Runbook |
|------------|--------|-----------|---------|
| `teronk-function-error-rate` | Error rate > 1% for 5 min | → PagerDuty → Slack → Email | [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) |
| `teronk-payment-failure` | Payment success < 95% in 1h | → PagerDuty → Slack → Finance | [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md)#payment-attack |
| `teronk-auth-breach` | Auth failure > 5% or MFA anomaly | → PagerDuty → Security Slack | [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md)#account-takeover |
| `teronk-data-exposure` | PII leak detected by Sentry | → PagerDuty → Privacy Slack | [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md)#data-breach |
| `teronk-rate-limit-abuse` | > 50 blocks/min globally | → PagerDuty → Ops Slack | [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) |

### Warning Alerts (Investigate Within SLA)

| Alert Name | Trigger | Response Time |
|------------|--------|---------------|
| `teronk-high-latency` | P99 latency > 10s | 4 hours |
| `teronk-firestore-load` | Reads > 800/sec | 4 hours |
| `teronk-cold-start-spike` | Cold starts > 25%/hour | Next business day |
| `teronk-captcha-failure` | CAPTCHA fail > 20% | 2 hours |
| `teronk-refund-spike` | Refunds > 5/hour | 4 hours |

### Info Alerts (Scheduled Job Completion)

| Alert Name | Trigger | Notification |
|------------|--------|-------------|
| `aggregateViewsComplete` | View aggregation succeeded | Slack (dev channel) |
| `riskScoringComplete` | Risk scoring sweep finished | Slack (dev channel) |
| `marketPricesRefreshed` | Market prices updated | Slack (dev channel) |
| `expiredChallengeCleanup` | Expired challenges purged | Silent (log only) |

---

## Structured Logging Format

### Log Entry Schema

All Cloud Functions use this structured format:

```typescript
// functions/src/system/telemetry.ts
interface StructuredLogEntry {
  // Identity (always present)
  event: string;           // e.g., 'function_invocation', 'payment_processed'
  version: string;         // Schema version ('v1')
  
  // Context (NEVER include PII)
  function: string;        // Function name
  uid?: string;            // User ID (hashed if external)
  requestId?: string;      // Correlation ID for tracing
  
  // Timing
  timestamp: string;       // ISO 8601
  latencyMs: number;       // Execution time
  coldStart: boolean;     // Was cold start?
  
  // Result
  result: 'success' | 'error' | 'blocked' | 'partial';
  errorCode?: string;
  errorMessage?: string;   // No PII!
  
  // Metrics
  metrics?: Record<string, number | string>;
}
```

### Usage Example

```typescript
export async function logFunctionInvocation(params: {
  event: string;
  function: string;
  uid?: string;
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

### Sensitive Data Redaction Rules

**NEVER log these fields:**
- Full email addresses
- Phone numbers
- Auth tokens or session IDs
- Raw IP addresses (use truncated hashes)
- Payment card details (last 4 digits max)
- Passwords or secrets

**ALWAYS redact before logging:**
- Authorization headers
- Cookie headers
- Request query strings (may contain tokens)

---

## SLOs (Service Level Objectives)

### Defined SLOs

| Metric | Target | Measurement |
|--------|--------|-------------|
| **Availability** | 99.9% monthly | Uptime monitoring |
| **Error Rate** | < 0.1% of requests | Sentry + Cloud Monitoring |
| **Latency (P50)** | < 500ms | Cloud Functions traces |
| **Latency (P95)** | < 2s | Cloud Functions traces |
| **Latency (P99)** | < 5s | Cloud Functions traces |
| **Payment Success** | > 98% | Ledger reconciliation |
| **Auth Success** | > 99% | Firebase Auth metrics |

### Error Budget Calculation

```
Monthly budget = 30 days × 24 hours × 60 min × (1 - 0.999)
             = 43,200 minutes × 0.001
             = 43.2 minutes allowed downtime/month
```

---

## Sentry Configuration

### Project Settings

```yaml
# sentry.properties (configuration reference)

organization:
  slug: teronk-v50
  
# Issue grouping
groups:
  - slug: critical
    filters:
      is: critical
    actions:
      - slug: pagerduty
      - slug: slack-critical
        options:
          channel: '#critical-alerts'
          
  - slug: warnings
    filters:
      is: warning
    actions:
      - slug: slack-warnings
        options:
          channel: '#warnings'

# Inbound filters (block known-bad traffic)
inboundFilters:
  - name: block-tor-exit-nodes
    action: drop
    
  - name: require-app-check
    match:
      http.headers.x-firebase-appcheck: absent
    action: challenge

# Data scrubbing
sensitiveData:
  fields:
    - email
    - phone
    - ip_address
    - cookies
    - authorization
    - x-firebase-appcheck
  scrubbers:
    - type: credit-card
      replaceWith: ****1234
    - type: ip
      replaceWith: ***.***.***

# Sampling
sampleRate:
  traces: 0.1      # 10% traced (cost-bounded)
  profiles: 0.1
  errors: 1.0      # All errors captured
```

---

## Log Aggregation

### Centralized Logging Stack

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│   Functions  │────▶│   Cloud      │────▶│    Sentry    │
│   (logger)   │     │   Logging    │     │  (errors +   │
│              │     │              │     │   traces)    │
└──────────────┘     └──────────────┘     └──────────────┘
                            │
                            ▼
                   ┌──────────────────┐
                   │   Grafana /      │
                   │   Cloud Monitor │
                   │   Dashboards    │
                   └──────────────────┘
```

### Log Retention

| Source | Retention | Cost Optimization |
|--------|----------|-------------------|
| Cloud Logging | 30 days | Default GCP retention |
| Sentry Errors | 90 days | Free tier limit |
| Sentry Traces | 7 days | Sampled at 10% |
| Audit Logs | 1 year | Firestore (immutable) |

---

## Quick Start Checklist

### Pre-Deployment Verification

- [ ] Create GCP Monitoring dashboards from configuration
- [ ] Configure alert notification channels (PagerDuty, Slack)
- [ ] Set up Sentry project with above configuration
- [ ] Verify structured logging in all functions
- [ ] Test alert delivery with synthetic failure

### Post-Deployment Verification

- [ ] All dashboards receiving data
- [ ] Critical alerts firing within expected SLA
- [ ] Sentry capturing errors without PII leakage
- [ ] Cold start rate below 20%/hour under normal load
- [ ] SLOs within target thresholds

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System architecture |
| [INCIDENT_RESPONSE.md](./INCIDENT_RESPONSE.md) | Incident runbooks |
| [SECURITY.md](./SECURITY.md) | Security controls |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Post-deploy verification |
