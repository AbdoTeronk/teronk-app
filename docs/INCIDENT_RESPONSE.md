# Incident Response Runbooks — V57

> **Last Updated: V57**
>
> Step-by-step procedures for responding to common security incidents
> and operational emergencies in Teronk V57.

---

## Overview

This document provides runbooks for incident response, including severity classification, escalation procedures, and specific procedures for common incident types.

**Security Posture:** Security controls implemented and subject to formal assessment.

---

## Incident Severity Levels

| Level | Name | Response Time | Examples |
|-------|------|-------------|----------|
| **SEV-1** | Critical | Immediate (5 min) | Data breach, active exploitation, complete outage |
| **SEV-2** | High | 30 minutes | Payment fraud, account takeover wave, partial outage |
| **SEV-3** | Medium | 2 hours | Single user compromise, elevated error rates |
| **SEV-4** | Low | Next business day | Minor bugs, edge cases, documentation gaps |

---

## Escalation Policy

### On-Call Chain

```
Primary On-Call Engineer
       │ (no response in 15 min)
       ▼
Secondary On-Call Engineer
       │ (no response in 15 min)
       ▼
Engineering Manager
       │ (SEV-1 only, no response in 30 min)
       ▼
CTO / VP Engineering
```

### Escalation Contacts Template

```yaml
# contacts.yaml (template - fill in actual values)

primary_on_call:
  name: ""
  phone: ""
  email: ""
  slack: ""

secondary_on_call:
  name: ""
  phone: ""
  email: ""
  slack: ""

engineering_manager:
  name: ""
  phone: ""
  email: ""
  slack: ""

security_team:
  email: "security@teronk.com"
  slack: "#security-incidents"

legal_team:
  email: "legal@teronk.com"
  slack: ""  # As needed

executive_sponsor:
  name: ""
  phone: ""
  email: ""
  slack: ""
```

---

## Runbook: Secret Leaked (SEV-1)

### Detection Methods

- GitHub secret scanning alert
- Sentry error showing stack trace with secrets
- External security researcher report
- `scripts/scan-secrets.sh` CI failure
- Internal audit discovery

### Response Procedure

```
┌─────────────────────────────────────────────────────────────┐
│                    SECRET LEAKED                            │
│                    SEV-1 | IMMEDIATE                       │
└─────────────────────────────────────────────────────────────┘

STEP 1: ASSESS (0-5 minutes)
├── Identify what was leaked
│   ├── Which secret? (name, type)
│   ├── Where was it found? (repo, chat, log)
│   └── When was it exposed? (timeline)
│
├── Classify impact
│   ├── API key → service abuse potential
│   ├── Password → account takeover risk
│   ├── Token → data access scope
│   └── Certificate → MITM potential
│
└── Document in #incident channel

STEP 2: REVOKE (5-15 minutes)
├── Firebase secrets:
│   └── firebase functions:secrets:set <SECRET_NAME>
│       Enter new value immediately
│
├── Third-party services:
│   ├── Stripe Dashboard → Reveal + Roll key
│   ├── Cloudinary Console → Regenerate API secret
│   ├── Google Cloud → Rotate API key / service account
│   └── Sentry → Revoke auth token, generate new
│
└── If password leaked:
    └── Force password reset for affected users

STEP 3: INVALIDATE SESSIONS (15-30 minutes)
├── Revoke Firebase Auth sessions if needed:
│   └── Admin SDK per user or bulk via Console
│
├── Invalidate App Check tokens (auto-rotates with new secret)
│
├── Clear CDN cache if secrets may be cached:
│   └── Firebase Hosting → Cache invalidation
│
└── If webhook secret leaked:
    └── Regenerate + update endpoint configuration

STEP 4: AUDIT (30 min - 2 hours)
├── Check access logs for unauthorized usage:
│   ├── Cloud Logging: filter by key/API calls
│   ├── Stripe Dashboard: search by key for charges
│   └── Cloudinary: usage reports during window
│
├── Identify exposure time window
│
├── Assess what data/actions were possible
│
└── Document scope of potential damage

STEP 5: DEPLOY FIX (1-4 hours)
├── Remove secret from code/repository
│
├── Add to .gitignore if accidentally committed
│
├── Purge git history if committed:
│   ├── bfg --replace-text secrets.txt repo.git
│   ├── git reflog expire --expire=now --all
│   └── git gc --prune=now
│   ⚠️ Coordinate with team before force push!
│
├── Rotate any additional secrets in same location
│
└── Deploy updated code with new secrets

STEP 6: POST-INCIDENT (Within 48 hours)
├── Write blameless post-mortem
│   ├── Focus on prevention, not blame
│   ├── Document timeline and impact
│   └── Identify action items
│
├── Update this runbook if procedure was lacking
│
├── Add CI check to prevent recurrence
│   │   e.g., pre-commit hook, additional grep guard
│
├── Train team on lessons learned
│
└── Close incident after retro sign-off
```

