# Cloudinary Media Policy — V57

> **R20 security remediation:** product/avatar media uses signed direct uploads; identity and payment evidence uses a server-proxied `authenticated` upload and 120-second admin-only private download URLs. The sensitive-media feature gate defaults to `false` until staging authorization tests and legacy migration are complete. There is no unsigned fallback. On Firebase Spark, Cloud Functions cannot be deployed, so these flows remain unavailable.
>
> Media upload policy, signed upload target architecture, transformations,
> asset ownership, CDN configuration, and lifecycle management for TERONK.

---

## Overview

Cloudinary is Teronk's **exclusive media hosting provider**. All user-uploaded images and videos are processed through Cloudinary.

**Current behavior:** product/avatar uploads call the App-Check-protected signing callable. Verification/payment uploads call `uploadSensitiveCloudinaryAsset`, which sends image bytes through Functions and stores them as `authenticated`. Admin previews call `getSensitiveCloudinaryReadUrl`; stored Firestore URLs are never rendered directly. If Functions are unavailable or `SENSITIVE_MEDIA_ENABLED` is not `true`, sensitive flows are rejected.

**Security Posture:** Security controls implemented and subject to formal assessment.

---

## Upload Architecture

```
┌─────────────┐     ┌─────────────────┐     ┌──────────────┐
│   Client     │────▶│  Cloud Function  │────▶│  Cloudinary   │
│   (Browser)  │     │  (sign upload)   │     │  (CDN)       │
└─────────────┘     └─────────────────┘     └──────────────┘
       │                     │                      │
       │ 1. Request          │ 2. Create signed      │ 3. Direct
       │    signature        │    upload policy      │    upload
       │                     │    (HMAC signed)      │
       │◀────────────────────┼──────────────────────┤
       │ 4. Signed URL       │                      │
       │    + parameters     │                      │
       └─────────────────────┘                      │
                          │                         ▼
                   ┌──────────────┐         ┌──────────────┐
                   │ Asset Registry│◀────────│ Stored Asset │
                   │ (Firestore)  │ Register│ (CDN-served) │
                   └──────────────┘         └──────────────┘
```

### Key Principle: No public sensitive uploads

- Product/avatar media: signed direct upload.
- Identity/payment evidence: server-proxied authenticated upload only.
- Sensitive preview: admin RBAC + MFA + App Check, registry-bound, 120-second private download URL.
- Unsigned presets: disabled in client source.

```bash
# CI Guard: tests/grep-no-unsigned-preset.sh
# Fails build if any unsigned preset reference is found
if grep -r "unsigned" functions/src/media/cloudinary.ts | grep -q "upload_preset"; then
  echo "ERROR: Unsigned upload presets detected!"
  exit 1
fi
echo "OK: No unsigned presets found"
```

---

## Security Policies

### Upload Restrictions

| Restriction | Value | Rationale |
|-------------|-------|-----------|
| **Allowed formats (images)** | jpg, png, webp | Prevent executable uploads |
| **Allowed formats (videos)** | mp4, webm | Standard web formats |
| **Max image size** | 10 MB | Prevent storage abuse |
| **Max video size** | 50 MB | Allow demos but limit cost |
| **Max resolution** | 6000×6000 px | Prevent DoS via large images |
| **EXIF stripping** | Enabled | Remove GPS/location metadata |
| **Unsigned presets** | **DISABLED** | Prevent unauthorized uploads |

### Folder Structure

All assets are organized by type and owner:

```
teronk/
├── products/{uid}/              # Product images (max 10 per product)
│   ├── {timestamp}_{hash}.jpg
│   ├── {timestamp}_{hash}.png
│   └── ...
│
├── verifications/{uid}/         # Verification documents (PII!)
│   ├── id_front.jpg
│   ├── id_back.jpg
│   ├── commercial_record.pdf
│   └── ...
│
├── promotions/{uid}/           # Payment receipts
│   └── receipt_{timestamp}.jpg
│
└── avatars/{uid}/               # Profile pictures (1 per user)
    └── avatar.jpg
```

---

## Signed Upload Flow

### Step 1–2: Signed upload flow (actual implementation)

The actual implementation is in `src/lib/cloudinary.ts` and
`functions/src/media/cloudinary.ts`. The client calls
`createCloudinaryUploadSignature` with only the folder and resource type. The
callable requires Firebase authentication, App Check, a verified email or
phone identity, an active profile, a UID-scoped folder, and a per-user rate
limit. It signs `allowed_formats`, `overwrite`, and the incoming
`fl_force_strip` transformation. The browser sends those exact signed fields
to Cloudinary for public product/avatar media; no API secret or unsigned preset is shipped to the browser. Sensitive files never use this direct-upload path.

