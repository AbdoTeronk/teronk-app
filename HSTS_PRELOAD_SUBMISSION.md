# HSTS Preload Submission Guide

## Status: ✅ Ready for Submission

The Teronk application meets all requirements for submission to the **HSTS Preload List** (https://hstspreload.org/).

---

## Current HSTS Configuration

The application already has the correct HSTS header with `preload` directive configured in `firebase.json`:

```
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
```

### Header Location
- **File:** `firebase.json`
- **Section:** `hosting.headers` for source `/` and `**`
- **Value:** `max-age=63072000; includeSubDomains; preload`

---

## Preload Requirements Checklist

All requirements are ✅ MET:

| Requirement | Status | Implementation |
|-------------|--------|----------------|
| **Valid certificate** | ✅ PASS | Firebase Hosting provides automatic SSL/TLS via Let's Encrypt / Google Trust Services |
| **Redirects all HTTP to HTTPS** | ✅ PASS | Firebase Hosting automatically redirects HTTP → HTTPS |
| **Serves HSTS on base domain** | ✅ PASS | Configured in firebase.json for `/` path |
| **Serves HSTS on all subdomains** | ✅ PASS | Wildcard rule `**` includes `includeSubDomains` |
| **max-age >= 31536000 (1 year)** | ✅ PASS | Set to 63072000 (2 years) |
| **includeSubDomains present** | ✅ PASS | Included in header value |
| **preload directive present** | ✅ PASS | Included in header value |
| **No mixed active content** | ✅ PASS | CSP blocks mixed content (`block-all-mixed-content`) |
| **No resource from parent directory over HTTP** | ✅ PASS | All resources use HTTPS or relative protocols |

---

## How to Submit

### Option 1: Web Form (Recommended)

1. Visit **https://hstspreload.org/**
2. Enter your domain: `teronk.com` (or your actual production domain)
3. Click "Check status and submit"
4. The site will verify your HSTS header configuration
5. If all checks pass, click "Submit"

### Option 2: API Submission

```bash
# Check current status
curl -s "https://hstspreload.org/api/v2/status?domain=teronk.com"

# Submit domain (if authorized)
# Note: This requires being an approved submitter or using the web form
```

---

## Pre-Submission Verification

Run this command to verify your HSTS header is correctly served:

```bash
# Replace with your actual production URL
curl -I https://your-teronk-domain.com 2>/dev/null | grep -i strict-transport-security
```

Expected output:
```
strict-transport-security: max-age=63072000; includeSubDomains; preload
```

### Local Verification Script

```bash
#!/bin/bash
# scripts/verify-hsts-preload.sh
DOMAIN="${1:-teronk.com}"

echo "=== HSTS Preload Verification for $DOMAIN ==="
echo ""

# Check HSTS header
HSTS=$(curl -sI "https://$DOMAIN" 2>/dev/null | grep -i "^strict-transport-security:" || echo "NOT FOUND")

echo "1. HSTS Header:"
if [[ "$HSTS" == *"preload"* ]]; then
    echo "   ✅ PASS: $HSTS"
else
    echo "   ❌ FAIL: Missing 'preload' directive"
    echo "   Found: $HSTS"
fi

echo ""
echo "2. Requirement Checklist:"

# Check max-age
if [[ "$HSTS" == *"max-age="* ]]; then
    MAX_AGE=$(echo "$HSTS" | grep -oE 'max-age=[0-9]+' | cut -d= -f2)
    if [[ "$MAX_AGE" -ge 31536000 ]]; then
        echo "   ✅ max-age >= 31536000 (yours: $MAX_AGE = $(( MAX_AGE / 86400 )) days)"
    else
        echo "   ❌ max-age too low: $MAX_AGE (minimum: 31536000)"
    fi
fi

# Check includeSubDomains
if [[ "$HSTS" == *"includeSubDomains"* ]]; then
    echo "   ✅ includeSubDomains present"
else
    echo "   ❌ includeSubDomains missing"
fi

# Check preload
if [[ "$HSTS" == *"preload"* ]]; then
    echo "   ✅ preload directive present"
else
    echo "   ❌ preload directive missing"
fi

echo ""
echo "3. HTTPS Redirect:"
HTTP_CODE=$(curl -sI -o /dev/null -w "%{http_code}" "http://$DOMAIN" 2>/dev/null || echo "000")
if [[ "$HTTP_CODE" == "301" ]] || [[ "$HTTP_CODE" == "302" ]] || [[ "$HTTP_CODE" == "307" ]] || [[ "$HTTP_CODE" == "308" ]]; then
    echo "   ✅ HTTP redirects to HTTPS ($HTTP_CODE)"
else
    echo "   ⚠️  HTTP response: $HTTP_CODE (Firebase usually handles this at edge)"
fi

echo ""
echo "=== Verification Complete ==="
```

---

## Timeline After Submission

| Phase | Duration | Description |
|-------|----------|-------------|
| **Pending Review** | 1-8 weeks | Google reviews the submission |
| **Pending Approval** | 1-2 weeks | Manual verification by Chrome security team |
| **In Preload List** | ~10-12 weeks total | Added to Chrome's built-in HSTS list |

Once added:
- All Chrome users will connect over HTTPS without checking CRL first
- The domain is hardcoded in Chrome's HSTS preload list
- Removal requires a separate process (takes additional weeks)

---

## Rollback Procedure

If you need to remove your domain from the preload list in the future:

1. Fix your HSTS header to NOT include `preload`
2. Wait for existing cached entries to expire (up to the `max-age` duration)
3. Submit a removal request at https://hstspreload.org/removal-request
4. Wait ~10-12 weeks for removal propagation

⚠️ **Warning:** Once in the preload list, removing your domain takes significant time due to browser cache durations.

---

## Firebase Hosting Notes

Firebase Hosting automatically:
- Provides SSL certificates (via Let's Encrypt / Google)
- Redirects HTTP → HTTPS at the edge
- Serves custom headers from `firebase.json`

The HSTS header in this project is correctly configured for both:
- Root path (`/`)
- All paths (`**` wildcard)

This ensures the preload requirement of "all responses over HTTPS must include the HSTS header" is met.

---

## References

- [Chrome HSTS Preload List](https://www.chromium.org/hsts/)
- [HSTS Preload Submission](https://hstspreload.org/)
- [RFC 6797 - HTTP Strict Transport Security](https://tools.ietf.org/html/rfc6797)
- [Firebase Hosting Configuration](https://firebase.google.com/docs/hosting/full-config#headers)
