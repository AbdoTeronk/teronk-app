# Teronk V57 — N+1 Query Prevention Report

**Generated:** P1-6 Audit  
**Status:** Issues Identified + Fixes Recommended

---

## Executive Summary

N+1 queries occur when code performs database reads **inside a loop**, causing O(n) round-trips to the database instead of batching reads. This document catalogs:

1. **Confirmed N+1 patterns found** with severity ratings
2. **Recommended fixes** with code examples
3. **Implementation status** for each fix

---

## Identified N+1 Patterns

### 🔴 HIGH SEVERITY — `notifications/push.ts` (Lines 138-161)

**Pattern:** Sequential `get()` calls inside `for...of` loops when verifying push notification permissions.

```typescript
// CURRENT CODE (N+1 Pattern)
if (type === 'answer') {
  const answersSnap = await db.collectionGroup('answers')
    .where('authorId', '==', targetUid)
    .limit(50)
    .get();
  for (const docSnap of answersSnap.docs) {  // ← LOOP
    const questionId = docSnap.ref.parent.parent?.id;
    if (!questionId) continue;
    const qSnap = await db.collection('community_questions').doc(questionId).get();  // ← N+1 GET
    if (qSnap.exists && qSnap.data()?.authorId === callerUid) {
      allowed = true;
      break;
    }
  }
} else if (type === 'review') {
  const reviewsSnap = await db.collectionGroup('reviews')
    .where('reviewerId', '==', targetUid)
    .limit(50)
    .get();
  for (const docSnap of reviewsSnap.docs) {  // ← LOOP
    const productId = docSnap.ref.parent.parent?.id;
    if (!productId) continue;
    const pSnap = await db.collection('products').doc(productId).get();  // ← N+1 GET
    if (pSnap.exists && pSnap.data()?.ownerId === callerUid) {
      allowed = true;
      break;
    }
  }
}
```

**Impact Analysis:**
- Worst case: 50 sequential DB reads per permission check
- Each read adds ~2-5ms latency → up to 250ms added per call
- Under high concurrency, this can cause function timeouts

**Recommended Fix — Batch Read with `db.getAll()`:**

```typescript
// RECOMMENDED FIX
if (type === 'answer') {
  const answersSnap = await db.collectionGroup('answers')
    .where('authorId', '==', targetUid)
    .limit(50)
    .get();
  
  if (!answersSnap.empty) {
    // Collect unique question IDs first
    const questionIds = [
      ...new Set(answersSnap.docs.map(d => d.ref.parent.parent?.id).filter(Boolean))
    ];
    
    // BATCH READ all questions at once (max 50)
    const questionRefs = questionIds
      .filter((id): id is string => /^[A-Za-z0-9_-]+$/.test(id))
      .map(id => db.collection('community_questions').doc(id));
    
    const questionDocs = await db.getAll(...questionRefs);
    
    // Find matching question in batched results
    for (let i = 0; i < questionIds.length; i++) {
      const qSnap = questionDocs[i];
      if (qSnap?.exists && qSnap.data()?.authorId === callerUid) {
        allowed = true;
        break;
      }
    }
  }
}
```

**Status:** ⚠️ RECOMMENDED — Not yet implemented

---

### 🟡 MEDIUM SEVERITY — `rate-limit.ts` (Lines 597-609)

**Pattern:** Sequential shard reads inside a `for` loop for IP rate limit status check.

```typescript
// CURRENT CODE (Sequential Loop)
for (let i = 0; i < Math.min(shardCount, MAX_SHARDS); i++) {
  const shardSnap = await db.collection(IP_RATE_LIMITS_COLLECTION)
    .doc(getShardId(docId, i))
    .get();  // ← Sequential read in loop
  
  if (shardSnap.exists) {
    const data = shardSnap.data();
    // ... process timestamps
  }
}
```

**Impact Analysis:**
- MAX_SHARDS = 50, so worst case 50 sequential reads
- This is in a monitoring/read-only path, so impact is lower
- Still adds unnecessary latency to rate limit checks

**Recommended Fix — Use `db.getAll()` for batched shard reads:**

```typescript
// RECOMMENDED FIX
const shardRefs = Array.from(
  { length: Math.min(shardCount, MAX_SHARDS) },
  (_, i) => db.collection(IP_RATE_LIMITS_COLLECTION).doc(getShardId(docId, i))
);

const shardSnaps = await db.getAll(...shardRefs);

for (let i = 0; i < shardSnaps.length; i++) {
  const shardSnap = shardSnaps[i];
  if (shardSnap.exists) {
    const data = shardSnap.data();
    const timestamps: number[] = Array.isArray(data?.timestamps) ? data.timestamps : [];
    const validTimestamps = timestamps.filter((t: number) => t > windowStart);
    totalCount += validTimestamps.length;
    // ...
  }
}
```

