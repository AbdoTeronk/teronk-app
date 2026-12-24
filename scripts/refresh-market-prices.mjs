#!/usr/bin/env node
// Updates Firestore `market_prices/latest` from bashaier.net for Spark (no Cloud Functions).
// Requires env var: FIREBASE_SERVICE_ACCOUNT_JSON (raw JSON of a Firebase service account).
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const SOURCE_URL = 'https://bashaier.net/market-price/price-list';

const rawCreds = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
if (!rawCreds) {
  console.error('Missing FIREBASE_SERVICE_ACCOUNT_JSON env var.');
  process.exit(1);
}

let serviceAccount;
try {
  serviceAccount = JSON.parse(rawCreds);
} catch {
  console.error('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.');
  process.exit(1);
}

initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();
const docRef = db.collection('market_prices').doc('latest');

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function parseBashaierCards(text) {
  const results = [];
  const seen = new Set();
  const cardRe = /([^\n\d:•●▲▼]{2,45}?)\s+([0-9]+(?:\.[0-9]+)?)\s*ج\s+(?:([▲▼●])\s*([0-9]+(?:\.[0-9]+)?)%|—|-)?\s*الحد الأدن[يى]:\s*([0-9]+(?:\.[0-9]+)?)\s+الحد الأقص[يى]:\s*([0-9]+(?:\.[0-9]+)?)/g;
  let m;
  while ((m = cardRe.exec(text)) !== null) {
    const crop = m[1].trim();
    const avg = parseFloat(m[2]);
    const dir = m[3];
    const pct = m[4] !== undefined ? parseFloat(m[4]) : null;
    const min = parseFloat(m[5]);
    const max = parseFloat(m[6]);
    if (!crop || crop.length < 2 || seen.has(crop)) continue;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) continue;
    const safeAvg = Number.isFinite(avg) && avg >= min && avg <= max ? avg : Math.round(((min + max) / 2) * 100) / 100;
    let change;
    if (pct !== null && Number.isFinite(pct)) {
      change = dir === '▼' ? -Math.abs(pct) : dir === '▲' ? Math.abs(pct) : 0;
    }
    seen.add(crop);
    results.push({ crop, min, max, avg: safeAvg, ...(change !== undefined ? { change } : {}) });
  }
  return results;
}

function parseLegacyTable(html) {
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const scraped = [];
  for (const row of rows) {
    const cells = (row.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi) || [])
      .map((c) => c.replace(/<[^>]+>/g, '').trim());
    if (cells.length < 4) continue;
    const [crop, minStr, maxStr, avgStr] = cells;
    const min = parseFloat(minStr);
    const max = parseFloat(maxStr);
    const avg = parseFloat(avgStr);
    if (crop && crop.length > 1 && Number.isFinite(min) && Number.isFinite(max) && max >= min && Number.isNaN(Number(crop))) {
      scraped.push({ crop, min, max, avg: Number.isFinite(avg) && avg >= min && avg <= max ? avg : (min + max) / 2 });
    }
  }
  return scraped;
}

async function main() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  const res = await fetch(SOURCE_URL, {
    signal: controller.signal,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept-Language': 'ar,en;q=0.9',
    },
  });
  clearTimeout(timeout);
  if (!res.ok) throw new Error(`bad status ${res.status}`);
  const html = await res.text();
  const text = stripHtml(html);

  let scraped = parseBashaierCards(text);
  if (scraped.length < 5) {
    scraped = parseLegacyTable(html);
  }
  if (scraped.length < 5) {
    console.error('Preview of fetched text (first 500 chars):', text.slice(0, 500));
    throw new Error(`insufficient rows parsed (${scraped.length})`);
  }

  const prevSnap = await docRef.get();
  const prevPrices = prevSnap.exists ? (prevSnap.data()?.prices ?? []) : [];
  const prevAvgByCrop = new Map();
  for (const p of prevPrices) {
    if (p && typeof p.crop === 'string' && typeof p.avg === 'number') {
      prevAvgByCrop.set(p.crop, p.avg);
    }
  }

  const prices = scraped.map((p) => {
    if (typeof p.change === 'number') return p;
    const prevAvg = prevAvgByCrop.get(p.crop);
    let change = 0;
    if (typeof prevAvg === 'number' && prevAvg > 0) {
      change = Math.round(((p.avg - prevAvg) / prevAvg) * 1000) / 10;
    }
    return { ...p, change };
  });

  await docRef.set({
    prices,
    updatedAt: FieldValue.serverTimestamp(),
    source: SOURCE_URL,
  });

  console.log(`Updated market_prices/latest with ${prices.length} rows.`);
}

main().catch((err) => {
  console.error('Failed to refresh market prices:', err);
  process.exit(1);
});