### Commands Reference

```bash
# Rotate a Firebase secret
firebase functions:secrets:set CLOUDINARY_API_SECRET
# Enter new value when prompted

# List current secrets
firebase functions:secrets:list

# Deploy functions with new secrets
firebase deploy --only functions

# Purge git history of committed secret
bfg --replace-text secrets.txt my-repo.git
cd my-repo && git reflog expire --expire=now --all && git gc --prune=now

# Invalidate Firebase Hosting cache
firebase hosting:channel:deploy \
  --expires 300s \
  --project teronk-prod
```

---

## Runbook: Payment Attack / Fraud (SEV-1/SEV-2)

### Detection Methods

- Spike in failed payment attempts from single IP/user
- Multiple chargebacks within short time window
- Stripe Radar alert for high-risk transaction
- User report of fraudulent charge
- Unusual promotion purchase pattern
- Reconciliation discrepancy alert

### Response Procedure

```
┌─────────────────────────────────────────────────────────────┐
│                 PAYMENT ATTACK DETECTED                     │
│              SEV-1 (active) / SEV-2 (detected)              │
└─────────────────────────────────────────────────────────────┘

STEP 1: CONTAIN (Immediate - 15 minutes)
├── Block source IP at application level if possible
│
├── Suspend suspicious accounts (NOT delete):
│   └── Firestore: users/{uid}.status = 'suspended'
│
├── Disable affected payment method in Stripe Dashboard:
│   └── Or block specific card fingerprint
│
├── Enable enhanced monitoring on payment endpoints
│
└── Alert #incident channel with initial assessment

STEP 2: ASSESS DAMAGE (15-60 minutes)
├── Query Stripe for transactions during attack window:
│   └── stripe charges list --created gte=<timestamp>
│
├── Cross-reference with our ledger collection
│
├── Identify all victim users and amounts
│
├── Categorize attack type:
│   ├── Card testing (many small attempts)
│   ├── Stolen cards (successful fraud)
│   ├── Refund abuse (legitimate purchase, dispute)
│   └── Promotion abuse (gaming system)
│
└── Calculate total financial impact

STEP 3: REFUND VICTIMS (1-24 hours)
├── For confirmed fraudulent charges:
│   └── stripe refunds create ch_<id> --reason=fraudulent
│
├── Mark refunds in our ledger:
│   └── status = 'refunded', reason = 'fraud_incident'
│
├── Notify affected users:
│   └── Subject: "Security Notice: Refund Issued"
│   └── "We detected suspicious activity..."
│
├── Document each refund for dispute evidence
│
└── Do NOT refund without confirming fraud (false positives hurt)

STEP 4: INVESTIGATE ROOT CAUSE (24-72 hours)
├── Review how attacker bypassed controls:
│   ├── Was rate limiting insufficient?
│   ├── Did they compromise legitimate account?
│   ├── Was there validation bypass?
│   └── Was it an inside job?
│
├── Check for other indicators of compromise
│
├── Preserve logs/evidence for law enforcement if needed
│
├── Review similar patterns (ongoing campaign?)
│
└── Coordinate with payment provider's fraud team

STEP 5: REMEDIATE (1-7 days)
├── Patch identified vulnerabilities
│
├── Strengthen rate limiting if needed
│
├── Add Stripe Radar rules for detected pattern
│
├── Update Paymob risk settings if applicable
│
├── Consider requiring MFA for payments over threshold
│
├── Implement additional verification steps
│
└── Update monitoring alerts for this pattern

STEP 6: REPORTING
├── Internal: Post-mortem within 48 hours
├── Legal: File law enforcement report if threshold met
├── Users: Notify affected users per requirements
├── Insurance: Initiate claim if cyber policy exists
└── Public: Only if required by law/breach notification
```

### Prevention Controls Status