**Status:** ⚠️ RECOMMENDED — Not yet implemented

---

### 🟡 MEDIUM SEVERITY — `products/views.ts` (Lines 103-107)

**Pattern:** Sequential subcollection reads inside `for...of` loop for view counter aggregation.

```typescript
// CURRENT CODE (Sequential Loop)
const batchOps: Promise<unknown>[] = [];
for (const productDoc of productDoc.docs) {
  const shardsSnap = await productDoc.ref.collection('view_shards').get();  ← N+1 GET in loop
  const total = shardsSnap.docs.reduce((sum, s) => sum + (Number(s.data()?.count) || 0), 0);
  batchOps.push(productDoc.ref.update({ views: total, viewsUpdatedAt: FieldValue.serverTimestamp() }));
}
await Promise.all(batchOps);  // Writes are parallelized but reads are sequential
```

**Impact Analysis:**
- Up to 400 products × 1 subcollection read each = 400 sequential reads
- Runs every 15 minutes as scheduled function
- Each subcollection read is cheap (~2-5ms), so worst case ~2 seconds added
- Function has 60s timeout, so unlikely to timeout but wasteful

**Recommended Fix — Parallelize reads with `Promise.all()`:**

```typescript
// RECOMMENDED FIX
// Phase 1: Collect all shard collection references
const shardQueries = productDoc.docs.map(productDoc => 
  productDoc.ref.collection('view_shards').get()
);

// Phase 2: Execute ALL reads in parallel
const allShardSnaps = await Promise.all(shardQueries);

// Phase 3: Process results (order preserved by Promise.all)
for (let i = 0; i < productDoc.docs.length; i++) {
  const shardsSnap = allShardSnaps[i];
  const total = shardsSnap.docs.reduce((sum, s) => sum + (Number(s.data()?.count) || 0), 0);
  batchOps.push(productDoc.docs[i].ref.update({ 
    views: total, 
    viewsUpdatedAt: FieldValue.serverTimestamp() 
  }));
}
await Promise.all(batchOps);
```

**Status:** ⚠️ RECOMMENDED — Not yet implemented

---

## Summary Table

| Location | Pattern | Severity | Reads/Loop | Max Impact | Fix Status |
|---------|---------|----------|------------|-----------|------------|
| `notifications/push.ts:138-145` | Answer permission check | 🔴 HIGH | 50 | 250ms | Recommended |
| `notifications/push.ts:153-160` | Review permission check | 🔴 HIGH | 50 | 250ms | Recommended |
| `rate-limit.ts:597-609` | Shard status reads | 🟡 MEDIUM | 50 | 100ms | Recommended |
| `products/views.ts:103-106` | View shard aggregation | 🟡 MEDIUM | 400 | 2000ms | Recommended |

---

## General Recommendations

### 1. Adopt `db.getAll()` for Batch Reads

Firestore's `db.getAll()` accepts up to 500 document references and returns them in a **single round-trip**. Always prefer it over sequential `.get()` calls.

### 2. Parallel Independent Reads with `Promise.all()`

When multiple reads are independent (no data dependency between them), use `Promise.all()` to execute them concurrently:

```typescript
// GOOD: Parallel reads
const [userSnap, profileSnap, txSnap] = await Promise.all([
  db.collection('users').doc(uid).get(),
  db.collection('profiles').doc(uid).get(),
  tx.get(someRef),
]);

// BAD: Sequential reads (2-3x slower)
const userSnap = await db.collection('users').doc(uid).get();
const profileSnap = await db.collection('profiles').doc(uid).get();
```

### 3. Monitor for N+1 Patterns in Code Review

Add this to your PR checklist:

- [ ] No `for...of` or `forEach` containing `.get()` or `.doc().get()`
- [ ] Collection group queries followed by individual doc reads in loops
- [ ] Scheduled functions processing >100 docs should use parallel reads

---

## Implementation Priority

| Fix | Effort | Risk | Priority |
|-----|-------|------|----------|
| Push notification permissions (HIGH) | 30 min | Low | P1 |
| Rate limit shard reads (MEDIUM) | 15 min | Low | P2 |
| View counter aggregation (MEDIUM) | 20 min | Low | P2 |

---

*Document Version: V57.0*  
*Last Updated: P1-6 Audit*
