# Moderation

> Moderation pipeline for the Teronk Firebase marketplace, current as of
> V21 (V21-BACKEND Phase 16). Covers the automated checks, the manual
> review queue, the `reviewProductModeration` admin callable, the appeal
> process, the prohibited-keyword list, and the escalation flow.

## Overview

Every new product listing runs through a moderation pipeline BEFORE it
becomes visible in the marketplace. The pipeline has two phases:

1. **Automated checks** (run inside `createProduct`): three checks that
   can route a product to manual review. A clean product from a low-risk
   owner is approved automatically; a flagged product (or any product
   from a high-risk owner) goes to `moderationStatus: 'pending'`.
2. **Manual review** (admin via `reviewProductModeration`): a moderator
   or admin reviews the pending product and approves/rejects it. The
   owner is notified of the decision; if rejected, the owner can edit +
   resubmit.

The pipeline is implemented in `functions/src/index.ts` as two internal
helpers:

- `calculateUserRiskScore(uid)` (Phase 15) — computes a 0-100 fraud risk
  score from six factors.
- `moderateProduct({...})` (Phase 16) — runs the three automated checks
  + decides the initial `moderationStatus`.

## Automated checks

### 1. Prohibited keywords

The product's title + titleEn + description + descriptionEn are
concatenated into a single lowercase "haystack" and checked for any of
the prohibited keywords. A single match flags the product; subsequent
matches don't add more flags.

```typescript
const PROHIBITED_KEYWORDS = [
  // Arabic — agricultural/marketplace-relevant illegal goods.
  'سلاح', 'مخدرات', 'حشيش', 'بانجو', 'أسلحة', 'ذخيرة', 'متفجرات',
  // English — same semantic set + counterfeits/stolen (common marketplace fraud).
  'weapon', 'gun', 'drugs', 'cocaine', 'heroin', 'cannabis', 'explosive',
  'ammunition', 'counterfeit', 'stolen',
] as const;
```

Flag: `prohibited_keyword:<kw>`.

**Limitations:**
- Case-insensitive (lowercased haystack + lowercased keyword).
- Unicode-aware (Arabic multi-byte codepoints match correctly).
- Does NOT normalize Arabic alef variants (أ/إ/آ/ا) — a scammer using a
  non-canonical form would dodge the filter. This is intentional: a
  normalizer would let us match more variants, but it would also let a
  legitimate seller's " حشيش " (weeds, as in agricultural weeds) match
  "حشيش" (cannabis). The current approach errs on the side of false
  positives going to manual review.
- Substring match only — a listing for "strawberries" contains "drug"
  as a substring of "strawberries"... wait, no, it doesn't. But the
  keyword "stolen" would match a listing that mentions "stolen from my
  farm" (a legitimate use). The match triggers manual review, not an
  automatic rejection — the moderator sees the context and approves.

### 2. Duplicate detection

The pipeline queries `products` for an existing doc with the same
`ownerId` + `title` + `hidden == false`. If found, the new listing is
flagged as a duplicate.

Flag: `duplicate_listing`.

**Limitations:**
- Exact-match on title. "Tomato" vs "Tomatoes" or "طماطم" vs "طمام" won't
  match. Intentional — we don't want false positives blocking legitimate
  re-listings of a different product with a similar name.
- The query uses the `(ownerId, createdAt)` composite index + a
  client-side filter on title. With a typical owner's product count <
  100, this is fast enough. A future enhancement could add a
  `(ownerId, title)` composite if false-positive duplicate flags
  increase.

### 3. Owner risk score

If the owner's `riskScore >= 70` (high), the product is flagged
unconditionally — the moderation pipeline doesn't care about the other
factors for high-risk owners; they go to manual review every time.

Flag: `high_risk_owner:<score>`.

The risk score is computed by `calculateUserRiskScore(uid)` from six
factors (capped at 100):

| Factor | Points | Trigger |
|---|---|---|
| Account age | +30 | < 7 days |
| Account age | +15 | 7-30 days |
| Listing velocity | +20 | > 5 products in 24h |
| Pending reports | +25 | > 3 pending reports against this user's products |
| No MFA (vendors) | +10 | Vendor without MFA |
| No verified transactions | +5 | Never been a buyer |

Levels: `< 40` low, `40-69` medium, `>= 70` high.