| Control | Implementation | Status |
|---------|---------------|--------|
| Rate limiting (payments) | Per-user, per-IP caps | ✅ Active |
| Stripe Radar | ML-based fraud detection | ✅ Active |
| Idempotency keys | Prevent duplicate charges | ✅ Active |
| Amount limits | Max per-transaction, daily, monthly | ✅ Active |
| Velocity checks | Unusual pattern detection | ⚠️ Partial |
| Address verification (AVS) | For card payments | ✅ Active |
| 3D Secure (SCA) | For European cards | ✅ Active |

---

## Runbook: Account Takeover - ATO (SEV-1/SEV-2)

### Detection Methods

- Multiple failed logins followed by success
- Login from impossible geography (speed > 900km/h)
- New device + sensitive action (password change, payment)
- User reports "I didn't do this"
- MFA bypass attempt patterns
- Anomalous account changes

### Response Procedure

```
┌─────────────────────────────────────────────────────────────┐
│               ACCOUNT TAKEOVER SUSPECTED                   │
│              SEV-1 (active) / SEV-2 (suspected)            │
└─────────────────────────────────────────────────────────────┘

STEP 1: IMMEDIATE CONTAINMENT (0-15 minutes)
├── DISABLE COMPROMISED ACCOUNT(S):
│   └── admin.auth().updateUser(uid, { disabled: true })
│
├── Revoke all sessions:
│   └── admin.auth().revokeRefreshTokens(uid)
│
├── Log containment action in audit_logs
│
├── If multiple accounts compromised:
│   ├── Look for common factor:
│   │   ├── Same IP? → Block IP
│   │   ├── Same device? → Fingerprint analysis
│   │   ├── Same time window? → Coordinated attack
│   │   └── Same password? → Credential stuffing likely
│   │
│   └── Check if any have elevated role (admin/vendor)
│       └── If admin compromised: ESCALATE TO SEV-1 BREACH
│
└── Document all actions taken

STEP 2: NOTIFY USER (15-30 minutes)
├── Send security email to registered address:
│   Subject: "⚠️ Security Alert: Unusual Activity"
│   Content:
│   ├── What we detected
│   ├── What we did (account secured)
│   ├── Steps they must take
│   └── Support contact
│
├── If email may be compromised, use backup channel:
│   ├── SMS to verified phone (if enrolled)
│   ├── Admin-generated one-time link (short expiry)
│   └── Manual identity verification then reset
│
└── Do NOT reveal investigation details to attacker

STEP 3: FORCE PASSWORD RESET (30 min - 2 hours)
├── Generate secure temporary password or reset link
│
├── Send to VERIFIED channel only (not potentially compromised email)
│
├── Options if email compromised:
│   ├── SMS to verified phone
│   ├── Admin-generated one-time link (expires 1hr)
│   └── Manual verification → reset
│
├── Require MFA re-enrollment after recovery
│
└── Log all recovery actions

STEP 4: ASSESS ACCESS SCOPE (2-8 hours)
├── What could attacker access?
│   ├── Regular user: Profile, listings, messages, reviews
│   ├── Vendor: All above + products, promotions, verifications
│   ├── Moderator: All above + moderation actions
│   └── Admin: ALL DATA → treat as potential breach
│
├── Audit log review:
│   └── Query audit_logs for uid during compromise window
│
├── Check data exports (GDPR export = exfiltration vector)
│
├── Review messages sent (social engineering risk)
│
├── Check accounts accessed from same IP/device
│
└── If admin account: ESCALATE TO DATA BREACH PROTOCOL

STEP 5: RECOVERY (Variable)
├── Once owner identity verified:
│   └── admin.auth().updateUser(uid, { disabled: false })
│
├── Monitor account for 72 hours for re-compromise
│
├── Consider flagging for additional authentication
│
└── Offer credit monitoring advice if payment info accessible

STEP 6: ROOT CAUSE ANALYSIS
├── How did attacker get credentials?
│   ├── Phishing? → User education needed
│   ├── Credential stuffing? → Password requirements / breach check
│   ├── Session theft? → Session security review
│   ├── MFA bypass? → MFA implementation audit
│   └── Our data breach? → CHECK IMMEDIATELY
│
├── Check haveibeenpwned for email
│
├── Review login patterns for other users
│
└── Update defenses based on findings
```

---

## Runbook: DDoS Attack (SEV-1)

### Detection Methods

- Traffic spike 10x+ normal baseline
- High error rates (429, 503)
- Latency spikes across all endpoints
- CDN/Firebase hosting alerts
- User reports of "site down"