Important limitation: the browser's 5 MB image / 50 MB video checks are UX
checks only. Cloudinary's Upload API has no per-request `max_file_size`
parameter. A hard per-file size cap requires a trusted streaming upload proxy
or a suitable provider-level account limit. Do not claim this is enforced by
the current signature endpoint.

### Step 3: Register Asset Atomically

Product asset registry records are created in the same Firestore transaction
as the owning product document. IDs are SHA-256 hashes of
`resourceType:publicId`; they are not derived by replacing slashes with
underscores. Verification and payment-proof submissions are currently
blocked because Cloudinary's ordinary upload delivery is public by default.
They must not be re-enabled until authenticated delivery and scoped,
short-lived read URLs are implemented end-to-end.

---

## Transformations & Delivery

### Image Transformation API

Use Cloudinary URL transformations for optimized delivery:

```typescript
// src/components/OptimizedImage.tsx
function OptimizedImage({ 
  publicId, 
  alt, 
  width, 
  height,
  className 
}: Props) {
  // Build transformed URL
  const url = cloudinary.url(publicId, {
    width: width * 2,      // Retina (2x DPI)
    height: height * 2,
    crop: 'fill',
    gravity: 'auto',       // AI-powered focal point
    quality: 'auto',       // Auto-compression (smart quality)
    fetch_format: 'auto',  // WebP when supported
    dpr: window.devicePixelRatio,
  });
  
  return (
    <img 
      src={url} 
      alt={alt} 
      loading="lazy" 
      decoding="async"
      className={className}
    />
  );
}
```

### Transformation Presets

| Use Case | Parameters | Result |
|----------|-----------|--------|
| **Thumbnail** | `w=200,h=150,c=fill,q_auto,f_auto` | Small preview (~10KB) |
| **Card image** | `w=400,h=300,c=fill,q_auto,f_auto,g_auto` | Product card display |
| **Full size** | `w=1200,q_auto,f_auto,g_auto` | Detail view |
| **Avatar** | `w=100,h=100,c=thumb,g_face,r_max` | Circular profile picture |
| **OG image** | `w=1200,h=630,c=fill,q_auto` | Social sharing preview |
| **Responsive** | Multiple `srcSet` values | Adaptive loading |

### Responsive Images

```tsx
<picture>
  <source 
    srcSet={cloudinary.url(publicId, { width: 400, crop: 'scale' })} 
    media="(max-width: 400px)" 
  />
  <source 
    srcSet={cloudinary.url(publicId, { width: 800, crop: 'scale' })} 
    media="(max-width: 800px)" 
  />
  <img 
    src={cloudinary.url(publicId, { width: 1200, crop: 'scale' })}
    alt={alt} 
    loading="lazy"
  />
</picture>
```

---

## Asset Ownership Validation

### URL Validation Function

Server validates that Cloudinary URLs belong to our account before accepting them:

```typescript
// src/lib/cloudinary.ts (shared validation)
export function isCloudinaryOwnedUrl(
  url: string, 
  uid?: string, 
  folder?: string
): boolean {
  try {
    const parsed = new URL(url);
    
    // 1. Must be HTTPS
    if (parsed.protocol !== 'https:') return false;
    
    // 2. Must be exact cloudinary.com host (no subdomain wildcards)
    if (!parsed.hostname === 'res.cloudinary.com') return false;
    if (!parsed.hostname.endsWith('.cloudinary.com')) return false;
    
    // 3. Must contain our cloud name
    if (!parsed.pathname.includes('/teronk-media/')) return false;
    
    // 4. Must use /image/upload/ or /video/upload/ path
    if (!parsed.pathname.includes('/image/upload/') && 
        !parsed.pathname.includes('/video/upload/')) {
      return false;
    }
    
    // 5. If folder specified, must be real path segment (not query param)
    if (folder && !new RegExp(`/${folder}/`).test(parsed.pathname)) {
      return false;
    }
    
    // 6. If UID specified, verify ownership in path
    if (uid && !new RegExp(`/${uid}/`).test(parsed.pathname)) {
      return false;
    }
    
    return true;
  } catch {
    return false;  // Invalid URL
  }
}
```