The score is recomputed:
- On every `createProduct` call (before the moderation pipeline).
- Hourly by the `enforceRiskScoring` scheduled function (for active users).
- On-demand by an admin via `refreshRiskScore`.

### 4. Image moderation status

Product image content scanning is **not integrated** in the current release.
The asset registry records `moderationStatus: 'not_scanned'`; this is an
explicit status, not an approval signal. The application validates the
Cloudinary cloud, resource type, owner folder, allowed formats, and file
extension, but those checks do not determine whether the image content itself
is acceptable. Do not describe this as AI/image moderation.

Identity documents and payment-proof uploads are blocked until private
Cloudinary delivery and authorized short-lived read URLs are implemented.

### Decision logic

Any prohibited-keyword, duplicate-listing, or high-risk-owner flag sends the
listing to `pending` for moderator review. If no flags are raised, the listing
is auto-approved. Medium risk (50–69) is informational; high risk (70+) raises
a flag and fails closed to `pending`.

## Manual review queue

The admin panel (`src/components/AdminPanel.tsx`) has a "Moderation
Queue" tab that lists all products with `moderationStatus == 'pending'`,
ordered by `moderatedAt asc` (oldest first). The moderator sees:

- Product title, image, description.
- Owner name, owner risk score, owner account age.
- The flags that triggered the pending state (e.g.
  `prohibited_keyword:حشيش`, `duplicate_listing`, `high_risk_owner:75`).
- Approve / Reject buttons.

### `reviewProductModeration` callable

The `reviewProductModeration` onCall (V21 Phase 16) is the server-side
entry point for a moderator decision.

- **Permission:** `delete_product` (moderator + admin + super_admin + MFA).
  This reuses the existing permission to avoid adding a new one to
  `ROLE_PERMISSIONS` (which would require updating firestore.rules'
  `hasAdminPermission` matrix + `tests/firestore.rules.test.ts`).
- **Input:** `{ productId, decision: 'approve' | 'reject', reason? }`
  (Zod: `ReviewProductModerationSchema`).
- **Decision:**
  - **Approve:** sets `moderationStatus: 'approved'`, `moderatedAt`,
    `moderatedBy`. The product is immediately visible in the marketplace.
  - **Reject:** sets `moderationStatus: 'rejected'`, `moderatedAt`,
    `moderatedBy`, `moderationRejectionReason`. The product stays hidden
    from everyone except the owner + admins. The owner is notified via
    push + in-app notification with the rejection reason.
- **Audit-logged:** writes an `admin_audit_logs` entry with before/after
  of `moderationStatus` + the reason.
- **Notification:** the owner receives an in-app notification +
  push notification (in Arabic + English). The notification body
  includes the rejection reason so the owner knows what to fix.

### Appeal process

A rejected product can be re-submitted:

1. The owner edits the product (changes the title/description/images
   that triggered the flag).
2. The owner clicks "Save" — `products/{id}.moderationStatus` is reset
   to `'pending'` by the `updateProduct` path (the rules allow the owner
   to write `moderationStatus` to `'pending'` if and only if the
   previous value was `'rejected'` — this prevents an owner from
   unilaterally approving their own listing).
3. The moderation pipeline re-runs (the next `createProduct`-style
   check; actually, edits today DON'T re-run the pipeline — a future
   enhancement would re-run `moderateProduct` on `updateProduct`).
4. The product re-enters the manual review queue.

> **Known gap:** today, editing a rejected product resets
> `moderationStatus` to `'pending'` but does NOT re-run the automated
> checks. A product that was rejected for a prohibited keyword could be
> re-submitted with the same keyword, and the moderator would have to
> catch it manually. The fix is to call `moderateProduct` inside the
> `updateProduct` path; this is a V22 task.

## Prohibited-keyword list (full)

The list is defined in `functions/src/index.ts:1620-1626` and mirrored
here for reference. Update both sites when adding/removing a keyword.

### Arabic (7)
- `سلاح` (weapon)
- `مخدرات` (drugs)
- `حشيش` (cannabis)
- `بانجو` (cannabis variant)
- `أسلحة` (weapons, plural)
- `ذخيرة` (ammunition)
- `متفجرات` (explosives)

### English (10)
- `weapon`
- `gun`
- `drugs`
- `cocaine`
- `heroin`
- `cannabis`
- `explosive`
- `ammunition`
- `counterfeit`
- `stolen`