### Response Procedure

```
┌─────────────────────────────────────────────────────────────┐
│                      DDoS ATTACK                             │
│                       SEV-1                                  │
└─────────────────────────────────────────────────────────────┘

STEP 1: ACTIVATE INCIDENT RESPONSE (0-5 minutes)
├── Declare SEV-1 incident
├── Assemble response team (on-call + backend + infra)
├── Set up dedicated comms channel (#incident-ddos)
├── Start incident timer
└── Assign roles: Commander, Comms, Technical Lead

STEP 2: ENABLE PROTECTION (5-30 minutes)
├── Firebase Hosting (CDN level):
│   ├── Google infrastructure handles volumetric attacks
│   ├── Verify DDoS protection enabled (default: yes)
│   └── Check for custom origin issues
│
├── Cloud Functions:
│   ├── Auto-scales but has limits
│   ├── Monitor cold starts vs sustained load
│   └── Consider max instances cap to control cost
│
├── Firestore:
│   ├── Built-in DDoS protection at Google level
│   ├── Monitor for quota exhaustion
│   └── Request quota increase if needed (support ticket)
│
└── Application-level measures:
    ├── Increase rate limiting aggressiveness
    ├── Challenge suspicious requests (CAPTCHA)
    ├── Block known-bad user agents / IPs
    ├── Whitelist legitimate traffic (crawlers, etc.)
    ├── Serve static content from cache only
    ├── Show friendly "high traffic" page
    └── Disable non-critical features to reduce load

STEP 3: MITIGATION OPTIONS (30 min - 4 hours)
├── Volumetric (bandwidth saturation):
│   └── Rely on Google's infrastructure (handles well)
│
├── Application-layer (HTTP flood):
│   ├── Increase rate limiting
│   ├── CAPTCHA challenges for suspicious requests
│   ├── Block bad user agents / IPs
│   └── Whitelist search crawlers, bots
│
├── Expensive operations targeted:
│   ├── Disable heavy endpoints temporarily
│   ├── Return cached/stale data where acceptable
│   └── Queue writes for later processing
│
└── Scale resources if cost-appropriate

STEP 4: COMMUNICATION (Ongoing)
├── Internal status page updates
├── User-facing message (if prolonged):
│   └── Maintenance mode banner with ETA
├── Avoid revealing mitigation details to attackers
└── Prepare press statement if public interest

STEP 5: POST-ATTACK (After stabilization)
├── Gradually restore normal operations
├── Keep heightened monitoring for 72 hours
├── Analyze attack vectors for hardening
├── Update runbook with lessons learned
├── Consider DDoS protection service if recurring
└── File law enforcement report if criminal
```

---

## Runbook: Data Breach / PII Exposure (SEV-1)

### Detection Methods

- Security researcher report
- Internal audit discovery
- Anomalous data access patterns
- Systematic data extraction detection
- Ransomware indicators

### Key Legal Considerations

> **IMPORTANT:** This system has security controls implemented and subject to 
> formal assessment. We do NOT claim "GDPR Compliant" or "PCI-DSS Compliant" 
> as formal certification has not been completed.
>
> In the event of a suspected breach, consult legal counsel before making 
> any public statements about compliance status.

### Response Procedure Highlights

```
┌─────────────────────────────────────────────────────────────┐
│                  SUSPECTED DATA BREACH                      │
│                       SEV-1                                 │
└─────────────────────────────────────────────────────────────┘

STEP 1: CONTAIN IMMEDIATELY
├── Isolate affected systems if possible
├── Preserve forensic evidence (logs, snapshots)
├── Engage legal counsel BEFORE public statements
└── Do NOT notify users until facts established

STEP 2: ASSESS SCOPE
├── What data types were exposed?
│   ├── PII (names, emails, phones)?
│   ├── Financial data (payment info)?
│   ├── Credentials (passwords, tokens)?
│   └── Sensitive documents (ID images)?
│
├── How many users affected?
│
├── What was the exposure duration?
│
└── What was the attack vector?

STEP 3: LEGAL NOTIFICATION (If Required)
├── Consult with legal counsel on:
│   ├── 72-hour notification requirements (varies by jurisdiction)
│   ├── Supervisory authority notifications
│   └── User notification content/timing
│
├── Document all decisions and rationale
│
└── Maintain attorney-client privilege

STEP 4: USER NOTIFICATION (If Required)
├── Template available (see Communication Templates section)
├── Include:
│   ├── Clear description of what happened
│   ├── What data was affected
│   ├── What we've done to protect them
│   ├── What they should do
│   └── How to contact us
│
└── Offer credit monitoring if payment data involved

STEP 5: REMEDIATION
├── Patch vulnerability that allowed breach
├── Enhance monitoring for similar patterns
├── Implement additional controls
└── Conduct full security review

STEP 6: POST-MORTEM
├── Blameless post-mortem within 1 week
├── Action items with owners and deadlines
├── Update security controls documentation
└── Brief executive team on findings
```