---

## Moderation and private-media status

Product image-content moderation is not integrated in this release. Product
listings are checked for text flags, duplicate listings, and owner-risk flags;
any flag sends the listing to the manual product review queue. File-format and
Cloudinary ownership validation do not constitute image-content scanning.

Identity-document and payment-proof uploads are currently blocked. Cloudinary
public-delivery URLs must not be used for sensitive documents. Re-enable those
features only after authenticated delivery and a server-generated,
short-lived read URL endpoint with role/ownership checks are deployed.

## Asset Lifecycle Management

### Cleanup of Orphan Assets

Scheduled function removes assets whose parent document was deleted:

```typescript
// functions/src/media/cleanup.ts
exports.cleanupOrphanAssets = functions.pubsub
  .schedule('0 3 * * *')  // Daily at 3 AM UTC
  .timeZone('UTC')
  .onRun(async () => {
    const batchSize = 100;
    let deletedCount = 0;
    let errorCount = 0;
    
    // Find active assets without valid parent documents
    const activeAssets = await admin.firestore()
      .collection('assets')
      .where('status', '==', 'active')
      .limit(500)
      .get();
    
    for (const doc of activeAssets.docs) {
      const asset = doc.data();
      let parentExists = false;
      
      try {
        // Check parent based on asset type
        switch (asset.assetType) {
          case 'product':
            const product = await asset.linkedResourceId
              ? admin.firestore().collection('products').doc(asset.linkedResourceId).get()
              : { exists: false };
            parentExists = product.exists;
            break;
          case 'verification':
            // Similar check...
            break;
          // ... other types
        }
        
        if (!parentExists) {
          // Delete from Cloudinary
          try {
            await cloudinary.uploader.destroy(asset.publicId);
            
            // Mark as deleted in Firestore
            await doc.ref.update({
              status: 'deleted',
              deletedAt: admin.firestore.FieldValue.serverTimestamp(),
              deletionReason: 'orphan_cleanup'
            });
            
            deletedCount++;
          } catch (err) {
            console.error(`Failed to delete asset ${asset.publicId}:`, err);
            errorCount++;
          }
        }
      } catch (err) {
        errorCount++;
      }
    }
    
    console.log(`Cleanup complete: ${deletedCount} deleted, ${errorCount} errors`);
    
    return { deletedCount, errorCount, processed: activeAssets.size };
  });
```

### Retention Policy

| Asset Type | Retention Period | Auto-Delete | Notes |
|------------|------------------|-------------|-------|
| Product images | Lifetime of product + 90 days | ✅ Yes | After product deletion |
| Verification docs | 2 years after verification | ✅ Yes | PII - strict retention |
| Promotion receipts | 1 year after promotion ends | ✅ Yes | Financial records |
| Avatars | Until replaced or account deleted | ✅ Yes | User-managed |
| Rejected (moderation) | 7 days then delete | ✅ Yes | Never served to users |

---

## CDN Configuration

### Delivery Settings

| Setting | Value | Rationale |
|---------|-------|-----------|
| **Delivery type** | Secure HTTPS only | Enforce encryption |
| **URL format** | `res.cloudinary.com` | Standard CDN domain |
| **Caching** | Cache-Control headers set | Browser + CDN caching |
| **Access control** | Strict (signed URLs for private) | Additional security layer |

### Custom Domain (Optional)

For branded URLs, configure a custom CNAME:

```
# DNS Configuration
cdn.teronk.com → CNAME → res.cloudinary.com

# Cloudinary Console Settings:
# 1. Add custom domain: cdn.teronk.com
# 2. Upload SSL certificate (auto-provisioned)
# 3. Update VITE_CLOUDINARY_CLOUD_NAME env var
```

---

## Related Documentation

| Document | Description |
|----------|-------------|
| [SECURITY.md](./SECURITY.md) | Overall security model |
| [CLOUDINARY_ASSET_POLICY.md](./CLOUDINARY_ASSET_POLICY.md) | Detailed policy reference |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System architecture |
| [MODERATION.md](./MODERATION.md) | Content moderation |


Sensitive files use authenticated delivery only through the server-side upload proxy. Do not change verification/payment folders back to `upload` or render stored URLs directly. See `CLOUDINARY_PRIVATE_DELIVERY_R20_AR.md` and `CLOUDINARY_SENSITIVE_ASSET_MIGRATION_AR.md` for deployment and legacy migration sequencing.