The list is intentionally short and focused on illegal/regulated goods
+ clear-fraud signals (counterfeit, stolen). Adding more keywords
increases the false-positive rate (legitimate listings flagged for
manual review), which slows down the moderation queue.

## Escalation

### Moderator → admin escalation

A moderator can hide a comment, hide a review, or delete a product —
but can't ban a user, review a verification, or approve a promotion.
If a moderator encounters a case that requires those permissions (e.g.
a product that's clearly fraud and the seller should be banned), they:

1. Don't approve the product (leave it `pending`).
2. Use the in-app admin chat (or external channel) to flag the case
   to an admin.
3. The admin reviews + takes the higher-permission action (e.g.
   `ban_user`).

### Admin → super_admin escalation

An admin can do everything a moderator can + review verifications,
promotions, transport/service providers, vendor reviews, and ban users.
They can't promote other users to admin or change payment config. If
they encounter a case requiring those (e.g. a compromised admin
account needs to be demoted), they:

1. Don't take the action themselves.
2. Contact a super_admin (via the on-call rotation).
3. The super_admin uses `updateUserRole` to demote.

### Super_admin → Firebase Support

A super_admin can do everything. If the issue is at the Firebase layer
(e.g. Auth is unreachable, Firestore is corrupting data), they:

1. Check the Firebase status page.
2. File a Priority 1 support ticket.
3. Communicate to users via the in-app banner (set `maintenance_mode:
   true` in Remote Config).

## Moderation SLA

- **Pending queue:** moderators triage within 24 hours of submission
  during business hours, 48 hours on weekends. The product's owner sees
  the "under review" toast immediately, so they know to wait.
- **Reported products:** a product with > 3 pending reports is
  auto-flagged by the risk-score pipeline (+25 to the owner's score,
  pushing high-risk owners' new listings into manual review). The
  existing reports stay in the queue until a moderator reviews them.
- **Rejections:** the owner is notified within 1 minute of the rejection
  (push + in-app notification). The rejection reason is included so the
  owner can fix + resubmit.

## Metrics to monitor

- **Pending queue depth:** the count of `products` with
  `moderationStatus == 'pending'`. A spike (>100) means moderators are
  falling behind; consider onboarding more moderators or tightening the
  automated checks to reduce false positives.
- **Time-to-decision:** the median time between a product's
  `createdAt` and its `moderatedAt`. Target: < 24 hours.
- **Rejection rate:** the percentage of moderated products that are
  rejected. A spike (>20%) suggests either a new fraud wave OR an
  over-aggressive automated check (e.g. a new prohibited keyword that's
  matching legitimate listings).
- **Appeal success rate:** the percentage of rejected products that are
  approved on resubmission. A high rate (>50%) suggests the automated
  checks are over-flagging.
- **AI Gateway usage:** the count of `ai_usage` docs per day. A spike
  beyond the 20/day-per-user cap suggests an attacker is probing the
  callable.

## Future enhancements

- **Re-run `moderateProduct` on `updateProduct`.** Today, editing a
  rejected product resets the status to `pending` but doesn't re-run
  the automated checks. The fix is a one-line addition to the
  `updateProduct` path (currently a comment in
  `functions/src/index.ts`).
- **Cloudinary manual-moderation polling.** Today, the
  `assets/{assetId}.moderationStatus` field is set to `'pending'` on
  registration and never updated. A scheduled function that polls
  Cloudinary's Admin API would update the field to `'approved'` or
  `'rejected'`, which the `moderateProduct` pipeline would then catch.
- **PII redaction in rejected-product notifications.** Today, the
  rejection reason is sent verbatim to the owner. If the reason
  contains another user's PII (e.g. "this product duplicates user X's
  listing"), the PII would leak. A redaction pass before sending the
  notification would close this.
- **Appeal limit.** Today, an owner can re-submit a rejected product
  indefinitely. A per-product appeal cap (e.g. 3 strikes → permanent
  rejection) would prevent an abusive owner from spamming the
  moderation queue.
- **ML-based duplicate detection.** The current exact-match duplicate
  check is brittle ("Tomato" vs "Tomatoes"). A future enhancement could
  embed the title + description and check cosine similarity against the
  owner's existing listings.
