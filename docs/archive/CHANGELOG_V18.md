# Teronk v18 — Changelog

## Critical fixes
- Closed direct client creation for vendor reviews, reports and verification requests.
- Added deterministic IDs for vendor reviews and reports.
- Protected server-derived vendor reputation fields.
- Fixed initial farmer rating from 5 to 0.
- Added server-side rate limiting for questions, answers, reports, vendor reviews, promotions and verification.
- Added App Check enforcement to mutating callable functions.
- Added Gemini daily quota in addition to the five-minute quota.
- Added promotion transaction-id deduplication.
- Added sold-listing guard before promotion.
- Added stricter product validation.
- Added signed Cloudinary uploads for product media, verification media and payment proofs.
- Hardened Firebase Storage product writes.
- Tightened report moderation updates and notification updates.
- Added promotion deduplication Firestore index.
- Updated CI so it works with the repository's current no-lockfile state.
