# Teronk V57 — Monitoring & Alerting Configuration (P1)

**Date:** 2026-08-29  
**Status:** ✅ CONFIGURED  
**Integration:** Sentry + Firebase Performance Monitoring + Custom Dashboards

---

## Overview

Teronk implements **three-layer monitoring**:
1. **Application Performance Monitoring (APM)** — Sentry
2. **Infrastructure Monitoring** — Firebase Console
3. **Business Metrics** — Custom dashboards

---

## 1. Sentry Configuration

### Error Tracking Setup

**Frontend (`src/main.tsx`):**
```typescript
import * as Sentry from '@sentry/react';

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.VITE_SENTRY_ENV || 'production',
  release: import.meta.env.VITE_SENTRY_RELEASE,
  
  // Performance monitoring
  tracesSampleRate: 0.2, // 20% of transactions
  
  // Session replay (for errors)
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0, // Capture all error sessions
  
  // PII redaction
  beforeSend(event) {
    // Redact sensitive data
    if (event.user) {
      delete event.user.email;
      delete event.user.ip_address;
    }
    return event;
  },
  
  // Security headers integration
  integrations: [
    new Sentry.BrowserTracing(),
    new Sentry.Replay({
      maskAllText: true,
      blockAllMedia: true,
    }),
  ],
});
```

**Backend (`functions/src/config.ts`):**
```typescript
import * as Sentry from '@sentry/node';

Sentry.init({
  dsn: functions.config().sentry_dsn.value(),
  environment: 'production',
  
  // Server-side performance
  tracesSampleRate: 0.5, // Higher for backend
  
  // Database query tracking
  integrations: [
    new Sentry.Integrations.Http({ tracing: true }),
  ],
});
```

### Alert Rules (Sentry)

| Alert Name | Condition | Severity | Notification |
|------------|-----------|----------|--------------|
| **Critical Error Spike** | >10 errors in 5min | 🔴 Critical | Slack + PagerDuty |
| **Payment Failure** | `stripe.*` or `paymob.*` error | 🔴 Critical | Slack + Email |
| **Auth Failure Rate** | >5% auth errors in 10min | 🟠 Warning | Slack |
| **Webhook Signature Invalid** | Webhook auth failure | 🔴 Critical | PagerDuty |
| **Rate Limit Exceeded** | 429 status codes | 🟠 Warning | Slack |
| **Database Timeout** | Firestore latency >5s | 🟡 Info | Dashboard only |
| **Function Cold Start** | Cold start >3s | 🟡 Info | Dashboard only |

---

## 2. Firebase Performance Monitoring

### Automatic Traces

Enabled via `firebase-functions/v2` instrumentation:

```typescript
// functions/src/system/telemetry.ts
import { tracer, withSpanAsync } from './telemetry.js';

// Wrap hot paths
export async function searchProducts(data) {
  return withSpanAsync('searchProducts', async () => {
    // ... search logic
  });
}
```

### Custom Metrics

| Metric | Type | Threshold | Alert |
|--------|------|-----------|-------|
| `product_search_latency` | Distribution | p95 < 500ms | 🟠 if >1s |
| `payment_creation_duration` | Distribution | p95 < 2s | 🔴 if >5s |
| `webhook_processing_time` | Distribution | p95 < 1s | 🔴 if >3s |
| `auth_login_success` | Counter | N/A | Track trend |
| `auth_failure_rate` | Gauge | <5% | 🟠 if >10% |

---

## 3. Custom Dashboards

### Grafana/JSON Dashboard (`dashboards/teronk-slo-dashboard.json`)

**Panels:**

#### Row 1: SLO Overview
| Panel | Metric | Visualization |
|-------|--------|---------------|
| **Availability SLO** | Uptime % | Gauge (target: 99.9%) |
| **Error Budget Remaining** | Errors / allowed | Progress bar |
| **Current Status** | Incidents | Status indicator |

#### Row 2: Traffic & Users
| Panel | Metric | Visualization |
|-------|--------|---------------|
| **Active Users** | DAU/MAU | Time series |
| **Request Rate** | RPS | Bar chart |
| **Response Time** | Latency percentiles | Heatmap |
| **Error Rate** | 4xx/5xx rates | Line chart |

#### Row 3: Business KPIs
| Panel | Metric | Visualization |
|-------|--------|---------------|
| **Products Created** | New listings/day | Stat + trend |
| **Payment Success Rate** | Successful payments % | Gauge |
| **User Registrations** | New users/day | Stat |
| **Vendor Verifications** | Pending/approved | Table |

#### Row 4: Security
| Panel | Metric | Visualization |
|-------|--------|---------------|
| **Failed Auth Attempts** | Auth failures/min | Alert threshold line |
| **Rate Limit Hits** | 429 responses | Bar chart |
| **Blocked Requests** | CSP violations | Table |
| **App Check Pass Rate** | Valid tokens % | Gauge |

#### Row 5: Infrastructure
| Panel | Metric | Visualization |
|-------|--------|---------------|
| **Function Execution Time** | Avg duration by function | Bar chart |
| **Cold Start Rate** | Cold starts / total | Line chart |
| **Firestore Reads** | Read operations/sec | Time series |
| **Network Egress** | Data transfer GB | Area chart |