---

## Communication Templates

### Internal Incident Announcement

```markdown
## 🔴 SEV-{N} Incident: {Brief Title}

**Status**: 🟢 Investigating / 🟡 Identified / 🟠 Mitigating / ✅ Resolved  
**Started**: {timestamp} UTC  
**Commander**: @person  
**Channel**: #{incident-channel}

### Summary
{One paragraph description of the issue}

### Impact
{Who or what is affected, user-facing symptoms}

### Current Actions
- [ ] Action 1 (@owner, ETA: ...)
- [ ] Action 2 (@owner, ETA: ...)

### Next Update
{Time or trigger for next status update}

### Runbook
{Link to relevant runbook section}
```

### User Notification (Data Breach)

```markdown
Subject: Important Security Notice Regarding Your Teronk Account

Dear {User Name},

We recently became aware of a security incident that may have 
affected your Teronk account. This notice explains what happened, 
what we've done, and what you should do.

WHAT HAPPENED
{Brief, clear explanation in plain language}
{Date range of incident}
{What information was involved}

WHAT WE DID
{Containment actions taken}
{When we discovered it}

WHAT YOU SHOULD DO
{Specific, actionable steps}
{Password change instructions if needed}
{Monitor account activity}

ADDITIONAL RESOURCES
{Support contact information}
{FAQ link if available}

We take the security of your data seriously and sincerely 
apologize for any concern this causes. We are working to prevent 
this from happening again.

If you have questions, please contact us:
Email: support@teronk.com
{Phone if available}

The Teronk Security Team
```

---

## Incident Metrics to Track

| Metric | Target | Measurement Method |
|--------|--------|-------------------|
| MTTD (Mean Time to Detect) | < 15 minutes | Alert timestamp - incident start |
| MTTR (Mean Time to Respond) | < 1 hour | First action - alert |
| MTTR (Mean Time to Resolve) | < 4 hours (SEV-1) | Resolution - detection |
| False Positive Rate | < 20% | Non-incidents declared as incidents |
| Repeat Incidents | < 10% | Same root cause within 90 days |
| Post-Mortem Completion | < 7 days | Resolution - post-mortem published |

---

## Post-Incident Process

### Post-Mortem Template

```markdown
# Post-Mortem: {Incident Title}
Date: {YYYY-MM-DD}
Severity: {SEV-N}
Duration: {start} to {end}
Commander: {name}

## Executive Summary
{2-3 sentence overview for leadership}

## Timeline
| Time (UTC) | Event | Owner |
|------------|-------|-------|
| ... | ... | ... |

## Impact Assessment
{Users affected, revenue impact, data exposure if any}

## Root Cause
{Technical or process root cause}

## Contributing Factors
{What made this worse or allowed it to happen}

## Detection
{How was it detected? Could it have been faster?}

## Response
{What went well in response, what didn't}

## Resolution
{How was it fixed}

## Action Items
| # | Item | Owner | Due Date | Status |
|---|------|-------|----------|--------|
| 1 | ... | ... | ... | ... |

## Lessons Learned
{What will we do differently?}

## Follow-up
{When will we verify fixes worked?}
```

### Blameless Post-Mortem Principles

1. **Focus on systems, not individuals**
2. **Everyone involved had good intentions**
3. **The goal is learning, not assigning fault**
4. **Ask "why" five times to find root cause**
5. **Produce actionable improvements**

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [DISASTER_RECOVERY.md](./DISASTER_RECOVERY.md) | Backup & restore procedures |
| [SECURITY.md](./SECURITY.md) | Security model and controls |
| [MONITORING.md](./MONITORING.md) | Monitoring and alerting setup |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Rollback procedures |
| [AUTH.md](./AUTH.md) | Account security |
| [PAYMENTS.md](./PAYMENTS.md) | Payment security |