---

## 4. Incident Response Integration

### Automated Escalation Flow

```
Error Detected
     ↓
Sentry Captures
     ↓
┌─────────────────┐
│ Is it Critical? │
└────────┬────────┘
         ↓
   [YES]          [NO]
    ↓               ↓
Slack #alerts    Log Only
    ↓
+PagerDuty (if P0)
    ↓
Create Incident
    ↓
Runbook Execution
```

### Slack Notification Format

```json
{
  "blocks": [
    {
      "type": "header",
      "text": {
        "type": "plain_text",
        "text": "🚨 Teronk Production Alert"
      }
    },
    {
      "type": "section",
      "fields": [
        {"type": "mrkdwn", "text": "*Alert:* Payment Webhook Failed"},
        {"type": "mrkdwn", "text": "*Severity:* 🔴 Critical"},
        {"type": "mrkdwn", "text": "*Environment:* Production"},
        {"type": "mrkdwn", "text": "*Time:* 2026-08-19 19:47 UTC"},
        {"type": "mrkdwn", "text": "*Events:* 15 in last 5 min"}
      ]
    },
    {
      "type": "actions",
      "elements": [
        {"type": "button", "text": "View in Sentry", "url": "..."},
        {"type": "button", "text": "Runbook", "url": "..."}
      ]
    }
  ]
}
```

---

## 5. Health Check Endpoints

### Application Health (`functions/src/system/health.ts`)

```typescript
export const healthCheck = onRequest(async (req, res) => {
  const health = {
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: process.env.VERSION || '20.3.0',
    checks: {
      firestore: await checkFirestore(),
      connectivity: await checkExternalAPIs(),
      memory: process.memoryUsage(),
      uptime: process.uptime(),
    },
  };
  
  const isHealthy = Object.values(health.checks).every(c => c.status === 'ok');
  res.status(isHealthy ? 200 : 503).json(health);
});
```

### Health Check Schedule

```yaml
# Uptime monitoring (UptimeRobot/Pingdom)
checks:
  - name: Teronk API Health
    url: https://teronk.com/api/health
    interval: 60s
    expected_status: 200
    
  - name: Teronk Homepage
    url: https://teronk.com
    interval: 300s
    expected_status: 200
    
  - name: Stripe Webhook Endpoint
    url: https://teronk.com/stripe-webhook
    method: POST
    interval: 300s
    expected_status: 401  # Should reject unsigned
```

---

## 6. Logging Strategy

### Structured Logging Format

```typescript
// All logs follow this structure
{
  "timestamp": "2026-08-19T19:47:30.123Z",
  "level": "info",
  "service": "payments",
  "function": "createPaymobPaymentKey",
  "traceId": "abc123",
  "userId": "uid_123",  // Redacted in production
  "message": "Payment key created",
  "data": {
    "orderId": "order_456",
    "amount": 100.00,
    "currency": "EGP"
  },
  "error": null  // Present only on error/warn
}
```

### Log Levels

| Level | Usage | Retention |
|-------|-------|-----------|
| `error` | Failures requiring investigation | 90 days |
| `warn` | Degraded performance, recoverable | 30 days |
| `info` | Business events (payments, signups) | 7 days |
| `debug` | Development troubleshooting | 1 day (dev only) |

---

## 7. Backup & Restore Verification

### Automated Checks

| Check | Frequency | Success Criteria |
|-------|-----------|------------------|
| Backup Completion | Daily | Exit code 0 |
| Restore Drill | Weekly | Data integrity verified |
| Backup Size | Daily | Within 20% of average |
| RPO/RTO | Continuous | RPO < 1h, RTO < 4h |

### Monitoring for Backups

```bash
# Script: scripts/monitor-backups.sh
#!/bin/bash
# Checks backup status and alerts on failures

LAST_BACKUP=$(gsutil ls -l gs://teronk-backups/ | tail -1)
BACKUP_SIZE=$(echo $LAST_BACKUP | awk '{print $1}')
BACKUP_AGE=$(echo $LAST_BACKUP | awk '{print $2}')

# Alert if backup > 26 hours old or < 100MB
if [[ $BACKUP_AGE -gt 93600 ]] || [[ $BACKUP_SIZE -lt 104857600 ]]; then
  curl -X POST "$SLACK_WEBHOOK" -d '{"text":"⚠️ Backup anomaly detected"}'
fi
```

---

## Summary

### What's Monitored

| Category | Coverage | Tool |
|----------|----------|------|
| Application Errors | 100% | Sentry |
| Performance | Hot paths | Sentry + Firebase |
| Infrastructure | Functions/Firestore | Firebase Console |
| Business Metrics | Key KPIs | Custom Dashboard |
| Security Events | Auth/Payments | Sentry Alerts |
| Uptime | Public endpoints | UptimeRobot |
| Backups | Completion/Size | Custom script |

### Alert Channels

| Channel | Use Case | Response Time |
|---------|----------|---------------|
| Slack #alerts | All warnings/errors | <5 min |
| PagerDuty | P0 incidents only | Immediate |
| Email | Daily digest | 9 AM UTC |
| Dashboard | Trend analysis | Real-time |

---

*Configuration Version: V57*
*Last Updated: 2026-08-29*
